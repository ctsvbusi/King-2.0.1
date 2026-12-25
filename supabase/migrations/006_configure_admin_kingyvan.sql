-- =============================================================================
-- DJASSA — Configuration sécurisée du compte administrateur
-- Adresse ciblée : kingyvan687@gmail.com
-- =============================================================================
-- SECURITE :
--   - Aucun mot de passe n'est stocké dans ce script.
--   - Exécuter ce script uniquement depuis Supabase -> SQL Editor (rôle postgres).
--   - Le compte DOIT d'abord exister dans Supabase Auth (auth.users).
--   - Ne modifie aucun autre compte utilisateur.
-- =============================================================================

DO $$
DECLARE
  v_admin_email CONSTANT text := 'kingyvan687@gmail.com';
  v_user record;
  v_display_name text;
  v_phone text;
BEGIN
  SELECT
    u.id,
    lower(u.email) AS email,
    u.email_confirmed_at,
    u.raw_user_meta_data
  INTO v_user
  FROM auth.users u
  WHERE lower(u.email) = v_admin_email
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE NOTICE 'Compte % introuvable dans auth.users. Créez-le d’abord dans Supabase -> Authentication -> Users -> Add user (avec votre mot de passe fort) ou via le formulaire d’inscription DJASSA, puis réexécutez ce script.', v_admin_email;
    RETURN;
  END IF;

  IF v_user.email_confirmed_at IS NULL THEN
    RAISE NOTICE 'Attention : le compte % existe dans auth.users mais son e-mail n’est pas encore confirmé. Confirmez-le dans Supabase -> Authentication -> Users avant de vous connecter.', v_admin_email;
  END IF;

  v_display_name := coalesce(
    nullif(trim(v_user.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(v_user.raw_user_meta_data->>'name'), ''),
    'King Yvan'
  );
  v_phone := nullif(trim(coalesce(v_user.raw_user_meta_data->>'phone', '')), '');

  -- Insertion ou mise à jour sécurisée du profil administrateur dans public.profiles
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
    v_phone,
    'admin',
    'active',
    (v_user.email_confirmed_at IS NOT NULL),
    'supabase',
    'active'
  )
  ON CONFLICT (email) DO UPDATE SET
    supabase_uid = EXCLUDED.supabase_uid,
    role = 'admin',
    status = 'active',
    email_verified = (v_user.email_confirmed_at IS NOT NULL),
    auth_provider = 'supabase',
    updated_at = now();

  RAISE NOTICE 'Compte administrateur % configuré avec role = admin (supabase_uid = %).', v_admin_email, v_user.id;
END $$;

-- Vérification finale (sans exposer aucun mot de passe)
SELECT
  id,
  supabase_uid,
  email,
  display_name,
  role,
  status,
  email_verified,
  auth_provider,
  updated_at
FROM public.profiles
WHERE lower(email) = 'kingyvan687@gmail.com';
