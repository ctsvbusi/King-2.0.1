-- =============================================================================
-- DJASSA — SCRIPT SQL SUPABASE AUDITÉ, DURCI & IDEMPOTENT (POSTGRESQL)
-- =============================================================================
-- Exécuter intégralement dans : Supabase -> SQL Editor -> New query -> Run
-- Compte administrateur ciblé : kingyvan687@gmail.com (mot de passe inchangé)
--
-- AUDIT & CORRECTIONS RÉELLES :
--   1. Pré-contrôle non destructif des éventuelles tables legacy incompatibles
--      (user_sessions / blocked_entities issues de l'ancienne migration 001).
--   2. Liaison auth.users -> public.profiles sécurisée :
--        - Aucune liaison automatique d'un compte role = 'admin' par simple e-mail.
--        - Liaison par e-mail autorisée UNIQUEMENT si email_confirmed_at IS NOT NULL,
--          supabase_uid IS NULL, role = 'client' et status = 'active'.
--        - Changement d'e-mail synchronisé uniquement pour le même supabase_uid
--          après confirmation et sans collision.
--        - Nouveaux profils créés strictement en role = 'client', status = 'active'.
--   3. Coordination sûre entre djassa_handle_new_auth_user() (SECURITY DEFINER)
--      et djassa_prevent_profile_privilege_escalation() (SECURITY INVOKER)
--      via un drapeau transactionnel local djassa.auth_sync_active qui n'est
--      accepté QUE lorsque current_user IN ('postgres', 'supabase_admin').
--   4. Suppression dynamique de TOUTES les anciennes politiques RLS potentiellement
--      permissives sur les 15 tables public (évite le contournement par OR).
--   5. Masquage strict des colonnes confidentielles de public.projects
--      (prompt_text, code_snippet, storage_archive_path, preview_path, build_id,
--      allowed_user_ids, owner_profile_id) grâce à des GRANT SELECT par colonne.
--   6. Verrouillage colonne par colonne sur public.profiles (UPDATE),
--      public.project_requests (INSERT) et public.notifications (UPDATE).
--   7. Blocage strict des utilisateurs suspendus ou bannis sur toutes les tables
--      métier, les projets publiés et les buckets Storage.
--   8. Isolation renforcée des fichiers (project_files, storage.objects) et
--      vérification stricte d'ownership de attachment_file_id dans messages.
--   9. Conservation des noms exacts utilisés dans le code et les migrations :
--      djassa_check_rate_limit, djassa_prevent_profile_privilege_escalation,
--      djassa_handle_new_auth_user, on_auth_user_created_djassa,
--      cleanup_expired_otp_rate_limits, klipora_set_updated_at,
--      klipora_current_profile_id, klipora_is_admin, klipora-private-files,
--      klipora-project-archives, klipora-builds.
--  10. Configuration sécurisée de kingyvan687@gmail.com sans modifier son mot
--      de passe et avec détection stricte de conflit (aucun écrasement d'un tiers).
--  11. Idempotent et non destructif : aucune suppression de données.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 0. PRÉ-CONTRÔLE NON DESTRUCTIF DE COMPATIBILITÉ (tables déjà existantes)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- Vérifier que user_sessions (si déjà présente) possède le schéma attendu par server/supabaseClient.ts
  IF to_regclass('public.user_sessions') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'session_id'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'token_hash'
    ) THEN
      RAISE EXCEPTION 'Incompatibilité détectée : la table public.user_sessions existante ne correspond pas au schéma attendu (session_id, user_ref, token_hash, auth_provider). Aucune donnée n’a été supprimée ; migrez ou renommez cette table manuellement avant de relancer ce script.';
    END IF;
  END IF;

  -- Vérifier que blocked_entities (si déjà présente) possède le schéma attendu par server/supabaseClient.ts
  IF to_regclass('public.blocked_entities') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'blocked_entities' AND column_name = 'block_id'
    ) OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'blocked_entities' AND column_name = 'target'
    ) THEN
      RAISE EXCEPTION 'Incompatibilité détectée : la table public.blocked_entities existante ne correspond pas au schéma attendu (block_id, target, permanent). Aucune donnée n’a été supprimée ; migrez ou renommez cette table manuellement avant de relancer ce script.';
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. FONCTION UTILITAIRE updated_at (search_path figé, non exposée en RPC)
-- -----------------------------------------------------------------------------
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
-- 2. TABLE public.profiles
--    Alignée sur server/supabaseClient.ts (?on_conflict=email) et authRoutes.ts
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
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supabase_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS handle text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS location text NOT NULL DEFAULT '';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS website text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS suspension_reason text;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'supabase';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS legacy_migration_status text NOT NULL DEFAULT 'active';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz NOT NULL DEFAULT now();

-- Garantir la contrainte UNIQUE sur email (requise par ?on_conflict=email)
-- et créer un index unique sur lower(email) uniquement s'il n'y a pas de doublons de casse.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) = 'UNIQUE (email)'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.profiles GROUP BY email HAVING count(*) > 1
    ) THEN
      RAISE NOTICE 'Doublons exacts détectés sur public.profiles.email : contrainte UNIQUE non ajoutée automatiquement.';
    ELSE
      ALTER TABLE public.profiles ADD CONSTRAINT profiles_email_unique UNIQUE (email);
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_profiles_email_lower_unique'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.profiles GROUP BY lower(email) HAVING count(*) > 1
    ) THEN
      RAISE NOTICE 'Doublons de casse détectés sur lower(public.profiles.email) : index unique non créé automatiquement.';
    ELSE
      CREATE UNIQUE INDEX idx_profiles_email_lower_unique
        ON public.profiles (lower(email));
    END IF;
  END IF;
END $$;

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

-- Trigger anti-élévation de privilèges (SECURITY INVOKER OBLIGATOIRE !)
-- Fonctionnement vérifié :
--   - current_user reflète réellement l'appelant ('authenticated', 'anon',
--     'service_role', 'postgres', etc.) car la fonction est SECURITY INVOKER.
--   - Le drapeau transactionnel local 'djassa.auth_sync_active' positionné par
--     djassa_handle_new_auth_user() n'est accepté QUE si current_user est
--     'postgres' ou 'supabase_admin' : un client 'authenticated' ne peut JAMAIS
--     l'exploiter même s'il parvenait à appeler set_config().
CREATE OR REPLACE FUNCTION public.djassa_prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text;
  v_claims_raw text;
BEGIN
  v_jwt_role := nullif(current_setting('request.jwt.claim.role', true), '');
  IF v_jwt_role IS NULL THEN
    v_claims_raw := nullif(current_setting('request.jwt.claims', true), '');
    IF v_claims_raw IS NOT NULL THEN
      v_jwt_role := nullif((v_claims_raw::jsonb ->> 'role'), '');
    END IF;
  END IF;

  -- Autorisation réservée exclusivement à :
  --   1) Backend serveur via service_role
  --   2) Propriétaire SQL (postgres / supabase_admin) sans JWT client
  --   3) Trigger interne auth.users (SECURITY DEFINER postgres) avec drapeau transactionnel local
  IF v_jwt_role = 'service_role'
     OR (
       current_user IN ('postgres', 'supabase_admin')
       AND (
         v_jwt_role IS NULL
         OR current_setting('djassa.auth_sync_active', true) = '1'
       )
     ) THEN
    RETURN NEW;
  END IF;

  -- Blocage absolu côté client de toute colonne sensible ou d'identité
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Modification de l’identifiant du profil interdite.';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Modification du rôle interdite côté client.';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Modification du statut du compte interdite côté client.';
  END IF;
  IF NEW.supabase_uid IS DISTINCT FROM OLD.supabase_uid THEN
    RAISE EXCEPTION 'Modification de l’identifiant Supabase interdite côté client.';
  END IF;
  IF NEW.firebase_uid IS DISTINCT FROM OLD.firebase_uid THEN
    RAISE EXCEPTION 'Modification de l’identifiant historique interdite côté client.';
  END IF;
  IF NEW.email_verified IS DISTINCT FROM OLD.email_verified THEN
    RAISE EXCEPTION 'Modification du statut de vérification interdite côté client.';
  END IF;
  IF NEW.auth_provider IS DISTINCT FROM OLD.auth_provider THEN
    RAISE EXCEPTION 'Modification du fournisseur d’authentification interdite côté client.';
  END IF;
  IF NEW.legacy_migration_status IS DISTINCT FROM OLD.legacy_migration_status THEN
    RAISE EXCEPTION 'Modification du statut de migration interdite côté client.';
  END IF;
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Modification directe de l’adresse e-mail interdite côté client.';
  END IF;
  IF NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
    RAISE EXCEPTION 'Modification du motif de suspension interdite côté client.';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Modification de la date de création interdite côté client.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.djassa_prevent_profile_privilege_escalation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.djassa_prevent_profile_privilege_escalation();

-- -----------------------------------------------------------------------------
-- 3. TABLE public.user_sessions
--    Alignée sur server/supabaseClient.ts (?on_conflict=session_id, token_hash)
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
-- 4. TABLE public.blocked_entities
--    Alignée sur server/supabaseClient.ts (?on_conflict=block_id)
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
-- 5. TABLE public.security_events
--    Alignée sur logSecurityEventToSupabase() (append-only serveur)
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
-- 6. TABLE public.rate_limit_buckets + RPC atomique djassa_check_rate_limit
--    Exécutable UNIQUEMENT par service_role (backend server/supabaseClient.ts)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_updated_at
  ON public.rate_limit_buckets (updated_at);

CREATE OR REPLACE FUNCTION public.djassa_check_rate_limit(
  p_bucket_key text,
  p_window_seconds integer,
  p_max_requests integer
)
RETURNS TABLE (allowed boolean, hit_count integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, p_window_seconds));
  v_count integer;
BEGIN
  IF p_bucket_key IS NULL OR length(p_bucket_key) = 0 OR length(p_bucket_key) > 120 THEN
    RETURN QUERY SELECT false, 0;
    RETURN;
  END IF;

  INSERT INTO public.rate_limit_buckets AS b (bucket_key, window_start, hit_count, updated_at)
  VALUES (p_bucket_key, v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
    SET hit_count = CASE
          WHEN b.window_start + v_window <= v_now THEN 1
          ELSE b.hit_count + 1
        END,
        window_start = CASE
          WHEN b.window_start + v_window <= v_now THEN v_now
          ELSE b.window_start
        END,
        updated_at = v_now
  RETURNING b.hit_count INTO v_count;

  RETURN QUERY SELECT (v_count <= GREATEST(1, p_max_requests)), v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.djassa_check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.djassa_check_rate_limit(text, integer, integer) TO service_role;

-- -----------------------------------------------------------------------------
-- 7. TABLE public.otp_rate_limits + fonction de nettoyage (service_role seul)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.otp_rate_limits (
  bucket_key text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('email_send', 'ip_send', 'email_verify', 'ip_verify')),
  purpose text NOT NULL CHECK (purpose IN ('signup', 'recovery')),
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  last_sent_at timestamptz,
  active_expires_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  consumed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otp_rate_limits_updated_at
  ON public.otp_rate_limits (updated_at);

CREATE OR REPLACE FUNCTION public.cleanup_expired_otp_rate_limits()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.otp_rate_limits
  WHERE updated_at < now() - interval '24 hours';
  GET DIAGNOSTICS deleted_count = row_count;
  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_otp_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_otp_rate_limits() TO service_role;

-- -----------------------------------------------------------------------------
-- 8. TABLE public.projects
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

-- Compatibilité si projects existait déjà depuis l'ancienne migration 001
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
-- 9. TABLE public.project_requests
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

-- Compatibilité si project_requests existait déjà depuis l'ancienne migration 001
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
-- 10. TABLE public.project_likes
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.project_likes (
  user_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_profile_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_project_likes_project ON public.project_likes(project_id);

-- -----------------------------------------------------------------------------
-- 11. TABLE public.project_files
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
-- 12. TABLES public.conversations & public.messages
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
-- 13. TABLE public.notifications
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
-- 14. TABLE public.activity_logs (serveur/admin uniquement)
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
-- 15. TABLE public.platform_settings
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

-- -----------------------------------------------------------------------------
-- 16. HELPERS RLS (SECURITY DEFINER pour éviter toute récursion sur profiles)
--     Retournent NULL / false pour tout utilisateur suspendu, banni ou anonyme.
-- -----------------------------------------------------------------------------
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

-- Helpers booléens dédiés aux politiques RLS de project_likes / project_files :
-- évitent l'erreur "permission denied for table projects" lorsque les colonnes
-- owner_profile_id / allowed_user_ids ne sont pas accordées en SELECT au rôle authenticated.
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

-- -----------------------------------------------------------------------------
-- 17. TRIGGER SÉCURISÉ auth.users -> public.profiles
--     RÈGLES ABSOLUES ANTI-USURPATION :
--       - AUCUNE liaison automatique par e-mail sur un compte role = 'admin'.
--         (Un compte admin doit être relié manuellement via SQL Editor / service_role.)
--       - Liaison par e-mail sur un compte role = 'client' UNIQUEMENT si
--         NEW.email_confirmed_at IS NOT NULL, supabase_uid IS NULL et status = 'active'.
--       - Changement d'e-mail synchronisé UNIQUEMENT pour le profil déjà lié à
--         NEW.id, après confirmation et sans collision.
--       - Toute nouvelle création force strictement role = 'client', status = 'active'.
--       - Pose le drapeau transactionnel local djassa.auth_sync_active = '1'
--         avant la mise à jour et le remet immédiatement à '0' ensuite.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.djassa_handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email text;
  v_display_name text;
  v_phone text;
  v_verified boolean;
  v_linked_id uuid;
  v_email_owner_id uuid;
  v_existing_unlinked_role text;
BEGIN
  v_email := lower(trim(coalesce(NEW.email, '')));
  IF v_email = '' THEN
    RETURN NEW;
  END IF;

  v_verified := NEW.email_confirmed_at IS NOT NULL;
  v_display_name := coalesce(
    nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(v_email, '@', 1),
    'Utilisateur'
  );
  v_display_name := left(v_display_name, 120);
  v_phone := nullif(trim(coalesce(NEW.raw_user_meta_data ->> 'phone', '')), '');

  -- Cas 1 : Ce supabase_uid est déjà lié à un profil existant
  SELECT p.id
    INTO v_linked_id
  FROM public.profiles p
  WHERE p.supabase_uid = NEW.id
  LIMIT 1;

  IF v_linked_id IS NOT NULL THEN
    IF v_verified THEN
      SELECT p.id
        INTO v_email_owner_id
      FROM public.profiles p
      WHERE lower(p.email) = v_email
        AND p.id <> v_linked_id
      LIMIT 1;

      IF v_email_owner_id IS NULL THEN
        PERFORM set_config('djassa.auth_sync_active', '1', true);
        UPDATE public.profiles
           SET email = v_email,
               email_verified = true,
               phone = coalesce(public.profiles.phone, left(v_phone, 40)),
               auth_provider = 'supabase',
               updated_at = now()
         WHERE id = v_linked_id
           AND (
             lower(email) IS DISTINCT FROM v_email
             OR email_verified IS DISTINCT FROM true
             OR (phone IS NULL AND v_phone IS NOT NULL)
           );
        PERFORM set_config('djassa.auth_sync_active', '0', true);
      ELSE
        RAISE NOTICE 'Collision e-mail détectée lors de la synchronisation pour UID % (aucune fusion forcée).', NEW.id;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Cas 2 : Aucun profil lié à NEW.id -> vérifier si un profil non lié partage l'e-mail
  IF v_verified THEN
    SELECT p.role
      INTO v_existing_unlinked_role
    FROM public.profiles p
    WHERE lower(p.email) = v_email
      AND p.supabase_uid IS NULL
    LIMIT 1;

    -- INTERDICTION STRICTE de rattacher automatiquement un compte 'admin' par e-mail
    IF v_existing_unlinked_role = 'admin' THEN
      RAISE NOTICE 'Profil administrateur non lié détecté pour % : liaison automatique bloquée (liaison manuelle requise par UID).', v_email;
      RETURN NEW;
    END IF;

    IF v_existing_unlinked_role = 'client' THEN
      PERFORM set_config('djassa.auth_sync_active', '1', true);
      UPDATE public.profiles
         SET supabase_uid = NEW.id,
             email_verified = true,
             phone = coalesce(public.profiles.phone, left(v_phone, 40)),
             legacy_migration_status = CASE
               WHEN firebase_uid IS NOT NULL THEN 'migrated'
               ELSE legacy_migration_status
             END,
             auth_provider = 'supabase',
             updated_at = now()
       WHERE lower(email) = v_email
         AND supabase_uid IS NULL
         AND role = 'client'
         AND status = 'active';
      PERFORM set_config('djassa.auth_sync_active', '0', true);

      IF FOUND THEN
        RETURN NEW;
      END IF;

      -- Si le profil client existant est suspendu/banni, ne pas tenter de recréer un profil
      RETURN NEW;
    END IF;
  END IF;

  -- Cas 3 : Création d'un nouveau profil strictement 'client' / 'active'
  INSERT INTO public.profiles (
    supabase_uid,
    email,
    display_name,
    phone,
    role,
    status,
    email_verified,
    auth_provider,
    legacy_migration_status
  )
  VALUES (
    NEW.id,
    v_email,
    v_display_name,
    left(v_phone, 40),
    'client',
    'active',
    v_verified,
    'supabase',
    'active'
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.djassa_handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_djassa ON auth.users;
CREATE TRIGGER on_auth_user_created_djassa
  AFTER INSERT OR UPDATE OF email, email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.djassa_handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 18. NETTOYAGE DE TOUTES LES ANCIENNES POLITIQUES RLS + ACTIVATION RLS
--     (Empêche qu'une ancienne politique permissive annule les nouvelles règles
--      puisque PostgreSQL combine les politiques permissives avec OR.)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_pol record;
  v_tables text[] := ARRAY[
    'profiles',
    'user_sessions',
    'blocked_entities',
    'security_events',
    'rate_limit_buckets',
    'otp_rate_limits',
    'projects',
    'project_requests',
    'project_likes',
    'project_files',
    'conversations',
    'messages',
    'notifications',
    'activity_logs',
    'platform_settings'
  ];
  v_t text;
BEGIN
  FOREACH v_t IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_t);
  END LOOP;

  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY(v_tables)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END $$;

-- Accès complet réservé explicitement au rôle serveur service_role
GRANT ALL ON public.profiles,
             public.user_sessions,
             public.blocked_entities,
             public.security_events,
             public.rate_limit_buckets,
             public.otp_rate_limits,
             public.projects,
             public.project_requests,
             public.project_likes,
             public.project_files,
             public.conversations,
             public.messages,
             public.notifications,
             public.activity_logs,
             public.platform_settings
TO service_role;

-- Tables internes serveur : ZERO accès anon / authenticated
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;
REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated;
REVOKE ALL ON public.otp_rate_limits FROM anon, authenticated;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;

-- PROFILES : lecture propre/admin ; UPDATE limité strictement aux colonnes autorisées ;
-- aucun INSERT ni DELETE direct depuis le navigateur.
REVOKE ALL ON public.profiles FROM anon, authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (
  display_name,
  handle,
  phone,
  bio,
  location,
  website,
  avatar_url,
  last_active_at
) ON public.profiles TO authenticated;

-- PROJECTS : lecture côté client STRICTEMENT limitée aux colonnes non confidentielles.
-- prompt_text, code_snippet, storage_archive_path, preview_path, build_id,
-- allowed_user_ids et owner_profile_id restent réservés à service_role (backend).
-- Aucune écriture directe depuis le navigateur.
REVOKE ALL ON public.projects FROM anon, authenticated;
GRANT SELECT (
  id,
  title,
  subtitle,
  category,
  type,
  artwork_key,
  description,
  objectives,
  features,
  tech_stack,
  has_demo,
  demo_type,
  demo_url,
  demo_access_mode,
  allow_download,
  is_published,
  archived,
  status,
  build_version,
  build_status,
  publish_status,
  build_framework,
  source_file_count,
  base_likes,
  created_at,
  updated_at
) ON public.projects TO authenticated;

-- PROJECT_REQUESTS : lecture propre/admin ; INSERT client limité aux seules colonnes client.
-- Les champs admin (status, admin_note, converted_project_id, archived,
-- client_validation*) ne peuvent pas être fournis à l'INSERT par le client.
REVOKE ALL ON public.project_requests FROM anon, authenticated;
GRANT SELECT ON public.project_requests TO authenticated;
GRANT INSERT (
  code,
  client_profile_id,
  type,
  project_subtype,
  project_name,
  description,
  objectives,
  features_text,
  inspiration_links,
  timeline,
  budget,
  reference_project_id,
  reference_project_title,
  reference_project_type,
  reference_project_category
) ON public.project_requests TO authenticated;

-- PROJECT_LIKES
REVOKE ALL ON public.project_likes FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_likes TO authenticated;

-- PROJECT_FILES
REVOKE ALL ON public.project_files FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_files TO authenticated;

-- CONVERSATIONS : INSERT client limité aux colonnes utilisateur
REVOKE ALL ON public.conversations FROM anon, authenticated;
GRANT SELECT ON public.conversations TO authenticated;
GRANT INSERT (client_profile_id, subject) ON public.conversations TO authenticated;

-- MESSAGES : INSERT limité (lecture/écriture filtrées par RLS + vérification pièce jointe)
REVOKE ALL ON public.messages FROM anon, authenticated;
GRANT SELECT ON public.messages TO authenticated;
GRANT INSERT (
  conversation_id,
  sender_profile_id,
  sender_role,
  body,
  attachment_file_id
) ON public.messages TO authenticated;

-- NOTIFICATIONS : UPDATE limité strictement à is_read et archived
REVOKE ALL ON public.notifications FROM anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (is_read, archived) ON public.notifications TO authenticated;

-- PLATFORM_SETTINGS : lecture filtrée par RLS (écriture réservée au backend service_role)
REVOKE ALL ON public.platform_settings FROM anon, authenticated;
GRANT SELECT ON public.platform_settings TO authenticated;

-- --- POLITIQUES RLS : PROFILES (zéro récursion) ---
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (
    supabase_uid = auth.uid()
    OR public.klipora_is_admin()
  );

CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    supabase_uid = auth.uid()
    AND status = 'active'
  )
  WITH CHECK (
    supabase_uid = auth.uid()
    AND status = 'active'
  );

-- --- POLITIQUES RLS : PROJECTS (utilisateurs suspendus/bannis exclus) ---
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

-- --- POLITIQUES RLS : PROJECT_REQUESTS ---
CREATE POLICY requests_select_own_or_admin ON public.project_requests
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND client_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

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

-- --- POLITIQUES RLS : PROJECT_LIKES ---
CREATE POLICY project_likes_select_own_or_admin ON public.project_likes
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND user_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

CREATE POLICY project_likes_insert_own ON public.project_likes
  FOR INSERT TO authenticated
  WITH CHECK (
    public.klipora_current_profile_id() IS NOT NULL
    AND user_profile_id = public.klipora_current_profile_id()
    AND public.djassa_can_access_project(project_likes.project_id)
  );

CREATE POLICY project_likes_delete_own ON public.project_likes
  FOR DELETE TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND user_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

-- --- POLITIQUES RLS : PROJECT_FILES (isolation stricte par propriétaire & bucket) ---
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
      AND (
        project_id IS NULL
        OR public.djassa_owns_project(project_files.project_id)
      )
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

-- --- POLITIQUES RLS : CONVERSATIONS & MESSAGES ---
CREATE POLICY conv_select_own_or_admin ON public.conversations
  FOR SELECT TO authenticated
  USING (
    (public.klipora_current_profile_id() IS NOT NULL AND client_profile_id = public.klipora_current_profile_id())
    OR public.klipora_is_admin()
  );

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
            OR (
              pf.owner_profile_id = public.klipora_current_profile_id()
              AND pf.bucket_id = 'klipora-private-files'
            )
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

-- --- POLITIQUES RLS : NOTIFICATIONS ---
CREATE POLICY notif_select_own_or_admin ON public.notifications
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND recipient_profile_id = public.klipora_current_profile_id()
    )
  );

CREATE POLICY notif_update_own_or_admin ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND recipient_profile_id = public.klipora_current_profile_id()
    )
  )
  WITH CHECK (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND recipient_profile_id = public.klipora_current_profile_id()
    )
  );

-- --- POLITIQUES RLS : PLATFORM_SETTINGS ---
CREATE POLICY settings_select_policy ON public.platform_settings
  FOR SELECT TO authenticated
  USING (
    public.klipora_is_admin()
    OR (
      public.klipora_current_profile_id() IS NOT NULL
      AND is_public = true
    )
  );

-- -----------------------------------------------------------------------------
-- 19. BUCKETS SUPABASE STORAGE PRIVÉS (public = false)
--     Noms identiques à supabase/migrations/002_storage_buckets_policies.sql
--       - klipora-private-files     : 10 MiB (pièces jointes utilisateur)
--       - klipora-project-archives  : 65 MiB (backend service_role seul)
--       - klipora-builds            : 65 MiB (backend service_role seul)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'klipora-private-files',
    'klipora-private-files',
    false,
    10485760,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain']
  ),
  (
    'klipora-project-archives',
    'klipora-project-archives',
    false,
    68157440,
    ARRAY['application/zip', 'application/x-zip-compressed']
  ),
  (
    'klipora-builds',
    'klipora-builds',
    false,
    68157440,
    ARRAY['application/zip', 'application/octet-stream', 'text/html', 'text/css', 'text/javascript', 'application/json', 'image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
  )
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Suppression ciblée des anciennes politiques klipora/djassa sur storage.objects
-- (ne touche à aucun autre bucket tiers éventuellement présent)
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        policyname LIKE 'klipora_storage_%'
        OR policyname LIKE 'djassa_storage_%'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', v_pol.policyname);
  END LOOP;
END $$;

CREATE POLICY klipora_storage_read_own_or_admin ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'klipora-private-files'
    AND (
      public.klipora_is_admin()
      OR (
        public.klipora_current_profile_id() IS NOT NULL
        AND (storage.foldername(name))[1] = public.klipora_current_profile_id()::text
        AND name NOT LIKE '%..%'
        AND name NOT LIKE '/%'
        AND name NOT LIKE '%\%'
      )
    )
  );

CREATE POLICY klipora_storage_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'klipora-private-files'
    AND public.klipora_current_profile_id() IS NOT NULL
    AND (storage.foldername(name))[1] = public.klipora_current_profile_id()::text
    AND coalesce((storage.foldername(name))[2], '') <> ''
    AND name NOT LIKE '%..%'
    AND name NOT LIKE '/%'
    AND name NOT LIKE '%\%'
    AND name NOT LIKE '%//%'
  );

CREATE POLICY klipora_storage_delete_own_or_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'klipora-private-files'
    AND (
      public.klipora_is_admin()
      OR (
        public.klipora_current_profile_id() IS NOT NULL
        AND (storage.foldername(name))[1] = public.klipora_current_profile_id()::text
        AND name NOT LIKE '%..%'
        AND name NOT LIKE '/%'
        AND name NOT LIKE '%\%'
      )
    )
  );

-- Aucune policy UPDATE sur storage.objects pour authenticated (anti-écrasement).
-- Aucune policy anon/authenticated sur klipora-project-archives ni klipora-builds.

-- -----------------------------------------------------------------------------
-- 20. CONFIGURATION SÉCURISÉE DU COMPTE ADMINISTRATEUR (kingyvan687@gmail.com)
--     Ne modifie JAMAIS son mot de passe et n'écrase JAMAIS un autre compte.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_admin_email CONSTANT text := 'kingyvan687@gmail.com';
  v_user record;
  v_display_name text;
  v_phone text;
  v_id_by_uid uuid;
  v_id_by_email uuid;
  v_target_id uuid;
BEGIN
  SELECT
    u.id,
    lower(u.email) AS email,
    u.email_confirmed_at,
    u.raw_user_meta_data,
    u.raw_app_meta_data
  INTO v_user
  FROM auth.users u
  WHERE lower(u.email) = v_admin_email
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compte % introuvable dans auth.users. Vérifiez l’adresse exacte dans Supabase -> Authentication -> Users.', v_admin_email;
  END IF;

  IF v_user.email_confirmed_at IS NULL THEN
    RAISE NOTICE 'Attention : l’adresse % n’est pas encore confirmée dans Supabase Authentication. Confirmez-la avant de vous connecter.', v_admin_email;
  END IF;

  -- Garantir que raw_app_meta_data contient "role": "admin" sans toucher au mot de passe
  IF lower(coalesce(v_user.raw_app_meta_data ->> 'role', '')) <> 'admin' THEN
    UPDATE auth.users
       SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb,
           updated_at = now()
     WHERE id = v_user.id;
  END IF;

  SELECT id INTO v_id_by_uid
  FROM public.profiles
  WHERE supabase_uid = v_user.id
  LIMIT 1;

  SELECT id INTO v_id_by_email
  FROM public.profiles
  WHERE lower(email) = v_admin_email
  LIMIT 1;

  -- Refus strict si deux profils distincts entrent en conflit (ne jamais écraser un tiers)
  IF v_id_by_uid IS NOT NULL AND v_id_by_email IS NOT NULL AND v_id_by_uid <> v_id_by_email THEN
    RAISE EXCEPTION 'Conflit détecté : le supabase_uid % correspond au profil %, tandis que l’e-mail % correspond au profil %. Résolvez ce conflit manuellement.', v_user.id, v_id_by_uid, v_admin_email, v_id_by_email;
  END IF;

  v_target_id := coalesce(v_id_by_uid, v_id_by_email);

  v_display_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    'King Yvan'
  );
  v_phone := nullif(trim(coalesce(v_user.raw_user_meta_data->>'phone', '')), '');

  IF v_target_id IS NOT NULL THEN
    UPDATE public.profiles
       SET supabase_uid = v_user.id,
           email = v_user.email,
           role = 'admin',
           status = 'active',
           email_verified = (v_user.email_confirmed_at IS NOT NULL),
           auth_provider = 'supabase',
           updated_at = now()
     WHERE id = v_target_id;
  ELSE
    INSERT INTO public.profiles (
      supabase_uid,
      email,
      display_name,
      handle,
      phone,
      role,
      status,
      email_verified,
      auth_provider,
      legacy_migration_status
    )
    VALUES (
      v_user.id,
      v_user.email,
      left(v_display_name, 120),
      '@kingyvan',
      left(v_phone, 40),
      'admin',
      'active',
      (v_user.email_confirmed_at IS NOT NULL),
      'supabase',
      'active'
    );
  END IF;

  RAISE NOTICE 'Compte administrateur % configuré (supabase_uid = %, role = admin, status = active). Mot de passe inchangé.', v_admin_email, v_user.id;
END $$;

-- -----------------------------------------------------------------------------
-- 21. REQUÊTES DE VÉRIFICATION APRÈS INSTALLATION
-- -----------------------------------------------------------------------------
-- 1) Vérifier les 15 tables public et l'activation RLS
SELECT tablename AS table_public, rowsecurity AS rls_active
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

-- 2) Vérifier que le trigger anti-élévation est bien en SECURITY INVOKER (prosecdef = false)
SELECT proname AS fonction, prosecdef AS est_security_definer, proconfig AS search_path_fige
FROM pg_proc
JOIN pg_namespace n ON n.oid = pg_proc.pronamespace
WHERE n.nspname = 'public'
  AND proname IN (
    'djassa_prevent_profile_privilege_escalation',
    'djassa_handle_new_auth_user',
    'djassa_check_rate_limit',
    'djassa_can_access_project',
    'djassa_owns_project',
    'cleanup_expired_otp_rate_limits',
    'klipora_current_profile_id',
    'klipora_is_admin',
    'klipora_set_updated_at'
  )
ORDER BY proname;

-- 3) Vérifier le compte auth.users et le profil administrateur (sans aucun mot de passe)
SELECT
  u.id AS auth_user_id,
  u.email AS auth_email,
  u.email_confirmed_at IS NOT NULL AS auth_email_confirmed,
  u.banned_until,
  u.raw_app_meta_data ->> 'role' AS auth_app_role,
  p.id AS profile_id,
  p.supabase_uid AS profile_supabase_uid,
  p.display_name,
  p.role AS profile_role,
  p.status AS profile_status,
  p.email_verified,
  p.auth_provider,
  p.updated_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.supabase_uid = u.id
WHERE lower(u.email) = 'kingyvan687@gmail.com';
