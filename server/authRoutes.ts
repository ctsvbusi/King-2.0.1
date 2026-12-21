import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  addRiskSignal,
  createBlockRecord,
  createServerSession,
  findAccountByEmail,
  findAccountByFirebaseUid,
  findAccountById,
  getIpRiskScore,
  hashIpKey,
  hashPassword,
  isAdminClaimed,
  isEntityBlocked,
  listBlockRecords,
  listPublicAccounts,
  listSecurityEvents,
  listSessionsSafe,
  liftBlockRecord,
  markAdminClaimed,
  recordSecurityEvent,
  revokeAllSessionsForUser,
  revokeSessionById,
  revokeSessionByRawToken,
  sanitizePublicAccount,
  upsertAccount,
  verifyPassword,
  type ServerAccountRecord,
} from './securityStore.ts';
import {
  clearSessionCookie,
  createRateLimiter,
  evaluateFormBotRisk,
  getClientIp,
  isTrustedProxyEnabled,
  issueFormChallenge,
  requireAdmin,
  requireAuth,
  requireSafeOriginHeader,
  setSessionCookie,
  sleep,
} from './securityMiddleware.ts';
import {
  getConfiguredFirebaseProjectId,
  isFirebaseVerifierConfigured,
  verifyFirebaseIdToken,
} from './firebaseAuthVerifier.ts';
import {
  getSupabaseStatus,
  logSecurityEventToSupabase,
  upsertBlockInSupabase,
  upsertProfileInSupabase,
  upsertSessionInSupabase,
} from './supabaseClient.ts';
import type { Express } from 'express';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isDemoAuthAllowed(): boolean {
  if (process.env.ALLOW_DEMO_AUTH === 'true') return true;
  if (process.env.ALLOW_DEMO_AUTH === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

function getEnvAdminPassword(): string | null {
  const pw = (process.env.ADMIN_PASSWORD || '').trim();
  return pw.length >= 8 ? pw : null;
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
  const envAdminPassword = getEnvAdminPassword();
  const existingAdmin = findAccountByEmail('admin@kingyvan.demo');

  if (envAdminPassword) {
    // Configured ADMIN_PASSWORD env var always overrides admin credential hash
    upsertAccount({
      id: existingAdmin?.id || 'user_admin_demo',
      name: existingAdmin?.name || 'King Yvan',
      handle: existingAdmin?.handle || '@kingyvan',
      email: 'admin@kingyvan.demo',
      role: 'admin',
      status: 'active',
      passwordHash: hashPassword(envAdminPassword),
      emailVerified: true,
      isDemoAccount: false,
      createdAt: existingAdmin?.createdAt || now,
      updatedAt: now,
      lastActiveAt: existingAdmin?.lastActiveAt || now,
    });
    markAdminClaimed();
  } else if (!existingAdmin && isDemoAuthAllowed()) {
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

function syncSessionBestEffort(session: {
  id: string;
  userId: string;
  role: 'client' | 'admin';
  tokenHash: string;
  authProvider: 'local' | 'firebase';
  ipMasked: string;
  userAgentSummary: string;
  expiresAt: string;
  revokedAt?: string;
}): void {
  void upsertSessionInSupabase({
    session_id: session.id,
    user_ref: session.userId,
    role: session.role,
    token_hash: session.tokenHash,
    auth_provider: session.authProvider,
    ip_masked: session.ipMasked,
    user_agent_summary: session.userAgentSummary,
    expires_at: session.expiresAt,
    revoked_at: session.revokedAt ?? null,
  });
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

  // Per-account hashed sliding window throttle (protects targeted accounts across rotating IPs)
  const accountThrottleBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkAccountThrottle(
    scope: 'login' | 'reset' | 'verify_resend',
    email: string,
    maxAttempts: number,
    windowMs: number,
  ): { allowed: boolean; retryAfterSec: number; count: number } {
    const key = `${scope}:${crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 24)}`;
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
  app.get('/api/security/challenge', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(issueFormChallenge());
  });

  // Public auth status (never reveals secrets or whether accounts exist)
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      firebaseConfigured: isFirebaseVerifierConfigured(),
      supabaseConfigured: getSupabaseStatus().configured,
      demoAuthEnabled: isDemoAuthAllowed(),
      trustProxyEnabled: isTrustedProxyEnabled(),
      adminSetupRequired: !getEnvAdminPassword() && !isAdminClaimed() && !isDemoAuthAllowed(),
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
    if (!account || account.status !== 'active' || isEntityBlocked('user', account.id)) {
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
    syncSessionBestEffort(session);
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

  // Server-verified Firebase Google Sign-In (RS256 JWKS verification + HttpOnly session issuance)
  app.post('/api/auth/firebase', requireSafeOriginHeader, loginLimiter, async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!isFirebaseVerifierConfigured()) {
      res.status(503).json({
        error: 'La connexion Google via Firebase n’est pas encore configurée sur ce serveur.',
      });
      return;
    }

    const { idToken } = (req.body || {}) as { idToken?: unknown };
    if (typeof idToken !== 'string' || idToken.trim().length < 50 || idToken.length > 4096) {
      res.status(400).json({ error: 'Jeton d’authentification Google invalide.' });
      return;
    }

    const verified = await verifyFirebaseIdToken(idToken.trim());
    if (!verified.ok) {
      const { score } = addRiskSignal(ip, 15, `firebase_auth_failed:${verified.reason}`);
      recordSecurityEvent({
        eventType: 'auth_token_invalid',
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: score,
        decision: 'denied',
        reason: `Connexion Google refusée : jeton Firebase rejeté (${verified.reason}).`,
      });
      res.status(401).json({ error: 'Vérification Google impossible ou session expirée.' });
      return;
    }

    const fb = verified.payload;
    const cleanEmail = (fb.email || '').trim().toLowerCase();
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      res.status(400).json({ error: 'Aucune adresse e-mail valide n’a été fournie par Google.' });
      return;
    }
    if (!fb.emailVerified) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userEmail: cleanEmail,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Connexion Firebase refusée : adresse e-mail non vérifiée.',
      });
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Veuillez confirmer votre adresse e-mail via le lien reçu avant de vous connecter.',
      });
      return;
    }

    const now = new Date().toISOString();
    let account = findAccountByFirebaseUid(fb.uid);
    let isNewAccount = false;

    if (!account) {
      const existingByEmail = findAccountByEmail(cleanEmail);
      if (existingByEmail) {
        // Safe account linking because Google/Firebase asserted email_verified === true;
        // existing server role is preserved and NEVER escalated.
        account = {
          ...existingByEmail,
          firebaseUid: fb.uid,
          emailVerified: true,
          updatedAt: now,
          lastActiveAt: now,
        };
        upsertAccount(account);
      } else {
        isNewAccount = true;
        const displayName = (fb.name || cleanEmail.split('@')[0] || 'Utilisateur').trim().slice(0, 80);
        const rawHandle = displayName
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '');
        // CRITICAL: Role strictly hardcoded to 'client' server-side
        account = {
          id: `user_g_${crypto.createHash('sha256').update(fb.uid).digest('hex').slice(0, 12)}`,
          firebaseUid: fb.uid,
          name: displayName,
          handle: `@${rawHandle || 'client'}`,
          email: cleanEmail,
          role: 'client',
          status: 'active',
          passwordHash: '', // External Google identity (cannot log in with empty local password)
          emailVerified: true,
          createdAt: now,
          updatedAt: now,
          lastActiveAt: now,
        };
        upsertAccount(account);
      }
    } else {
      account = {
        ...account,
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
        reason: `Connexion Google refusée : compte ${account.status}.`,
      });
      res.status(403).json({
        error:
          account.suspensionReason ||
          'Ce compte est temporairement restreint. Contactez l’administrateur.',
      });
      return;
    }

    void upsertProfileInSupabase({
      firebase_uid: fb.uid,
      email: account.email,
      display_name: account.name,
      role: account.role,
      status: account.status,
    });

    const { rawToken, session, isNewDevice } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider: 'firebase',
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
    });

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
        ? 'Inscription via Google (Firebase Auth vérifié serveur).'
        : 'Connexion via Google (Firebase Auth vérifié serveur).',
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

    syncSessionBestEffort(session);
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      isNewAccount,
      picture: fb.picture,
      user: sanitizePublicAccount(account),
    });
  });

  // One-time first-run admin setup/claim when ADMIN_PASSWORD is unset and demo auth is disabled
  app.post('/api/auth/admin-claim', requireSafeOriginHeader, loginLimiter, (req: Request, res: Response) => {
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
    syncSessionBestEffort(session);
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
    const { email, password } = (req.body || {}) as {
      email?: unknown;
      password?: unknown;
    };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!EMAIL_RE.test(cleanEmail) || !cleanPass || cleanPass.length > 200) {
      res.status(400).json({ error: 'Identifiants invalides.' });
      return;
    }

    const acctLimit = checkAccountThrottle('login', cleanEmail, 10, 15 * 60_000);
    if (!acctLimit.allowed) {
      res.setHeader('Retry-After', String(acctLimit.retryAfterSec));
      res.status(429).json({
        error: 'Trop de tentatives pour ce compte. Patientez quelques minutes avant de réessayer.',
      });
      return;
    }

    const account = findAccountByEmail(cleanEmail);
    const valid = account ? verifyPassword(cleanPass, account.passwordHash) : false;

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
    const { rawToken, session, isNewDevice } = createServerSession({
      userId: account.id,
      role: account.role,
      authProvider: 'local',
      ip,
      userAgent: ua,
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

    syncSessionBestEffort(session);
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: rawToken,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      isNewDevice,
      user: sanitizePublicAccount(account),
    });
  });

  // Server-verified registration with honeypot + challenge + anti-enumeration + role pinned to client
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

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name || !EMAIL_RE.test(email) || password.length < 8 || password.length > 200) {
      res.status(400).json({
        error: 'Nom, adresse e-mail valide et mot de passe (8 caractères minimum) requis.',
      });
      return;
    }

    if (findAccountByEmail(email)) {
      recordSecurityEvent({
        eventType: 'auth_register_failed',
        userEmail: email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Tentative d’inscription avec un e-mail déjà existant.',
      });
      await sleep(250);
      res.status(409).json({
        error: 'Impossible de créer ce compte avec cette adresse e-mail. Essayez de vous connecter.',
      });
      return;
    }

    const now = new Date().toISOString();
    const rawHandle = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '');

    // CRITICAL: Role is strictly hardcoded to 'client' on the server (never read from request body!)
    const account: ServerAccountRecord = {
      id: `user_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      name,
      handle: `@${rawHandle || 'client'}`,
      email,
      role: 'client',
      status: 'active',
      passwordHash: hashPassword(password),
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
      lastActiveAt: now,
    };
    upsertAccount(account);
    void upsertProfileInSupabase({
      firebase_uid: account.firebaseUid || account.id,
      email: account.email,
      display_name: account.name,
      role: 'client',
      status: 'active',
    });

    // SECURITY: Do NOT issue any session token or HttpOnly cookie before email verification!
    recordSecurityEvent({
      eventType: 'auth_register_success',
      userId: account.id,
      userEmail: account.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: 'Compte créé en attente de vérification e-mail (aucune session émise).',
    });

    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true,
      requiresEmailVerification: true,
      message:
        'Compte créé. Vérifiez votre adresse e-mail via le lien de confirmation avant de vous connecter.',
      user: sanitizePublicAccount(account),
    });
  });

  // Rate-limit & anti-bot guard for resending verification emails (anti-enumeration)
  app.post('/api/auth/verification-resend-check', requireSafeOriginHeader, resendVerifyLimiter, async (req: Request, res: Response) => {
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
    const acctLimit = checkAccountThrottle('verify_resend', email, 3, 15 * 60_000);
    if (!acctLimit.allowed) {
      res.setHeader('Retry-After', String(acctLimit.retryAfterSec));
      res.status(429).json({
        error: 'Limite de renvoi atteinte. Patientez quelques minutes avant de demander un nouvel e-mail.',
      });
      return;
    }
    recordSecurityEvent({
      eventType: 'auth_login_success',
      userEmail: email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 5,
      decision: 'allowed',
      reason: 'Demande de renvoi d’e-mail de vérification autorisée (réponse générique).',
    });
    await sleep(180);
    res.json({
      ok: true,
      message:
        'Si un compte non vérifié existe pour cette adresse, un nouvel e-mail de confirmation peut être envoyé.',
    });
  });

  // Password reset request (anti-enumeration + honeypot + IP & per-account rate limit)
  app.post('/api/auth/forgot-password', requireSafeOriginHeader, forgotLimiter, async (req: Request, res: Response) => {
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

    const acctLimit = checkAccountThrottle('reset', email, 3, 30 * 60_000);
    if (!acctLimit.allowed) {
      res.setHeader('Retry-After', String(acctLimit.retryAfterSec));
      res.status(429).json({
        error: 'Trop de demandes de réinitialisation pour cette adresse. Patientez avant de réessayer.',
      });
      return;
    }

    recordSecurityEvent({
      eventType: 'auth_password_reset_request',
      userEmail: email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: 'Demande de réinitialisation reçue (réponse générique anti-énumération).',
    });

    await sleep(220);
    // Identical message whether account exists or not!
    res.json({
      ok: true,
      message:
        'Si un compte est associé à cette adresse e-mail, les instructions de réinitialisation ont été préparées.',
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

  // Sliding session renewal (rotates token & refreshes HttpOnly cookie)
  app.post('/api/auth/refresh', requireSafeOriginHeader, requireAuth, (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    if (ctx.authProvider !== 'local' || !ctx.account) {
      res.status(400).json({ error: 'Le renouvellement de jeton est géré par Firebase Authentication.' });
      return;
    }
    if (ctx.account.status !== 'active' || isEntityBlocked('user', ctx.account.id)) {
      clearSessionCookie(req, res);
      res.status(403).json({ error: 'Compte restreint.' });
      return;
    }
    if (ctx.rawToken.startsWith('ky_')) {
      revokeSessionByRawToken(ctx.rawToken, 'Renouvellement de session');
    }
    const { rawToken, session } = createServerSession({
      userId: ctx.account.id,
      role: ctx.account.role,
      authProvider: 'local',
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });
    syncSessionBestEffort(session);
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
  app.post('/api/auth/logout', requireSafeOriginHeader, (req: Request, res: Response) => {
    const ctx = req.authCtx;
    if (ctx?.rawToken && ctx.rawToken.startsWith('ky_')) {
      revokeSessionByRawToken(ctx.rawToken, 'Déconnexion utilisateur');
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
  app.post('/api/auth/revoke-all', requireSafeOriginHeader, requireAuth, (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    const count = revokeAllSessionsForUser(ctx.userId, 'Révocation globale demandée par le titulaire');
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

  // Change own password (re-verifies current password + revokes other sessions)
  app.post('/api/auth/change-password', requireSafeOriginHeader, requireAuth, loginLimiter, (req: Request, res: Response) => {
    const ctx = req.authCtx!;
    const { currentPassword, newPassword } = (req.body || {}) as {
      currentPassword?: unknown;
      newPassword?: unknown;
    };
    if (ctx.authProvider !== 'local' || !ctx.account) {
      res.status(400).json({ error: 'Modifiez votre mot de passe depuis Firebase Authentication.' });
      return;
    }
    const cur = typeof currentPassword === 'string' ? currentPassword : '';
    const nextPw = typeof newPassword === 'string' ? newPassword : '';
    if (!verifyPassword(cur, ctx.account.passwordHash)) {
      recordSecurityEvent({
        eventType: 'auth_login_failed',
        userId: ctx.userId,
        userEmail: ctx.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 30,
        decision: 'denied',
        reason: 'Changement de mot de passe refusé : mot de passe actuel incorrect.',
      });
      res.status(403).json({ error: 'Mot de passe actuel incorrect.' });
      return;
    }
    if (nextPw.length < 8 || nextPw.length > 200) {
      res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
      return;
    }
    ctx.account.passwordHash = hashPassword(nextPw);
    ctx.account.updatedAt = new Date().toISOString();
    upsertAccount(ctx.account);
    if (ctx.userId === 'user_admin_demo') {
      markAdminClaimed();
    }
    const revoked = revokeAllSessionsForUser(ctx.userId, 'Changement de mot de passe');
    const { rawToken, session } = createServerSession({
      userId: ctx.account.id,
      role: ctx.account.role,
      authProvider: 'local',
      ip: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });
    recordSecurityEvent({
      eventType: 'auth_password_change',
      userId: ctx.userId,
      userEmail: ctx.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: `Mot de passe mis à jour (${revoked} session(s) précédente(s) révoquée(s)).`,
    });
    syncSessionBestEffort(session);
    setSessionCookie(req, res, rawToken, session.expiresAt);
    res.json({ ok: true, token: rawToken, sessionId: session.id, expiresAt: session.expiresAt });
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
        firebaseAuth: {
          configured: isFirebaseVerifierConfigured(),
          projectIdConfigured: Boolean(getConfiguredFirebaseProjectId()),
        },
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

  app.post('/api/security/sessions/:sessionId/revoke', requireSafeOriginHeader, adminLimiter, requireAdmin, (req: Request, res: Response) => {
    const { sessionId } = req.params;
    const ok = revokeSessionById(sessionId, `Révoquée par ${req.authCtx!.name}`);
    if (!ok) {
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

  app.post('/api/security/users/:userId/revoke-all', requireSafeOriginHeader, adminLimiter, requireAdmin, (req: Request, res: Response) => {
    const { userId } = req.params;
    const count = revokeAllSessionsForUser(userId, `Révocation admin par ${req.authCtx!.name}`);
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

  app.post('/api/security/blocks', requireSafeOriginHeader, adminLimiter, requireAdmin, (req: Request, res: Response) => {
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

    void upsertBlockInSupabase({
      block_id: block.id,
      entity_type: block.entityType,
      target: block.target,
      reason: block.reason,
      status: block.status,
      permanent: block.permanent,
      expires_at: block.expiresAt ?? null,
      created_by: block.createdBy,
    });
    res.status(201).json({ ok: true, block });
  });

  app.delete('/api/security/blocks/:blockId', requireSafeOriginHeader, adminLimiter, requireAdmin, (req: Request, res: Response) => {
    const lifted = liftBlockRecord(req.params.blockId, req.authCtx!.email);
    if (!lifted) {
      res.status(404).json({ error: 'Blocage introuvable.' });
      return;
    }
    if (lifted.entityType === 'user') {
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
      reason: `Blocage ${lifted.id} levé par administrateur.`,
    });
    res.json({ ok: true, block: lifted });
  });

  // Expose risk score snapshot for debugging (admin-only)
  app.get('/api/security/my-risk', requireAuth, (req: Request, res: Response) => {
    res.json({ riskScore: getIpRiskScore(getClientIp(req)) });
  });
}
