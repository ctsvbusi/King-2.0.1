import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  addRiskSignal,
  checkAndReserveOtpSend,
  checkOtpVerifyAllowed,
  createBlockRecord,
  createServerSession,
  findAccountByEmail,
  findAccountBySupabaseUid,
  findAccountById,
  getIpRiskScore,
  getOtpCooldownStatus,
  hashIpKey,
  hashPassword,
  isAdminClaimed,
  isEntityBlocked,
  isServerlessRuntime,
  listBlockRecords,
  listPublicAccounts,
  listSecurityEvents,
  listSessionsSafe,
  liftBlockRecord,
  markAdminClaimed,
  OTP_POLICY,
  recordOtpVerifyOutcome,
  recordSecurityEvent,
  revokeAllSessionsForUser,
  revokeSessionById,
  revokeSessionByRawToken,
  sanitizePublicAccount,
  SESSION_TTL_HOURS,
  upsertAccount,
  verifyPassword,
  type OtpPurpose,
  type ServerAccountRecord,
} from './securityStore.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  ensureCsrfCookie,
  evaluateFormBotRisk,
  getClientIp,
  isProductionRuntime,
  isTrustedProxyEnabled,
  issueFormChallenge,
  requireAdmin,
  requireAuth,
  requireSafeOriginHeader,
  setSessionCookie,
  sleep,
} from './securityMiddleware.ts';
import {
  createSupabaseConfirmedUser,
  getSupabaseAuthClientStatus,
  isSupabaseAuthVerifierConfigured,
  revokeSupabaseSessionsGlobal,
  updateSupabaseAdminCredentials,
  verifySupabaseAccessToken,
  verifySupabaseEmailOtp,
  verifySupabaseUserPassword,
  verifySupabaseUserPasswordWithUser,
} from './supabaseAuthVerifier.ts';
import {
  checkSharedRateLimitInSupabase,
  fetchProfileFromSupabase,
  fetchProfileFromSupabaseResult,
  getSupabaseStatus,
  liftBlockInSupabase,
  logSecurityEventToSupabase,
  revokeAllUserSessionsInSupabase,
  revokeSessionByIdInSupabase,
  revokeSessionInSupabase,
  upsertBlockInSupabase,
  upsertProfileInSupabase,
  upsertProfileInSupabaseResult,
  upsertSessionInSupabaseResult,
} from './supabaseClient.ts';
import { sha256Hex } from './securityStore.ts';
import { isTurnstileConfigured, verifyTurnstileToken } from './turnstile.ts';
import type { Express } from 'express';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isDemoAuthAllowed(): boolean {
  // Strictly disable demo accounts in production / Vercel regardless of ALLOW_DEMO_AUTH
  if (
    isProductionRuntime() ||
    process.env.VERCEL_ENV === 'production' ||
    process.env.VERCEL === '1' ||
    process.env.NODE_ENV === 'production'
  ) {
    return false;
  }
  if (process.env.ALLOW_DEMO_AUTH === 'false') return false;
  if (process.env.ALLOW_DEMO_AUTH === 'true') return true;
  return true;
}

function getConfiguredAdminEmail(): string | null {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

function getEnvAdminPassword(): string | null {
  const pw = (process.env.ADMIN_PASSWORD || '').trim();
  return pw.length >= 8 ? pw : null;
}

function safeSecretEquals(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function resolveAuthoritativeRole(input: {
  appRole?: 'admin' | 'client';
  remoteProfileRole?: 'admin' | 'client';
  fallbackRole?: 'admin' | 'client';
}): 'admin' | 'client' {
  if (input.appRole === 'admin' || input.remoteProfileRole === 'admin') {
    return 'admin';
  }
  return input.remoteProfileRole || input.fallbackRole || 'client';
}

function getDemoDevPassword(role: 'admin' | 'client'): string {
  const envKey = role === 'admin' ? process.env.DEMO_ADMIN_PASSWORD : process.env.DEMO_CLIENT_PASSWORD;
  if (envKey && envKey.trim().length >= 8) {
    return envKey.trim();
  }
  // Ephemeral non-predictable dev secret (never hardcoded in source or shipped to browser!)
  return crypto.randomBytes(24).toString('base64url');
}

export function ensureBootstrapAccounts(): void {
  const now = new Date().toISOString();
  const hasRealAdminConfig = Boolean(getConfiguredAdminEmail() || getEnvAdminPassword());
  const existingAdmin =
    findAccountById('user_admin_demo') ||
    findAccountByEmail('admin@kingyvan.demo');

  // Never create or overwrite a local fake admin account from ADMIN_EMAIL / ADMIN_PASSWORD.
  // Real admin authentication must always go through Supabase Auth.
  if (!existingAdmin && !hasRealAdminConfig && !isAdminClaimed() && isDemoAuthAllowed()) {
    // Preview-only non-production demo admin (ephemeral CSPRNG hash, accessed via gated /api/auth/demo-login)
    upsertAccount({
      id: 'user_admin_demo',
      name: 'King Yvan',
      handle: '@kingyvan',
      email: 'admin@kingyvan.demo',
      role: 'admin',
      status: 'active',
      passwordHash: hashPassword(getDemoDevPassword('admin')),
      emailVerified: true,
      isDemoAccount: true,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    });
  }

  if (isDemoAuthAllowed() && !findAccountByEmail('client@kingyvan.demo')) {
    upsertAccount({
      id: 'user_client_demo',
      name: 'Jean-Marc Koffi',
      handle: '@jm.koffi',
      email: 'client@kingyvan.demo',
      role: 'client',
      status: 'active',
      passwordHash: hashPassword(getDemoDevPassword('client')),
      emailVerified: true,
      isDemoAccount: true,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    });
  }
}

async function persistSessionAuthoritative(
  session: {
    id: string;
    userId: string;
    role: 'client' | 'admin';
    tokenHash: string;
    authProvider: 'local' | 'supabase';
    ipMasked: string;
    userAgentSummary: string;
    expiresAt: string;
    revokedAt?: string;
  },
  userEmail?: string,
): Promise<boolean> {
  if (!getSupabaseStatus().configured) {
    return !isServerlessRuntime();
  }
  const cleanRef = userEmail ? userEmail.trim().toLowerCase() : session.userId;
  try {
    const res = await upsertSessionInSupabaseResult({
      session_id: session.id,
      user_ref: cleanRef,
      role: session.role,
      token_hash: session.tokenHash,
      auth_provider: session.authProvider,
      ip_masked: session.ipMasked,
      user_agent_summary: session.userAgentSummary,
      expires_at: session.expiresAt,
      revoked_at: session.revokedAt ?? null,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function registerAuthAndSecurityRoutes(app: Express): void {
  ensureBootstrapAccounts();

  const loginLimiter = createRateLimiter({
    name: 'auth-login',
    windowMs: 15 * 60_000,
    maxRequests: 15,
    riskPointsOnHit: 25,
  });
  const registerLimiter = createRateLimiter({
    name: 'auth-register',
    windowMs: 60 * 60_000,
    maxRequests: 8,
    riskPointsOnHit: 25,
  });
  const forgotLimiter = createRateLimiter({
    name: 'auth-forgot',
    windowMs: 60 * 60_000,
    maxRequests: 6,
    riskPointsOnHit: 20,
  });
  const formGuardLimiter = createRateLimiter({
    name: 'form-guard',
    windowMs: 10 * 60_000,
    maxRequests: 20,
    riskPointsOnHit: 15,
  });
  const resendVerifyLimiter = createRateLimiter({
    name: 'auth-resend-verify',
    windowMs: 15 * 60_000,
    maxRequests: 5,
    riskPointsOnHit: 20,
  });

  // Per-account hashed sliding window throttle (shared via Supabase on Vercel serverless)
  const accountThrottleBuckets = new Map<string, { count: number; resetAt: number }>();
  async function checkAccountThrottleAsync(
    scope: 'login' | 'reset' | 'verify_resend',
    email: string,
    maxAttempts: number,
    windowMs: number,
  ): Promise<{ allowed: boolean; retryAfterSec: number; count: number }> {
    const key = `${scope}:${crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24)}`;
    const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    if (isServerlessRuntime() && getSupabaseStatus().configured) {
      const remote = await checkSharedRateLimitInSupabase({
        bucketKey: `acct:${key}`,
        windowSeconds,
        maxRequests: maxAttempts,
      });
      if (remote) {
        return {
          allowed: remote.allowed,
          retryAfterSec: remote.allowed ? 0 : windowSeconds,
          count: remote.count,
        };
      }
    }
    const now = Date.now();
    const cur = accountThrottleBuckets.get(key);
    if (!cur || cur.resetAt <= now) {
      accountThrottleBuckets.set(key, { count: 1, resetAt: now + windowMs });
      if (accountThrottleBuckets.size > 5000) {
        for (const [k, v] of accountThrottleBuckets.entries()) {
          if (v.resetAt <= now) accountThrottleBuckets.delete(k);
        }
      }
      return { allowed: true, retryAfterSec: 0, count: 1 };
    }
    cur.count += 1;
    const retryAfterSec = Math.max(1, Math.ceil((cur.resetAt - now) / 1000));
    return { allowed: cur.count <= maxAttempts, retryAfterSec, count: cur.count };
  }
  function clearAccountThrottle(scope: 'login', email: string): void {
    const key = `${scope}:${crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24)}`;
    accountThrottleBuckets.delete(key);
  }

  // Public signed form challenge token for honeypot + human timing verification
  app.get('/api/security/challenge', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    ensureCsrfCookie(req, res);
    res.json(issueFormChallenge());
  });

  // Public auth status (never reveals secrets or whether accounts exist)
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      supabaseAuthConfigured: isSupabaseAuthVerifierConfigured(),
      supabaseConfigured: getSupabaseStatus().configured,
      demoAuthEnabled: isDemoAuthAllowed(),
      trustProxyEnabled: isTrustedProxyEnabled(),
      turnstileEnabled: isTurnstileConfigured(),
      otpPolicy: {
        codeDigits: OTP_POLICY.codeDigits,
        ttlSeconds: OTP_POLICY.ttlSeconds,
        resendCooldownSeconds: OTP_POLICY.resendCooldownSeconds,
        windowSeconds: Math.round(OTP_POLICY.windowMs / 1000),
        maxEmailSends: OTP_POLICY.maxEmailSends,
        maxIpSends: OTP_POLICY.maxIpSends,
        maxVerifyAttempts: OTP_POLICY.maxVerifyAttempts,
      },
      adminSetupRequired:
        !getEnvAdminPassword() &&
        !getConfiguredAdminEmail() &&
        !isAdminClaimed() &&
        !isDemoAuthAllowed() &&
        !isSupabaseAuthVerifierConfigured(),
    });
  });

  // Preview/development-only quick demo sign-in (strictly disabled in production unless ALLOW_DEMO_AUTH=true)
  app.post('/api/auth/demo-login', requireSafeOriginHeader, loginLimiter, (req: Request, res: Response) => {
    if (!isDemoAuthAllowed()) {
      res.status(403).json({ error: 'La connexion de démonstration est désactivée en production.' });
      return;
    }
    const { role } = (req.body || {}) as { role?: unknown };
    const requestedRole = role === 'admin' ? 'admin' : 'client';
    const email = requestedRole === 'admin' ? 'admin@kingyvan.demo' : 'client@kingyvan.demo';
    ensureBootstrapAccounts();
    const account = findAccountByEmail(email);
    if (
      !account ||
      account.isDemoAccount !== true ||
      account.status !== 'active' ||
      isEntityBlocked('user', account.id)
    ) {
      res.status(403).json({ error: 'Compte de démonstration indisponible.' });
      return;
    }
    const ip = getClientIp(req);
    const { rawToken, session } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider: 'local',
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
    });
    void persistSessionAuthoritative(session, account.email);
    setSessionCookie(req, res, rawToken, session.expiresAt);
    recordSecurityEvent({
      eventType: 'auth_login_success',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: `Connexion démonstration (${requestedRole}) autorisée hors production.`,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: sanitizePublicAccount(account),
    });
  });

  // Server-verified Supabase Auth token exchange (email/password & Google OAuth PKCE -> HttpOnly session)
  app.post('/api/auth/supabase', requireSafeOriginHeader, loginLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!isSupabaseAuthVerifierConfigured()) {
      res.status(503).json({
        error: 'Supabase Auth n’est pas encore configuré sur ce serveur.',
      });
      return;
    }

    const { accessToken, rememberMe } = (req.body || {}) as {
      accessToken?: unknown;
      rememberMe?: unknown;
    };
    const isRemembered = rememberMe === true;
    if (typeof accessToken !== 'string' || accessToken.trim().length < 40 || accessToken.length > 4096) {
      res.status(400).json({ error: 'Jeton d’authentification Supabase invalide.' });
      return;
    }

    const verified = await verifySupabaseAccessToken(accessToken.trim());
    if (!verified.ok) {
      const { score } = addRiskSignal(ip, 15, `supabase_auth_failed:${verified.reason}`);
      recordSecurityEvent({
        eventType: 'auth_token_invalid',
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: score,
        decision: 'denied',
        reason: `Connexion refusée : jeton Supabase rejeté (${verified.reason}).`,
      });
      res.status(401).json({ error: 'Vérification Supabase impossible ou session expirée.' });
      return;
    }

    const sb = verified.payload;
    if (sb.banned) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userEmail: sb.email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 55,
        decision: 'denied',
        reason: 'Connexion Supabase refusée : compte banni.',
      });
      res.status(403).json({ error: 'Ce compte est temporairement restreint. Contactez l’administrateur.' });
      return;
    }
    const cleanEmail = (sb.email || '').trim().toLowerCase();
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      res.status(400).json({ error: 'Aucune adresse e-mail valide n’a été fournie.' });
      return;
    }
    if (!sb.emailVerified) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userEmail: cleanEmail,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Connexion Supabase refusée : adresse e-mail non vérifiée.',
      });
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Veuillez confirmer votre adresse e-mail via le lien reçu avant de vous connecter.',
      });
      return;
    }

    // Prevent bypassing server-side ADMIN_EMAIL + ADMIN_PASSWORD validation via direct browser token exchange
    const configuredAdminEmail = getConfiguredAdminEmail();
    const configuredAdminPassword = getEnvAdminPassword();
    if (configuredAdminEmail && configuredAdminPassword && cleanEmail === configuredAdminEmail) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userEmail: cleanEmail,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 25,
        decision: 'denied',
        reason: 'Échange direct de jeton refusé pour ADMIN_EMAIL : validation serveur requise via /api/auth/login.',
      });
      res.status(403).json({
        code: 'ADMIN_PASSWORD_CHECK_REQUIRED',
        error: 'Veuillez vous connecter avec votre adresse e-mail et votre mot de passe sur le formulaire de connexion.',
      });
      return;
    }

    const now = new Date().toISOString();
    // Always query authoritative role/status from Supabase profiles (by UID then email)
    // so promoting/suspending a user in Supabase applies immediately even on warm server instances.
    const sbConfigured = getSupabaseStatus().configured;
    let remoteRes = sbConfigured
      ? await fetchProfileFromSupabaseResult({ supabaseUid: sb.uid })
      : { ok: false as const, transient: true as const };
    if (sbConfigured && remoteRes.ok && !remoteRes.profile) {
      remoteRes = await fetchProfileFromSupabaseResult({ email: cleanEmail });
    }
    const remoteProfile = remoteRes.ok ? remoteRes.profile : null;
    const preserveRoleOnUpsert = !remoteRes.ok;

    let account = findAccountBySupabaseUid(sb.uid);
    let isNewAccount = false;

    if (!account) {
      const existingByEmail = findAccountByEmail(cleanEmail);
      if (existingByEmail) {
        // Safe account linking because Supabase asserted email_confirmed_at !== null;
        // role/status follow Supabase profiles when readable, otherwise preserve existing local role.
        account = {
          ...existingByEmail,
          supabaseUid: sb.uid,
          firstName: existingByEmail.firstName || sb.firstName,
          lastName: existingByEmail.lastName || sb.lastName,
          phone: existingByEmail.phone || remoteProfile?.phone || sb.phone,
          role: resolveAuthoritativeRole({
            appRole: sb.appRole,
            remoteProfileRole: remoteProfile?.role,
            fallbackRole: existingByEmail.role,
          }),
          status: remoteProfile ? remoteProfile.status : existingByEmail.status,
          suspensionReason: remoteProfile
            ? remoteProfile.suspension_reason || undefined
            : existingByEmail.suspensionReason,
          emailVerified: true,
          updatedAt: now,
          lastActiveAt: now,
        };
        upsertAccount(account);
      } else {
        const displayName = (
          remoteProfile?.display_name ||
          sb.name ||
          cleanEmail.split('@')[0] ||
          'Utilisateur'
        )
          .trim()
          .slice(0, 80);
        const rawHandle = displayName
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '');
        if (remoteProfile) {
          account = {
            id: `user_sb_${crypto.createHash('sha256').update(sb.uid).digest('hex').slice(0, 12)}`,
            supabaseUid: sb.uid,
            name: displayName,
            firstName: sb.firstName,
            lastName: sb.lastName,
            phone: remoteProfile.phone || sb.phone,
            handle: remoteProfile.handle || `@${rawHandle || 'client'}`,
            email: remoteProfile.email || cleanEmail,
            role: resolveAuthoritativeRole({
              appRole: sb.appRole,
              remoteProfileRole: remoteProfile.role,
            }),
            status: remoteProfile.status,
            suspensionReason: remoteProfile.suspension_reason || undefined,
            passwordHash: '',
            emailVerified: true,
            createdAt: remoteProfile.created_at || now,
            updatedAt: now,
            lastActiveAt: now,
          };
        } else {
          isNewAccount = true;
          // Role comes exclusively from app_metadata.role (never user_metadata); defaults to 'client'
          account = {
            id: `user_sb_${crypto.createHash('sha256').update(sb.uid).digest('hex').slice(0, 12)}`,
            supabaseUid: sb.uid,
            name: displayName,
            firstName: sb.firstName,
            lastName: sb.lastName,
            phone: sb.phone,
            handle: `@${rawHandle || 'client'}`,
            email: cleanEmail,
            role: resolveAuthoritativeRole({ appRole: sb.appRole }),
            status: 'active',
            passwordHash: '', // External Supabase identity (cannot log in with empty local password)
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
            lastActiveAt: now,
          };
        }
        upsertAccount(account);
      }
    } else {
      const emailConflict =
        cleanEmail && cleanEmail !== account.email.trim().toLowerCase()
          ? findAccountByEmail(cleanEmail)
          : null;
      const nextEmail =
        cleanEmail && (!emailConflict || emailConflict.id === account.id)
          ? cleanEmail
          : account.email;
      account = {
        ...account,
        email: nextEmail,
        firstName: account.firstName || sb.firstName,
        lastName: account.lastName || sb.lastName,
        phone: account.phone || remoteProfile?.phone || sb.phone,
        role: resolveAuthoritativeRole({
          appRole: sb.appRole,
          remoteProfileRole: remoteProfile?.role,
          fallbackRole: account.role,
        }),
        status: remoteProfile ? remoteProfile.status : account.status,
        suspensionReason: remoteProfile
          ? remoteProfile.suspension_reason || undefined
          : account.suspensionReason,
        emailVerified: true,
        lastActiveAt: now,
        updatedAt: now,
      };
      upsertAccount(account);
    }

    if (account.status !== 'active' || isEntityBlocked('user', account.id)) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: account.id,
        userEmail: account.email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 40,
        decision: 'denied',
        reason: `Connexion Supabase refusée : compte ${account.status}.`,
      });
      res.status(403).json({
        error:
          account.suspensionReason ||
          'Ce compte est temporairement restreint. Contactez l’administrateur.',
      });
      return;
    }

    await upsertProfileInSupabase(
      {
        supabase_uid: sb.uid,
        email: account.email,
        display_name: account.name,
        handle: account.handle,
        phone: account.phone ?? null,
        role: account.role,
        status: account.status,
        email_verified: true,
        auth_provider: 'supabase',
      },
      { preserveExistingRole: preserveRoleOnUpsert && !remoteProfile && !isNewAccount },
    );

    const { rawToken, session, isNewDevice } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider: 'supabase',
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
      ttlHours: SESSION_TTL_HOURS,
    });

    const providerLabel = sb.signInProvider === 'google' ? 'Google OAuth' : 'E-mail';
    const ev = recordSecurityEvent({
      eventType: isNewAccount
        ? 'auth_register_success'
        : isNewDevice
          ? 'auth_unusual_login'
          : 'auth_login_success',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: isNewDevice && !isNewAccount ? 18 : 5,
      decision: 'allowed',
      reason: isNewAccount
        ? `Inscription via ${providerLabel} (Supabase Auth vérifié serveur).`
        : `Connexion via ${providerLabel} (Supabase Auth vérifié serveur).`,
    });
    void logSecurityEventToSupabase({
      event_type: ev.eventType,
      ip_masked: ev.ipMasked,
      endpoint: ev.endpoint,
      risk_score: ev.riskScore,
      risk_level: ev.riskLevel,
      decision: ev.decision,
      reason: ev.reason,
    });

    const sessionPersisted = await persistSessionAuthoritative(session, account.email);
    if (!sessionPersisted && isServerlessRuntime()) {
      res.status(503).json({
        error: 'Impossible d’enregistrer votre session dans Supabase. Vérifiez la table user_sessions et réessayez.',
      });
      return;
    }
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      isNewAccount,
      picture: sb.picture,
      user: sanitizePublicAccount(account),
    });
  });

  // One-time first-run admin setup/claim when ADMIN_PASSWORD is unset and demo auth is disabled
  app.post('/api/auth/admin-claim', requireSafeOriginHeader, loginLimiter, (req: Request, res: Response) => {
    if (isProductionRuntime() || isServerlessRuntime()) {
      res.status(403).json({
        error: 'L’initialisation locale est désactivée en production. Configurez le compte administrateur via Supabase Auth.',
      });
      return;
    }
    if (getEnvAdminPassword() || isAdminClaimed()) {
      res.status(409).json({ error: 'Le compte administrateur est déjà configuré.' });
      return;
    }
    const { email, password, name } = (req.body || {}) as {
      email?: unknown;
      password?: unknown;
      name?: unknown;
    };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'Administrateur';
    if (!EMAIL_RE.test(cleanEmail) || cleanPass.length < 10) {
      res.status(400).json({ error: 'Adresse e-mail valide et mot de passe (10 caractères min.) requis.' });
      return;
    }
    const now = new Date().toISOString();
    const account: ServerAccountRecord = {
      id: `user_admin_${crypto.randomBytes(4).toString('hex')}`,
      name: cleanName,
      handle: '@admin',
      email: cleanEmail,
      role: 'admin',
      status: 'active',
      passwordHash: hashPassword(cleanPass),
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    upsertAccount(account);
    markAdminClaimed();
    const ip = getClientIp(req);
    recordSecurityEvent({
      eventType: 'auth_admin_claim',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: 'Configuration initiale unique du compte administrateur effectuée.',
    });
    const { rawToken, session } = createServerSession({
      userId: account.id,
      role: 'admin',
      authProvider: 'local',
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
    });
    void persistSessionAuthoritative(session, account.email);
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.status(201).json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: sanitizePublicAccount(account),
    });
  });

  // Server-verified login (scrypt + constant-time comparison + anti-enumeration + rate limit)
  app.post('/api/auth/login', requireSafeOriginHeader, loginLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const { email, password, rememberMe } = (req.body || {}) as {
      email?: unknown;
      password?: unknown;
      rememberMe?: unknown;
    };
    const isRemembered = rememberMe === true;
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!EMAIL_RE.test(cleanEmail) || !cleanPass || cleanPass.length > 200) {
      res.status(400).json({ error: 'Identifiants invalides.' });
      return;
    }

    const acctLimit = await checkAccountThrottleAsync('login', cleanEmail, 10, 15 * 60_000);
    if (!acctLimit.allowed) {
      res.setHeader('Retry-After', String(acctLimit.retryAfterSec));
      res.status(429).json({
        error: 'Trop de tentatives pour ce compte. Patientez quelques minutes avant de réessayer.',
      });
      return;
    }

    const configuredAdminEmail = getConfiguredAdminEmail();
    const configuredAdminPassword = getEnvAdminPassword();
    const isConfiguredAdminTarget = Boolean(
      configuredAdminEmail && cleanEmail === configuredAdminEmail,
    );

    let account = findAccountByEmail(cleanEmail);
    let valid = false;
    let authProvider: 'local' | 'supabase' = 'local';
    let supabaseSession:
      | { accessToken: string; refreshToken: string; expiresAt?: number }
      | undefined;

    // 1. Strict server-side ADMIN_EMAIL + ADMIN_PASSWORD + Supabase Auth + admin role check
    if (isConfiguredAdminTarget) {
      if (!configuredAdminPassword) {
        res.status(503).json({
          error: 'Configuration administrateur incomplète sur le serveur (ADMIN_PASSWORD manquant ou trop court).',
        });
        return;
      }
      if (!isSupabaseAuthVerifierConfigured()) {
        res.status(503).json({
          error: 'Supabase Auth n’est pas encore configuré sur ce serveur.',
        });
        return;
      }

      const envMatch =
        safeSecretEquals(cleanEmail, configuredAdminEmail!) &&
        safeSecretEquals(cleanPass, configuredAdminPassword);
      if (!envMatch) {
        const { score } = addRiskSignal(ip, 25, 'admin_env_login_failed');
        if (score >= 85) {
          createBlockRecord({
            entityType: 'ip_temp',
            target: hashIpKey(ip),
            targetLabel: 'Tentatives répétées de connexion admin',
            reason: 'Échecs multiples de connexion administrateur.',
            riskScore: score,
            permanent: false,
            durationMinutes: 15,
            createdBy: 'auto-bruteforce',
          });
        }
        recordSecurityEvent({
          eventType: 'auth_login_failed',
          userEmail: cleanEmail,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: score,
          decision: score >= 85 ? 'temp_blocked' : 'denied',
          reason: 'Échec de connexion administrateur (identifiants non concordants avec la configuration serveur).',
        });
        await sleep(300 + Math.min(900, score * 6));
        res.status(401).json({ error: 'Adresse e-mail ou mot de passe incorrect.' });
        return;
      }

      const sbAdminCheck = await verifySupabaseUserPasswordWithUser(cleanEmail, cleanPass);
      if (!sbAdminCheck.ok) {
        if (sbAdminCheck.code === 'EMAIL_NOT_VERIFIED') {
          res.status(403).json({
            code: 'EMAIL_NOT_VERIFIED',
            error: 'Votre adresse e-mail n’est pas encore vérifiée dans Supabase Authentication.',
          });
          return;
        }
        if (sbAdminCheck.code === 'ACCOUNT_BANNED') {
          res.status(403).json({
            error: 'Ce compte administrateur est bloqué dans Supabase Authentication.',
          });
          return;
        }
        if (sbAdminCheck.code === 'RATE_LIMITED') {
          res.status(429).json({
            error: 'Trop de tentatives détectées. Patientez quelques minutes avant de réessayer.',
          });
          return;
        }
        if (sbAdminCheck.code === 'NOT_CONFIGURED' || sbAdminCheck.code === 'UNAVAILABLE') {
          res.status(503).json({
            error: 'Service Supabase Auth temporairement indisponible.',
          });
          return;
        }
        addRiskSignal(ip, 20, 'admin_supabase_auth_failed');
        await sleep(250);
        res.status(401).json({ error: 'Adresse e-mail ou mot de passe incorrect.' });
        return;
      }

      const sb = sbAdminCheck.payload;
      if (!sb.emailVerified) {
        res.status(403).json({
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Votre adresse e-mail n’est pas encore vérifiée dans Supabase Authentication.',
        });
        return;
      }

      const sbConfigured = getSupabaseStatus().configured;
      let remoteRes = sbConfigured
        ? await fetchProfileFromSupabaseResult({ supabaseUid: sb.uid })
        : { ok: false as const, transient: true as const };
      if (sbConfigured && remoteRes.ok && !remoteRes.profile) {
        remoteRes = await fetchProfileFromSupabaseResult({ email: cleanEmail });
      }
      const remoteProfile = remoteRes.ok ? remoteRes.profile : null;

      if (remoteProfile && remoteProfile.status !== 'active') {
        recordSecurityEvent({
          eventType: 'access_denied',
          userEmail: cleanEmail,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: 45,
          decision: 'denied',
          reason: `Connexion administrateur refusée : profil Supabase ${remoteProfile.status}.`,
        });
        res.status(403).json({
          error:
            remoteProfile.suspension_reason ||
            'Ce compte est temporairement restreint. Contactez le support.',
        });
        return;
      }

      const hasVerifiedAdminRole =
        sb.appRole === 'admin' || remoteProfile?.role === 'admin';
      if (!hasVerifiedAdminRole) {
        recordSecurityEvent({
          eventType: 'access_denied',
          userEmail: cleanEmail,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: 50,
          decision: 'denied',
          reason: 'Connexion administrateur refusée : rôle admin absent dans Supabase Auth et public.profiles.',
        });
        res.status(403).json({
          error: 'Accès refusé : ce compte ne possède pas le rôle administrateur vérifié dans Supabase.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const displayName = (
        account?.name ||
        remoteProfile?.display_name ||
        sb.name ||
        'King Yvan'
      )
        .trim()
        .slice(0, 80);
      account = {
        ...(account ?? {}),
        id: `user_sb_${crypto.createHash('sha256').update(sb.uid).digest('hex').slice(0, 12)}`,
        supabaseUid: sb.uid,
        name: displayName,
        firstName: account?.firstName || sb.firstName,
        lastName: account?.lastName || sb.lastName,
        phone: account?.phone || remoteProfile?.phone || sb.phone,
        handle: account?.handle || remoteProfile?.handle || '@kingyvan',
        email: cleanEmail,
        role: 'admin',
        status: 'active',
        passwordHash: '', // Never store ADMIN_PASSWORD hash in local store
        emailVerified: true,
        isDemoAccount: false,
        createdAt: account?.createdAt || remoteProfile?.created_at || nowIso,
        updatedAt: nowIso,
        lastActiveAt: nowIso,
      };
      upsertAccount(account);
      await upsertProfileInSupabase(
        {
          supabase_uid: sb.uid,
          email: account.email,
          display_name: account.name,
          handle: account.handle,
          phone: account.phone ?? null,
          role: 'admin',
          status: 'active',
          email_verified: true,
          auth_provider: 'supabase',
        },
        { preserveExistingRole: false },
      );
      valid = true;
      authProvider = 'supabase';
      supabaseSession = sbAdminCheck.session;
    } else {
      // 2. Non-ADMIN_EMAIL users: authenticate against Supabase Auth first when configured
      if (isSupabaseAuthVerifierConfigured()) {
        const sbCheck = await verifySupabaseUserPasswordWithUser(cleanEmail, cleanPass);
        if (sbCheck.ok) {
          const sb = sbCheck.payload;
          if (!sb.emailVerified) {
            recordSecurityEvent({
              eventType: 'access_denied',
              userEmail: cleanEmail,
              ip,
              endpoint: req.path,
              method: req.method,
              riskScore: 15,
              decision: 'denied',
              reason: 'Connexion refusée : adresse e-mail Supabase non vérifiée.',
            });
            res.status(403).json({
              code: 'EMAIL_NOT_VERIFIED',
              error:
                'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien de confirmation reçu par e-mail avant de vous connecter.',
            });
            return;
          }
          const nowIso = new Date().toISOString();
          const sbConfigured = getSupabaseStatus().configured;
          let remoteRes = sbConfigured
            ? await fetchProfileFromSupabaseResult({ supabaseUid: sb.uid })
            : { ok: false as const, transient: true as const };
          if (sbConfigured && remoteRes.ok && !remoteRes.profile) {
            remoteRes = await fetchProfileFromSupabaseResult({ email: cleanEmail });
          }
          const remoteProfile = remoteRes.ok ? remoteRes.profile : null;
          const displayName = (
            account?.name ||
            remoteProfile?.display_name ||
            sb.name ||
            cleanEmail.split('@')[0] ||
            'Utilisateur'
          )
            .trim()
            .slice(0, 80);
          const rawHandle = displayName
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '.')
            .replace(/^\.+|\.+$/g, '');
          const isBrandNewSbAccount = !account && !remoteProfile;
          account = account
            ? {
                ...account,
                supabaseUid: account.supabaseUid || sb.uid,
                emailVerified: true,
                phone: account.phone || remoteProfile?.phone || sb.phone,
                role: resolveAuthoritativeRole({
                  appRole: sb.appRole,
                  remoteProfileRole: remoteProfile?.role,
                  fallbackRole: account.role,
                }),
                status: remoteProfile ? remoteProfile.status : account.status,
                suspensionReason: remoteProfile
                  ? remoteProfile.suspension_reason || undefined
                  : account.suspensionReason,
                updatedAt: nowIso,
                lastActiveAt: nowIso,
              }
            : {
                id: `user_sb_${crypto.createHash('sha256').update(sb.uid).digest('hex').slice(0, 12)}`,
                supabaseUid: sb.uid,
                name: displayName,
                firstName: sb.firstName,
                lastName: sb.lastName,
                phone: remoteProfile?.phone || sb.phone,
                handle: remoteProfile?.handle || `@${rawHandle || 'client'}`,
                email: remoteProfile?.email || cleanEmail,
                role: resolveAuthoritativeRole({
                  appRole: sb.appRole,
                  remoteProfileRole: remoteProfile?.role,
                }),
                status: remoteProfile?.status || 'active',
                suspensionReason: remoteProfile?.suspension_reason || undefined,
                passwordHash: '',
                emailVerified: true,
                createdAt: remoteProfile?.created_at || nowIso,
                updatedAt: nowIso,
                lastActiveAt: nowIso,
              };
          upsertAccount(account);
          await upsertProfileInSupabase(
            {
              supabase_uid: sb.uid,
              email: account.email,
              display_name: account.name,
              handle: account.handle,
              phone: account.phone ?? null,
              role: account.role,
              status: account.status,
              email_verified: true,
              auth_provider: 'supabase',
            },
            { preserveExistingRole: !remoteRes.ok && !isBrandNewSbAccount },
          );
          valid = true;
          authProvider = 'supabase';
          supabaseSession = sbCheck.session;
        } else if (sbCheck.code === 'EMAIL_NOT_VERIFIED') {
          res.status(403).json({
            code: 'EMAIL_NOT_VERIFIED',
            error:
              'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien de confirmation reçu par e-mail avant de vous connecter.',
          });
          return;
        } else if (sbCheck.code === 'ACCOUNT_BANNED') {
          res.status(403).json({
            error: 'Ce compte est temporairement restreint. Contactez l’administrateur.',
          });
          return;
        } else if (sbCheck.code === 'RATE_LIMITED') {
          res.status(429).json({
            error: 'Trop de tentatives détectées. Patientez quelques minutes avant de réessayer.',
          });
          return;
        } else if (sbCheck.code === 'UNAVAILABLE' || sbCheck.code === 'NOT_CONFIGURED') {
          res.status(503).json({
            error: 'Service d’authentification Supabase temporairement indisponible. Vérifiez la configuration et réessayez.',
          });
          return;
        }
      } else if (isServerlessRuntime()) {
        res.status(503).json({
          error: 'Supabase Auth n’est pas configuré sur le serveur Vercel (variables SUPABASE_URL / SUPABASE_ANON_KEY manquantes).',
        });
        return;
      }

      // 3. Fallback for local accounts only outside Vercel serverless
      if (!valid && !isServerlessRuntime() && account && account.passwordHash) {
        valid = verifyPassword(cleanPass, account.passwordHash);
        authProvider = 'local';
      }
    }

    if (!account || !valid) {
      const { score } = addRiskSignal(ip, 15, 'auth_login_failed');
      if (score >= 85) {
        createBlockRecord({
          entityType: 'ip_temp',
          target: hashIpKey(ip),
          targetLabel: 'Tentatives répétées de connexion',
          reason: 'Échecs multiples de connexion (protection anti force brute).',
          riskScore: score,
          permanent: false,
          durationMinutes: 15,
          createdBy: 'auto-bruteforce',
        });
      }
      const ev = recordSecurityEvent({
        eventType: 'auth_login_failed',
        userEmail: cleanEmail,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: score,
        decision: score >= 85 ? 'temp_blocked' : 'denied',
        reason: 'Échec de connexion (e-mail ou mot de passe incorrect).',
      });
      void logSecurityEventToSupabase({
        event_type: ev.eventType,
        ip_masked: ev.ipMasked,
        endpoint: ev.endpoint,
        risk_score: ev.riskScore,
        risk_level: ev.riskLevel,
        decision: ev.decision,
        reason: ev.reason,
      });
      // Constant generic response to prevent account enumeration
      await sleep(220 + Math.min(800, score * 6));
      res.status(401).json({ error: 'Adresse e-mail ou mot de passe incorrect.' });
      return;
    }

    if (!account.emailVerified) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: account.id,
        userEmail: account.email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Connexion refusée : adresse e-mail non vérifiée.',
      });
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error:
          'Votre adresse e-mail n’est pas encore vérifiée. Ouvrez le lien de confirmation reçu par e-mail avant de vous connecter.',
      });
      return;
    }

    if (account.status !== 'active' || isEntityBlocked('user', account.id)) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: account.id,
        userEmail: account.email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 40,
        decision: 'denied',
        reason: `Connexion refusée : compte ${account.status}.`,
      });
      res.status(403).json({
        error:
          account.suspensionReason ||
          'Ce compte est temporairement restreint. Contactez l’administrateur.',
      });
      return;
    }

    clearAccountThrottle('login', cleanEmail);
    const ua = String(req.headers['user-agent'] || '');
    const localTtlHours = isRemembered
      ? account.role === 'admin'
        ? 24
        : 24 * 30
      : account.role === 'admin'
        ? 8
        : 12;

    const { rawToken, session, isNewDevice } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider,
      ip,
      userAgent: ua,
      ttlHours: SESSION_TTL_HOURS,
    });

    account.lastActiveAt = new Date().toISOString();
    account.updatedAt = account.lastActiveAt;
    upsertAccount(account);

    recordSecurityEvent({
      eventType: isNewDevice ? 'auth_unusual_login' : 'auth_login_success',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: isNewDevice ? 22 : 5,
      decision: 'allowed',
      reason: isNewDevice
        ? 'Connexion réussie depuis un nouvel appareil/navigateur.'
        : 'Connexion réussie.',
    });

    const sessionPersisted = await persistSessionAuthoritative(session, account.email);
    if (!sessionPersisted && isServerlessRuntime()) {
      res.status(503).json({
        error: 'Impossible d’enregistrer votre session dans Supabase. Vérifiez la table user_sessions et réessayez.',
      });
      return;
    }
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      isNewDevice,
      ...(supabaseSession ? { supabaseSession } : {}),
      user: sanitizePublicAccount(account),
    });
  });

  // Server-verified direct registration (no OTP step, strict duplicate email rejection, role pinned to client)
  app.post('/api/auth/register', requireSafeOriginHeader, registerLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const body = (req.body || {}) as Record<string, unknown>;

    const botCheck = evaluateFormBotRisk({
      req,
      formName: 'register',
      honeypotValue: body.website_url_hp,
      challengeToken: body.challengeToken,
      email: typeof body.email === 'string' ? body.email : undefined,
      requireChallenge: false,
    });
    if (botCheck.delayMs > 0) await sleep(botCheck.delayMs);
    if (!botCheck.allowed) {
      res.status(botCheck.decision === 'temp_blocked' ? 429 : 400).json({ error: botCheck.reason });
      return;
    }

    const ipRisk = getIpRiskScore(ip);
    if (isTurnstileConfigured() && (ipRisk >= 25 || Boolean(body.turnstileToken))) {
      const captcha = await verifyTurnstileToken(body.turnstileToken, ip);
      if (!captcha.ok) {
        addRiskSignal(ip, 15, 'captcha_failed');
        recordSecurityEvent({
          eventType: 'captcha_failed',
          userEmail: typeof body.email === 'string' ? body.email.trim().toLowerCase() : undefined,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: Math.min(100, ipRisk + 15),
          decision: 'challenged',
          reason: 'Vérification anti-robot échouée (inscription).',
        });
        res.status(captcha.code === 'CAPTCHA_UNAVAILABLE' ? 503 : 400).json({
          code: captcha.code || 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          error: captcha.error,
        });
        return;
      }
    }

    const firstName = typeof body.firstName === 'string' ? body.firstName.trim().slice(0, 50) : '';
    const lastName = typeof body.lastName === 'string' ? body.lastName.trim().slice(0, 50) : '';
    const rawName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const name = rawName || `${firstName} ${lastName}`.trim().slice(0, 80);
    const rawPhone = typeof body.phone === 'string' ? body.phone.replace(/[\s().-]/g, '').slice(0, 24) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const isRemembered = body.rememberMe === true;

    if (!name || !EMAIL_RE.test(email) || password.length < 8 || password.length > 200) {
      res.status(400).json({
        error: 'Nom, adresse e-mail valide et mot de passe (8 caractères minimum) requis.',
      });
      return;
    }
    if (rawPhone && !/^\+?[0-9]{8,15}$/.test(rawPhone)) {
      res.status(400).json({
        error: 'Veuillez saisir un numéro de téléphone valide (8 à 15 chiffres).',
      });
      return;
    }

    // Strict server-side duplicate email check (local store + Supabase profiles when configured)
    const localDup = findAccountByEmail(email);
    const remoteDup = !localDup && getSupabaseStatus().configured
      ? await fetchProfileFromSupabase({ email })
      : null;
    if (localDup || remoteDup) {
      recordSecurityEvent({
        eventType: 'auth_register_failed',
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Tentative d’inscription refusée : adresse e-mail déjà enregistrée.',
      });
      await sleep(200);
      res.status(409).json({
        code: 'EMAIL_EXISTS',
        error: 'Un compte existe déjà avec cette adresse e-mail. Veuillez vous connecter.',
      });
      return;
    }

    let supabaseUid: string | undefined;
    let passwordHash = '';

    // Create confirmed account in Supabase Auth when service_role is configured
    const sbAuthStatus = getSupabaseAuthClientStatus();
    if (sbAuthStatus.hasUrl && sbAuthStatus.hasServiceRoleKey) {
      const created = await createSupabaseConfirmedUser({
        email,
        password,
        name,
        firstName: firstName || undefined,
        lastName: lastName || undefined,
        phone: rawPhone || undefined,
      });
      if (!created.ok) {
        if (created.code === 'EMAIL_EXISTS') {
          recordSecurityEvent({
            eventType: 'auth_register_failed',
            userEmail: email,
            ip,
            endpoint: req.path,
            method: req.method,
            riskScore: 15,
            decision: 'denied',
            reason: 'Tentative d’inscription refusée : adresse e-mail déjà présente dans Supabase Auth.',
          });
          res.status(409).json({
            code: 'EMAIL_EXISTS',
            error: created.error,
          });
          return;
        }
        const status = created.code === 'WEAK_PASSWORD' || created.code === 'INVALID_EMAIL' ? 400 : 503;
        res.status(status).json({
          code: created.code,
          error: created.error,
        });
        return;
      }
      supabaseUid = created.uid;
    } else if (isServerlessRuntime()) {
      res.status(503).json({
        error: 'Inscription indisponible : les variables SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY doivent être configurées sur Vercel.',
      });
      return;
    } else {
      passwordHash = hashPassword(password);
    }

    const now = new Date().toISOString();
    const rawHandle = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '');

    // CRITICAL: Role is strictly hardcoded to 'client' on the server (never read from request body!)
    const accountId = supabaseUid
      ? `user_sb_${crypto.createHash('sha256').update(supabaseUid).digest('hex').slice(0, 12)}`
      : `user_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

    const account: ServerAccountRecord = {
      id: accountId,
      supabaseUid,
      name,
      firstName: firstName || undefined,
      lastName: lastName || undefined,
      phone: rawPhone || undefined,
      handle: `@${rawHandle || 'client'}`,
      email,
      role: 'client',
      status: 'active',
      passwordHash,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    upsertAccount(account);
    if (getSupabaseStatus().configured) {
      const profileUpsert = await upsertProfileInSupabaseResult({
        supabase_uid: account.supabaseUid || null,
        email: account.email,
        display_name: account.name,
        handle: account.handle,
        phone: account.phone ?? null,
        role: 'client',
        status: 'active',
        email_verified: true,
        auth_provider: supabaseUid ? 'supabase' : 'local',
      });
      if (!profileUpsert.ok && isServerlessRuntime()) {
        // Verify whether auth.users trigger already created the profile row
        const existingProfile = await fetchProfileFromSupabase({
          supabaseUid: account.supabaseUid,
          email: account.email,
        });
        if (!existingProfile) {
          res.status(503).json({
            error: 'Impossible d’enregistrer votre profil dans Supabase. Vérifiez la configuration de la base et réessayez.',
          });
          return;
        }
      }
    }

    const { rawToken, session } = createServerSession({
      userId: account.id,
      role: 'client',
      authProvider: supabaseUid ? 'supabase' : 'local',
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
      ttlHours: SESSION_TTL_HOURS,
    });
    const sessionPersisted = await persistSessionAuthoritative(session, account.email);
    if (!sessionPersisted && isServerlessRuntime()) {
      res.status(503).json({
        error: 'Impossible d’enregistrer votre session dans Supabase. Vérifiez la table user_sessions et réessayez.',
      });
      return;
    }
    setSessionCookie(req, res, rawToken, session.expiresAt);

    // Best-effort browser Supabase Auth session tokens so client stays synced without a second login call
    let supabaseSession:
      | { accessToken: string; refreshToken: string; expiresAt?: number }
      | undefined;
    if (supabaseUid && isSupabaseAuthVerifierConfigured()) {
      const sbSignIn = await verifySupabaseUserPasswordWithUser(email, password);
      if (sbSignIn.ok && sbSignIn.session) {
        supabaseSession = sbSignIn.session;
      }
    }

    const ev = recordSecurityEvent({
      eventType: 'auth_register_success',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: supabaseUid
        ? 'Inscription directe confirmée (Supabase Auth) et session ouverte.'
        : 'Inscription directe confirmée et session ouverte.',
    });
    void logSecurityEventToSupabase({
      event_type: ev.eventType,
      ip_masked: ev.ipMasked,
      endpoint: ev.endpoint,
      risk_score: ev.riskScore,
      risk_level: ev.riskLevel,
      decision: ev.decision,
      reason: ev.reason,
    });

    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true,
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      isNewAccount: true,
      ...(supabaseSession ? { supabaseSession } : {}),
      user: sanitizePublicAccount(account),
    });
  });

  function parseOtpPurpose(raw: unknown): OtpPurpose | null {
    return raw === 'signup' || raw === 'recovery' ? raw : null;
  }

  // Server-authoritative OTP cooldown & remaining sends lookup (survives reload / new browser)
  app.post('/api/auth/otp/status', requireSafeOriginHeader, formGuardLimiter, (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const purpose = parseOtpPurpose(body.purpose);
    res.setHeader('Cache-Control', 'no-store');
    if (!EMAIL_RE.test(email) || !purpose) {
      res.status(400).json({ error: 'Paramètres invalides.' });
      return;
    }
    const status = getOtpCooldownStatus(purpose, email);
    const ipRisk = getIpRiskScore(getClientIp(req));
    res.json({
      ok: true,
      cooldownSeconds: status.cooldownSeconds,
      expiresInSeconds: status.expiresInSeconds,
      remainingSends: status.remainingSends,
      remainingAttempts: Math.max(0, OTP_POLICY.maxVerifyAttempts - status.attempts),
      captchaRequired: isTurnstileConfigured() && ipRisk >= 30,
    });
  });

  // Persistent OTP send guard (60s cooldown, 3/15min email, 5/15min IP, honeypot, optional Turnstile)
  app.post('/api/auth/otp/request-guard', requireSafeOriginHeader, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const purpose = parseOtpPurpose(body.purpose);

    if (!EMAIL_RE.test(email) || !purpose) {
      res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
      return;
    }

    const botCheck = evaluateFormBotRisk({
      req,
      formName: `otp_${purpose}`,
      honeypotValue: body.website_url_hp,
      challengeToken: body.challengeToken,
      email,
      requireChallenge: false,
    });
    if (botCheck.delayMs > 0) await sleep(botCheck.delayMs);
    if (!botCheck.allowed) {
      res.status(botCheck.decision === 'temp_blocked' ? 429 : 400).json({ error: botCheck.reason });
      return;
    }

    // Verify Cloudflare Turnstile whenever secret is configured and token is supplied OR risk is elevated
    const ipRisk = getIpRiskScore(ip);
    const mustVerifyCaptcha = isTurnstileConfigured() && (ipRisk >= 25 || Boolean(body.turnstileToken));
    if (mustVerifyCaptcha) {
      const captcha = await verifyTurnstileToken(body.turnstileToken, ip);
      if (!captcha.ok) {
        addRiskSignal(ip, 15, 'captcha_failed');
        recordSecurityEvent({
          eventType: 'captcha_failed',
          userEmail: email,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: Math.min(100, ipRisk + 15),
          decision: 'challenged',
          reason: `Vérification anti-robot échouée (${purpose}).`,
        });
        res.status(captcha.code === 'CAPTCHA_UNAVAILABLE' ? 503 : 400).json({
          code: captcha.code || 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          error: captcha.error,
        });
        return;
      }
    }

    const reserve = checkAndReserveOtpSend({ purpose, email, ip });
    if (!reserve.allowed) {
      const evScore = Math.min(100, ipRisk + (reserve.code === 'COOLDOWN' ? 5 : 18));
      addRiskSignal(ip, reserve.code === 'COOLDOWN' ? 3 : 12, `otp_limit:${reserve.code}`);
      recordSecurityEvent({
        eventType: 'otp_rate_limited',
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: evScore,
        decision: 'temp_blocked',
        reason: `Envoi de code limité (${purpose} : ${reserve.code}).`,
      });
      res.setHeader('Retry-After', String(reserve.retryAfterSeconds));
      res.setHeader('Cache-Control', 'no-store');
      res.status(429).json({
        code: reserve.code,
        retryAfterSeconds: reserve.retryAfterSeconds,
        error: reserve.error,
        captchaRequired: isTurnstileConfigured() && evScore >= 25,
      });
      return;
    }

    recordSecurityEvent({
      eventType: 'otp_requested',
      userEmail: email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: `Demande de code de vérification (${purpose}) autorisée (réponse neutre).`,
    });

    await sleep(180);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      cooldownSeconds: reserve.cooldownSeconds,
      expiresInSeconds: reserve.expiresInSeconds,
      remainingSends: reserve.remainingSends,
      message:
        purpose === 'recovery'
          ? 'Si un compte est associé à cette adresse e-mail, un code de vérification à 6 chiffres vient d’être envoyé.'
          : 'Un code de vérification à 6 chiffres a été envoyé à votre adresse e-mail.',
    });
  });

  // Server-side 6-digit OTP verification proxy (enforces 5-min TTL, single-use, 5-attempt lockout, purpose binding)
  app.post('/api/auth/otp/verify', requireSafeOriginHeader, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const purpose = parseOtpPurpose(body.purpose);
    const rawCode = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';

    res.setHeader('Cache-Control', 'no-store');
    if (!EMAIL_RE.test(email) || !purpose) {
      res.status(400).json({ error: 'Paramètres de vérification invalides.' });
      return;
    }
    if (!/^\d{6}$/.test(rawCode)) {
      res.status(400).json({ code: 'OTP_INVALID', error: 'Code incorrect. Vérifiez votre saisie.' });
      return;
    }

    // Check persistent TTL, consumed flag, attempts < 5, and IP verify limit
    const allowedCheck = checkOtpVerifyAllowed({ purpose, email, ip });
    if (!allowedCheck.allowed) {
      const eventType =
        allowedCheck.code === 'OTP_EXPIRED'
          ? 'otp_expired'
          : allowedCheck.code === 'OTP_IP_RATE_LIMIT' || allowedCheck.code === 'OTP_LOCKED'
            ? 'otp_rate_limited'
            : 'otp_failed';
      recordSecurityEvent({
        eventType,
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: allowedCheck.code === 'OTP_LOCKED' ? 35 : 15,
        decision: allowedCheck.code === 'OTP_IP_RATE_LIMIT' ? 'temp_blocked' : 'denied',
        reason: `Vérification refusée (${purpose} : ${allowedCheck.code}).`,
      });
      if (allowedCheck.retryAfterSeconds) {
        res.setHeader('Retry-After', String(allowedCheck.retryAfterSeconds));
      }
      const status =
        allowedCheck.code === 'OTP_LOCKED' || allowedCheck.code === 'OTP_IP_RATE_LIMIT'
          ? 429
          : 400;
      res.status(status).json({
        code: allowedCheck.code,
        error: allowedCheck.error,
        retryAfterSeconds: allowedCheck.retryAfterSeconds,
      });
      return;
    }

    // Verify strictly against official Supabase Auth (never stores or logs the code)
    const sbVerify = await verifySupabaseEmailOtp({ email, code: rawCode, purpose });
    if (!sbVerify.ok) {
      if (sbVerify.code === 'SUPABASE_UNAVAILABLE') {
        res.status(503).json({ code: sbVerify.code, error: sbVerify.error });
        return;
      }
      const outcome = recordOtpVerifyOutcome({ purpose, email, ip, success: false });
      addRiskSignal(ip, outcome.locked ? 25 : 8, 'otp_verify_failed');
      recordSecurityEvent({
        eventType: sbVerify.code === 'OTP_EXPIRED' ? 'otp_expired' : 'otp_failed',
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: outcome.locked ? 40 : 15,
        decision: outcome.locked ? 'temp_blocked' : 'denied',
        reason: outcome.locked
          ? `Code invalidé après ${OTP_POLICY.maxVerifyAttempts} tentatives incorrectes (${purpose}).`
          : `Tentative de vérification échouée (${purpose}).`,
      });
      await sleep(220 + outcome.attempts * 150);
      if (outcome.locked) {
        res.status(429).json({
          code: 'OTP_LOCKED',
          remainingAttempts: 0,
          error: 'Trop de tentatives. Veuillez recommencer.',
        });
        return;
      }
      res.status(400).json({
        code: sbVerify.code,
        remainingAttempts: Math.max(0, OTP_POLICY.maxVerifyAttempts - outcome.attempts),
        error: sbVerify.error,
      });
      return;
    }

    // Mark code consumed (single-use) immediately in persistent store
    recordOtpVerifyOutcome({ purpose, email, ip, success: true });
    recordSecurityEvent({
      eventType: 'otp_verified',
      userId: sbVerify.uid,
      userEmail: email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 0,
      decision: 'allowed',
      reason: `Vérification réussie (${purpose}).`,
    });

    res.json({
      ok: true,
      purpose,
      message: 'Vérification réussie.',
      accessToken: sbVerify.accessToken,
      refreshToken: sbVerify.refreshToken,
    });
  });

  // Rate-limit & anti-bot guard for resending verification emails (anti-enumeration, persistent 60s + 3/15m + 5/15m IP)
  app.post('/api/auth/verification-resend-check', requireSafeOriginHeader, resendVerifyLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const botCheck = evaluateFormBotRisk({
      req,
      formName: 'verify_resend',
      honeypotValue: body.website_url_hp,
      challengeToken: body.challengeToken,
      email,
      requireChallenge: false,
    });
    if (botCheck.delayMs > 0) await sleep(botCheck.delayMs);
    if (!botCheck.allowed) {
      res.status(botCheck.decision === 'temp_blocked' ? 429 : 400).json({ error: botCheck.reason });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
      return;
    }
    const reserve = checkAndReserveOtpSend({ purpose: 'signup', email, ip });
    if (!reserve.allowed) {
      res.setHeader('Retry-After', String(reserve.retryAfterSeconds));
      res.status(429).json({
        code: reserve.code,
        retryAfterSeconds: reserve.retryAfterSeconds,
        error: reserve.error,
      });
      return;
    }
    recordSecurityEvent({
      eventType: 'otp_requested',
      userEmail: email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: 'Demande de renvoi de vérification autorisée (réponse générique).',
    });
    await sleep(180);
    res.json({
      ok: true,
      cooldownSeconds: reserve.cooldownSeconds,
      expiresInSeconds: reserve.expiresInSeconds,
      remainingSends: reserve.remainingSends,
      message:
        'Si un compte non vérifié existe pour cette adresse, un nouveau code de vérification peut être envoyé.',
    });
  });

  // Password reset request (anti-enumeration + honeypot + persistent 60s + 3/15m email + 5/15m IP + optional Turnstile)
  app.post('/api/auth/forgot-password', requireSafeOriginHeader, forgotLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const botCheck = evaluateFormBotRisk({
      req,
      formName: 'forgot_password',
      honeypotValue: body.website_url_hp,
      challengeToken: body.challengeToken,
      email,
      requireChallenge: false,
    });
    if (botCheck.delayMs > 0) await sleep(botCheck.delayMs);
    if (!botCheck.allowed) {
      res.status(botCheck.decision === 'temp_blocked' ? 429 : 400).json({ error: botCheck.reason });
      return;
    }

    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Veuillez saisir une adresse e-mail valide.' });
      return;
    }

    const ipRisk = getIpRiskScore(ip);
    if (isTurnstileConfigured() && (ipRisk >= 25 || Boolean(body.turnstileToken))) {
      const captcha = await verifyTurnstileToken(body.turnstileToken, ip);
      if (!captcha.ok) {
        addRiskSignal(ip, 15, 'captcha_failed');
        recordSecurityEvent({
          eventType: 'captcha_failed',
          userEmail: email,
          ip,
          endpoint: req.path,
          method: req.method,
          riskScore: Math.min(100, ipRisk + 15),
          decision: 'challenged',
          reason: 'Vérification anti-robot échouée (récupération mot de passe).',
        });
        res.status(captcha.code === 'CAPTCHA_UNAVAILABLE' ? 503 : 400).json({
          code: captcha.code || 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          error: captcha.error,
        });
        return;
      }
    }

    const reserve = checkAndReserveOtpSend({ purpose: 'recovery', email, ip });
    if (!reserve.allowed) {
      recordSecurityEvent({
        eventType: 'otp_rate_limited',
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: Math.min(100, ipRisk + 12),
        decision: 'temp_blocked',
        reason: `Demande de récupération limitée (${reserve.code}).`,
      });
      res.setHeader('Retry-After', String(reserve.retryAfterSeconds));
      res.status(429).json({
        code: reserve.code,
        retryAfterSeconds: reserve.retryAfterSeconds,
        error: reserve.error,
        captchaRequired: isTurnstileConfigured() && ipRisk + 12 >= 25,
      });
      return;
    }

    recordSecurityEvent({
      eventType: 'auth_password_reset_request',
      userEmail: email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: 'Demande de récupération reçue (réponse générique anti-énumération).',
    });

    await sleep(220);
    // Identical message whether account exists or not!
    res.json({
      ok: true,
      cooldownSeconds: reserve.cooldownSeconds,
      expiresInSeconds: reserve.expiresInSeconds,
      remainingSends: reserve.remainingSends,
      message:
        'Si un compte est associé à cette adresse e-mail, un code de vérification à 6 chiffres a été envoyé.',
    });
  });

  // Form anti-bot verification endpoint (used by NewProjectWizard & DiscussionsView)
  app.post('/api/security/verify-submission', requireSafeOriginHeader, formGuardLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const formName =
      typeof body.formName === 'string' ? body.formName.replace(/[^\w-]/g, '').slice(0, 40) : 'form';
    const check = evaluateFormBotRisk({
      req,
      formName,
      honeypotValue: body.website_url_hp,
      challengeToken: body.challengeToken,
      email: req.authCtx?.email,
      requireChallenge: false,
    });
    if (check.delayMs > 0) await sleep(check.delayMs);
    if (!check.allowed) {
      res.status(check.decision === 'temp_blocked' ? 429 : 400).json({
        ok: false,
        error: check.reason || 'Vérification anti-robot échouée.',
        decision: check.decision,
      });
      return;
    }
    res.json({ ok: true, decision: check.decision });
  });

  // Current authenticated user
  app.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    ensureCsrfCookie(req, res);
    const ctx = req.authCtx!;
    res.json({
      user: ctx.account
        ? sanitizePublicAccount(ctx.account)
        : {
            id: ctx.userId,
            name: ctx.name,
            email: ctx.email,
            role: ctx.role,
            status: 'active',
            emailVerified: ctx.emailVerified,
          },
      authProvider: ctx.authProvider,
      sessionId: ctx.session?.id,
    });
  });

  // Sliding session renewal (rotates token & refreshes HttpOnly cookie for 7 days)
  app.post('/api/auth/refresh', requireSafeOriginHeader, requireAuth, async (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    if (!ctx.account) {
      res.status(401).json({ error: 'Session invalide.' });
      return;
    }
    if (ctx.account.status !== 'active' || isEntityBlocked('user', ctx.account.id)) {
      clearSessionCookie(req, res);
      res.status(403).json({ error: 'Compte restreint.' });
      return;
    }
    if (ctx.rawToken.startsWith('ky_')) {
      revokeSessionByRawToken(ctx.rawToken, 'Renouvellement de session');
      await revokeSessionInSupabase(sha256Hex(ctx.rawToken));
    }
    const { rawToken, session } = createServerSession({
      userId: ctx.account.id,
      role: ctx.account.role,
      authProvider: ctx.authProvider,
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
      ttlHours: SESSION_TTL_HOURS,
    });
    const sessionPersisted = await persistSessionAuthoritative(session, ctx.account.email);
    if (!sessionPersisted && isServerlessRuntime()) {
      res.status(503).json({
        error: 'Impossible de renouveler votre session dans Supabase.',
      });
      return;
    }
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: sanitizePublicAccount(ctx.account),
    });
  });

  // Logout (revokes server session token & clears HttpOnly cookie)
  app.post('/api/auth/logout', requireSafeOriginHeader, async (req: Request, res: Response) => {
    const ctx = req.authCtx;
    if (ctx?.rawToken && ctx.rawToken.startsWith('ky_')) {
      revokeSessionByRawToken(ctx.rawToken, 'Déconnexion utilisateur');
      await revokeSessionInSupabase(sha256Hex(ctx.rawToken));
    }
    clearSessionCookie(req, res);
    if (ctx) {
      recordSecurityEvent({
        eventType: 'auth_logout',
        userId: ctx.userId,
        userEmail: ctx.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 0,
        decision: 'allowed',
        reason: 'Déconnexion et révocation de session.',
      });
    }
    res.json({ ok: true });
  });

  // Revoke all sessions of the authenticated user (compromised account recovery)
  app.post('/api/auth/revoke-all', requireSafeOriginHeader, requireAuth, async (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    const count = revokeAllSessionsForUser(ctx.userId, 'Révocation globale demandée par le titulaire');
    if (ctx.account?.supabaseUid) {
      revokeAllSessionsForUser(ctx.account.supabaseUid, 'Révocation globale demandée par le titulaire');
    }
    if (ctx.email) {
      await revokeAllUserSessionsInSupabase(ctx.email);
    }
    await revokeAllUserSessionsInSupabase(ctx.userId);
    const { supabaseAccessToken } = (req.body || {}) as { supabaseAccessToken?: unknown };
    if (typeof supabaseAccessToken === 'string' && supabaseAccessToken.length > 40) {
      await revokeSupabaseSessionsGlobal(supabaseAccessToken);
    }
    clearSessionCookie(req, res);
    recordSecurityEvent({
      eventType: 'auth_session_revoked',
      userId: ctx.userId,
      userEmail: ctx.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 20,
      decision: 'allowed',
      reason: `${count} session(s) révoquée(s) globalement.`,
    });
    res.json({ ok: true, revokedCount: count });
  });

  // Change own email and/or password (re-verifies current password + blocks duplicate emails + revokes other sessions)
  app.post('/api/auth/change-password', requireSafeOriginHeader, requireAuth, loginLimiter, async (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    const { currentPassword, newPassword, newEmail } = (req.body || {}) as {
      currentPassword?: unknown;
      newPassword?: unknown;
      newEmail?: unknown;
    };
    const account = ctx.account || findAccountById(ctx.userId);
    if (!account) {
      res.status(404).json({ error: 'Compte introuvable.' });
      return;
    }

    const cur = typeof currentPassword === 'string' ? currentPassword : '';
    const nextPw = typeof newPassword === 'string' ? newPassword.trim() : '';
    const cleanNewEmail = typeof newEmail === 'string' ? newEmail.trim().toLowerCase() : '';
    const wantsEmailChange = Boolean(cleanNewEmail && cleanNewEmail !== account.email.trim().toLowerCase());
    const wantsPasswordChange = Boolean(nextPw);

    if (!wantsEmailChange && !wantsPasswordChange) {
      res.status(400).json({
        error: 'Veuillez renseigner un nouvel e-mail ou un nouveau mot de passe.',
      });
      return;
    }
    if (wantsEmailChange && !EMAIL_RE.test(cleanNewEmail)) {
      res.status(400).json({ error: 'Veuillez saisir une nouvelle adresse e-mail valide.' });
      return;
    }
    if (wantsPasswordChange && (nextPw.length < 8 || nextPw.length > 200)) {
      res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
      return;
    }

    // Re-verify current password strictly on server
    let currentValid = false;
    if (ctx.authProvider === 'local') {
      currentValid = verifyPassword(cur, account.passwordHash);
    } else if (ctx.authProvider === 'supabase') {
      currentValid = await verifySupabaseUserPassword(account.email, cur);
    }
    if (!currentValid) {
      recordSecurityEvent({
        eventType: 'auth_login_failed',
        userId: ctx.userId,
        userEmail: account.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 30,
        decision: 'denied',
        reason: 'Mise à jour des identifiants refusée : mot de passe actuel incorrect.',
      });
      res.status(403).json({ error: 'Mot de passe actuel incorrect.' });
      return;
    }

    // Reject duplicate email
    if (wantsEmailChange) {
      const conflict = findAccountByEmail(cleanNewEmail);
      if (conflict && conflict.id !== account.id) {
        res.status(409).json({
          code: 'EMAIL_EXISTS',
          error: 'Cette adresse e-mail est déjà utilisée par un autre compte.',
        });
        return;
      }
    }

    // Keep Supabase Auth in sync when account has a supabaseUid
    if (account.supabaseUid) {
      const sbPatch: { email?: string; password?: string } = {};
      if (wantsEmailChange) sbPatch.email = cleanNewEmail;
      if (wantsPasswordChange) sbPatch.password = nextPw;
      const sbRes = await updateSupabaseAdminCredentials(account.supabaseUid, sbPatch);
      if (!sbRes.ok) {
        if (sbRes.code === 'NOT_CONFIGURED') {
          res.status(400).json({
            code: 'SUPABASE_MANAGED',
            error: 'Modifiez vos identifiants via la session Supabase Auth sécurisée.',
          });
          return;
        }
        res.status(sbRes.code === 'EMAIL_EXISTS' ? 409 : 503).json({
          code: sbRes.code,
          error: sbRes.error,
        });
        return;
      }
    }

    if (wantsEmailChange) {
      account.email = cleanNewEmail;
      account.emailVerified = true;
    }
    if (wantsPasswordChange && ctx.authProvider === 'local') {
      account.passwordHash = hashPassword(nextPw);
    }
    account.updatedAt = new Date().toISOString();
    upsertAccount(account);

    if (account.supabaseUid || wantsEmailChange) {
      void upsertProfileInSupabase({
        supabase_uid: account.supabaseUid || null,
        email: account.email,
        display_name: account.name,
        role: account.role,
        status: account.status,
        email_verified: account.emailVerified,
        auth_provider: account.supabaseUid ? 'supabase' : 'local',
      });
    }

    if (ctx.userId === 'user_admin_demo') {
      markAdminClaimed();
    }
    const revoked = revokeAllSessionsForUser(ctx.userId, 'Mise à jour des identifiants');
    if (account.email) {
      await revokeAllUserSessionsInSupabase(account.email);
    }
    await revokeAllUserSessionsInSupabase(ctx.userId);
    const { rawToken, session } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider: ctx.authProvider,
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
      ttlHours: SESSION_TTL_HOURS,
    });
    const changedLabel =
      wantsEmailChange && wantsPasswordChange
        ? 'E-mail et mot de passe mis à jour'
        : wantsEmailChange
          ? 'Adresse e-mail mise à jour'
          : 'Mot de passe mis à jour';
    recordSecurityEvent({
      eventType: 'auth_password_change',
      userId: ctx.userId,
      userEmail: account.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: `${changedLabel} (${revoked} session(s) précédente(s) révoquée(s)).`,
    });
    const sessionPersisted = await persistSessionAuthoritative(session, account.email);
    if (!sessionPersisted && isServerlessRuntime()) {
      res.status(503).json({
        error: 'Identifiants mis à jour, mais impossible d’ouvrir la nouvelle session dans Supabase. Reconnectez-vous.',
      });
      return;
    }
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: sanitizePublicAccount(account),
    });
  });

  // ---------- ADMIN-ONLY SECURITY CENTER ENDPOINTS ----------

  const adminLimiter = createRateLimiter({
    name: 'admin-security',
    windowMs: 60_000,
    maxRequests: 120,
    riskPointsOnHit: 20,
  });

  app.get('/api/security/overview', adminLimiter, requireAdmin, (_req: Request, res: Response) => {
    const events = listSecurityEvents(120);
    const sessions = listSessionsSafe();
    const blocks = listBlockRecords();
    const accounts = listPublicAccounts();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      integrations: {
        supabaseAuth: getSupabaseAuthClientStatus(),
        supabase: getSupabaseStatus(),
        demoAuthEnabled: isDemoAuthAllowed(),
        envAdminPasswordSet: Boolean(getEnvAdminPassword()),
      },
      summary: {
        totalEvents: events.length,
        highRiskEvents: events.filter((e) => e.riskLevel === 'high' || e.riskLevel === 'critical').length,
        honeypotHits: events.filter((e) => e.eventType === 'honeypot_triggered').length,
        activeSessions: sessions.filter(
          (s) => !s.revokedAt && new Date(s.expiresAt).getTime() > Date.now(),
        ).length,
        activeBlocks: blocks.filter((b) => b.status === 'active').length,
        accountsCount: accounts.length,
      },
      events,
      sessions,
      blocks,
      accounts,
    });
  });

  app.post('/api/security/sessions/:sessionId/revoke', requireSafeOriginHeader, adminLimiter, requireAdmin, async (req: Request, res: Response) => {
    const { sessionId } = req.params;
    const localOk = revokeSessionById(sessionId, `Révoquée par ${req.authCtx!.name}`);
    const remoteOk = await revokeSessionByIdInSupabase(sessionId);
    if (!localOk && !remoteOk) {
      res.status(404).json({ error: 'Session introuvable.' });
      return;
    }
    recordSecurityEvent({
      eventType: 'auth_session_revoked',
      userId: req.authCtx!.userId,
      userEmail: req.authCtx!.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 15,
      decision: 'allowed',
      reason: `Session ${sessionId} révoquée par administrateur.`,
    });
    res.json({ ok: true });
  });

  app.post('/api/security/users/:userId/revoke-all', requireSafeOriginHeader, adminLimiter, requireAdmin, async (req: Request, res: Response) => {
    const { userId } = req.params;
    const count = revokeAllSessionsForUser(userId, `Révocation admin par ${req.authCtx!.name}`);
    const targetAcc = findAccountById(userId);
    await revokeAllUserSessionsInSupabase(userId);
    if (targetAcc?.email) {
      await revokeAllUserSessionsInSupabase(targetAcc.email);
    }
    recordSecurityEvent({
      eventType: 'auth_session_revoked',
      userId: req.authCtx!.userId,
      userEmail: req.authCtx!.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 20,
      decision: 'allowed',
      reason: `Révocation globale de ${count} session(s) pour le compte ${userId}.`,
    });
    res.json({ ok: true, revokedCount: count });
  });

  app.post('/api/security/blocks', requireSafeOriginHeader, adminLimiter, requireAdmin, async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      entityType?: unknown;
      target?: unknown;
      targetLabel?: unknown;
      reason?: unknown;
      permanent?: unknown;
      durationMinutes?: unknown;
    };
    const entityType = body.entityType;
    if (entityType !== 'user' && entityType !== 'session' && entityType !== 'ip_temp') {
      res.status(400).json({ error: 'Type de blocage invalide.' });
      return;
    }
    const target = typeof body.target === 'string' ? body.target.trim().slice(0, 120) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : '';
    if (!target || !reason) {
      res.status(400).json({ error: 'Cible et motif requis.' });
      return;
    }
    const permanent = body.permanent === true && entityType !== 'ip_temp';
    const durationMinutes =
      typeof body.durationMinutes === 'number' && Number.isFinite(body.durationMinutes)
        ? Math.max(1, Math.min(60 * 24 * 30, Math.round(body.durationMinutes)))
        : 60;

    const block = createBlockRecord({
      entityType,
      target,
      targetLabel: typeof body.targetLabel === 'string' ? body.targetLabel : target,
      reason,
      riskScore: permanent ? 95 : 70,
      permanent,
      durationMinutes,
      createdBy: req.authCtx!.email,
    });

    if (entityType === 'user') {
      const targetAcc = findAccountById(target);
      if (targetAcc && targetAcc.role !== 'admin') {
        targetAcc.status = permanent ? 'banned' : 'suspended';
        targetAcc.suspensionReason = reason;
        targetAcc.updatedAt = new Date().toISOString();
        upsertAccount(targetAcc);
      }
      revokeAllSessionsForUser(target, `Compte bloqué : ${reason}`);
    } else if (entityType === 'session') {
      revokeSessionById(target, `Session bloquée : ${reason}`);
    }

    recordSecurityEvent({
      eventType: permanent ? 'entity_banned' : 'entity_temp_blocked',
      userId: req.authCtx!.userId,
      userEmail: req.authCtx!.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: permanent ? 95 : 70,
      decision: permanent ? 'banned' : 'temp_blocked',
      reason: `Blocage ${permanent ? 'permanent' : 'temporaire'} créé (${entityType}) : ${reason}`,
    });

    await upsertBlockInSupabase({
      block_id: block.id,
      entity_type: block.entityType,
      target: block.target,
      reason: block.reason,
      status: block.status,
      permanent: block.permanent,
      expires_at: block.expiresAt ?? null,
      created_by: block.createdBy,
    });
    if (entityType === 'user') {
      await revokeAllUserSessionsInSupabase(target);
      const targetAcc = findAccountById(target);
      if (targetAcc?.email) {
        await revokeAllUserSessionsInSupabase(targetAcc.email);
      }
    } else if (entityType === 'session') {
      await revokeSessionByIdInSupabase(target);
    }
    res.status(201).json({ ok: true, block });
  });

  app.delete('/api/security/blocks/:blockId', requireSafeOriginHeader, adminLimiter, requireAdmin, async (req: Request, res: Response) => {
    const lifted = liftBlockRecord(req.params.blockId, req.authCtx!.email);
    const remoteLifted = await liftBlockInSupabase(req.params.blockId);
    if (!lifted && !remoteLifted) {
      res.status(404).json({ error: 'Blocage introuvable.' });
      return;
    }
    if (lifted?.entityType === 'user') {
      const acc = findAccountById(lifted.target);
      if (acc) {
        acc.status = 'active';
        acc.suspensionReason = undefined;
        acc.updatedAt = new Date().toISOString();
        upsertAccount(acc);
      }
    }
    recordSecurityEvent({
      eventType: 'entity_unblocked',
      userId: req.authCtx!.userId,
      userEmail: req.authCtx!.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: `Blocage ${lifted?.id || req.params.blockId} levé par administrateur.`,
    });
    res.json({ ok: true, block: lifted || { id: req.params.blockId, status: 'lifted' } });
  });

  // Expose risk score snapshot for debugging (admin-only)
  app.get('/api/security/my-risk', requireAuth, (req: Request, res: Response) => {
    res.json({ riskScore: getIpRiskScore(getClientIp(req)) });
  });
}
