-- =============================================================================
-- DJASSA — Migration 006 : Configuration sécurisée du compte administrateur
-- Adresse ciblée : kingyvan687@gmail.com
-- =============================================================================
-- PRÉREQUIS :
--   - `public.profiles` DOIT exister (exécuter d'abord `001 -> 005` OU le
--     script autonome `supabase/DJASSA_COMPLETE_SETUP.sql`).
--   - Le compte `kingyvan687@gmail.com` DOIT déjà exister dans `auth.users`.
--
-- SÉCURITÉ :
--   - Ne stocke et ne modifie JAMAIS le mot de passe.
--   - Ne crée aucun deuxième compte dans `auth.users`.
--   - Refuse d'écraser un profil tiers en cas de conflit UID vs e-mail.
--   - Vérifie / fusionne `role = "admin"` dans `auth.users.raw_app_meta_data`
--     sans écraser les autres métadonnées existantes.
--   - Exécuter uniquement depuis Supabase -> SQL Editor (rôle postgres).
-- =============================================================================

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
  IF to_regclass('public.profiles') IS NULL THEN
    RAISE EXCEPTION 'Table public.profiles introuvable (ERROR 42P01 évitée). Exécutez d’abord supabase/DJASSA_COMPLETE_SETUP.sql (recommandé) ou les migrations 001 -> 002 -> 003 -> 004 -> 005 dans l’ordre avant ce script.';
  END IF;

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

  -- Refus strict si deux profils distincts entrent en conflit
  IF v_id_by_uid IS NOT NULL AND v_id_by_email IS NOT NULL AND v_id_by_uid <> v_id_by_email THEN
    RAISE EXCEPTION 'Conflit détecté : supabase_uid % correspond au profil %, tandis que l’e-mail % correspond au profil %. Résolvez ce conflit manuellement (aucune donnée écrasée).', v_user.id, v_id_by_uid, v_admin_email, v_id_by_email;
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

  RAISE NOTICE 'Compte administrateur % synchronisé (supabase_uid = %, role = admin, status = active). Mot de passe inchangé.', v_admin_email, v_user.id;
END $$;

-- Vérification finale croisée auth.users <-> public.profiles (sans mot de passe)
SELECT
  u.id AS auth_user_id,
  u.email AS auth_email,
  u.email_confirmed_at IS NOT NULL AS auth_email_confirmed,
  u.banned_until,
  u.raw_app_meta_data ->> 'role' AS auth_app_role,
  p.id AS profile_id,
  p.supabase_uid AS profile_supabase_uid,
  p.role AS profile_role,
  p.status AS profile_status,
  p.email_verified AS profile_email_verified,
  p.updated_at AS profile_updated_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.supabase_uid = u.id
WHERE lower(u.email) = 'kingyvan687@gmail.com';
