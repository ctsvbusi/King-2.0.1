-- =============================================================================
-- KING YVAN DIGITAL EXPERIENCE (DJASSA)
-- Migration 004 : Migration Firebase Authentication -> Supabase Auth (durcie)
-- =============================================================================
-- PRÉREQUIS : Exécuter d'abord 001 -> 002 -> 003 (ou utiliser le script
--             autonome `supabase/DJASSA_COMPLETE_SETUP.sql`).
--
-- OBJECTIFS :
--   1. Préserver intégralement les profils et données existantes.
--   2. Rendre `firebase_uid` optionnel (nullable) pour Supabase Auth.
--   3. Ajouter `supabase_uid` lié à `auth.users(id)`.
--   4. Verrouiller l'anti-élévation de privilèges en SECURITY INVOKER avec
--      drapeau transactionnel local `djassa.auth_sync_active`.
--   5. Empêcher toute liaison automatique par e-mail d'un compte `role = 'admin'`.
--   6. Supprimer la récursion RLS sur `profiles_update_own_safe` et limiter
--      les colonnes modifiables côté client via GRANT UPDATE par colonne.
--   7. Aligner `klipora_is_admin()` avec `profiles.role = 'admin'` OU
--      `auth.jwt() -> 'app_metadata' ->> 'role' = 'admin'` (uniquement si
--      `profiles.status = 'active'`).
--   8. Respecter strictement les deux seuls rôles : 'client' et 'admin'.
-- =============================================================================

-- 0. Garde explicite contre l'erreur brute 42P01
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION 'Table public.profiles introuvable. Exécutez d’abord supabase/migrations/001_klipora_security_schema.sql (puis 002, 003) ou exécutez le script complet autonome supabase/DJASSA_COMPLETE_SETUP.sql.';
  END IF;
END $$;

-- 1. Adaptation non destructive de la table public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supabase_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'supabase';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS legacy_migration_status text NOT NULL DEFAULT 'active';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS website text;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text;

-- Rendre firebase_uid optionnel (nullable) pour les comptes Supabase Auth
ALTER TABLE public.profiles
  ALTER COLUMN firebase_uid DROP NOT NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_firebase_uid_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_firebase_uid_check
  CHECK (
    firebase_uid IS NULL
    OR (length(trim(firebase_uid)) >= 3 AND length(firebase_uid) <= 128)
  );

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_auth_provider_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_auth_provider_check
  CHECK (auth_provider IN ('local', 'supabase', 'legacy_firebase'));

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_legacy_migration_status_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_legacy_migration_status_check
  CHECK (legacy_migration_status IN ('active', 'pending_link', 'migrated'));

-- Contrainte strictement limitée à client / admin
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('client', 'admin'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_supabase_uid_unique
  ON public.profiles (supabase_uid)
  WHERE supabase_uid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_auth_provider
  ON public.profiles (auth_provider);

-- 2. Trigger anti-élévation de privilèges (SECURITY INVOKER obligatoire)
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

-- 3. Helpers RLS basés sur Supabase Auth natif (`auth.uid()`)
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

-- 4. Révision des politiques RLS et privilèges de public.profiles (sans récursion)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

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
GRANT ALL ON public.profiles TO service_role;

DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (
    supabase_uid = auth.uid()
    OR public.klipora_is_admin()
  );

DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;
CREATE POLICY profiles_update_own_safe ON public.profiles
  FOR UPDATE TO authenticated
  USING (supabase_uid = auth.uid() AND status = 'active')
  WITH CHECK (supabase_uid = auth.uid() AND status = 'active');

-- 5. Trigger sécurisé auth.users -> public.profiles
--    - Aucune liaison automatique d'un compte role = 'admin' par simple e-mail.
--    - Liaison d'un compte 'client' uniquement si e-mail confirmé, non lié et actif.
--    - Changement d'e-mail synchronisé uniquement pour le même supabase_uid.
--    - Toute nouvelle création force strictement role = 'client', status = 'active'.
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

  -- Cas 1 : UID déjà lié
  SELECT p.id INTO v_linked_id
  FROM public.profiles p
  WHERE p.supabase_uid = NEW.id
  LIMIT 1;

  IF v_linked_id IS NOT NULL THEN
    IF v_verified THEN
      SELECT p.id INTO v_email_owner_id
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
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Cas 2 : profil existant non lié partageant le même e-mail confirmé
  IF v_verified THEN
    SELECT p.role INTO v_existing_unlinked_role
    FROM public.profiles p
    WHERE lower(p.email) = v_email
      AND p.supabase_uid IS NULL
    LIMIT 1;

    -- Blocage strict de toute récupération automatique d'un compte admin par e-mail
    IF v_existing_unlinked_role = 'admin' THEN
      RAISE NOTICE 'Profil admin non lié détecté pour % : liaison automatique bloquée.', v_email;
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
      RETURN NEW;
    END IF;
  END IF;

  -- Cas 3 : création d'un nouveau profil strictement 'client' / 'active'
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

-- 6. Compatibilité user_sessions : accepter 'local', 'supabase' et l'historique 'firebase'
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'auth_provider'
  ) THEN
    ALTER TABLE public.user_sessions DROP CONSTRAINT IF EXISTS user_sessions_auth_provider_check;
    ALTER TABLE public.user_sessions
      ADD CONSTRAINT user_sessions_auth_provider_check
      CHECK (auth_provider IN ('local', 'supabase', 'firebase'));
  END IF;
END;
$$;

-- 7. Maintien de l'activation RLS sur toutes les tables existantes
DO $$
DECLARE
  v_t text;
BEGIN
  FOREACH v_t IN ARRAY ARRAY[
    'projects', 'project_requests', 'project_likes', 'project_files',
    'conversations', 'messages', 'notifications', 'activity_logs',
    'security_events', 'user_sessions', 'blocked_entities',
    'platform_settings', 'rate_limit_buckets'
  ] LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_t);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated;
REVOKE ALL ON public.platform_settings FROM anon;
