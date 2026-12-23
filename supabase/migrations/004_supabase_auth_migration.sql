-- =============================================================================
-- KING YVAN DIGITAL EXPERIENCE (DJASSA)
-- Migration 004 : Migration Firebase Authentication -> Supabase Auth
-- =============================================================================
-- OBJECTIFS :
--   1. Préserver intégralement les profils, projets, demandes, conversations,
--      messages, notifications, journaux d'activité et événements de sécurité.
--   2. Conserver la colonne `firebase_uid` (désormais nullable) pour la
--      correspondance historique lors de la migration des anciens comptes.
--   3. Ajouter `supabase_uid` (référence directe vers `auth.users(id)`).
--   4. Mettre à jour les fonctions et politiques RLS pour utiliser `auth.uid()`.
--   5. Empêcher strictement toute élévation de privilèges (`client` -> `admin`)
--      côté client, y compris via UPDATE direct ou métadonnées utilisateur.
--   6. Respecter strictement les deux seuls rôles : 'client' et 'admin'.
--      Aucun rôle vendeur.
-- =============================================================================

-- 1. Adaptation non destructive de la table public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supabase_uid uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auth_provider text NOT NULL DEFAULT 'supabase';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS legacy_migration_status text NOT NULL DEFAULT 'active';

-- Rendre firebase_uid optionnel (nullable) pour les nouveaux comptes Supabase Auth
-- tout en conservant sa contrainte UNIQUE pour les anciens comptes migrés.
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

-- 2. Trigger de protection anti-élévation de privilèges sur public.profiles
-- Seul `service_role` (backend serveur) peut modifier role, status, supabase_uid ou firebase_uid.
CREATE OR REPLACE FUNCTION public.djassa_prevent_profile_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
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
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.djassa_prevent_profile_privilege_escalation();

-- 3. Mise à jour des helpers RLS vers Supabase Auth natif (`auth.uid()`)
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
      AND role = 'admin'
      AND status = 'active'
  );
$$;

-- 4. Révision des politiques RLS de public.profiles (strictement basées sur auth.uid())
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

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
  USING (supabase_uid = auth.uid())
  WITH CHECK (
    supabase_uid = auth.uid()
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = public.profiles.id)
    AND status = (SELECT p.status FROM public.profiles p WHERE p.id = public.profiles.id)
    AND email_verified = (SELECT p.email_verified FROM public.profiles p WHERE p.id = public.profiles.id)
  );

-- Aucune policy INSERT/DELETE ouverte pour `anon` ou `authenticated` sur profiles :
-- la création initiale est gérée côté serveur (`service_role`) ou par le trigger ci-dessous.

-- 5. Rattachement automatique anti-doublon à la création d'un utilisateur auth.users
-- Règle absolue : un nouveau profil créé automatiquement reçoit TOUJOURS le rôle 'client'.
-- Si un profil préexistant (ex: migré depuis Firebase) partage exactement la même adresse
-- e-mail vérifiée, on lie `supabase_uid` sans écraser son rôle serveur ni dupliquer la ligne.
CREATE OR REPLACE FUNCTION public.djassa_handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_display_name text;
  v_verified boolean;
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

  -- Liaison prioritaire si un profil existe déjà avec le même e-mail ET que l'e-mail est vérifié
  IF v_verified THEN
    UPDATE public.profiles
       SET supabase_uid = NEW.id,
           email_verified = true,
           legacy_migration_status = CASE
             WHEN firebase_uid IS NOT NULL THEN 'migrated'
             ELSE legacy_migration_status
           END,
           auth_provider = 'supabase',
           updated_at = now()
     WHERE lower(email) = v_email
       AND (supabase_uid IS NULL OR supabase_uid = NEW.id);

    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Création idempotente d'un nouveau profil client (jamais admin depuis les métadonnées !)
  INSERT INTO public.profiles (
    supabase_uid,
    email,
    display_name,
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
    'client',
    'active',
    v_verified,
    'supabase',
    'active'
  )
  ON CONFLICT (email) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_djassa ON auth.users;
CREATE TRIGGER on_auth_user_created_djassa
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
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

-- 7. Vérification explicite que RLS reste activé partout (aucune désactivation)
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
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

-- Refus direct pour anon sur toutes les tables sensibles
REVOKE ALL ON public.security_events FROM anon, authenticated;
REVOKE ALL ON public.activity_logs FROM anon, authenticated;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated;
REVOKE ALL ON public.platform_settings FROM anon;
