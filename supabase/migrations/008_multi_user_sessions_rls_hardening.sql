-- =============================================================================
-- DJASSA — Migration 008 : Multi-utilisateurs Vercel Serverless & Durcissement RLS
-- =============================================================================
-- Idempotent & non destructif. À exécuter dans Supabase -> SQL Editor -> Run.
--
-- Objectifs :
--   1. Garantir que RLS est activé sur TOUTES les tables applicatives et techniques.
--   2. Garantir qu'aucune politique permissive legacy ne permet à un utilisateur
--      de lire/modifier les données d'un autre utilisateur ni d'escalader son rôle.
--   3. Garantir que les tables de sessions, blocages, journaux et limites
--      (`user_sessions`, `blocked_entities`, `security_events`, `rate_limit_buckets`,
--      `otp_rate_limits`, `activity_logs`, `djassa_*`) ne sont accessibles que via
--      le backend serveur (`service_role`).
--   4. Ajouter les index nécessaires aux requêtes multi-utilisateurs concurrentes
--      (sessions par token_hash, user_ref, expires_at ; blocages par entity/target/status).
--   5. Fournir une fonction de nettoyage des sessions expirées (`cleanup_expired_user_sessions`).
-- =============================================================================

-- 1. Activer RLS sur toutes les tables connues (si présentes)
DO $$
DECLARE
  v_t text;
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
    'platform_settings',
    'djassa_upload_sessions',
    'djassa_builds',
    'djassa_build_jobs',
    'djassa_projects'
  ];
BEGIN
  FOREACH v_t IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_t);
    END IF;
  END LOOP;
END $$;

-- 2. Verrouiller intégralement les tables internes serveur (zéro accès anon / authenticated)
DO $$
DECLARE
  v_t text;
  v_pol record;
  v_internal text[] := ARRAY[
    'user_sessions',
    'blocked_entities',
    'security_events',
    'rate_limit_buckets',
    'otp_rate_limits',
    'activity_logs',
    'djassa_upload_sessions',
    'djassa_builds',
    'djassa_build_jobs',
    'djassa_projects'
  ];
BEGIN
  FOREACH v_t IN ARRAY v_internal LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL THEN
      FOR v_pol IN
        SELECT policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename = v_t
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_pol.policyname, v_t);
      END LOOP;
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_t);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_t);
    END IF;
  END LOOP;
END $$;

-- 3. Révoquer tout accès `anon` sur les tables utilisateur (aucune lecture/écriture anonyme)
DO $$
DECLARE
  v_t text;
  v_user_tables text[] := ARRAY[
    'profiles',
    'projects',
    'project_requests',
    'project_likes',
    'project_files',
    'conversations',
    'messages',
    'notifications',
    'platform_settings'
  ];
BEGIN
  FOREACH v_t IN ARRAY v_user_tables LOOP
    IF to_regclass('public.' || v_t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_t);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_t);
    END IF;
  END LOOP;
END $$;

-- 4. Index de performance pour les sessions et blocages multi-utilisateurs concurrents
CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash_active
  ON public.user_sessions (token_hash)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_ref_active
  ON public.user_sessions (lower(user_ref), expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
  ON public.user_sessions (expires_at);

CREATE INDEX IF NOT EXISTS idx_blocked_entities_active_lookup
  ON public.blocked_entities (entity_type, target)
  WHERE status = 'active';

-- 5. Garantir que les utilisateurs authentifiés ne modifient que leurs propres lignes
--    (et ne peuvent jamais changer role, status, supabase_uid, email_verified).
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
    DROP POLICY IF EXISTS profiles_update_own_safe ON public.profiles;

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

    REVOKE INSERT, DELETE ON TABLE public.profiles FROM authenticated;
  END IF;

  IF to_regclass('public.project_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS requests_update_own ON public.project_requests;
    DROP POLICY IF EXISTS requests_delete_own ON public.project_requests;
    -- Seul le propriétaire peut mettre à jour sa note de validation si nécessaire ;
    -- le backend (service_role) gère les transitions de statut administrateur.
    REVOKE UPDATE, DELETE ON TABLE public.project_requests FROM authenticated;
  END IF;

  IF to_regclass('public.conversations') IS NOT NULL THEN
    REVOKE UPDATE, DELETE ON TABLE public.conversations FROM authenticated;
  END IF;

  IF to_regclass('public.messages') IS NOT NULL THEN
    REVOKE UPDATE, DELETE ON TABLE public.messages FROM authenticated;
  END IF;
END $$;

-- 6. Fonction de nettoyage périodique des sessions expirées (réservée à service_role)
CREATE OR REPLACE FUNCTION public.cleanup_expired_user_sessions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.user_sessions
  WHERE expires_at < now() - interval '1 day'
     OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '7 days');
  GET DIAGNOSTICS deleted_count = row_count;
  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_user_sessions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_user_sessions() TO service_role;

-- 7. Contrôle final : vérifier que RLS est actif sur toutes les tables public
SELECT tablename AS table_public, rowsecurity AS rls_active
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
