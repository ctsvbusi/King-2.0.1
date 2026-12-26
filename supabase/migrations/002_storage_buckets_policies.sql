-- =============================================================================
-- KLIPORA — Migration 002 : Buckets Supabase Storage PRIVÉS par défaut
-- =============================================================================
-- Les buckets sont strictement PRIVÉS (public = false).
-- Les téléversements et téléchargements passent par le backend Express qui
-- vérifie le type réel (magic bytes), la taille, le chemin normalisé, le quota,
-- le rôle et la propriété avant de générer une URL signée temporaire ou de
-- diffuser le fichier.
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'klipora-private-files',
    'klipora-private-files',
    false,
    10485760, -- 10 Mo par fichier
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain']
  ),
  (
    'klipora-project-archives',
    'klipora-project-archives',
    false,
    68157440, -- 65 MiB (couvre tout fichier annoncé à 60 Mo)
    ARRAY['application/zip', 'application/x-zip-compressed']
  ),
  (
    'klipora-builds',
    'klipora-builds',
    false,
    68157440, -- 65 MiB
    ARRAY['application/zip', 'application/octet-stream', 'text/html', 'text/css', 'text/javascript', 'application/json', 'image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
  )
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Politiques RLS sur storage.objects (refus par défaut pour anon et accès croisés)
-- Note : convention de chemin imposée = "<profile_uuid>/<resource_id>/<random_filename>"
DROP POLICY IF EXISTS klipora_storage_read_own_or_admin ON storage.objects;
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

DROP POLICY IF EXISTS klipora_storage_insert_own ON storage.objects;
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

DROP POLICY IF EXISTS klipora_storage_delete_own_or_admin ON storage.objects;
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
-- Les buckets `klipora-project-archives` et `klipora-builds` n'ont aucune
-- policy directe pour `anon` ni `authenticated` : accès EXCLUSIVEMENT via
-- le backend Express authentifié (service_role côté serveur uniquement).
