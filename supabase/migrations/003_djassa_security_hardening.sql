-- =============================================================================
-- DJASSA — Migration 003 : Persistance serveur sécurité, sessions et rate limit
-- Compatible Supabase PostgreSQL (forfait gratuit).
-- Toutes les tables sont protégées par RLS (refus par défaut : service_role seul).
-- =============================================================================

-- 1. Sessions serveur hachées (jamais de jeton brut stocké en base)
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
END $$;

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_ref
  ON public.user_sessions (user_ref);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
  ON public.user_sessions (expires_at);

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_sessions FROM anon, authenticated;
GRANT ALL ON public.user_sessions TO service_role;
-- Refus par défaut : aucune politique anon/authenticated (accès strictement via backend service_role).

-- 2. Entités bloquées / suspendues (comptes, sessions, IP temporaires)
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

ALTER TABLE public.blocked_entities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.blocked_entities FROM anon, authenticated;
GRANT ALL ON public.blocked_entities TO service_role;
-- Refus par défaut : aucune politique anon/authenticated (accès strictement via backend service_role).

-- 3. Compteurs partagés de limitation de débit (multi-instances)
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_updated_at
  ON public.rate_limit_buckets (updated_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_buckets FROM anon, authenticated;
GRANT ALL ON public.rate_limit_buckets TO service_role;
-- Refus par défaut : aucune politique anon/authenticated (accès strictement via RPC backend service_role).

-- 4. Fonction atomique de limitation de débit (exécutée uniquement par service_role)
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
