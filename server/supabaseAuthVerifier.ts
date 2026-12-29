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

export type SupabaseAppRole = 'admin' | 'client';

/**
 * Extracts authoritative role exclusively from `app_metadata.role`
 * (never from client-editable `user_metadata`).
 */
export function extractSupabaseAppRole(
  appMeta: Record<string, unknown> | null | undefined,
): SupabaseAppRole | undefined {
  if (!appMeta || typeof appMeta !== 'object') return undefined;
  const raw = typeof appMeta.role === 'string' ? appMeta.role.trim().toLowerCase() : '';
  if (raw === 'admin') return 'admin';
  if (raw === 'client') return 'client';
  return undefined;
}

function isSupabaseUserBanned(user: { banned_until?: string | null }): boolean {
  if (!user.banned_until) return false;
  const until = new Date(user.banned_until).getTime();
  return Number.isFinite(until) && until > Date.now();
}

export interface VerifiedSupabasePayload {
  uid: string;
  email?: string;
  emailVerified: boolean;
  appRole?: SupabaseAppRole;
  banned?: boolean;
  name?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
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
    const firstNameCandidate =
      typeof meta.first_name === 'string' && meta.first_name.trim()
        ? meta.first_name.trim().slice(0, 50)
        : undefined;
    const lastNameCandidate =
      typeof meta.last_name === 'string' && meta.last_name.trim()
        ? meta.last_name.trim().slice(0, 50)
        : undefined;
    const phoneCandidate =
      typeof meta.phone === 'string' && meta.phone.trim()
        ? meta.phone.trim().slice(0, 24)
        : typeof user.phone === 'string' && user.phone.trim()
          ? user.phone.trim().slice(0, 24)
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
        appRole: extractSupabaseAppRole(appMeta),
        banned: isSupabaseUserBanned(user),
        name: nameCandidate,
        firstName: firstNameCandidate,
        lastName: lastNameCandidate,
        phone: phoneCandidate,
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
 * Creates a confirmed Supabase Auth user via the server-only Admin API so registration
 * signs the user in immediately without email OTP verification.
 * Strictly refuses duplicate emails without modifying any existing account.
 */
export async function createSupabaseConfirmedUser(input: {
  email: string;
  password: string;
  name: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
}): Promise<
  | { ok: true; uid: string; email: string }
  | { ok: false; code: 'EMAIL_EXISTS' | 'WEAK_PASSWORD' | 'INVALID_EMAIL' | 'NOT_CONFIGURED' | 'SUPABASE_ERROR'; error: string }
> {
  const admin = getAdminClient();
  if (!admin) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      error: 'Administration Supabase non configurée sur le serveur.',
    };
  }
  const cleanEmail = input.email.trim().toLowerCase();
  const metadata: Record<string, string> = {
    full_name: input.name.trim().slice(0, 80),
  };
  if (input.firstName?.trim()) metadata.first_name = input.firstName.trim().slice(0, 50);
  if (input.lastName?.trim()) metadata.last_name = input.lastName.trim().slice(0, 50);
  if (input.phone?.trim()) metadata.phone = input.phone.trim().slice(0, 24);

  try {
    const { data, error } = await admin.auth.admin.createUser({
      email: cleanEmail,
      password: input.password,
      email_confirm: true,
      user_metadata: metadata,
    });
    if (error || !data?.user?.id) {
      const msg = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
      if (
        error?.status === 422 ||
        msg.includes('already been registered') ||
        msg.includes('already registered') ||
        msg.includes('already exists') ||
        msg.includes('email_exists') ||
        msg.includes('duplicate')
      ) {
        return {
          ok: false,
          code: 'EMAIL_EXISTS',
          error: 'Un compte existe déjà avec cette adresse e-mail. Veuillez vous connecter.',
        };
      }
      if (msg.includes('password')) {
        return {
          ok: false,
          code: 'WEAK_PASSWORD',
          error: 'Le mot de passe ne respecte pas les exigences de sécurité (8 caractères minimum).',
        };
      }
      if (msg.includes('email')) {
        return {
          ok: false,
          code: 'INVALID_EMAIL',
          error: 'Adresse e-mail invalide.',
        };
      }
      console.warn(
        `[supabase-auth] createUser failed (status=${error?.status ?? 'unknown'}, code=${error?.code ?? 'none'})`,
      );
      return {
        ok: false,
        code: 'SUPABASE_ERROR',
        error: 'Impossible de créer le compte pour le moment. Veuillez réessayer.',
      };
    }
    return {
      ok: true,
      uid: data.user.id,
      email: (data.user.email || cleanEmail).trim().toLowerCase(),
    };
  } catch (err) {
    console.warn(`[supabase-auth] createUser exception (${err instanceof Error ? err.name : 'unknown'})`);
    return {
      ok: false,
      code: 'SUPABASE_ERROR',
      error: 'Service d’inscription temporairement indisponible. Veuillez réessayer.',
    };
  }
}

/**
 * Re-verifies a Supabase user's current password strictly server-side using a non-persisting client.
 */
export async function verifySupabaseUserPassword(
  email: string,
  password: string,
): Promise<boolean> {
  const res = await verifySupabaseUserPasswordWithUser(email, password);
  return res.ok;
}

/**
 * Verifies email + password against Supabase Auth strictly server-side (non-persisting)
 * and returns the verified identity payload so POST /api/auth/login works cleanly even on
 * stateless serverless cold starts (Vercel).
 */
export async function verifySupabaseUserPasswordWithUser(
  email: string,
  password: string,
): Promise<
  | {
      ok: true;
      payload: VerifiedSupabasePayload;
      session?: { accessToken: string; refreshToken: string; expiresAt?: number };
    }
  | {
      ok: false;
      code:
        | 'NOT_CONFIGURED'
        | 'EMAIL_NOT_VERIFIED'
        | 'ACCOUNT_BANNED'
        | 'INVALID_CREDENTIALS'
        | 'RATE_LIMITED'
        | 'UNAVAILABLE';
    }
> {
  const url = getConfiguredSupabaseUrl();
  const apiKey = getVerifyApiKey();
  if (!url || !apiKey) return { ok: false, code: 'NOT_CONFIGURED' };
  if (!email || !password) return { ok: false, code: 'INVALID_CREDENTIALS' };
  try {
    const tempClient = createClient(url, apiKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await tempClient.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error || !data?.user?.id) {
      const msg = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
      if (msg.includes('email not confirmed')) {
        return { ok: false, code: 'EMAIL_NOT_VERIFIED' };
      }
      if (msg.includes('banned') || msg.includes('user_banned')) {
        return { ok: false, code: 'ACCOUNT_BANNED' };
      }
      if (msg.includes('rate limit') || msg.includes('too many') || error?.status === 429) {
        return { ok: false, code: 'RATE_LIMITED' };
      }
      if (
        (typeof error?.status === 'number' && error.status >= 500) ||
        msg.includes('invalid api key') ||
        msg.includes('fetch failed') ||
        msg.includes('network')
      ) {
        console.warn(
          `[supabase-auth] signInWithPassword unavailable (status=${error?.status ?? 'unknown'}, code=${error?.code ?? 'none'})`,
        );
        return { ok: false, code: 'UNAVAILABLE' };
      }
      return { ok: false, code: 'INVALID_CREDENTIALS' };
    }
    const user = data.user;
    if (isSupabaseUserBanned(user)) {
      return { ok: false, code: 'ACCOUNT_BANNED' };
    }
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
    const nameCandidate =
      typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
          ? meta.name.trim()
          : undefined;
    return {
      ok: true,
      payload: {
        uid: user.id,
        email: typeof user.email === 'string' ? user.email.trim().toLowerCase() : email.trim().toLowerCase(),
        emailVerified: Boolean(user.email_confirmed_at),
        appRole: extractSupabaseAppRole(appMeta),
        banned: false,
        name: nameCandidate,
        firstName:
          typeof meta.first_name === 'string' && meta.first_name.trim()
            ? meta.first_name.trim().slice(0, 50)
            : undefined,
        lastName:
          typeof meta.last_name === 'string' && meta.last_name.trim()
            ? meta.last_name.trim().slice(0, 50)
            : undefined,
        phone:
          typeof meta.phone === 'string' && meta.phone.trim()
            ? meta.phone.trim().slice(0, 24)
            : typeof user.phone === 'string' && user.phone.trim()
              ? user.phone.trim().slice(0, 24)
              : undefined,
        picture:
          typeof meta.avatar_url === 'string' && meta.avatar_url.startsWith('https://')
            ? meta.avatar_url
            : typeof meta.picture === 'string' && meta.picture.startsWith('https://')
              ? meta.picture
              : undefined,
        signInProvider: typeof appMeta.provider === 'string' ? appMeta.provider : undefined,
      },
      session:
        data.session?.access_token && data.session?.refresh_token
          ? {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
              expiresAt: data.session.expires_at,
            }
          : undefined,
    };
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
}

/**
 * Updates a Supabase user's confirmed email and/or password via the server-only Admin API.
 */
export async function updateSupabaseAdminCredentials(
  uid: string,
  patch: { email?: string; password?: string },
): Promise<
  | { ok: true; email?: string }
  | { ok: false; code: 'EMAIL_EXISTS' | 'NOT_CONFIGURED' | 'SUPABASE_ERROR'; error: string }
> {
  const admin = getAdminClient();
  if (!admin) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      error: 'Administration Supabase non configurée sur le serveur.',
    };
  }
  const attrs: { email?: string; email_confirm?: boolean; password?: string } = {};
  if (patch.email) {
    attrs.email = patch.email.trim().toLowerCase();
    attrs.email_confirm = true;
  }
  if (patch.password) {
    attrs.password = patch.password;
  }
  try {
    const { data, error } = await admin.auth.admin.updateUserById(uid, attrs);
    if (error || !data?.user) {
      const msg = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
      if (
        error?.status === 422 ||
        msg.includes('already') ||
        msg.includes('exists') ||
        msg.includes('duplicate')
      ) {
        return {
          ok: false,
          code: 'EMAIL_EXISTS',
          error: 'Cette adresse e-mail est déjà utilisée par un autre compte.',
        };
      }
      return {
        ok: false,
        code: 'SUPABASE_ERROR',
        error: 'Impossible de mettre à jour les identifiants dans Supabase Auth.',
      };
    }
    return { ok: true, email: data.user.email?.trim().toLowerCase() };
  } catch {
    return {
      ok: false,
      code: 'SUPABASE_ERROR',
      error: 'Service d’authentification temporairement indisponible.',
    };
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

