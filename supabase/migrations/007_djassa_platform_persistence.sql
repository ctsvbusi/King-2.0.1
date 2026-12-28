-- =============================================================================
-- DJASSA — Migration 007 : Persistance durable du moteur (Vercel Serverless)
-- =============================================================================
-- Cette migration ajoute les tables techniques nécessaires au fonctionnement
-- durable des uploads segmentés (jusqu'à 65 Mo), des builds, de la file
-- d'attente et des projets partagés sur Vercel Serverless.
--
-- SÉCURITÉ :
-- - RLS activé sur chaque table, sans aucune policy anon/authenticated.
-- - Accès EXCLUSIVEMENT via le backend serveur (SUPABASE_SERVICE_ROLE_KEY).
-- - Idempotente : ne modifie ni auth.users, ni public.profiles, ni les données
--   existantes.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.djassa_upload_sessions (
  upload_id text PRIMARY KEY,
  user_id text NOT NULL,
  file_name text NOT NULL,
  project_id text NOT NULL,
  project_title text NOT NULL,
  allow_static boolean NOT NULL DEFAULT false,
  total_size bigint NOT NULL CHECK (total_size > 0),
  total_chunks integer NOT NULL CHECK (total_chunks > 0 AND total_chunks <= 64),
  received_chunks jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_djassa_upload_sessions_expires_at
  ON public.djassa_upload_sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.djassa_builds (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  build_status text NOT NULL,
  publish_status text NOT NULL DEFAULT 'unpublished',
  record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_djassa_builds_project_created
  ON public.djassa_builds (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.djassa_build_jobs (
  build_id text PRIMARY KEY,
  project_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  status text NOT NULL,
  archive_storage_key text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  job jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_djassa_build_jobs_status
  ON public.djassa_build_jobs (status, created_at ASC);

CREATE TABLE IF NOT EXISTS public.djassa_projects (
  id text PRIMARY KEY,
  build_id text,
  is_published boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_djassa_projects_published_updated
  ON public.djassa_projects (is_published, updated_at DESC);

-- Verrouillage strict RLS : aucun accès direct depuis le navigateur (anon/authenticated)
ALTER TABLE public.djassa_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.djassa_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.djassa_build_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.djassa_projects ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.djassa_upload_sessions FROM anon, authenticated;
REVOKE ALL ON TABLE public.djassa_builds FROM anon, authenticated;
REVOKE ALL ON TABLE public.djassa_build_jobs FROM anon, authenticated;
REVOKE ALL ON TABLE public.djassa_projects FROM anon, authenticated;

-- Assouplir les MIME types autorisés sur les buckets strictement PRIVÉS
-- (klipora-project-archives reçoit aussi les segments binaires application/octet-stream ;
--  klipora-builds héberge tous les assets web compilés : wasm, woff2, glb, js, map, etc.).
-- La validation de sécurité réelle (magic bytes ZIP, confinement, rôle) est faite côté serveur.
UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 68157440,
  allowed_mime_types = ARRAY['application/zip', 'application/x-zip-compressed', 'application/octet-stream']
WHERE id = 'klipora-project-archives';

UPDATE storage.buckets
SET
  public = false,
  file_size_limit = 68157440,
  allowed_mime_types = NULL
WHERE id = 'klipora-builds';
