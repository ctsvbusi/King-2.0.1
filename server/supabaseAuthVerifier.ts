import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getUserRevokedBeforeEpoch } from './securityStore.ts';
import { validateSupabaseUrl } from './supabaseClient.ts';

/**
 * Official server-side Supabase Auth token verifier using `@supabase/supabase-js`.
 *
 * SECURITY MODEL:
 * - Never trusts decoded JWT claims without server-side verification.
 * - Calls `supabase.auth.getUser(accessToken)` against the configured Supabase project
 *   so expired, revoked, malformed, or forged tokens (including legacy Firebase tokens)
 *   are rejected strictly.
 * - Enforces email verification (`email_confirmed_at`) and local server revocation watermarks.
 * - Uses SUPABASE_ANON_KEY (or fallback SUPABASE_SERVICE_ROLE_KEY strictly on the server)
 *   with `persistSession: false` and `autoRefreshToken: false`.
 */

export interface VerifiedSupabasePayload {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
  signInProvider?: string;
  issuedAt?: number;
  lastSignInAt?: number;
}

let cachedVerifyClient: { key: string; client: SupabaseClient } | null = null;
let cachedAdminClient: { key: string; client: SupabaseClient } | null = null;

export function getConfiguredSupabaseUrl(): string | null {
  const raw = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const check = validateSupabaseUrl(raw);
  return check.ok && check.normalized ? check.normalized : null;
}

function getVerifyApiKey(): string | null {
  const anon = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  if (anon.length > 20) return anon;
  const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (serviceRole.length > 20) return serviceRole;
  return null;
}

function getServiceRoleKey(): string | null {
  const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return serviceRole.length > 20 ? serviceRole : null;
}

export function isSupabaseAuthVerifierConfigured(): boolean {
  return Boolean(getConfiguredSupabaseUrl() && getVerifyApiKey());
}

export function getSupabaseAuthClientStatus(): {
  configured: boolean;
  hasUrl: boolean;
  hasPublicKey: boolean;
  hasServiceRoleKey: boolean;
} {
  const url = getConfiguredSupabaseUrl();
  const pubKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const srvKey = getServiceRoleKey();
  return {
    configured: Boolean(url && (pubKey.length > 20 || srvKey)),
    hasUrl: Boolean(url),
    hasPublicKey: pubKey.length > 20,
    hasServiceRoleKey: Boolean(srvKey),
  };
}

function getVerificationClient(): SupabaseClient | null {
  const url = getConfiguredSupabaseUrl();
  const apiKey = getVerifyApiKey();
  if (!url || !apiKey) return null;
  const cacheKey = `${url}:${apiKey.slice(0, 12)}:${apiKey.length}`;
  if (cachedVerifyClient && cachedVerifyClient.key === cacheKey) {
    return cachedVerifyClient.client;
  }
  const client = createClient(url, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedVerifyClient = { key: cacheKey, client };
  return client;
}

function getAdminClient(): SupabaseClient | null {
  const url = getConfiguredSupabaseUrl();
  const serviceKey = getServiceRoleKey();
  if (!url || !serviceKey) return null;
  const cacheKey = `${url}:${serviceKey.slice(0, 12)}:${serviceKey.length}`;
  if (cachedAdminClient && cachedAdminClient.key === cacheKey) {
    return cachedAdminClient.client;
  }
  const client = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedAdminClient = { key: cacheKey, client };
  return client;
}

export async function verifySupabaseAccessToken(
  token: string,
): Promise<{ ok: true; payload: VerifiedSupabasePayload } | { ok: false; reason: string }> {
  const client = getVerificationClient();
  if (!client) {
    return { ok: false, reason: 'SUPABASE_AUTH_NOT_CONFIGURED' };
  }
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'TOKEN_MISSING' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || token.length < 40 || token.length > 4096) {
    return { ok: false, reason: 'TOKEN_MALFORMED' };
  }

  try {
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, reason: error?.message ? 'TOKEN_INVALID_OR_EXPIRED' : 'TOKEN_USER_NOT_FOUND' };
    }

    const user = data.user;
    if (!user.id || user.id.length > 128) {
      return { ok: false, reason: 'TOKEN_SUBJECT_INVALID' };
    }

    // Check server-side global revocation watermark against last_sign_in_at if available
    const revokedBefore = getUserRevokedBeforeEpoch(user.id);
    const lastSignInEpoch = user.last_sign_in_at
      ? Math.floor(new Date(user.last_sign_in_at).getTime() / 1000)
      : undefined;
    if (revokedBefore > 0 && typeof lastSignInEpoch === 'number' && lastSignInEpoch < revokedBefore) {
      return { ok: false, reason: 'TOKEN_REVOKED' };
    }

    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;

    const nameCandidate =
      typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
          ? meta.name.trim()
          : undefined;
    const pictureCandidate =
      typeof meta.avatar_url === 'string' && meta.avatar_url.startsWith('https://')
        ? meta.avatar_url
        : typeof meta.picture === 'string' && meta.picture.startsWith('https://')
          ? meta.picture
          : undefined;
    const provider =
      typeof appMeta.provider === 'string' ? appMeta.provider : undefined;

    return {
      ok: true,
      payload: {
        uid: user.id,
        email: typeof user.email === 'string' ? user.email.trim().toLowerCase() : undefined,
        emailVerified: Boolean(user.email_confirmed_at),
        name: nameCandidate,
        picture: pictureCandidate,
        signInProvider: provider,
        lastSignInAt: lastSignInEpoch,
      },
    };
  } catch {
    return { ok: false, reason: 'SUPABASE_AUTH_UNAVAILABLE' };
  }
}

/**
 * Best-effort global sign-out via Supabase Admin API when a server session is revoked globally.
 * Requires SUPABASE_SERVICE_ROLE_KEY strictly on the server.
 */
export async function revokeSupabaseSessionsGlobal(accessToken: string): Promise<boolean> {
  const admin = getAdminClient();
  if (!admin || !accessToken) return false;
  try {
    const { error } = await admin.auth.admin.signOut(accessToken, 'global');
    return !error;
  } catch {
    return false;
  }
}

/**
 * Verifies a 6-digit email OTP code strictly against official Supabase Auth.
 * NEVER logs or returns the OTP code itself. Strictly binds `type` ('signup' vs 'recovery').
 */
export async function verifySupabaseEmailOtp(input: {
  email: string;
  code: string;
  purpose: 'signup' | 'recovery';
}): Promise<
  | {
      ok: true;
      accessToken: string;
      refreshToken?: string;
      uid: string;
      email: string;
      emailVerified: boolean;
    }
  | {
      ok: false;
      code: 'OTP_INVALID' | 'OTP_EXPIRED' | 'RATE_LIMITED' | 'SUPABASE_UNAVAILABLE';
      error: string;
    }
> {
  const client = getVerificationClient();
  if (!client) {
    return {
      ok: false,
      code: 'SUPABASE_UNAVAILABLE',
      error: 'Le service de vérification par e-mail n’est pas encore configuré sur ce serveur.',
    };
  }
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanCode = input.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      ok: false,
      code: 'OTP_INVALID',
      error: 'Code incorrect. Vérifiez votre saisie.',
    };
  }

  try {
    const { data, error } = await client.auth.verifyOtp({
      email: cleanEmail,
      token: cleanCode,
      type: input.purpose,
    });
    if (error || !data.user) {
      const msg = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
      if (msg.includes('expired') || msg.includes('otp_expired')) {
        return {
          ok: false,
          code: 'OTP_EXPIRED',
          error: 'Ce code a expiré. Demandez-en un nouveau.',
        };
      }
      if (msg.includes('rate limit') || msg.includes('too many')) {
        return {
          ok: false,
          code: 'RATE_LIMITED',
          error: 'Trop de tentatives. Veuillez recommencer.',
        };
      }
      return {
        ok: false,
        code: 'OTP_INVALID',
        error: 'Code incorrect. Vérifiez votre saisie.',
      };
    }

    if (!data.session?.access_token) {
      return {
        ok: false,
        code: 'OTP_INVALID',
        error: 'Code incorrect ou session de vérification invalide.',
      };
    }

    return {
      ok: true,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      uid: data.user.id,
      email: (data.user.email || cleanEmail).trim().toLowerCase(),
      emailVerified: Boolean(data.user.email_confirmed_at),
    };
  } catch {
    return {
      ok: false,
      code: 'SUPABASE_UNAVAILABLE',
      error: 'Erreur temporaire de vérification. Veuillez réessayer.',
    };
  }
}

