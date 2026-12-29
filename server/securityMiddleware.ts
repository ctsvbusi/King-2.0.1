import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  addRiskSignal,
  createBlockRecord,
  findAccountById,
  findAccountBySupabaseUid,
  getIpRiskScore,
  hashIpKey,
  isEntityBlocked,
  isServerlessRuntime,
  recordSecurityEvent,
  SESSION_TTL_SECONDS,
  sha256Hex,
  upsertAccount,
  verifyServerSessionToken,
  type ServerAccountRecord,
  type ServerSessionRecord,
} from './securityStore.ts';
import { verifySupabaseAccessToken } from './supabaseAuthVerifier.ts';
import {
  checkSharedRateLimitInSupabase,
  fetchProfileFromSupabase,
  getSupabaseStatus,
  isEntityBlockedInSupabase,
  logSecurityEventToSupabase,
  lookupSessionInSupabase,
} from './supabaseClient.ts';

// ---------- Secrets & signing keys (env first, CSPRNG in-memory fallback) ----------

const HAS_CONFIGURED_SESSION_SECRET = Boolean(
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 24,
);
const SESSION_SIGNING_SECRET = HAS_CONFIGURED_SESSION_SECRET
  ? process.env.SESSION_SECRET!.trim()
  : crypto.randomBytes(32).toString('hex');

const CHALLENGE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MIN_HUMAN_FILL_MS = 900; // <0.9s fill time raises bot signal (never bans alone)
const usedChallengeNonces = new Map<string, number>();

export const PROD_ALLOWED_ORIGIN = 'https://king-2-0-1.vercel.app';
export const CSRF_COOKIE_NAME = 'djassa_csrf';

export function isProductionRuntime(): boolean {
  if (process.env.VERCEL_ENV === 'production') return true;
  if (process.env.VERCEL === '1' && process.env.VERCEL_ENV !== 'preview' && process.env.VERCEL_ENV !== 'development') {
    return true;
  }
  return process.env.NODE_ENV === 'production';
}

export type AuthSource = 'bearer' | 'cookie' | 'none';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  name: string;
  role: 'client' | 'admin';
  authProvider: 'local' | 'supabase';
  authSource: AuthSource;
  emailVerified: boolean;
  session?: ServerSessionRecord;
  account?: ServerAccountRecord | null;
  rawToken: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authCtx?: AuthenticatedContext | null;
    }
  }
}

export const SESSION_COOKIE_NAME = 'djassa_session';

/**
 * Configures Express `trust proxy` strictly from the TRUST_PROXY env var.
 * Default is `false` so client-spoofed X-Forwarded-For headers are NEVER trusted
 * unless a known reverse proxy (e.g. Cloud Run = `1`, `loopback`, or IP/CIDR list) is explicitly configured.
 */
export function parseTrustProxySetting(): boolean | number | string {
  const raw = (process.env.TRUST_PROXY || '').trim();
  if (!raw) {
    // Vercel sits behind a single edge reverse proxy providing X-Forwarded-Proto & X-Forwarded-For
    return process.env.VERCEL === '1' ? 1 : false;
  }
  if (raw.toLowerCase() === 'false' || raw === '0') {
    return false;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops > 0 && hops <= 10 ? hops : false;
  }
  if (raw.toLowerCase() === 'true') {
    // Refuse blind `trust proxy: true` unless explicitly allowed (default safe: 1 hop)
    return 1;
  }
  return raw;
}

export function isTrustedProxyEnabled(): boolean {
  return parseTrustProxySetting() !== false;
}

export function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  if (isTrustedProxyEnabled()) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    return proto === 'https';
  }
  return false;
}

/**
 * Returns the validated client IP from Express (`req.ip` respects `trust proxy` only).
 * NEVER reads raw spoofable `X-Forwarded-For` directly.
 */
export function getClientIp(req: Request): string {
  const candidate = req.ip || req.socket?.remoteAddress || 'unknown';
  return candidate.replace(/^::ffff:/i, '').trim() || 'unknown';
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || cookieHeader.length > 8192) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key || !val) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Detects whether the request originates from an embedded iframe context.
 * Only in that case should session cookies downgrade from SameSite=Lax to SameSite=None; Secure; Partitioned.
 */
export function isEmbeddedIframeRequest(req: Request): boolean {
  const secFetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
  if (secFetchDest === 'iframe') return true;
  const iframeHint = String(req.headers['x-djassa-iframe'] || '').trim();
  if (iframeHint === '1') return true;
  return false;
}

function buildCookieAttributes(req: Request, maxAgeSec: number, httpOnly: boolean): string[] {
  const secure = isRequestHttps(req) || isProductionRuntime();
  const inIframe = isEmbeddedIframeRequest(req);
  const parts: string[] = ['Path=/'];
  if (httpOnly) parts.push('HttpOnly');
  parts.push(`Max-Age=${maxAgeSec}`);
  if (maxAgeSec <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (secure) {
    parts.push('Secure');
    if (inIframe) {
      parts.push('SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  return parts;
}

export function ensureCsrfCookie(req: Request, res: Response, forceRotate = false): string {
  const existing = parseCookies(req.headers.cookie)[CSRF_COOKIE_NAME];
  const token =
    !forceRotate && existing && /^[A-Za-z0-9_-]{24,128}$/.test(existing)
      ? existing
      : crypto.randomBytes(24).toString('base64url');
  const attrs = buildCookieAttributes(req, SESSION_TTL_SECONDS, false);
  res.append('Set-Cookie', [`${CSRF_COOKIE_NAME}=${encodeURIComponent(token)}`, ...attrs].join('; '));
  return token;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  expiresAtIso: string,
  _options?: { sessionOnly?: boolean },
): void {
  const rawMaxAge = Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000);
  const maxAgeSec = Math.max(60, Math.min(SESSION_TTL_SECONDS, Number.isFinite(rawMaxAge) ? rawMaxAge : SESSION_TTL_SECONDS));
  const attrs = buildCookieAttributes(req, maxAgeSec, true);
  res.append('Set-Cookie', [`${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`, ...attrs].join('; '));
  // Pair every newly issued session cookie with a matching double-submit CSRF cookie
  ensureCsrfCookie(req, res, true);
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isRequestHttps(req) || isProductionRuntime();
  const clearVariants = (name: string, httpOnly: boolean) => {
    const base = [`${name}=`, 'Path=/', 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
    if (httpOnly) base.push('HttpOnly');
    if (secure) {
      // Clear both SameSite=Lax and SameSite=None; Partitioned variants so logout always removes the cookie
      res.append('Set-Cookie', [...base, 'Secure', 'SameSite=Lax'].join('; '));
      res.append('Set-Cookie', [...base, 'Secure', 'SameSite=None', 'Partitioned'].join('; '));
    } else {
      res.append('Set-Cookie', [...base, 'SameSite=Lax'].join('; '));
    }
  };
  clearVariants(SESSION_COOKIE_NAME, true);
  clearVariants(CSRF_COOKIE_NAME, false);
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    return token.length > 10 && token.length < 4096 ? token : null;
  }
  return null;
}

export function extractAuthToken(req: Request): { token: string | null; source: AuthSource } {
  const bearer = extractBearerToken(req);
  if (bearer) return { token: bearer, source: 'bearer' };
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.length > 10 && cookieToken.length < 4096) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: 'none' };
}

// ---------- Security HTTP Headers ----------

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Do not override preview sandbox CSP if already set by preview route
  if (!req.path.startsWith('/previews/')) {
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob: https://apis.google.com https://challenges.cloudflare.com https://esm.sh https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.tailwindcss.com",
        "style-src 'self' 'unsafe-inline' https:",
        "font-src 'self' data: blob: https:",
        "img-src 'self' data: blob: https:",
        "media-src 'self' data: blob: https:",
        "connect-src 'self' data: blob: https: wss://*.supabase.co",
        "frame-src 'self' blob: data: https://accounts.google.com https://challenges.cloudflare.com",
        "worker-src 'self' blob: data:",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        // Allow AI Studio iframe preview while preventing arbitrary clickjacking
        "frame-ancestors 'self' https://*.run.app https://ai.studio https://*.google.com",
      ].join('; '),
    );
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

  if (isRequestHttps(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// ---------- Explicit CORS allowlist (NO wildcard on /api/*; prod strictly locked to king-2-0-1.vercel.app) ----------

function getAllowedOriginSet(req: Request): Set<string> {
  const allowed = new Set<string>();
  allowed.add(PROD_ALLOWED_ORIGIN);

  if (typeof process.env.ALLOWED_ORIGINS === 'string' && process.env.ALLOWED_ORIGINS.trim()) {
    for (const raw of process.env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed === '*') continue;
      try {
        allowed.add(new URL(trimmed).origin.toLowerCase());
      } catch {
        // ignore invalid origin
      }
    }
  }

  // Strictly restrict production CORS to https://king-2-0-1.vercel.app (+ explicit ALLOWED_ORIGINS).
  // Allow same-host / preview hosts only outside production so local dev & AI Studio preview work cleanly.
  if (!isProductionRuntime()) {
    const xfh = req.headers['x-forwarded-host'];
    if (typeof xfh === 'string') {
      for (const h of xfh.split(',')) {
        const host = h.trim().toLowerCase();
        if (host) {
          allowed.add(`https://${host}`);
          allowed.add(`http://${host}`);
        }
      }
    }
    if (typeof req.headers.host === 'string' && req.headers.host.trim()) {
      const host = req.headers.host.trim().toLowerCase();
      allowed.add(`https://${host}`);
      allowed.add(`http://${host}`);
    }
    if (typeof process.env.APP_URL === 'string' && process.env.APP_URL.trim()) {
      try {
        allowed.add(new URL(process.env.APP_URL.trim()).origin.toLowerCase());
      } catch {
        // ignore invalid URL
      }
    }
    for (const vercelHost of [process.env.VERCEL_URL]) {
      if (typeof vercelHost === 'string' && vercelHost.trim()) {
        const cleaned = vercelHost.trim().replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
        if (cleaned) allowed.add(`https://${cleaned}`);
      }
    }
  }
  return allowed;
}

export function isOriginAllowed(req: Request, origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const normalized = parsed.origin.toLowerCase();
    if (isProductionRuntime() && parsed.protocol !== 'https:') return false;
    return getAllowedOriginSet(req).has(normalized);
  } catch {
    return false;
  }
}

export function apiCorsAndOriginMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin) {
    if (isOriginAllowed(req, origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With, X-CSRF-Token, X-Djassa-Iframe, X-File-Name, X-Project-Id, X-Project-Title, X-Allow-Static',
      );
      res.setHeader('Access-Control-Max-Age', '600');
    } else if (req.method === 'OPTIONS') {
      res.status(403).json({ error: 'Origine non autorisée.' });
      return;
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function isMutatingMethod(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

export function requireSafeOriginHeader(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin && !isOriginAllowed(req, origin)) {
    const ip = getClientIp(req);
    recordSecurityEvent({
      eventType: 'access_denied',
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: 45,
      decision: 'denied',
      reason: 'Origine HTTP inter-domaines non autorisée.',
    });
    res.status(403).json({
      errorCode: 'server_error',
      errorOrigin: 'server',
      error: 'Requête inter-origines refusée.',
    });
    return;
  }

  // Referer origin fallback check when Origin is absent on mutating browser requests
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  if (!origin && referer && isMutatingMethod(req.method)) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!isOriginAllowed(req, refOrigin)) {
        res.status(403).json({ error: 'Requête inter-sites refusée (protection CSRF).' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'En-tête Referer invalide.' });
      return;
    }
  }

  // Strict CSRF guard for state-changing requests not authenticated solely by Bearer token
  if (isMutatingMethod(req.method)) {
    const hasBearer = Boolean(extractBearerToken(req));
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const isCookieAuth = req.authCtx?.authSource === 'cookie';
    const hasCustomHeader = String(req.headers['x-requested-with'] || '').trim().length > 0;
    const cookies = parseCookies(req.headers.cookie);
    const hasSessionCookie = Boolean(cookies[SESSION_COOKIE_NAME]);

    if (!hasBearer && secFetchSite === 'cross-site' && !isEmbeddedIframeRequest(req)) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: req.authCtx?.userId,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 55,
        decision: 'denied',
        reason: 'Requête mutante inter-sites refusée (protection CSRF).',
      });
      res.status(403).json({ error: 'Requête inter-sites refusée (protection CSRF).' });
      return;
    }

    if ((isCookieAuth || (hasSessionCookie && !hasBearer)) && !hasCustomHeader) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: req.authCtx?.userId,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 55,
        decision: 'denied',
        reason: 'En-tête CSRF manquant sur requête mutante par cookie.',
      });
      res.status(403).json({ error: 'Vérification CSRF échouée : en-tête requis manquant.' });
      return;
    }

    // Double-submit CSRF token check whenever the server-issued djassa_csrf cookie is present
    const csrfCookie = cookies[CSRF_COOKIE_NAME];
    const csrfHeader = String(req.headers['x-csrf-token'] || '').trim();
    if ((isCookieAuth || (hasSessionCookie && !hasBearer)) && csrfCookie && (!csrfHeader || !timingSafeStringEqual(csrfCookie, csrfHeader))) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: req.authCtx?.userId,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 60,
        decision: 'denied',
        reason: 'Jeton CSRF invalide ou manquant (double-submit).',
      });
      res.status(403).json({ error: 'Jeton de sécurité CSRF invalide. Rechargez la page.' });
      return;
    }
  }
  next();
}

/**
 * Global CSRF guard mounted on `/api` after `attachAuthContext`.
 * Skips safe read methods and server-to-server internal worker callbacks (Bearer token authenticated).
 */
export function csrfProtectionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!isMutatingMethod(req.method)) {
    next();
    return;
  }
  if (req.path.startsWith('/internal/') && extractBearerToken(req)) {
    next();
    return;
  }
  requireSafeOriginHeader(req, res, next);
}

// ---------- Pluggable Sliding-Window Rate Limiter (single-instance memory or shared Supabase store) ----------

export interface RateLimitStore {
  hit(bucketKey: string, windowMs: number, maxRequests: number): Promise<{ allowed: boolean; count: number }>;
  reset(): void;
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 10_000;

function cleanupRateBuckets(now: number, maxAgeMs: number): void {
  if (rateBuckets.size < MAX_RATE_BUCKETS) return;
  for (const [key, bucket] of rateBuckets.entries()) {
    const fresh = bucket.timestamps.filter((t) => now - t < maxAgeMs);
    if (fresh.length === 0) {
      rateBuckets.delete(key);
    } else {
      bucket.timestamps = fresh;
    }
  }
}

export const defaultMemoryRateLimitStore: RateLimitStore = {
  async hit(bucketKey: string, windowMs: number, maxRequests: number) {
    const now = Date.now();
    cleanupRateBuckets(now, windowMs * 2);
    const bucket = rateBuckets.get(bucketKey) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < windowMs);
    if (bucket.timestamps.length >= maxRequests) {
      rateBuckets.set(bucketKey, bucket);
      return { allowed: false, count: bucket.timestamps.length };
    }
    bucket.timestamps.push(now);
    rateBuckets.set(bucketKey, bucket);
    return { allowed: true, count: bucket.timestamps.length };
  },
  reset() {
    rateBuckets.clear();
  },
};

export const defaultSharedRateLimitStore: RateLimitStore = {
  async hit(bucketKey: string, windowMs: number, maxRequests: number) {
    if (getSupabaseStatus().configured) {
      const remote = await checkSharedRateLimitInSupabase({
        bucketKey,
        windowSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
        maxRequests,
      });
      if (remote) return remote;
    }
    return defaultMemoryRateLimitStore.hit(bucketKey, windowMs, maxRequests);
  },
  reset() {
    defaultMemoryRateLimitStore.reset();
  },
};

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  riskPointsOnHit?: number;
  keyFn?: (req: Request) => string;
  store?: RateLimitStore;
}) {
  const store =
    options.store ?? (isServerlessRuntime() ? defaultSharedRateLimitStore : defaultMemoryRateLimitStore);
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const ipKey = hashIpKey(ip);
    const localTempBlock = isEntityBlocked('ip_temp', ipKey);
    if (localTempBlock && !req.path.startsWith('/api/health')) {
      res.setHeader('Retry-After', '120');
      res.status(429).json({
        error: 'Trop de tentatives détectées. Accès temporairement limité.',
        retryAfterSeconds: 120,
      });
      return;
    }

    // Prefer per-user key when authenticated so mobile users sharing a NAT IP aren't penalized
    const defaultKey = req.authCtx?.userId ? `user:${req.authCtx.userId}` : `ip:${ip}`;
    const rawKey = options.keyFn ? options.keyFn(req) : defaultKey;
    const bucketKey = `${options.name}:${sha256Hex(rawKey).slice(0, 20)}`;

    void store
      .hit(bucketKey, options.windowMs, options.maxRequests)
      .then((outcome) => {
        if (!outcome.allowed) {
          const { score } = addRiskSignal(ip, options.riskPointsOnHit ?? 20, `rate_limit:${options.name}`);
          const decision = score >= 80 ? 'temp_blocked' : 'denied';
          if (score >= 80) {
            createBlockRecord({
              entityType: 'ip_temp',
              target: ipKey,
              targetLabel: 'Adresse IP temporairement limitée',
              reason: `Dépassements répétés de limite (${options.name}) combinés à un score de risque élevé.`,
              riskScore: score,
              permanent: false,
              durationMinutes: 15,
              createdBy: 'auto-antibot',
            });
          }
          const ev = recordSecurityEvent({
            eventType: 'rate_limit_exceeded',
            userId: req.authCtx?.userId,
            ip,
            endpoint: req.path,
            method: req.method,
            riskScore: score,
            decision,
            reason: `Limite dépassée sur ${options.name} (${options.maxRequests} req / ${Math.round(options.windowMs / 1000)}s).`,
          });
          void logSecurityEventToSupabase({
            event_type: ev.eventType,
            user_id: null,
            ip_masked: ev.ipMasked,
            endpoint: ev.endpoint,
            risk_score: ev.riskScore,
            risk_level: ev.riskLevel,
            decision: ev.decision,
            reason: ev.reason,
          });
          const retrySec = Math.max(10, Math.ceil(options.windowMs / 1000));
          res.setHeader('Retry-After', String(retrySec));
          res.status(429).json({
            error: 'Trop de requêtes. Veuillez patienter avant de réessayer.',
            retryAfterSeconds: retrySec,
          });
          return;
        }
        next();
      })
      .catch(() => {
        next();
      });
  };
}

export function resetRateLimitsForTests(): void {
  defaultMemoryRateLimitStore.reset();
  usedChallengeNonces.clear();
}

// ---------- Signed Form Challenge & Honeypot Analysis ----------

export function issueFormChallenge(): { token: string; issuedAt: number; expiresAt: number } {
  const issuedAt = Date.now();
  const nonce = crypto.randomBytes(12).toString('base64url');
  const payload = `${issuedAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    issuedAt,
    expiresAt: issuedAt + CHALLENGE_TTL_MS,
  };
}

export function verifyFormChallengeToken(token?: string): {
  valid: boolean;
  elapsedMs: number;
  reason?: string;
} {
  if (!token || typeof token !== 'string') {
    return { valid: false, elapsedMs: -1, reason: 'missing_token' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false, elapsedMs: -1, reason: 'malformed_token' };
  }
  const [tsRaw, nonce, sig] = parts;
  const payload = `${tsRaw}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, elapsedMs: -1, reason: 'invalid_signature' };
  }

  const ts = Number(tsRaw);
  const now = Date.now();
  if (!Number.isFinite(ts) || now - ts > CHALLENGE_TTL_MS || ts > now + 5000) {
    return { valid: false, elapsedMs: -1, reason: 'expired_token' };
  }

  // Prune old nonces
  if (usedChallengeNonces.size > 5000) {
    for (const [k, exp] of usedChallengeNonces.entries()) {
      if (exp <= now) usedChallengeNonces.delete(k);
    }
  }
  if (usedChallengeNonces.has(nonce)) {
    return { valid: false, elapsedMs: -1, reason: 'replayed_token' };
  }
  usedChallengeNonces.set(nonce, now + CHALLENGE_TTL_MS);
  return { valid: true, elapsedMs: Math.max(0, now - ts) };
}

export interface BotCheckOutcome {
  allowed: boolean;
  decision: 'allowed' | 'observed' | 'delayed' | 'challenged' | 'temp_blocked';
  riskScore: number;
  reason?: string;
  delayMs: number;
}

/**
 * Evaluates honeypot + challenge + risk signals proportionally.
 * Rule (PDF Section 10): NEVER permanently ban on a single honeypot hit!
 * Password managers & accessibility tools can trigger false positives.
 */
export function evaluateFormBotRisk(input: {
  req: Request;
  formName: string;
  honeypotValue?: unknown;
  challengeToken?: unknown;
  email?: string;
  requireChallenge?: boolean;
}): BotCheckOutcome {
  const ip = getClientIp(input.req);
  const hpFilled = typeof input.honeypotValue === 'string' && input.honeypotValue.trim().length > 0;
  let score = getIpRiskScore(ip);
  const reasons: string[] = [];

  if (hpFilled) {
    const added = addRiskSignal(ip, 25, `honeypot:${input.formName}`);
    score = added.score;
    reasons.push('Champ piège (honeypot) rempli');
  }

  const tokenStr = typeof input.challengeToken === 'string' ? input.challengeToken : undefined;
  if (tokenStr || input.requireChallenge) {
    const ver = verifyFormChallengeToken(tokenStr);
    if (!ver.valid) {
      // On serverless without a shared SESSION_SECRET env var, per-lambda random secrets
      // will mismatch across invocations: do not falsely penalize legitimate signups.
      const ignoreCrossLambdaMismatch =
        ver.reason === 'invalid_signature' && isServerlessRuntime() && !HAS_CONFIGURED_SESSION_SECRET;
      if (!ignoreCrossLambdaMismatch && (input.requireChallenge || tokenStr)) {
        const pts = ver.reason === 'replayed_token' ? 30 : 12;
        const added = addRiskSignal(ip, pts, `challenge:${ver.reason}`);
        score = added.score;
        reasons.push(`Jeton de formulaire invalide (${ver.reason})`);
      }
    } else if (ver.elapsedMs < MIN_HUMAN_FILL_MS) {
      const added = addRiskSignal(ip, 20, `fast_submit:${input.formName}`);
      score = added.score;
      reasons.push(`Soumission anormalement rapide (${ver.elapsedMs}ms)`);
    }
  }

  // Decide proportional response (never permanent ban from form signals alone)
  if (hpFilled || reasons.length > 0) {
    let decision: BotCheckOutcome['decision'] = 'observed';
    let allowed = true;
    let delayMs = 0;

    if (score >= 80) {
      decision = 'temp_blocked';
      allowed = false;
      createBlockRecord({
        entityType: 'ip_temp',
        target: hashIpKey(ip),
        targetLabel: 'Source suspecte temporairement bloquée',
        reason: `Signaux multiples concordants sur ${input.formName}: ${reasons.join('; ')}`,
        riskScore: score,
        permanent: false,
        durationMinutes: 10,
        appealNote: 'Blocage temporaire automatique (réexamen possible par l’administrateur).',
        createdBy: 'auto-honeypot',
      });
    } else if (hpFilled && score >= 50) {
      decision = 'challenged';
      allowed = false;
      delayMs = 1200;
    } else if (hpFilled) {
      // Single honeypot fill: log silently + gentle delay (protect against password manager false positives!)
      decision = 'delayed';
      allowed = true;
      delayMs = 600;
    } else if (score >= 55) {
      decision = 'challenged';
      allowed = false;
      delayMs = 800;
    }

    const ev = recordSecurityEvent({
      eventType: hpFilled ? 'honeypot_triggered' : 'bot_signal_detected',
      userId: input.req.authCtx?.userId,
      userEmail: input.email,
      ip,
      endpoint: input.req.path,
      method: input.req.method,
      riskScore: score,
      decision,
      reason: reasons.join(' · ') || 'Signal comportemental inhabituel',
      meta: { formName: input.formName, hpFilled },
    });
    void logSecurityEventToSupabase({
      event_type: ev.eventType,
      user_id: null,
      ip_masked: ev.ipMasked,
      endpoint: ev.endpoint,
      risk_score: ev.riskScore,
      risk_level: ev.riskLevel,
      decision: ev.decision,
      reason: ev.reason,
    });

    return {
      allowed,
      decision,
      riskScore: score,
      reason: allowed
        ? undefined
        : decision === 'temp_blocked'
          ? 'Trop de signaux automatisés détectés. Veuillez réessayer dans quelques minutes.'
          : 'Vérification supplémentaire requise. Veuillez actualiser le formulaire et réessayer.',
      delayMs,
    };
  }

  return { allowed: true, decision: 'allowed', riskScore: score, delayMs: 0 };
}

// ---------- Strict Input / Prototype-Pollution Guard ----------

export function hasDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasDangerousKeys(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasDangerousKeys((value as Record<string, unknown>)[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

export function rejectDangerousJsonKeys(req: Request, res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (hasDangerousKeys(req.body)) {
      recordSecurityEvent({
        eventType: 'access_denied',
        userId: req.authCtx?.userId,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 60,
        decision: 'denied',
        reason: 'Charge utile contenant des clés interdites (pollution de prototype).',
      });
      res.status(400).json({ error: 'Données de requête invalides.' });
      return;
    }
  }
  next();
}

// ---------- Server-side Authentication Middleware (NEVER trusts x-king-role / x-king-user-id) ----------

export async function attachAuthContext(req: Request, _res: Response, next: NextFunction): Promise<void> {
  req.authCtx = null;
  const { token, source } = extractAuthToken(req);
  if (!token) {
    next();
    return;
  }

  // 1. Check server-issued opaque session token (hashed lookup, expiration, revocation)
  if (token.startsWith('ky_')) {
    const sbConfigured = getSupabaseStatus().configured;
    const preferSupabaseAuthoritative = isServerlessRuntime() && sbConfigured;

    // Outside serverless (or when Supabase isn't configured), allow fast local session check
    if (!preferSupabaseAuthoritative) {
      const verified = verifyServerSessionToken(token);
      if (verified && !isEntityBlocked('session', verified.session.id)) {
        if (verified.account && !isEntityBlocked('user', verified.account.id)) {
          req.authCtx = {
            userId: verified.account.id,
            email: verified.account.email,
            name: verified.account.name,
            role: verified.account.role,
            authProvider: verified.session.authProvider,
            authSource: source,
            emailVerified: verified.account.emailVerified,
            session: verified.session,
            account: verified.account,
            rawToken: token,
          };
        }
        next();
        return;
      }
    }

    // Authoritative Supabase lookup (Vercel serverless & cold-start hydration across lambdas)
    const tokenHash = sha256Hex(token);
    const remoteSess = sbConfigured ? await lookupSessionInSupabase(tokenHash) : null;
    if (remoteSess) {
      const [sessionBlocked, userBlocked] = await Promise.all([
        isEntityBlockedInSupabase('session', [remoteSess.session_id]),
        isEntityBlockedInSupabase('user', [remoteSess.user_ref]),
      ]);
      if (sessionBlocked || userBlocked || isEntityBlocked('session', remoteSess.session_id)) {
        next();
        return;
      }

      const nowIso = new Date().toISOString();
      const userRef = remoteSess.user_ref.trim();
      const isEmailRef = userRef.includes('@');

      // Always fetch authoritative profile (role, status, email, name) from Supabase when email ref exists
      const remoteProfile = isEmailRef
        ? await fetchProfileFromSupabase({ email: userRef.toLowerCase() })
        : null;

      if (remoteProfile) {
        if (remoteProfile.status !== 'active') {
          next();
          return;
        }
        const computedId = remoteProfile.supabase_uid
          ? `user_sb_${sha256Hex(remoteProfile.supabase_uid).slice(0, 12)}`
          : `user_${sha256Hex(remoteProfile.email).slice(0, 12)}`;
        const hydratedBlocked = await isEntityBlockedInSupabase('user', [computedId]);
        if (hydratedBlocked || isEntityBlocked('user', computedId)) {
          next();
          return;
        }
        const hydrated: ServerAccountRecord = {
          id: computedId,
          supabaseUid: remoteProfile.supabase_uid || undefined,
          name: remoteProfile.display_name || remoteProfile.email.split('@')[0],
          handle: remoteProfile.handle || '@client',
          phone: remoteProfile.phone || undefined,
          email: remoteProfile.email,
          role: remoteProfile.role === 'admin' ? 'admin' : 'client',
          status: remoteProfile.status,
          passwordHash: '',
          emailVerified: Boolean(remoteProfile.email_verified),
          suspensionReason: remoteProfile.suspension_reason || undefined,
          createdAt: remoteProfile.created_at || nowIso,
          updatedAt: remoteProfile.updated_at || nowIso,
          lastActiveAt: nowIso,
        };
        if (!isServerlessRuntime()) {
          upsertAccount(hydrated);
        }
        req.authCtx = {
          userId: hydrated.id,
          email: hydrated.email,
          name: hydrated.name,
          role: hydrated.role,
          authProvider: remoteSess.auth_provider,
          authSource: source,
          emailVerified: hydrated.emailVerified,
          session: {
            id: remoteSess.session_id,
            userId: hydrated.id,
            role: hydrated.role,
            tokenHash: remoteSess.token_hash,
            authProvider: remoteSess.auth_provider,
            ipMasked: remoteSess.ip_masked || 'inconnue',
            userAgentSummary: remoteSess.user_agent_summary || 'Navigateur',
            deviceFingerprint: '',
            createdAt: remoteSess.created_at || nowIso,
            lastSeenAt: nowIso,
            expiresAt: remoteSess.expires_at,
          },
          account: hydrated,
          rawToken: token,
        };
      } else {
        // Fallback when user_ref is not an email (legacy session) or profile row hasn't synced yet
        const localAccount = isServerlessRuntime() ? null : findAccountById(userRef);
        if (localAccount && localAccount.status === 'active' && !isEntityBlocked('user', localAccount.id)) {
          req.authCtx = {
            userId: localAccount.id,
            email: localAccount.email,
            name: localAccount.name,
            role: localAccount.role,
            authProvider: remoteSess.auth_provider,
            authSource: source,
            emailVerified: localAccount.emailVerified,
            session: {
              id: remoteSess.session_id,
              userId: localAccount.id,
              role: localAccount.role,
              tokenHash: remoteSess.token_hash,
              authProvider: remoteSess.auth_provider,
              ipMasked: remoteSess.ip_masked || 'inconnue',
              userAgentSummary: remoteSess.user_agent_summary || 'Navigateur',
              deviceFingerprint: '',
              createdAt: remoteSess.created_at || nowIso,
              lastSeenAt: nowIso,
              expiresAt: remoteSess.expires_at,
            },
            account: localAccount,
            rawToken: token,
          };
        } else if (userRef && !isEmailRef) {
          const remoteRole = remoteSess.role === 'admin' ? 'admin' : 'client';
          if (!isEntityBlocked('user', userRef)) {
            req.authCtx = {
              userId: userRef,
              email: '',
              name: 'Utilisateur',
              role: remoteRole,
              authProvider: remoteSess.auth_provider,
              authSource: source,
              emailVerified: true,
              session: {
                id: remoteSess.session_id,
                userId: userRef,
                role: remoteRole,
                tokenHash: remoteSess.token_hash,
                authProvider: remoteSess.auth_provider,
                ipMasked: remoteSess.ip_masked || 'inconnue',
                userAgentSummary: remoteSess.user_agent_summary || 'Navigateur',
                deviceFingerprint: '',
                createdAt: remoteSess.created_at || nowIso,
                lastSeenAt: nowIso,
                expiresAt: remoteSess.expires_at,
              },
              account: null,
              rawToken: token,
            };
          }
        }
      }
    }
    next();
    return;
  }

  // 2. Otherwise verify as official Supabase Auth access token via supabase.auth.getUser()
  if (token.split('.').length === 3) {
    const sb = await verifySupabaseAccessToken(token);
    if (sb.ok && !sb.payload.banned) {
      const sbConfigured = getSupabaseStatus().configured;
      let profile = isServerlessRuntime() && sbConfigured ? null : findAccountBySupabaseUid(sb.payload.uid);
      if (!profile && sbConfigured) {
        const remoteProfile = await fetchProfileFromSupabase({
          supabaseUid: sb.payload.uid,
          email: sb.payload.email,
        });
        if (remoteProfile) {
          const nowIso = new Date().toISOString();
          const resolvedRole: 'client' | 'admin' =
            remoteProfile.role === 'admin' || sb.payload.appRole === 'admin' ? 'admin' : 'client';
          const hydrated: ServerAccountRecord = {
            id: `user_sb_${sha256Hex(sb.payload.uid).slice(0, 12)}`,
            supabaseUid: sb.payload.uid,
            name: remoteProfile.display_name || sb.payload.name || 'Utilisateur',
            handle: remoteProfile.handle || '@client',
            phone: remoteProfile.phone || sb.payload.phone,
            email: remoteProfile.email,
            role: resolvedRole,
            status: remoteProfile.status,
            passwordHash: '',
            emailVerified: Boolean(remoteProfile.email_verified || sb.payload.emailVerified),
            suspensionReason: remoteProfile.suspension_reason || undefined,
            createdAt: remoteProfile.created_at || nowIso,
            updatedAt: remoteProfile.updated_at || nowIso,
            lastActiveAt: nowIso,
          };
          profile = isServerlessRuntime() ? hydrated : upsertAccount(hydrated);
        }
      }
      if (profile && profile.status === 'active') {
        const blocked =
          isEntityBlocked('user', profile.id) ||
          (await isEntityBlockedInSupabase('user', [profile.id, profile.email, sb.payload.uid]));
        if (!blocked) {
          const effectiveRole: 'client' | 'admin' =
            profile.role === 'admin' || sb.payload.appRole === 'admin' ? 'admin' : 'client';
          req.authCtx = {
            userId: profile.id,
            email: profile.email,
            name: profile.name,
            role: effectiveRole,
            authProvider: 'supabase',
            authSource: source,
            emailVerified: sb.payload.emailVerified,
            account: profile,
            rawToken: token,
          };
        }
      } else if (!profile && sb.payload.emailVerified) {
        const effectiveRole: 'client' | 'admin' =
          sb.payload.appRole === 'admin' ? 'admin' : 'client';
        const blocked =
          isEntityBlocked('user', sb.payload.uid) ||
          (await isEntityBlockedInSupabase('user', [sb.payload.uid, sb.payload.email || '']));
        if (!blocked) {
          req.authCtx = {
            userId: sb.payload.uid,
            email: sb.payload.email || '',
            name: sb.payload.name || 'Utilisateur',
            role: effectiveRole,
            authProvider: 'supabase',
            authSource: source,
            emailVerified: true,
            account: null,
            rawToken: token,
          };
        }
      }
    } else if (sb.ok && sb.payload.banned) {
      const ip = getClientIp(req);
      addRiskSignal(ip, 25, 'supabase_banned_user');
      recordSecurityEvent({
        eventType: 'access_denied',
        userEmail: sb.payload.email,
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 60,
        decision: 'denied',
        reason: 'Jeton Supabase rejeté : compte banni.',
      });
    } else if (!sb.ok && sb.reason !== 'SUPABASE_AUTH_NOT_CONFIGURED') {
      const ip = getClientIp(req);
      addRiskSignal(ip, 15, `invalid_token:${sb.reason}`);
      recordSecurityEvent({
        eventType: 'auth_token_invalid',
        ip,
        endpoint: req.path,
        method: req.method,
        riskScore: 40,
        decision: 'denied',
        reason: `Jeton Supabase rejeté (${sb.reason}).`,
      });
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.authCtx) {
    const ip = getClientIp(req);
    addRiskSignal(ip, 5, 'unauth_protected_route');
    recordSecurityEvent({
      eventType: 'access_denied',
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: Math.max(15, getIpRiskScore(ip)),
      decision: 'denied',
      reason: 'Tentative d’accès à une route protégée sans session valide.',
    });
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authCtx) {
    const ip = getClientIp(req);
    addRiskSignal(ip, 10, 'unauth_admin_route');
    recordSecurityEvent({
      eventType: 'access_denied',
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: Math.max(25, getIpRiskScore(ip)),
      decision: 'denied',
      reason: 'Tentative d’accès à une route administrateur sans authentification.',
    });
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  if (req.authCtx.role !== 'admin') {
    const ip = getClientIp(req);
    const { score } = addRiskSignal(ip, 25, 'admin_privilege_escalation_attempt');
    recordSecurityEvent({
      eventType: 'access_denied',
      userId: req.authCtx.userId,
      userEmail: req.authCtx.email,
      ip,
      endpoint: req.path,
      method: req.method,
      riskScore: Math.max(55, score),
      decision: 'denied',
      reason: 'Accès administrateur refusé : rôle serveur insuffisant.',
    });
    res.status(403).json({ error: 'Accès réservé aux administrateurs.' });
    return;
  }
  next();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
