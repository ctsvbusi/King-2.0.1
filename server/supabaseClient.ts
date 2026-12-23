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
  const isProd = process.env.NODE_ENV === 'production';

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

export function getSupabaseStatus(): SupabaseStatus {
  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  const urlCheck = validateSupabaseUrl(url);
  return {
    configured: Boolean(urlCheck.ok && serviceRoleKey.length > 20),
    hasUrl: urlCheck.ok,
    urlValidReason: urlCheck.ok ? undefined : urlCheck.reason,
    hasServiceRoleKey: serviceRoleKey.length > 20,
    hasAnonKey: anonKey.length > 20,
    storageBucketConfigured: Boolean((process.env.SUPABASE_STORAGE_BUCKET || '').trim()),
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
  const check = validateSupabaseUrl(process.env.SUPABASE_URL || '');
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
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 3500);
  try {
    const res = await fetch(`${baseUrl}${safePath}`, {
      method: init.method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    if (res.ok && init.prefer?.includes('return=representation')) {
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

export async function upsertProfileInSupabase(profile: {
  supabase_uid?: string | null;
  firebase_uid?: string | null;
  email: string;
  display_name: string;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  email_verified?: boolean;
  auth_provider?: 'local' | 'supabase' | 'legacy_firebase';
}): Promise<boolean> {
  const conflictTarget = profile.supabase_uid ? 'supabase_uid' : 'email';
  const res = await supabaseRequest(`/rest/v1/profiles?on_conflict=${conflictTarget}`, {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: profile,
  });
  return res.ok;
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
  const res = await supabaseRequest('/rest/v1/user_sessions?on_conflict=session_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: session,
  });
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

