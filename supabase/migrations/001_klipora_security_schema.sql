-- =============================================================================
-- DJASSA (ex-KLIPORA) — Migration 001 : Schéma PostgreSQL complet & RLS
-- Architecture : Supabase Authentication (auth.uid()) + Supabase PostgreSQL
-- =============================================================================
-- IMPORTANT :
--   - Non destructif et idempotent : aucune table ni donnée existante n'est supprimée.
--   - Aucune dépendance obligatoire à Firebase : `supabase_uid` est la clé de
--     liaison principale vers `auth.users(id)`. `firebase_uid` est conservé
--     optionnel (NULL autorisé) uniquement pour la réconciliation historique.
--   - Rôles autorisés strictement limités à : 'client' et 'admin'.
--   - Les tables `user_sessions` et `blocked_entities` respectent exactement
--     le schéma attendu par `server/supabaseClient.ts` (aligné avec 003 et
--     `DJASSA_COMPLETE_SETUP.sql`).
--   - NE JAMAIS exposer `SUPABASE_SERVICE_ROLE_KEY` dans React ou GitHub.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 0. Pré-contrôle non destructif si d'anciennes tables incompatibles existent
DO $$
BEGIN
  IF to_regclass('public.user_sessions') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'session_id'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'token_hash'
    ) THEN
      RAISE EXCEPTION 'Incompatibilité détectée : public.user_sessions existe avec un ancien schéma incompatible (attendu : session_id, user_ref, token_hash, auth_provider). Aucune donnée supprimée : migrez/renommez manuellement cette table avant de relancer.';
    END IF;
  END IF;

  IF to_regclass('public.blocked_entities') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'blocked_entities' AND column_name = 'block_id'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'blocked_entities' AND column_name = 'target'
    ) THEN
      RAISE EXCEPTION 'Incompatibilité détectée : public.blocked_entities existe avec un ancien schéma incompatible (attendu : block_id, target, permanent). Aucune donnée supprimée : migrez/renommez manuellement cette table avant de relancer.';
    END IF;
  END IF;
END $$;

-- Fonction utilitaire updated_at (search_path figé, non exposée en RPC)
CREATE OR REPLACE FUNCTION public.klipora_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.klipora_set_updated_at() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. PROFILES (liaison principale supabase_uid <-> auth.users(id))
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supabase_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  firebase_uid text UNIQUE CHECK (
    firebase_uid IS NULL
    OR (length(trim(firebase_uid)) >= 3 AND length(firebase_uid) <= 128)
  ),
  email text NOT NULL UNIQUE CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  handle text CHECK (handle IS NULL OR length(handle) <= 80),
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  bio text NOT NULL DEFAULT '' CHECK (length(bio) <= 1000),
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 120),
  website text CHECK (website IS NULL OR length(website) <= 240),
  avatar_url text CHECK (avatar_url IS NULL OR length(avatar_url) <= 500),
  role text NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned')),
  email_verified boolean NOT NULL DEFAULT false,
  suspension_reason text CHECK (suspension_reason IS NULL OR length(suspension_reason) <= 300),
  auth_provider text NOT NULL DEFAULT 'supabase' CHECK (auth_provider IN ('local', 'supabase', 'legacy_firebase')),
  legacy_migration_status text NOT NULL DEFAULT 'active' CHECK (legacy_migration_status IN ('active', 'pending_link', 'migrated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

-- Compatibilité non destructive si profiles existait déjà
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS supabase_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS website text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'supabase';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS legacy_migration_status text NOT NULL DEFAULT 'active';

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_supabase_uid_unique
  ON public.profiles (supabase_uid)
  WHERE supabase_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles(status);
CREATE INDEX IF NOT EXISTS idx_profiles_auth_provider ON public.profiles(auth_provider);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.klipora_set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. PROJECTS (projets publiés, démos, métadonnées builds)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.projects (
  id text PRIMARY KEY CHECK (id ~ '^[a-zA-Z0-9_-]{3,80}$'),
  owner_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
  subtitle text NOT NULL DEFAULT '' CHECK (length(subtitle) <= 180),
  category text NOT NULL CHECK (length(category) <= 60),
  type text NOT NULL CHECK (type IN ('application', 'website')),
  artwork_key text,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  objectives text NOT NULL DEFAULT '' CHECK (length(objectives) <= 2500),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  tech_stack jsonb NOT NULL DEFAULT '[]'::jsonb,
  prompt_text text NOT NULL DEFAULT '',
  code_snippet text NOT NULL DEFAULT '',
  has_demo boolean NOT NULL DEFAULT false,
  demo_type text,
  demo_url text,
  demo_access_mode text NOT NULL DEFAULT 'everyone'
    CHECK (demo_access_mode IN ('everyone', 'authenticated', 'request_owner', 'selected_users')),
  allowed_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  allow_download boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
  build_id text,
  build_version integer CHECK (build_version IS NULL OR build_version >= 1),
  build_status text CHECK (build_status IS NULL OR build_status IN ('queued', 'extracting', 'installing', 'building', 'succeeded', 'failed')),
  publish_status text NOT NULL DEFAULT 'unpublished' CHECK (publish_status IN ('unpublished', 'published')),
  build_framework text,
  source_file_count integer CHECK (source_file_count IS NULL OR source_file_count >= 0),
  preview_path text,
  storage_archive_path text,
  base_likes integer NOT NULL DEFAULT 0 CHECK (base_likes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS artwork_key text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS has_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS demo_type text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS demo_url text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS allow_download boolean NOT NULL DEFAULT true;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS build_status text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS publish_status text NOT NULL DEFAULT 'unpublished';
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS build_framework text;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS source_file_count integer;

CREATE INDEX IF NOT EXISTS idx_projects_owner ON public.projects(owner_profile_id);
CREATE INDEX IF NOT EXISTS idx_projects_published ON public.projects(is_published, archived);
CREATE INDEX IF NOT EXISTS idx_projects_access_mode ON public.projects(demo_access_mode);

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.klipora_set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. PROJECT_REQUESTS (demandes clients)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(code) BETWEEN 3 AND 40),
  client_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('application', 'website')),
  project_subtype text,
  project_name text NOT NULL CHECK (length(trim(project_name)) BETWEEN 1 AND 140),
  description text NOT NULL CHECK (length(description) <= 5000),
  objectives text NOT NULL DEFAULT '' CHECK (length(objectives) <= 2500),
  features_text text NOT NULL DEFAULT '' CHECK (length(features_text) <= 4000),
  inspiration_links text NOT NULL DEFAULT '' CHECK (length(inspiration_links) <= 2000),
  timeline text NOT NULL DEFAULT '',
  budget text NOT NULL DEFAULT '',
  reference_project_id text REFERENCES public.projects(id) ON DELETE SET NULL,
  reference_project_title text,
  reference_project_type text CHECK (reference_project_type IS NULL OR reference_project_type IN ('application', 'website')),
  reference_project_category text,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'accepted', 'rejected')),
  admin_note text CHECK (admin_note IS NULL OR length(admin_note) <= 2000),
  converted_project_id text REFERENCES public.projects(id) ON DELETE SET NULL,
  client_validation text CHECK (client_validation IS NULL OR client_validation IN ('pending', 'approved', 'changes_requested')),
  client_validation_note text CHECK (client_validation_note IS NULL OR length(client_validation_note) <= 2000),
  client_validated_at timestamptz,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS project_subtype text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS reference_project_id text REFERENCES public.projects(id) ON DELETE SET NULL;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS reference_project_title text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS reference_project_type text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS reference_project_category text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS client_validation text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS client_validation_note text;
ALTER TABLE public.project_requests ADD COLUMN IF NOT EXISTS client_validated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_requests_client ON public.project_requests(client_profile_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON public.project_requests(status, archived);

DROP TRIGGER IF EXISTS trg_requests_updated_at ON public.project_requests;
CREATE TRIGGER trg_requests_updated_at
  BEFORE UPDATE ON public.project_requests
  FOR EACH ROW EXECUTE FUNCTION public.klipora_set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. PROJECT_LIKES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_likes (
  user_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_profile_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_likes_project ON public.project_likes(project_id);

-- -----------------------------------------------------------------------------
-- 5. PROJECT_FILES (métadonnées des fichiers stockés dans Supabase Storage)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_id text REFERENCES public.projects(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.project_requests(id) ON DELETE CASCADE,
  bucket_id text NOT NULL CHECK (bucket_id IN ('klipora-private-files', 'klipora-project-archives', 'klipora-builds')),
  object_path text NOT NULL UNIQUE CHECK (object_path NOT LIKE '%..%' AND object_path NOT LIKE '/%' AND object_path NOT LIKE '%\%'),
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (length(mime_type) BETWEEN 3 AND 120),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 104857600),
  sha256_checksum text CHECK (sha256_checksum IS NULL OR length(sha256_checksum) = 64),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_files_owner ON public.project_files(owner_profile_id);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON public.project_files(project_id);

-- -----------------------------------------------------------------------------
-- 6. CONVERSATIONS & MESSAGES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 180),
  unread_by_admin integer NOT NULL DEFAULT 0 CHECK (unread_by_admin >= 0),
  unread_by_client integer NOT NULL DEFAULT 0 CHECK (unread_by_client >= 0),
  is_important boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  last_message_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_conversations_client ON public.conversations(client_profile_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('client', 'admin')),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 4000),
  attachment_file_id uuid REFERENCES public.project_files(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON public.messages(conversation_id, created_at);

-- -----------------------------------------------------------------------------
-- 7. NOTIFICATIONS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_profile_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_role text CHECK (recipient_role IN ('admin', 'client')),
  type text NOT NULL CHECK (length(type) <= 50),
  title text NOT NULL CHECK (length(title) <= 140),
  message text NOT NULL CHECK (length(message) <= 600),
  target_section text NOT NULL DEFAULT 'dashboard',
  target_id text,
  is_read boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications(recipient_profile_id, is_read);

-- -----------------------------------------------------------------------------
-- 8. ACTIVITY_LOGS (historique fonctionnel — serveur/admin uniquement)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text NOT NULL CHECK (actor_role IN ('client', 'admin', 'system')),
  action_type text NOT NULL CHECK (length(action_type) <= 60),
  target_name text,
  description text NOT NULL CHECK (length(description) <= 500),
  result text NOT NULL CHECK (result IN ('success', 'error')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON public.activity_logs(created_at DESC);

-- -----------------------------------------------------------------------------
-- 9. SECURITY_EVENTS (append-only serveur, zéro secret)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (length(event_type) <= 60),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ip_masked text NOT NULL DEFAULT 'masked' CHECK (length(ip_masked) <= 64),
  endpoint text NOT NULL CHECK (length(endpoint) <= 200),
  risk_score integer NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  risk_level text NOT NULL CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  decision text NOT NULL CHECK (decision IN ('allowed', 'observed', 'delayed', 'challenged', 'denied', 'temp_blocked', 'banned')),
  reason text NOT NULL CHECK (length(reason) <= 400),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_events_created ON public.security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_level ON public.security_events(risk_level, created_at DESC);

-- -----------------------------------------------------------------------------
-- 10. USER_SESSIONS (alignée exactement sur server/supabaseClient.ts et 003)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_sessions (
  session_id text PRIMARY KEY,
  user_ref text NOT NULL,
  role text NOT NULL CHECK (role IN ('client', 'admin')),
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  auth_provider text NOT NULL CHECK (auth_provider IN ('local', 'supabase', 'firebase')),
  ip_masked text,
  user_agent_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_ref ON public.user_sessions (user_ref);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON public.user_sessions (expires_at);

-- -----------------------------------------------------------------------------
-- 11. BLOCKED_ENTITIES (alignée exactement sur server/supabaseClient.ts et 003)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.blocked_entities (
  block_id text PRIMARY KEY,
  entity_type text NOT NULL CHECK (entity_type IN ('user', 'session', 'ip_temp')),
  target text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'lifted', 'expired')),
  permanent boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blocked_entities_lookup
  ON public.blocked_entities (entity_type, target, status);

-- -----------------------------------------------------------------------------
-- 12. PLATFORM_SETTINGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{2,64}$'),
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.klipora_set_updated_at();

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) — SUPABASE AUTH (auth.uid()) & REFUS PAR DÉFAUT
-- =============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.profiles,
             public.projects,
             public.project_requests,
             public.project_likes,
             public.project_files,
             public.conversations,
             public.messages,
             public.notifications,
             public.activity_logs,
             public.security_events,
             public.user_sessions,
             public.blocked_entities,
             public.platform_settings
TO service_role;

-- Tables internes serveur : zéro accès anon / authenticated
REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;

-- Helpers RLS (basés sur Supabase Auth auth.uid() ; bloquent tout compte suspendu/banni)
CREATE OR REPLACE FUNCTION public.klipora_current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.profiles
  WHERE supabase_uid = auth.uid()
    AND status = 'active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.klipora_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE supabase_uid = auth.uid()
      AND status = 'active'
      AND (
        role = 'admin'
        OR lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
      )
  );
$$;

REVOKE ALL ON FUNCTION public.klipora_current_profile_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.klipora_current_profile_id() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.klipora_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.klipora_is_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.djassa_can_access_project(p_project_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = p_project_id
      AND (
        public.klipora_is_admin()
        OR (
          public.klipora_current_profile_id() IS NOT NULL
          AND p.is_published = true
          AND p.archived = false
          AND (
            p.demo_access_mode IN ('everyone', 'authenticated')
            OR (p.demo_access_mode = 'request_owner' AND p.owner_profile_id = public.klipora_current_profile_id())
            OR (p.demo_access_mode = 'selected_users' AND public.klipora_current_profile_id() = ANY(p.allowed_user_ids))
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.djassa_owns_project(p_project_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = p_project_id
      AND public.klipora_current_profile_id() IS NOT NULL
      AND p.owner_profile_id = public.klipora_current_profile_id()
  );
$$;

REVOKE ALL ON FUNCTION public.djassa_can_access_project(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djassa_can_access_project(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.djassa_owns_project(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.djassa_owns_project(text) TO authenticated, service_role;

-- Droits par colonne (les champs sensibles restent réservés à service_role)
REVOKE ALL ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name, handle, phone, bio, location, website, avatar_url, last_active_at)
  ON public.profiles TO authenticated;

REVOKE ALL ON public.projects FROM anon, authenticated;
GRANT SELECT (
  id, title, subtitle, category, type, artwork_key, description, objectives,
  features, tech_stack, has_demo, demo_type, demo_url, demo_access_mode,
  allow_download, is_published, archived, status, build_version, build_status,
  publish_status, build_framework, source_file_count, base_likes, created_at, updated_at
) ON public.projects TO authenticated;

REVOKE ALL ON public.project_requests FROM anon, authenticated;
GRANT SELECT ON public.project_requests TO authenticated;
GRANT INSERT (
  code, client_profile_id, type, project_subtype, project_name, description,
  objectives, features_text, inspiration_links, timeline, budget,
  reference_project_id, reference_project_title, reference_project_type, reference_project_category
) ON public.project_requests TO authenticated;

REVOKE ALL ON public.project_likes FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_likes TO authenticated;

REVOKE ALL ON public.project_files FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_files TO authenticated;

REVOKE ALL ON public.conversations FROM anon, authenticated;
GRANT SELECT ON public.conversations TO authenticated;
GRANT INSERT (client_profile_id, subject) ON public.conversations TO authenticated;

REVOKE ALL ON public.messages FROM anon, authenticated;
GRANT SELECT ON public.messages TO authenticated;
GRANT INSERT (conversation_id, sender_profile_id, sender_role, body, attachment_file_id)
  ON public.messages TO authenticated;

REVOKE ALL ON public.notifications FROM anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (is_read, archived) ON public.notifications TO authenticated;

REVOKE ALL ON public.platform_settings FROM anon, authenticated;
GRANT SELECT ON public.platform_settings TO authenticated;

-- Politiques RLS (zéro récursion, zéro écriture admin directe depuis le navigateur)
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (supabase_uid = auth.uid() OR public.klipora_is_admin());

DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;
CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE TO authenticated
  USING (supabase_uid = auth.uid() AND status = 'active')
  WITH CHECK (supabase_uid = auth.uid() AND status = 'active');

DROP POLICY IF EXISTS projects_admin_write ON public.projects;
DROP POLICY IF EXISTS projects_select_policy ON public.projects;
CREATE POLICY projects_select_policy ON public.projects
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND is_published = true
      AND archived = false
      AND (
        demo_access_mode IN ('everyone', 'authenticated')
        OR (demo_access_mode = 'request_owner' AND owner_profile_id = public.klipora_current_profile_id())
        OR (demo_access_mode = 'selected_users' AND public.klipora_current_profile_id() = ANY(allowed_user_ids))
      )
    )
  );

DROP POLICY IF EXISTS requests_admin_update ON public.project_requests;
DROP POLICY IF EXISTS requests_select_own_or_admin ON public.project_requests;
CREATE POLICY requests_select_own_or_admin ON public.project_requests
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND client_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

DROP POLICY IF EXISTS requests_insert_own ON public.project_requests;
CREATE POLICY requests_insert_own ON public.project_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_current_profile_id() IS NOT NULL
    AND client_profile_id = public.klipora_current_profile_id()
    AND status = 'new'
    AND admin_note IS NULL
    AND converted_project_id IS NULL
    AND client_validation IS NULL
    AND client_validation_note IS NULL
    AND client_validated_at IS NULL
    AND archived = false
  );

DROP POLICY IF EXISTS project_likes_select_own_or_admin ON public.project_likes;
CREATE POLICY project_likes_select_own_or_admin ON public.project_likes
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND user_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

DROP POLICY IF EXISTS project_likes_insert_own ON public.project_likes;
CREATE POLICY project_likes_insert_own ON public.project_likes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_current_profile_id() IS NOT NULL
    AND user_profile_id = public.klipora_current_profile_id()
    AND public.djassa_can_access_project(project_likes.project_id)
  );

DROP POLICY IF EXISTS project_likes_delete_own ON public.project_likes;
CREATE POLICY project_likes_delete_own ON public.project_likes
  FOR DELETE TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND user_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

DROP POLICY IF EXISTS files_select_own_or_admin ON public.project_files;
CREATE POLICY files_select_own_or_admin ON public.project_files
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND owner_profile_id = public.klipora_current_profile_id()
      AND bucket_id = 'klipora-private-files'
    )
  );

DROP POLICY IF EXISTS files_insert_own ON public.project_files;
CREATE POLICY files_insert_own ON public.project_files
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND owner_profile_id = public.klipora_current_profile_id()
      AND bucket_id = 'klipora-private-files'
      AND size_bytes <= 10485760
      AND split_part(object_path, '/', 1) = public.klipora_current_profile_id()::text
      AND split_part(object_path, '/', 2) <> ''
      AND object_path NOT LIKE '%..%'
      AND object_path NOT LIKE '/%'
      AND object_path NOT LIKE '%\%'
      AND object_path NOT LIKE '%//%'
      AND (project_id IS NULL OR public.djassa_owns_project(project_files.project_id))
      AND (
        request_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.project_requests r
          WHERE r.id = project_files.request_id
            AND r.client_profile_id = public.klipora_current_profile_id()
        )
      )
    )
  );

DROP POLICY IF EXISTS files_delete_own_or_admin ON public.project_files;
CREATE POLICY files_delete_own_or_admin ON public.project_files
  FOR DELETE TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND owner_profile_id = public.klipora_current_profile_id()
      AND bucket_id = 'klipora-private-files'
    )
  );

DROP POLICY IF EXISTS conv_select_own_or_admin ON public.conversations;
CREATE POLICY conv_select_own_or_admin ON public.conversations
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND client_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

DROP POLICY IF EXISTS conv_insert_own ON public.conversations;
CREATE POLICY conv_insert_own ON public.conversations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_current_profile_id() IS NOT NULL
    AND client_profile_id = public.klipora_current_profile_id()
    AND unread_by_admin = 0
    AND unread_by_client = 0
    AND is_important = false
    AND archived = false
  );

DROP POLICY IF EXISTS msg_select_participant_or_admin ON public.messages;
CREATE POLICY msg_select_participant_or_admin ON public.messages
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.conversations c
        WHERE c.id = public.messages.conversation_id
          AND c.client_profile_id = public.klipora_current_profile_id()
      )
    )
  );

DROP POLICY IF EXISTS msg_insert_participant_or_admin ON public.messages;
CREATE POLICY msg_insert_participant_or_admin ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_current_profile_id() IS NOT NULL
    AND sender_profile_id = public.klipora_current_profile_id()
    AND (
      attachment_file_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.project_files pf
        WHERE pf.id = public.messages.attachment_file_id
          AND (
            public.klipora_is_admin()
            OR (pf.owner_profile_id = public.klipora_current_profile_id() AND pf.bucket_id = 'klipora-private-files')
          )
      )
    )
    AND (
      (sender_role = 'admin' AND public.klipora_is_admin())
      OR (
        sender_role = 'client'
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          WHERE c.id = public.messages.conversation_id
            AND c.client_profile_id = public.klipora_current_profile_id()
        )
      )
    )
  );

DROP POLICY IF EXISTS notif_select_own_or_admin ON public.notifications;
CREATE POLICY notif_select_own_or_admin ON public.notifications
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (public.klipora_current_profile_id() IS NOT NULL AND recipient_profile_id = public.klipora_current_profile_id())
  );

DROP POLICY IF EXISTS notif_update_own_or_admin ON public.notifications;
CREATE POLICY notif_update_own_or_admin ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    public.klipora_is_admin()
    OR (public.klipora_current_profile_id() IS NOT NULL AND recipient_profile_id = public.klipora_current_profile_id())
  )
  WITH CHECK (
    public.klipora_is_admin()
    OR (public.klipora_current_profile_id() IS NOT NULL AND recipient_profile_id = public.klipora_current_profile_id())
  );

DROP POLICY IF EXISTS settings_select_policy ON public.platform_settings;
CREATE POLICY settings_select_policy ON public.platform_settings
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (public.klipora_current_profile_id() IS NOT NULL AND is_public = true)
  );
