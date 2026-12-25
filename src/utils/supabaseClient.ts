import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Official frontend Supabase Auth client (`@supabase/supabase-js`).
 *
 * SECURITY MODEL:
 * - Only uses public browser variables: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
 *   (or VITE_SUPABASE_PUBLISHABLE_KEY). Never embeds SUPABASE_SERVICE_ROLE_KEY.
 * - Uses PKCE flow for Google OAuth redirects and stores transient session data in
 *   `sessionStorage` (cleared when the browser tab closes) rather than `localStorage`.
 * - After Supabase authentication, the frontend immediately exchanges the verified
 *   Supabase access token with the Express backend (`POST /api/auth/supabase`) which
 *   validates the token server-side and issues the hardened HttpOnly session cookie.
 */

const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_PUBLIC_KEY = String(
  import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '',
).trim();

let cachedClient: SupabaseClient | null = null;

export function isSupabaseAuthClientConfigured(): boolean {
  return Boolean(
    SUPABASE_URL &&
      /^https?:\/\//i.test(SUPABASE_URL) &&
      SUPABASE_PUBLIC_KEY &&
      SUPABASE_PUBLIC_KEY.length > 20,
  );
}

const SUPABASE_STORAGE_KEY = 'djassa-supabase-auth';
const REMEMBER_MODE_KEY = 'ky_remember_session';
const RECOVERY_PENDING_KEY = 'ky_recovery_pending';

export function setSupabaseRecoveryPending(pending: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (pending) {
      window.sessionStorage.setItem(RECOVERY_PENDING_KEY, '1');
    } else {
      window.sessionStorage.removeItem(RECOVERY_PENDING_KEY);
    }
  } catch {
    // ignore
  }
}

export function isSupabaseRecoveryPending(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(RECOVERY_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

function readRememberMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(REMEMBER_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

export function getSupabaseRememberMode(): boolean {
  return readRememberMode();
}

export function setSupabaseRememberMode(remember: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMEMBER_MODE_KEY, remember ? '1' : '0');
    // Move any active serialized session to the chosen storage without storing passwords
    const fromStore = remember ? window.sessionStorage : window.localStorage;
    const toStore = remember ? window.localStorage : window.sessionStorage;
    const existing = fromStore.getItem(SUPABASE_STORAGE_KEY);
    if (existing !== null) {
      toStore.setItem(SUPABASE_STORAGE_KEY, existing);
      fromStore.removeItem(SUPABASE_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

function clearSupabaseBothStorages(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

const adaptiveAuthStorage = {
  getItem: (key: string): string | null => {
    if (typeof window === 'undefined') return null;
    const preferLocal = readRememberMode();
    try {
      const primary = preferLocal ? window.localStorage : window.sessionStorage;
      const val = primary.getItem(key);
      if (val !== null) return val;
      // Fallback needed when returning from an OAuth redirect or password recovery link
      const secondary = preferLocal ? window.sessionStorage : window.localStorage;
      return secondary.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    if (typeof window === 'undefined') return;
    const preferLocal = readRememberMode();
    try {
      const primary = preferLocal ? window.localStorage : window.sessionStorage;
      const secondary = preferLocal ? window.sessionStorage : window.localStorage;
      primary.setItem(key, value);
      secondary.removeItem(key);
    } catch {
      // ignore storage quota errors
    }
  },
  removeItem: (key: string): void => {
    clearSupabaseBothStorages(key);
  },
};

export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (!isSupabaseAuthClientConfigured()) return null;
  if (cachedClient) return cachedClient;
  cachedClient = createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
    auth: {
      flowType: 'pkce',
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      storage: adaptiveAuthStorage,
      storageKey: SUPABASE_STORAGE_KEY,
    },
  });
  return cachedClient;
}

function getRedirectUrl(): string | undefined {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return `${window.location.origin}/`;
}

function mapSupabaseAuthError(err: unknown): { code: string; error: string } {
  const rawMessage =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : '';
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const lower = `${rawCode} ${rawMessage}`.toLowerCase();

  if (lower.includes('email not confirmed')) {
    return {
      code: 'EMAIL_NOT_VERIFIED',
      error:
        'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien de confirmation reçu avant de vous connecter.',
    };
  }
  if (lower.includes('invalid login credentials')) {
    return {
      code: 'USER_NOT_FOUND_OR_INVALID',
      error: 'Adresse e-mail ou mot de passe incorrect.',
    };
  }
  if (lower.includes('already registered') || lower.includes('user already exists')) {
    // Anti-enumeration wording
    return {
      code: 'EMAIL_EXISTS',
      error: 'Impossible de finaliser l’inscription avec cette adresse e-mail. Essayez de vous connecter.',
    };
  }
  if (lower.includes('rate limit') || lower.includes('too many requests') || lower.includes('over_email_send_rate_limit')) {
    return {
      code: 'RATE_LIMITED',
      error: 'Trop de tentatives détectées. Patientez quelques minutes avant de réessayer.',
    };
  }
  if (lower.includes('invalid email') || lower.includes('unable to validate email')) {
    return {
      code: 'INVALID_EMAIL',
      error: 'Adresse e-mail invalide.',
    };
  }
  if (lower.includes('weak password') || lower.includes('password should be at least')) {
    return {
      code: 'WEAK_PASSWORD',
      error: 'Le mot de passe est trop faible (8 caractères minimum requis).',
    };
  }
  if (lower.includes('expired') || lower.includes('otp_expired')) {
    return {
      code: 'LINK_EXPIRED',
      error: 'Ce lien de vérification ou de récupération a expiré. Demandez un nouveau lien.',
    };
  }
  if (lower.includes('provider is not enabled')) {
    return {
      code: 'PROVIDER_DISABLED',
      error: 'Cette méthode de connexion n’est pas encore activée dans Supabase Auth.',
    };
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return {
      code: 'NETWORK_ERROR',
      error: 'Erreur réseau pendant l’authentification. Vérifiez votre connexion internet.',
    };
  }
  return {
    code: 'OTHER',
    error: 'Impossible de finaliser l’opération d’authentification. Réessayez.',
  };
}

export type SupabaseEmailSignInResult =
  | {
      ok: true;
      accessToken: string;
      email: string;
      displayName: string | null;
      photoURL: string | null;
    }
  | {
      ok: false;
      code?:
        | 'EMAIL_NOT_VERIFIED'
        | 'USER_NOT_FOUND_OR_INVALID'
        | 'PROVIDER_DISABLED'
        | 'RATE_LIMITED'
        | 'OTHER';
      error: string;
    };

export async function signUpWithSupabaseEmail(input: {
  name: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email: string;
  password: string;
}): Promise<
  | { ok: true; requiresEmailVerification: boolean; accessToken?: string }
  | { ok: false; code?: string; error: string }
> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      ok: false,
      code: 'PROVIDER_DISABLED',
      error: 'Supabase Auth n’est pas encore configuré.',
    };
  }
  try {
    const cleanEmail = input.email.trim().toLowerCase();
    const metadata: Record<string, string> = {
      full_name: input.name.trim().slice(0, 80),
    };
    if (input.firstName?.trim()) {
      metadata.first_name = input.firstName.trim().slice(0, 50);
    }
    if (input.lastName?.trim()) {
      metadata.last_name = input.lastName.trim().slice(0, 50);
    }
    if (input.phone?.trim()) {
      metadata.phone = input.phone.trim().slice(0, 24);
    }
    const { data, error } = await client.auth.signUp({
      email: cleanEmail,
      password: input.password,
      options: {
        emailRedirectTo: getRedirectUrl(),
        data: metadata,
      },
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      return { ok: false, code: mapped.code, error: mapped.error };
    }
    // Supabase returns an empty identities array instead of an error for existing emails
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        ok: false,
        code: 'EMAIL_EXISTS',
        error: 'Un compte existe déjà avec cette adresse e-mail. Veuillez vous connecter.',
      };
    }
    const verified = Boolean(data.user?.email_confirmed_at);
    if (!verified && data.session) {
      // Strictly never keep a usable session before confirmation
      await client.auth.signOut().catch(() => undefined);
    }
    return {
      ok: true,
      requiresEmailVerification: !verified,
      accessToken: verified ? data.session?.access_token : undefined,
    };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, code: mapped.code, error: mapped.error };
  }
}

export async function signInWithSupabaseEmail(
  email: string,
  password: string,
): Promise<SupabaseEmailSignInResult> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      ok: false,
      code: 'PROVIDER_DISABLED',
      error: 'Supabase Auth n’est pas encore configuré.',
    };
  }
  const cleanEmail = email.trim().toLowerCase();
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      if (mapped.code === 'EMAIL_NOT_VERIFIED') {
        return { ok: false, code: 'EMAIL_NOT_VERIFIED', error: mapped.error };
      }
      if (mapped.code === 'RATE_LIMITED') {
        return { ok: false, code: 'RATE_LIMITED', error: mapped.error };
      }
      if (mapped.code === 'USER_NOT_FOUND_OR_INVALID') {
        return { ok: false, code: 'USER_NOT_FOUND_OR_INVALID', error: mapped.error };
      }
      if (mapped.code === 'PROVIDER_DISABLED') {
        return { ok: false, code: 'PROVIDER_DISABLED', error: mapped.error };
      }
      return { ok: false, code: 'OTHER', error: mapped.error };
    }

    const user = data.user;
    const session = data.session;
    if (!user || !session?.access_token) {
      return { ok: false, code: 'OTHER', error: 'Session invalide reçue.' };
    }
    if (!user.email_confirmed_at) {
      await client.auth.signOut().catch(() => undefined);
      return {
        ok: false,
        code: 'EMAIL_NOT_VERIFIED',
        error:
          'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien de confirmation reçu avant de vous connecter.',
      };
    }

    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      accessToken: session.access_token,
      email: user.email || cleanEmail,
      displayName: typeof meta.full_name === 'string' ? meta.full_name : null,
      photoURL: typeof meta.avatar_url === 'string' ? meta.avatar_url : null,
    };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, code: 'OTHER', error: mapped.error };
  }
}

export async function resendSupabaseVerificationEmail(
  email: string,
  options?: { captchaToken?: string },
): Promise<{ ok: true; alreadyVerified?: boolean } | { ok: false; error: string }> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return { ok: false, error: 'Supabase Auth n’est pas encore configuré.' };
  }
  try {
    const { error } = await client.auth.resend({
      type: 'signup',
      email: email.trim().toLowerCase(),
      options: {
        emailRedirectTo: getRedirectUrl(),
        ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
      },
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      if (mapped.code === 'RATE_LIMITED') {
        return { ok: false, error: mapped.error };
      }
      // Anti-enumeration: treat unknown/already confirmed identically unless rate-limited
      return { ok: true, alreadyVerified: false };
    }
    return { ok: true, alreadyVerified: false };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

/**
 * Initiates official Supabase Google OAuth (PKCE redirect flow).
 */
export async function signInWithSupabaseGoogle(): Promise<
  { ok: true; redirected: true } | { ok: false; error: string }
> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return {
      ok: false,
      error:
        'La connexion Google via Supabase n’est pas encore configurée (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
    };
  }
  try {
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: getRedirectUrl(),
        queryParams: {
          prompt: 'select_account',
        },
      },
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      return { ok: false, error: mapped.error };
    }
    return { ok: true, redirected: true };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

/**
 * Sends a Supabase password recovery email without ever revealing if the account exists.
 */
export async function sendSupabasePasswordReset(
  email: string,
  options?: { captchaToken?: string },
): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return { ok: true };
  }
  try {
    const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: getRedirectUrl(),
      ...(options?.captchaToken ? { captchaToken: options.captchaToken } : {}),
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      if (mapped.code === 'RATE_LIMITED' || mapped.code === 'INVALID_EMAIL') {
        return { ok: false, error: mapped.error };
      }
      // Anti-enumeration
      return { ok: true };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

/**
 * Hydrates a verified Supabase Auth session (for instance right after server-side
 * recovery OTP verification) so password updates can proceed through Supabase Auth.
 */
export async function setSupabaseSessionTokens(tokens: {
  accessToken: string;
  refreshToken: string;
}): Promise<{ ok: boolean; error?: string }> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return { ok: false, error: 'Supabase Auth n’est pas configuré.' };
  }
  try {
    const { error } = await client.auth.setSession({
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
    });
    if (error) {
      const mapped = mapSupabaseAuthError(error);
      return { ok: false, error: mapped.error };
    }
    return { ok: true };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

/**
 * Updates the password of the currently authenticated or password-recovery Supabase user.
 */
export async function updateSupabasePassword(
  newPassword: string,
): Promise<{ ok: true; accessToken?: string } | { ok: false; error: string }> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return { ok: false, error: 'Supabase Auth n’est pas configuré.' };
  }
  if (newPassword.length < 8) {
    return { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' };
  }
  try {
    const { data, error } = await client.auth.updateUser({ password: newPassword });
    if (error || !data.user) {
      const mapped = mapSupabaseAuthError(error);
      return { ok: false, error: mapped.error };
    }
    const { data: sessData } = await client.auth.getSession();
    return { ok: true, accessToken: sessData.session?.access_token };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

/**
 * Re-verifies current password and updates email and/or password via Supabase Auth.
 * Detects whether Supabase applied the email immediately or sent a confirmation link (`new_email`).
 */
export async function updateSupabaseCredentials(input: {
  currentEmail: string;
  currentPassword: string;
  newEmail?: string;
  newPassword?: string;
}): Promise<
  | {
      ok: true;
      accessToken?: string;
      email?: string;
      pendingEmail?: string;
      emailChangedImmediately: boolean;
      passwordChanged: boolean;
    }
  | { ok: false; code?: string; error: string }
> {
  const client = getSupabaseBrowserClient();
  if (!client) {
    return { ok: false, error: 'Supabase Auth n’est pas configuré.' };
  }
  const cleanCurrentEmail = input.currentEmail.trim().toLowerCase();
  const cleanNewEmail = input.newEmail?.trim().toLowerCase() ?? '';
  const cleanNewPassword = input.newPassword ?? '';
  const wantsEmail = Boolean(cleanNewEmail && cleanNewEmail !== cleanCurrentEmail);
  const wantsPassword = Boolean(cleanNewPassword);

  if (!wantsEmail && !wantsPassword) {
    return { ok: false, error: 'Veuillez renseigner un nouvel e-mail ou un nouveau mot de passe.' };
  }
  if (wantsPassword && cleanNewPassword.length < 8) {
    return { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' };
  }

  try {
    const reauth = await client.auth.signInWithPassword({
      email: cleanCurrentEmail,
      password: input.currentPassword,
    });
    if (reauth.error || !reauth.data.user) {
      return { ok: false, code: 'INVALID_CREDENTIALS', error: 'Mot de passe actuel incorrect.' };
    }

    const attrs: { email?: string; password?: string } = {};
    if (wantsEmail) attrs.email = cleanNewEmail;
    if (wantsPassword) attrs.password = cleanNewPassword;

    const { data, error } = await client.auth.updateUser(attrs);
    if (error || !data.user) {
      const msg = `${error?.code || ''} ${error?.message || ''}`.toLowerCase();
      if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
        return {
          ok: false,
          code: 'EMAIL_EXISTS',
          error: 'Cette adresse e-mail est déjà utilisée par un autre compte.',
        };
      }
      const mapped = mapSupabaseAuthError(error);
      return { ok: false, error: mapped.error };
    }

    const updatedEmail = data.user.email?.trim().toLowerCase();
    const pendingRaw = (data.user as { new_email?: string | null }).new_email;
    const pendingEmail = typeof pendingRaw === 'string' && pendingRaw.trim()
      ? pendingRaw.trim().toLowerCase()
      : undefined;
    const emailChangedImmediately = Boolean(wantsEmail && updatedEmail === cleanNewEmail);

    const { data: sessData } = await client.auth.getSession();
    return {
      ok: true,
      accessToken: sessData.session?.access_token,
      email: updatedEmail,
      pendingEmail: wantsEmail && !emailChangedImmediately ? (pendingEmail || cleanNewEmail) : undefined,
      emailChangedImmediately,
      passwordChanged: wantsPassword,
    };
  } catch (err) {
    const mapped = mapSupabaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

export async function getSupabaseCurrentSession(): Promise<Session | null> {
  const client = getSupabaseBrowserClient();
  if (!client) return null;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) return null;
    return data.session;
  } catch {
    return null;
  }
}

export function subscribeSupabaseAuthChanges(
  listener: (event: AuthChangeEvent, session: Session | null) => void,
): () => void {
  const client = getSupabaseBrowserClient();
  if (!client) return () => undefined;
  const { data } = client.auth.onAuthStateChange(listener);
  return () => data.subscription.unsubscribe();
}

export async function signOutSupabaseClient(scope: 'local' | 'global' = 'local'): Promise<void> {
  const client = getSupabaseBrowserClient();
  try {
    if (client) {
      await client.auth.signOut({ scope });
    }
  } catch {
    // non-blocking cleanup
  } finally {
    clearSupabaseBothStorages(SUPABASE_STORAGE_KEY);
    setSupabaseRecoveryPending(false);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(REMEMBER_MODE_KEY);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Reads safe OAuth/recovery error params returned by Supabase in the URL query/hash
 * without exposing sensitive tokens, then cleans the URL bar gracefully.
 */
export function consumeSupabaseUrlAuthError(): string | null {
  if (typeof window === 'undefined') return null;
  const search = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  const hash = new URLSearchParams(hashRaw);

  const errorCode = search.get('error_code') || hash.get('error_code') || '';
  const errorDesc = search.get('error_description') || hash.get('error_description') || '';
  const errorName = search.get('error') || hash.get('error') || '';

  if (!errorName && !errorCode && !errorDesc) return null;

  try {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('error');
    cleanUrl.searchParams.delete('error_code');
    cleanUrl.searchParams.delete('error_description');
    if (hash.has('error') || hash.has('error_code') || hash.has('error_description')) {
      cleanUrl.hash = '';
    }
    window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
  } catch {
    // ignore history replace issues
  }

  const combined = `${errorName} ${errorCode} ${errorDesc}`.toLowerCase();
  if (combined.includes('access_denied') || combined.includes('cancel')) {
    return 'Connexion Google annulée.';
  }
  if (combined.includes('expired') || combined.includes('otp_expired')) {
    return 'Le lien de vérification ou de récupération a expiré. Demandez un nouveau lien.';
  }
  return 'Impossible de finaliser la connexion. Veuillez réessayer.';
}
