/**
 * Strictly server-side Supabase PostgreSQL REST bridge (DJASSA / plateforme active).
 *
 * SECURITY MODEL:
 * - SUPABASE_SERVICE_ROLE_KEY stays strictly in process.env on the server.
 *   It must NEVER be exposed to React, Vite, GitHub, or any client response.
 * - Because service_role bypasses RLS, callers MUST verify Supabase Auth token /
 *   server session identity, role, and resource ownership BEFORE calling any helper here.
 * - SUPABASE_URL is validated strictly (HTTPS required in production, blocks loopback
 *   in prod and link-local/private metadata IPs) to prevent SSRF via misconfiguration.
 */

export interface SupabaseStatus {
  configured: boolean;
  hasUrl: boolean;
  urlValidReason?: string;
  hasServiceRoleKey: boolean;
  hasAnonKey: boolean;
  storageBucketConfigured: boolean;
  archivesBucketEnvConfigured?: boolean;
  buildsBucketEnvConfigured?: boolean;
  supabaseProjectHost?: string;
}

const BLOCKED_HOST_PATTERNS = [
  /^169\.254\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\.0\.0\.0$/,
  /^metadata\.google\.internal$/i,
  /^::1$/,
  /^\[::1\]$/,
];

export function validateSupabaseUrl(rawUrl: string): { ok: boolean; normalized?: string; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, reason: 'missing' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocalLoopback = host === '127.0.0.1' || host === 'localhost';
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';

  if (BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, reason: 'blocked_private_or_metadata_host' };
  }

  if (isLocalLoopback) {
    if (isProd) return { ok: false, reason: 'loopback_forbidden_in_production' };
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'invalid_protocol' };
    }
    return { ok: true, normalized: parsed.origin };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'https_required' };
  }

  // Allow official Supabase Cloud hosts (*.supabase.co) or explicitly allowlisted self-hosted HTTPS origins
  const allowCustom = process.env.SUPABASE_ALLOW_CUSTOM_HOST === 'true';
  if (!/^[a-z0-9-]+\.supabase\.co$/i.test(host) && !allowCustom) {
    return { ok: false, reason: 'untrusted_host' };
  }

  return { ok: true, normalized: parsed.origin };
}

function getRawSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabaseStatus(): SupabaseStatus {
  const url = getRawSupabaseUrl();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const urlCheck = validateSupabaseUrl(url);
  const archivesEnv = (process.env.SUPABASE_ARCHIVES_BUCKET || '').trim();
  const buildsEnv = (process.env.SUPABASE_BUILDS_BUCKET || '').trim();
  let supabaseProjectHost: string | undefined;
  if (urlCheck.ok && urlCheck.normalized) {
    try {
      supabaseProjectHost = new URL(urlCheck.normalized).host;
    } catch {
      supabaseProjectHost = undefined;
    }
  }
  return {
    configured: Boolean(urlCheck.ok && serviceRoleKey.length > 20),
    hasUrl: urlCheck.ok,
    urlValidReason: urlCheck.ok ? undefined : urlCheck.reason,
    hasServiceRoleKey: serviceRoleKey.length > 20,
    hasAnonKey: anonKey.length > 20,
    // Strictly check the dedicated archive/build bucket env vars (never SUPABASE_STORAGE_BUCKET)
    storageBucketConfigured: Boolean(archivesEnv && buildsEnv),
    archivesBucketEnvConfigured: Boolean(archivesEnv),
    buildsBucketEnvConfigured: Boolean(buildsEnv),
    supabaseProjectHost,
  };
}

function getHeaders(prefer = 'return=minimal'): Record<string, string> | null {
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!serviceRoleKey) return null;
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    Prefer: prefer,
  };
}

function getValidatedBaseUrl(): string | null {
  const check = validateSupabaseUrl(getRawSupabaseUrl());
  return check.ok && check.normalized ? check.normalized : null;
}

async function supabaseRequest(
  pathAndQuery: string,
  init: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    prefer?: string;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean; status: number; json?: unknown }> {
  const status = getSupabaseStatus();
  const baseUrl = getValidatedBaseUrl();
  const headers = getHeaders(init.prefer);
  if (!status.configured || !baseUrl || !headers) {
    return { ok: false, status: 0 };
  }
  const safePath = pathAndQuery.startsWith('/rest/v1/') ? pathAndQuery : null;
  if (!safePath) return { ok: false, status: 0 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 4500);
  try {
    const res = await fetch(`${baseUrl}${safePath}`, {
      method: init.method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    if (
      res.ok &&
      (init.method === 'GET' || init.prefer?.includes('return=representation'))
    ) {
      const json = await res.json().catch(() => undefined);
      return { ok: true, status: res.status, json };
    }
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export interface SupabaseProfileRow {
  supabase_uid?: string | null;
  email: string;
  display_name: string;
  handle?: string | null;
  phone?: string | null;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  email_verified?: boolean;
  suspension_reason?: string | null;
  auth_provider?: 'local' | 'supabase';
  created_at?: string;
  updated_at?: string;
  last_active_at?: string;
}

export interface SupabaseSessionRow {
  session_id: string;
  user_ref: string;
  role: 'client' | 'admin';
  token_hash: string;
  auth_provider: 'local' | 'supabase';
  ip_masked?: string | null;
  user_agent_summary?: string | null;
  created_at?: string;
  expires_at: string;
  revoked_at?: string | null;
}

export async function logSecurityEventToSupabase(event: {
  event_type: string;
  user_id?: string | null;
  ip_masked?: string;
  endpoint?: string;
  risk_score: number;
  risk_level: string;
  decision: string;
  reason: string;
}): Promise<boolean> {
  const res = await supabaseRequest('/rest/v1/security_events', {
    method: 'POST',
    body: event,
  });
  return res.ok;
}

export async function fetchProfileFromSupabaseResult(query: {
  supabaseUid?: string;
  email?: string;
}): Promise<{ ok: true; profile: SupabaseProfileRow | null } | { ok: false; transient: true }> {
  if (!getSupabaseStatus().configured) return { ok: false, transient: true };
  const select =
    'supabase_uid,email,display_name,handle,phone,role,status,email_verified,suspension_reason,auth_provider,created_at,updated_at,last_active_at';
  let filter = '';
  if (query.supabaseUid && query.supabaseUid.trim()) {
    filter = `supabase_uid=eq.${encodeURIComponent(query.supabaseUid.trim())}`;
  } else if (query.email && query.email.trim()) {
    filter = `email=eq.${encodeURIComponent(query.email.trim().toLowerCase())}`;
  } else {
    return { ok: true, profile: null };
  }
  const res = await supabaseRequest(
    `/rest/v1/profiles?select=${select}&${filter}&limit=1`,
    { method: 'GET' },
  );
  if (!res.ok) return { ok: false, transient: true };
  if (!Array.isArray(res.json) || res.json.length === 0) return { ok: true, profile: null };
  const row = res.json[0] as SupabaseProfileRow;
  if (!row?.email) return { ok: true, profile: null };
  return {
    ok: true,
    profile: {
      ...row,
      email: row.email.trim().toLowerCase(),
      role: row.role === 'admin' ? 'admin' : 'client',
      status:
        row.status === 'suspended' || row.status === 'banned' ? row.status : 'active',
    },
  };
}

export async function fetchProfileFromSupabase(query: {
  supabaseUid?: string;
  email?: string;
}): Promise<SupabaseProfileRow | null> {
  const res = await fetchProfileFromSupabaseResult(query);
  return res.ok ? res.profile : null;
}

export async function upsertProfileInSupabaseResult(profile: {
  supabase_uid?: string | null;
  email: string;
  display_name: string;
  handle?: string | null;
  phone?: string | null;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  email_verified?: boolean;
  auth_provider?: 'local' | 'supabase';
}, options?: { preserveExistingRole?: boolean }): Promise<{ ok: boolean; status: number }> {
  // Always conflict on `email` (full UNIQUE constraint); idx_profiles_supabase_uid_unique is partial
  // and PostgREST/PostgreSQL rejects ON CONFLICT targeting partial unique indexes.
  const payload: Record<string, unknown> = {
    ...profile,
    email: profile.email.trim().toLowerCase(),
  };
  if (payload.handle === undefined) delete payload.handle;
  if (payload.phone === undefined) delete payload.phone;
  if (options?.preserveExistingRole) {
    // On transient profile-read failure, omit role/status so an existing admin row is never downgraded
    delete payload.role;
    delete payload.status;
  }
  const res = await supabaseRequest('/rest/v1/profiles?on_conflict=email', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: payload,
  });
  if (!res.ok) {
    console.warn(`[supabase] upsertProfile failed (status=${res.status})`);
  }
  return { ok: res.ok, status: res.status };
}

export async function upsertProfileInSupabase(profile: {
  supabase_uid?: string | null;
  email: string;
  display_name: string;
  handle?: string | null;
  phone?: string | null;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  email_verified?: boolean;
  auth_provider?: 'local' | 'supabase';
}, options?: { preserveExistingRole?: boolean }): Promise<boolean> {
  const res = await upsertProfileInSupabaseResult(profile, options);
  return res.ok;
}

export async function upsertSessionInSupabaseResult(session: {
  session_id: string;
  user_ref: string;
  role: 'client' | 'admin';
  token_hash: string;
  auth_provider: 'local' | 'supabase';
  ip_masked: string;
  user_agent_summary: string;
  expires_at: string;
  revoked_at?: string | null;
}): Promise<{ ok: boolean; status: number }> {
  const res = await supabaseRequest('/rest/v1/user_sessions?on_conflict=session_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: session,
  });
  if (!res.ok) {
    console.warn(`[supabase] upsertSession failed (status=${res.status})`);
  }
  return { ok: res.ok, status: res.status };
}

export async function upsertSessionInSupabase(session: {
  session_id: string;
  user_ref: string;
  role: 'client' | 'admin';
  token_hash: string;
  auth_provider: 'local' | 'supabase';
  ip_masked: string;
  user_agent_summary: string;
  expires_at: string;
  revoked_at?: string | null;
}): Promise<boolean> {
  const res = await upsertSessionInSupabaseResult(session);
  return res.ok;
}

export async function lookupSessionInSupabase(
  tokenHash: string,
): Promise<SupabaseSessionRow | null> {
  if (!getSupabaseStatus().configured || !/^[a-f0-9]{64}$/i.test(tokenHash)) return null;
  const select =
    'session_id,user_ref,role,token_hash,auth_provider,ip_masked,user_agent_summary,created_at,expires_at,revoked_at';
  const res = await supabaseRequest(
    `/rest/v1/user_sessions?select=${select}&token_hash=eq.${encodeURIComponent(tokenHash)}&limit=1`,
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as SupabaseSessionRow;
  if (!row?.session_id || !row?.user_ref || row.revoked_at) return null;
  if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return {
    ...row,
    role: row.role === 'admin' ? 'admin' : 'client',
    auth_provider: row.auth_provider === 'supabase' ? 'supabase' : 'local',
  };
}

export async function revokeSessionInSupabase(tokenHash: string): Promise<boolean> {
  if (!getSupabaseStatus().configured || !/^[a-f0-9]{64}$/i.test(tokenHash)) return false;
  const res = await supabaseRequest(
    `/rest/v1/user_sessions?token_hash=eq.${encodeURIComponent(tokenHash)}`,
    {
      method: 'PATCH',
      body: { revoked_at: new Date().toISOString() },
    },
  );
  return res.ok;
}

export async function revokeSessionByIdInSupabase(sessionId: string): Promise<boolean> {
  if (!getSupabaseStatus().configured || !sessionId.trim()) return false;
  const res = await supabaseRequest(
    `/rest/v1/user_sessions?session_id=eq.${encodeURIComponent(sessionId.trim())}`,
    {
      method: 'PATCH',
      body: { revoked_at: new Date().toISOString() },
    },
  );
  return res.ok;
}

export async function revokeAllUserSessionsInSupabase(userRef: string): Promise<boolean> {
  if (!getSupabaseStatus().configured || !userRef.trim()) return false;
  const res = await supabaseRequest(
    `/rest/v1/user_sessions?user_ref=eq.${encodeURIComponent(userRef.trim())}&revoked_at=is.null`,
    {
      method: 'PATCH',
      body: { revoked_at: new Date().toISOString() },
    },
  );
  return res.ok;
}

export async function upsertBlockInSupabase(block: {
  block_id: string;
  entity_type: 'user' | 'session' | 'ip_temp';
  target: string;
  reason: string;
  status: 'active' | 'lifted' | 'expired';
  permanent: boolean;
  expires_at?: string | null;
  created_by: string;
}): Promise<boolean> {
  const res = await supabaseRequest('/rest/v1/blocked_entities?on_conflict=block_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: block,
  });
  return res.ok;
}

export async function liftBlockInSupabase(blockId: string): Promise<boolean> {
  if (!getSupabaseStatus().configured || !blockId.trim()) return false;
  const res = await supabaseRequest(
    `/rest/v1/blocked_entities?block_id=eq.${encodeURIComponent(blockId.trim())}`,
    {
      method: 'PATCH',
      body: { status: 'lifted' },
    },
  );
  return res.ok;
}

export async function isEntityBlockedInSupabase(
  entityType: 'user' | 'session' | 'ip_temp',
  targets: string[],
): Promise<boolean> {
  if (!getSupabaseStatus().configured) return false;
  const cleanTargets = Array.from(new Set(targets.map((t) => t.trim()).filter(Boolean)));
  if (cleanTargets.length === 0) return false;
  for (const target of cleanTargets) {
    const res = await supabaseRequest(
      `/rest/v1/blocked_entities?select=block_id,permanent,expires_at,status&entity_type=eq.${encodeURIComponent(entityType)}&target=eq.${encodeURIComponent(target)}&status=eq.active&limit=5`,
      { method: 'GET', timeoutMs: 2500 },
    );
    if (!res.ok || !Array.isArray(res.json)) continue;
    const now = Date.now();
    for (const row of res.json as Array<{ permanent?: boolean; expires_at?: string | null }>) {
      if (row.permanent) return true;
      if (!row.expires_at || new Date(row.expires_at).getTime() > now) return true;
    }
  }
  return false;
}

export async function checkSharedRateLimitInSupabase(input: {
  bucketKey: string;
  windowSeconds: number;
  maxRequests: number;
}): Promise<{ allowed: boolean; count: number } | null> {
  if (!getSupabaseStatus().configured) return null;
  const res = await supabaseRequest('/rest/v1/rpc/djassa_check_rate_limit', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      p_bucket_key: input.bucketKey,
      p_window_seconds: input.windowSeconds,
      p_max_requests: input.maxRequests,
    },
    timeoutMs: 2000,
  });
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { allowed?: unknown; hit_count?: unknown };
  if (typeof row.allowed !== 'boolean') return null;
  return { allowed: row.allowed, count: Number(row.hit_count ?? 0) };
}

