import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getUserRevokedBeforeEpoch } from './securityStore.ts';

/**
 * Pure Node.js Firebase ID Token verifier using Google's official JWKS endpoint.
 * Works on the Firebase free Spark plan with zero IAM or paid services required.
 * Verifies: RS256 algorithm, signature via JWK kid, iss, aud, exp, iat, sub, and server revocation watermark.
 */

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkEntry {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

interface VerifiedFirebasePayload {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
  signInProvider?: string;
  authTime: number;
  issuedAt: number;
  expiresAt: number;
  issuer: string;
  audience: string;
}

let cachedKeys: Map<string, crypto.KeyObject> = new Map();
let cacheExpiresAtMs = 0;
let cachedFileProjectId: string | null | undefined;

function readProjectIdFromAppletConfig(): string | null {
  if (cachedFileProjectId !== undefined) return cachedFileProjectId;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      cachedFileProjectId = null;
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
    const id = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    cachedFileProjectId = id.length >= 4 && id !== 'remixed-project-id' ? id : null;
    return cachedFileProjectId;
  } catch {
    cachedFileProjectId = null;
    return null;
  }
}

export function getConfiguredFirebaseProjectId(): string | null {
  const id = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (id.length >= 4) return id;
  return readProjectIdFromAppletConfig();
}

export function isFirebaseVerifierConfigured(): boolean {
  return Boolean(getConfiguredFirebaseProjectId());
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + '='.repeat(4 - pad) : normalized, 'base64');
}

async function fetchGoogleJwks(forceRefresh = false): Promise<Map<string, crypto.KeyObject>> {
  if (!forceRefresh && cachedKeys.size > 0 && Date.now() < cacheExpiresAtMs) {
    return cachedKeys;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(GOOGLE_JWKS_URL, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(21600, Math.max(300, Number(maxAgeMatch[1]))) : 3600;
    const json = (await res.json()) as { keys?: JwkEntry[] };
    const nextMap = new Map<string, crypto.KeyObject>();
    for (const jwk of json.keys ?? []) {
      if (jwk.kty === 'RSA' && jwk.kid && jwk.n && jwk.e) {
        const keyObj = crypto.createPublicKey({
          key: {
            kty: 'RSA',
            n: jwk.n,
            e: jwk.e,
          },
          format: 'jwk',
        });
        nextMap.set(jwk.kid, keyObj);
      }
    }
    if (nextMap.size > 0) {
      cachedKeys = nextMap;
      cacheExpiresAtMs = Date.now() + maxAgeSec * 1000;
    }
    return cachedKeys;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFirebaseIdToken(
  token: string,
): Promise<{ ok: true; payload: VerifiedFirebasePayload } | { ok: false; reason: string }> {
  const projectId = getConfiguredFirebaseProjectId();
  if (!projectId) {
    return { ok: false, reason: 'FIREBASE_NOT_CONFIGURED' };
  }
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'TOKEN_MISSING' };
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'TOKEN_MALFORMED' };
  }
  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    claims = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'TOKEN_INVALID_JSON' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, reason: 'TOKEN_UNSUPPORTED_ALG' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const exp = Number(claims.exp);
  const iat = Number(claims.iat);
  const authTime = Number(claims.auth_time ?? claims.iat);
  const sub = typeof claims.sub === 'string' ? claims.sub : '';

  if (!Number.isFinite(exp) || exp <= nowSec) {
    return { ok: false, reason: 'TOKEN_EXPIRED' };
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    return { ok: false, reason: 'TOKEN_IAT_INVALID' };
  }
  if (claims.iss !== expectedIssuer) {
    return { ok: false, reason: 'TOKEN_ISSUER_INVALID' };
  }
  if (claims.aud !== projectId) {
    return { ok: false, reason: 'TOKEN_AUDIENCE_INVALID' };
  }
  if (!sub || sub.length > 128) {
    return { ok: false, reason: 'TOKEN_SUBJECT_INVALID' };
  }

  let keys: Map<string, crypto.KeyObject>;
  try {
    keys = await fetchGoogleJwks(false);
    if (!keys.has(header.kid)) {
      keys = await fetchGoogleJwks(true);
    }
  } catch {
    return { ok: false, reason: 'JWKS_UNAVAILABLE' };
  }

  const pubKey = keys.get(header.kid);
  if (!pubKey) {
    return { ok: false, reason: 'TOKEN_KEY_NOT_FOUND' };
  }

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = base64UrlDecode(parts[2]);
  const validSig = crypto.verify('RSA-SHA256', signingInput, pubKey, signature);
  if (!validSig) {
    return { ok: false, reason: 'TOKEN_SIGNATURE_INVALID' };
  }

  // Enforce server-side revocation watermark (checked against auth_time)
  const revokedBefore = getUserRevokedBeforeEpoch(sub);
  if (revokedBefore > 0 && Number.isFinite(authTime) && authTime < revokedBefore) {
    return { ok: false, reason: 'TOKEN_REVOKED' };
  }

  return {
    ok: true,
    payload: {
      uid: sub,
      email: typeof claims.email === 'string' ? claims.email : undefined,
      emailVerified: claims.email_verified === true,
      name: typeof claims.name === 'string' ? claims.name : undefined,
      picture: typeof claims.picture === 'string' ? claims.picture : undefined,
      signInProvider:
        claims.firebase &&
        typeof claims.firebase === 'object' &&
        'sign_in_provider' in claims.firebase &&
        typeof (claims.firebase as { sign_in_provider?: unknown }).sign_in_provider === 'string'
          ? (claims.firebase as { sign_in_provider: string }).sign_in_provider
          : undefined,
      authTime: Number.isFinite(authTime) ? authTime : iat,
      issuedAt: iat,
      expiresAt: exp,
      issuer: String(claims.iss),
      audience: String(claims.aud),
    },
  };
}
