-- =============================================================================
-- KLIPORA (KING YVAN DIGITAL EXPERIENCE PLATFORM)
-- Migration 001 : Schéma PostgreSQL complet & Politiques RLS (Refus par défaut)
-- Architecture : Firebase Authentication (identité) + Supabase PostgreSQL (données)
-- =============================================================================
-- NOTE IMPORTANTE (Intégration Firebase Auth + Supabase) :
-- Supabase ne reconnaît pas automatiquement un jeton Firebase ID token comme un
-- jeton Supabase Auth. Deux modes sont prévus :
--   1. Mode recommandé sans configuration JWT tierce (forfait gratuit) :
--      Toutes les écritures et lectures passent par le backend Express (server.ts)
--      qui vérifie le jeton Firebase via les clés publiques JWKS de Google, contrôle
--      le rôle/la propriété, puis interroge Supabase via la clé `service_role`
--      (stockée EXCLUSIVEMENT côté serveur).
--      Dans ce mode, RLS reste ACTIVÉ avec REFUS PAR DÉFAUT sur toutes les tables
--      afin qu'aucun accès direct `anon` / client PostgREST ne soit possible.
--   2. Mode JWT tiers (si activé ultérieurement dans Supabase Auth -> Third-Party Auth) :
--      Les politiques `authenticated` ci-dessous s'appuient sur `auth.jwt() ->> 'sub'`
--      correspondant à `profiles.firebase_uid`.
-- NE JAMAIS exposer `SUPABASE_SERVICE_ROLE_KEY` dans React, le navigateur ou GitHub.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Fonction utilitaire de mise à jour automatique de updated_at
CREATE OR REPLACE FUNCTION public.klipora_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. PROFILES (lien fiable UID Firebase <-> identifiant interne & rôle serveur)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid text NOT NULL UNIQUE CHECK (length(trim(firebase_uid)) >= 3 AND length(firebase_uid) <= 128),
  email text NOT NULL UNIQUE CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  handle text CHECK (handle IS NULL OR length(handle) <= 80),
  role text NOT NULL DEFAULT 'client' CHECK (role IN ('client', 'admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned')),
  email_verified boolean NOT NULL DEFAULT false,
  bio text NOT NULL DEFAULT '' CHECK (length(bio) <= 1000),
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 120),
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  suspension_reason text CHECK (suspension_reason IS NULL OR length(suspension_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON public.profiles(status);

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
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  objectives text NOT NULL DEFAULT '' CHECK (length(objectives) <= 2500),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  tech_stack jsonb NOT NULL DEFAULT '[]'::jsonb,
  prompt_text text NOT NULL DEFAULT '',
  code_snippet text NOT NULL DEFAULT '',
  demo_access_mode text NOT NULL DEFAULT 'everyone'
    CHECK (demo_access_mode IN ('everyone', 'authenticated', 'request_owner', 'selected_users')),
  allowed_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  is_published boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
  build_id text,
  build_version integer CHECK (build_version IS NULL OR build_version >= 1),
  preview_path text,
  storage_archive_path text,
  base_likes integer NOT NULL DEFAULT 0 CHECK (base_likes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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
  project_name text NOT NULL CHECK (length(trim(project_name)) BETWEEN 1 AND 140),
  description text NOT NULL CHECK (length(description) <= 5000),
  objectives text NOT NULL DEFAULT '' CHECK (length(objectives) <= 2500),
  features_text text NOT NULL DEFAULT '' CHECK (length(features_text) <= 4000),
  inspiration_links text NOT NULL DEFAULT '' CHECK (length(inspiration_links) <= 2000),
  timeline text NOT NULL DEFAULT '',
  budget text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'accepted', 'rejected')),
  admin_note text CHECK (admin_note IS NULL OR length(admin_note) <= 2000),
  converted_project_id text REFERENCES public.projects(id) ON DELETE SET NULL,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_requests_client ON public.project_requests(client_profile_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON public.project_requests(status, archived);

DROP TRIGGER IF EXISTS trg_requests_updated_at ON public.project_requests;
CREATE TRIGGER trg_requests_updated_at
  BEFORE UPDATE ON public.project_requests
  FOR EACH ROW EXECUTE FUNCTION public.klipora_set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. PROJECT_FILES (métadonnées des fichiers stockés dans Supabase Storage)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_id text REFERENCES public.projects(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.project_requests(id) ON DELETE CASCADE,
  bucket_id text NOT NULL CHECK (bucket_id IN ('klipora-private-files', 'klipora-project-archives', 'klipora-builds')),
  object_path text NOT NULL UNIQUE CHECK (object_path NOT LIKE '%..%' AND object_path NOT LIKE '/%'),
  original_name text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (length(mime_type) BETWEEN 3 AND 120),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 104857600),
  sha256_checksum text CHECK (sha256_checksum IS NULL OR length(sha256_checksum) = 64),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_project_files_owner ON public.project_files(owner_profile_id);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON public.project_files(project_id);

-- -----------------------------------------------------------------------------
-- 5. CONVERSATIONS & MESSAGES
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
-- 6. NOTIFICATIONS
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
-- 7. ACTIVITY_LOGS (historique fonctionnel — lecture admin uniquement)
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
-- 8. SECURITY_EVENTS (journaux de sécurité — append-only serveur, zéro secret)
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
-- 9. USER_SESSIONS (suivi des sessions & révocation côté serveur)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_sha256 text NOT NULL UNIQUE CHECK (length(token_sha256) = 64),
  device_fingerprint text,
  ip_masked text,
  user_agent text CHECK (user_agent IS NULL OR length(user_agent) <= 240),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_profile ON public.user_sessions(profile_id, revoked_at);

-- -----------------------------------------------------------------------------
-- 10. BLOCKED_ENTITIES (blocages temporaires / permanents avec motif et recours)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.blocked_entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('user', 'session', 'ip_temp')),
  target_value text NOT NULL CHECK (length(target_value) BETWEEN 1 AND 128),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  risk_score integer NOT NULL DEFAULT 0 CHECK (risk_score BETWEEN 0 AND 100),
  is_permanent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'lifted')),
  appeal_note text CHECK (appeal_note IS NULL OR length(appeal_note) <= 300),
  expires_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  lifted_at timestamptz,
  lifted_by text
);

CREATE INDEX IF NOT EXISTS idx_blocked_entities_lookup ON public.blocked_entities(entity_type, target_value, status);

-- -----------------------------------------------------------------------------
-- 11. PLATFORM_SETTINGS (paramètres sensibles — admin uniquement)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{2,64}$'),
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- ROW LEVEL SECURITY (RLS) — PRINCIPE DU REFUS PAR DÉFAUT SUR TOUTES LES TABLES
-- =============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- Révocation explicite des privilèges directs sur les tables sensibles pour `anon`
REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;
REVOKE ALL ON public.platform_settings FROM anon;

-- Helper : identifiant interne du profil lié au JWT tiers Firebase (si activé)
CREATE OR REPLACE FUNCTION public.klipora_current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE firebase_uid = (auth.jwt() ->> 'sub') LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.klipora_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE firebase_uid = (auth.jwt() ->> 'sub')
      AND role = 'admin'
      AND status = 'active'
  );
$$;

-- PROFILES : lecture/édition de son propre profil uniquement (INTERDICTION de changer role/status/firebase_uid)
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (firebase_uid = (auth.jwt() ->> 'sub') OR public.klipora_is_admin());

DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;
CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE TO authenticated
  USING (firebase_uid = (auth.jwt() ->> 'sub'))
  WITH CHECK (
    firebase_uid = (auth.jwt() ->> 'sub')
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = public.profiles.id)
    AND status = (SELECT p.status FROM public.profiles p WHERE p.id = public.profiles.id)
  );

-- PROJECTS : lecture des projets publics publiés OU appartenant à l'utilisateur OU admin ; écriture admin uniquement
DROP POLICY IF EXISTS projects_select_policy ON public.projects;
CREATE POLICY projects_select_policy ON public.projects
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      is_published = true AND archived = false AND (
        demo_access_mode IN ('everyone', 'authenticated')
        OR (demo_access_mode = 'request_owner' AND owner_profile_id = public.klipora_current_profile_id())
        OR (demo_access_mode = 'selected_users' AND public.klipora_current_profile_id() = ANY(allowed_user_ids))
      )
    )
  );

DROP POLICY IF EXISTS projects_admin_write ON public.projects;
CREATE POLICY projects_admin_write ON public.projects
  FOR ALL TO authenticated
  USING (public.klipora_is_admin())
  WITH CHECK (public.klipora_is_admin());

-- PROJECT_REQUESTS : propriétaire ou admin uniquement ; impossible de changer le client_profile_id
DROP POLICY IF EXISTS requests_select_own_or_admin ON public.project_requests;
CREATE POLICY requests_select_own_or_admin ON public.project_requests
  FOR SELECT TO authenticated
  USING (client_profile_id = public.klipora_current_profile_id() OR public.klipora_is_admin());

DROP POLICY IF EXISTS requests_insert_own ON public.project_requests;
CREATE POLICY requests_insert_own ON public.project_requests
  FOR INSERT TO authenticated
  WITH CHECK (client_profile_id = public.klipora_current_profile_id() AND status = 'new');

DROP POLICY IF EXISTS requests_admin_update ON public.project_requests;
CREATE POLICY requests_admin_update ON public.project_requests
  FOR UPDATE TO authenticated
  USING (public.klipora_is_admin())
  WITH CHECK (public.klipora_is_admin());

-- PROJECT_FILES : propriétaire ou admin uniquement
DROP POLICY IF EXISTS files_select_own_or_admin ON public.project_files;
CREATE POLICY files_select_own_or_admin ON public.project_files
  FOR SELECT TO authenticated
  USING (owner_profile_id = public.klipora_current_profile_id() OR public.klipora_is_admin());

DROP POLICY IF EXISTS files_insert_own ON public.project_files;
CREATE POLICY files_insert_own ON public.project_files
  FOR INSERT TO authenticated
  WITH CHECK (owner_profile_id = public.klipora_current_profile_id());

DROP POLICY IF EXISTS files_delete_own_or_admin ON public.project_files;
CREATE POLICY files_delete_own_or_admin ON public.project_files
  FOR DELETE TO authenticated
  USING (owner_profile_id = public.klipora_current_profile_id() OR public.klipora_is_admin());

-- CONVERSATIONS & MESSAGES : client concerné ou admin uniquement
DROP POLICY IF EXISTS conv_select_own_or_admin ON public.conversations;
CREATE POLICY conv_select_own_or_admin ON public.conversations
  FOR SELECT TO authenticated
  USING (client_profile_id = public.klipora_current_profile_id() OR public.klipora_is_admin());

DROP POLICY IF EXISTS msg_select_participant_or_admin ON public.messages;
CREATE POLICY msg_select_participant_or_admin ON public.messages
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = public.messages.conversation_id
        AND c.client_profile_id = public.klipora_current_profile_id()
    )
  );

-- NOTIFICATIONS : destinataire ou admin uniquement
DROP POLICY IF EXISTS notif_select_own_or_admin ON public.notifications;
CREATE POLICY notif_select_own_or_admin ON public.notifications
  FOR SELECT TO authenticated
  USING (recipient_profile_id = public.klipora_current_profile_id() OR public.klipora_is_admin());

-- PLATFORM_SETTINGS : seules les clés marquées is_public=true sont lisibles par authenticated
DROP POLICY IF EXISTS settings_select_policy ON public.platform_settings;
CREATE POLICY settings_select_policy ON public.platform_settings
  FOR SELECT TO authenticated
  USING (is_public = true OR public.klipora_is_admin());

-- Aucune policy pour anon sur aucune table, et aucune policy pour authenticated sur :
-- activity_logs, security_events, user_sessions, blocked_entities => REFUS TOTAL PAR DÉFAUT.
