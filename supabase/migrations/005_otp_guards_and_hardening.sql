-- =============================================================================
-- KING 2.0 — Migration 005 : Compteurs OTP persistants & durcissement anti-bot
-- =============================================================================
-- Objectif : permettre le suivi persistant et multi-instances des limites OTP
-- (délai 60s, 3 envois / 15 min par e-mail, 5 envois / 15 min par IP,
-- expiration 5 min, usage unique et blocage après 5 tentatives incorrectes).
--
-- SÉCURITÉ :
-- - Aucun code OTP ni mot de passe en clair n'est stocké dans cette table.
-- - Les clés `bucket_key` doivent contenir uniquement des empreintes SHA-256.
-- - RLS activée sans aucune politique publique : accès exclusif au serveur
--   via `service_role`.
-- =============================================================================

create table if not exists public.otp_rate_limits (
  bucket_key text primary key,
  scope text not null check (scope in ('email_send', 'ip_send', 'email_verify', 'ip_verify')),
  purpose text not null check (purpose in ('signup', 'recovery')),
  window_start timestamptz not null default now(),
  count integer not null default 0 check (count >= 0),
  last_sent_at timestamptz,
  active_expires_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  consumed boolean not null default false,
  updated_at timestamptz not null default now()
);

create index if not exists idx_otp_rate_limits_updated_at
  on public.otp_rate_limits (updated_at);

alter table public.otp_rate_limits enable row level security;

-- Aucune policy SELECT/INSERT/UPDATE/DELETE pour `anon` ni `authenticated`.
-- Seule la clé serveur `SUPABASE_SERVICE_ROLE_KEY` peut lire/écrire cette table.
revoke all on public.otp_rate_limits from anon, authenticated;
grant all on public.otp_rate_limits to service_role;

-- Nettoyage périodique des enregistrements expirés (> 24 h)
create or replace function public.cleanup_expired_otp_rate_limits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  delete from public.otp_rate_limits
  where updated_at < now() - interval '24 hours';
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke execute on function public.cleanup_expired_otp_rate_limits() from public, anon, authenticated;
grant execute on function public.cleanup_expired_otp_rate_limits() to service_role;
