import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureStorageDirs, STORAGE_ROOT } from './buildStore.ts';

export const SECURITY_STORE_PATH = path.join(STORAGE_ROOT, 'security-store.json');
const MAX_SECURITY_EVENTS = 1000;
const MAX_SESSIONS = 2000;

export type SecurityRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type SecurityDecision =
  | 'allowed'
  | 'observed'
  | 'delayed'
  | 'challenged'
  | 'temp_blocked'
  | 'denied'
  | 'banned';

export type SecurityEventType =
  | 'auth_login_success'
  | 'auth_login_failed'
  | 'auth_register_success'
  | 'auth_register_failed'
  | 'auth_logout'
  | 'auth_password_reset_request'
  | 'auth_password_change'
  | 'auth_token_invalid'
  | 'auth_session_revoked'
  | 'auth_unusual_login'
  | 'auth_admin_claim'
  | 'access_denied'
  | 'private_data_probe'
  | 'honeypot_triggered'
  | 'bot_signal_detected'
  | 'rate_limit_exceeded'
  | 'entity_temp_blocked'
  | 'entity_banned'
  | 'entity_unblocked'
  | 'zip_rejected'
  | 'admin_action'
  | 'server_error';

export interface SecurityEventRecord {
  id: string;
  ts: string;
  eventType: SecurityEventType;
  userId?: string;
  userEmailMasked?: string;
  ipMasked?: string;
  endpoint?: string;
  method?: string;
  riskScore: number;
  riskLevel: SecurityRiskLevel;
  decision: SecurityDecision;
  reason: string;
  meta?: Record<string, string | number | boolean>;
}

export interface ServerAccountRecord {
  id: string;
  firebaseUid?: string;
  name: string;
  handle: string;
  email: string;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  passwordHash: string; // scrypt:salt:derivedHex (never plaintext!)
  emailVerified: boolean;
  isDemoAccount?: boolean;
  createdAt: string;
  updatedAt: string;
  lastActiveAt: string;
  suspensionReason?: string;
}

export interface ServerSessionRecord {
  id: string;
  userId: string;
  role: 'client' | 'admin';
  tokenHash: string; // SHA-256 hex of opaque bearer token (never raw token!)
  authProvider: 'local' | 'firebase';
  ipMasked: string;
  userAgentSummary: string;
  deviceFingerprint: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
  revokedReason?: string;
}

export interface BlockedEntityRecord {
  id: string;
  entityType: 'user' | 'session' | 'ip_temp';
  target: string; // userId, sessionId, or hashed/masked IP key
  targetLabel: string;
  reason: string;
  riskScore: number;
  status: 'active' | 'lifted' | 'expired';
  permanent: boolean;
  expiresAt?: string;
  appealNote?: string;
  createdBy: string;
  createdAt: string;
  liftedAt?: string;
  liftedBy?: string;
}

interface SecurityStoreData {
  version: number;
  adminClaimed: boolean;
  accounts: ServerAccountRecord[];
  sessions: ServerSessionRecord[];
  events: SecurityEventRecord[];
  blocks: BlockedEntityRecord[];
  userTokenRevokedBefore: Record<string, number>; // userId/firebaseUid -> unix epoch seconds
  ipRiskMemory: Record<string, { score: number; updatedAt: string; signals: string[] }>;
}

const DEFAULT_STORE: SecurityStoreData = {
  version: 1,
  adminClaimed: false,
  accounts: [],
  sessions: [],
  events: [],
  blocks: [],
  userTokenRevokedBefore: {},
  ipRiskMemory: {},
};

let inMemoryCache: SecurityStoreData | null = null;

function readStore(): SecurityStoreData {
  if (inMemoryCache) return inMemoryCache;
  try {
    if (!fs.existsSync(SECURITY_STORE_PATH)) {
      inMemoryCache = structuredClone(DEFAULT_STORE);
      return inMemoryCache;
    }
    const raw = fs.readFileSync(SECURITY_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SecurityStoreData>;
    inMemoryCache = {
      version: 1,
      adminClaimed: Boolean(parsed.adminClaimed),
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
      userTokenRevokedBefore:
        parsed.userTokenRevokedBefore && typeof parsed.userTokenRevokedBefore === 'object'
          ? parsed.userTokenRevokedBefore
          : {},
      ipRiskMemory:
        parsed.ipRiskMemory && typeof parsed.ipRiskMemory === 'object' ? parsed.ipRiskMemory : {},
    };
    return inMemoryCache;
  } catch {
    inMemoryCache = structuredClone(DEFAULT_STORE);
    return inMemoryCache;
  }
}

function persistStore(store: SecurityStoreData): void {
  inMemoryCache = store;
  try {
    ensureStorageDirs();
    const tmpPath = `${SECURITY_STORE_PATH}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, SECURITY_STORE_PATH);
  } catch {
    // Keep in-memory state if disk is read-only
  }
}

export function resetSecurityStoreCacheForTests(): void {
  inMemoryCache = null;
}

// ---------- Crypto helpers ----------

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function maskEmail(email?: string): string | undefined {
  if (!email) return undefined;
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

export function maskIp(ip?: string): string {
  if (!ip) return 'inconnue';
  const clean = ip.replace(/^::ffff:/i, '').trim();
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}:****`;
  }
  const parts = clean.split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.${parts[2]}.***`;
  }
  return 'masquée';
}

export function riskLevelFromScore(score: number): SecurityRiskLevel {
  if (score >= 80) return 'critical';
  if (score >= 55) return 'high';
  if (score >= 30) return 'medium';
  return 'low';
}

// ---------- Events (never logs passwords, full tokens, or secrets) ----------

const FORBIDDEN_META_KEYS = /pass|secret|token|key|auth|cookie|credential/i;

export function recordSecurityEvent(input: {
  eventType: SecurityEventType;
  userId?: string;
  userEmail?: string;
  ip?: string;
  endpoint?: string;
  method?: string;
  riskScore: number;
  decision: SecurityDecision;
  reason: string;
  meta?: Record<string, string | number | boolean>;
}): SecurityEventRecord {
  const store = readStore();
  const safeMeta: Record<string, string | number | boolean> = {};
  if (input.meta) {
    for (const [k, v] of Object.entries(input.meta)) {
      if (FORBIDDEN_META_KEYS.test(k)) continue;
      if (typeof v === 'string') safeMeta[k] = v.slice(0, 160);
      else if (typeof v === 'number' || typeof v === 'boolean') safeMeta[k] = v;
    }
  }
  const clampedScore = Math.max(0, Math.min(100, Math.round(input.riskScore)));
  const record: SecurityEventRecord = {
    id: `sec_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    ts: new Date().toISOString(),
    eventType: input.eventType,
    userId: input.userId,
    userEmailMasked: maskEmail(input.userEmail),
    ipMasked: maskIp(input.ip),
    endpoint: input.endpoint?.slice(0, 160),
    method: input.method?.slice(0, 10),
    riskScore: clampedScore,
    riskLevel: riskLevelFromScore(clampedScore),
    decision: input.decision,
    reason: input.reason.slice(0, 320),
    meta: Object.keys(safeMeta).length > 0 ? safeMeta : undefined,
  };
  store.events.unshift(record);
  if (store.events.length > MAX_SECURITY_EVENTS) {
    store.events.length = MAX_SECURITY_EVENTS;
  }
  persistStore(store);
  return record;
}

export function listSecurityEvents(limit = 100): SecurityEventRecord[] {
  const store = readStore();
  return store.events.slice(0, Math.max(1, Math.min(500, limit)));
}

// ---------- Risk scoring memory (decays over time) ----------

const RISK_DECAY_WINDOW_MS = 30 * 60 * 1000; // 30 minutes

export function addRiskSignal(
  ipKey: string,
  points: number,
  signal: string,
): { score: number; signals: string[] } {
  const store = readStore();
  const key = sha256Hex(ipKey || 'unknown').slice(0, 24);
  const now = Date.now();
  const prev = store.ipRiskMemory[key];
  let baseScore = 0;
  let signals: string[] = [];
  if (prev) {
    const ageMs = now - new Date(prev.updatedAt).getTime();
    if (ageMs < RISK_DECAY_WINDOW_MS) {
      const decayFactor = Math.max(0, 1 - ageMs / RISK_DECAY_WINDOW_MS);
      baseScore = Math.round(prev.score * decayFactor);
      signals = prev.signals.slice(-8);
    }
  }
  const nextScore = Math.min(100, baseScore + Math.max(0, Math.round(points)));
  if (!signals.includes(signal)) signals.push(signal);
  store.ipRiskMemory[key] = {
    score: nextScore,
    updatedAt: new Date(now).toISOString(),
    signals: signals.slice(-10),
  };

  // Prune old risk entries to keep store bounded
  const keys = Object.keys(store.ipRiskMemory);
  if (keys.length > 500) {
    for (const k of keys) {
      const entry = store.ipRiskMemory[k];
      if (!entry || now - new Date(entry.updatedAt).getTime() > RISK_DECAY_WINDOW_MS) {
        delete store.ipRiskMemory[k];
      }
    }
  }
  persistStore(store);
  return { score: nextScore, signals };
}

export function getIpRiskScore(ipKey: string): number {
  const store = readStore();
  const key = sha256Hex(ipKey || 'unknown').slice(0, 24);
  const prev = store.ipRiskMemory[key];
  if (!prev) return 0;
  const ageMs = Date.now() - new Date(prev.updatedAt).getTime();
  if (ageMs >= RISK_DECAY_WINDOW_MS) return 0;
  return Math.round(prev.score * Math.max(0, 1 - ageMs / RISK_DECAY_WINDOW_MS));
}

// ---------- Accounts ----------

export function isAdminClaimed(): boolean {
  return readStore().adminClaimed;
}

export function markAdminClaimed(): void {
  const store = readStore();
  store.adminClaimed = true;
  persistStore(store);
}

export function findAccountByEmail(email: string): ServerAccountRecord | null {
  const normalized = email.trim().toLowerCase();
  return readStore().accounts.find((a) => a.email.toLowerCase() === normalized) ?? null;
}

export function findAccountById(id: string): ServerAccountRecord | null {
  return readStore().accounts.find((a) => a.id === id) ?? null;
}

export function findAccountByFirebaseUid(uid: string): ServerAccountRecord | null {
  return readStore().accounts.find((a) => a.firebaseUid === uid) ?? null;
}

export function upsertAccount(account: ServerAccountRecord): ServerAccountRecord {
  const store = readStore();
  const idx = store.accounts.findIndex(
    (a) => a.id === account.id || a.email.toLowerCase() === account.email.toLowerCase(),
  );
  if (idx >= 0) {
    store.accounts[idx] = account;
  } else {
    store.accounts.push(account);
  }
  persistStore(store);
  return account;
}

export function listPublicAccounts(): Array<Omit<ServerAccountRecord, 'passwordHash'>> {
  return readStore().accounts.map(({ passwordHash: _ph, ...safe }) => safe);
}

export function sanitizePublicAccount(
  account: ServerAccountRecord,
): Omit<ServerAccountRecord, 'passwordHash'> {
  const { passwordHash: _ph, ...safe } = account;
  return safe;
}

// ---------- Sessions (hashed tokens only) ----------

export function createServerSession(input: {
  userId: string;
  role: 'client' | 'admin';
  authProvider: 'local' | 'firebase';
  ip: string;
  userAgent: string;
  ttlHours?: number;
}): { rawToken: string; session: ServerSessionRecord; isNewDevice: boolean } {
  const store = readStore();
  const rawToken = `ky_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const ttlMs = (input.ttlHours ?? (input.role === 'admin' ? 8 : 24 * 7)) * 3600_000;
  const uaSummary = (input.userAgent || 'Navigateur inconnu').slice(0, 120);
  const fp = sha256Hex(`${input.userId}:${uaSummary}`).slice(0, 16);

  const isNewDevice = !store.sessions.some(
    (s) => s.userId === input.userId && s.deviceFingerprint === fp,
  );

  const session: ServerSessionRecord = {
    id: `sess_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    userId: input.userId,
    role: input.role,
    tokenHash,
    authProvider: input.authProvider,
    ipMasked: maskIp(input.ip),
    userAgentSummary: uaSummary,
    deviceFingerprint: fp,
    createdAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
  };

  store.sessions.unshift(session);
  if (store.sessions.length > MAX_SESSIONS) {
    // Keep non-revoked newest sessions first
    store.sessions.length = MAX_SESSIONS;
  }
  persistStore(store);
  return { rawToken, session, isNewDevice };
}

export function verifyServerSessionToken(rawToken: string): {
  session: ServerSessionRecord;
  account: ServerAccountRecord | null;
} | null {
  if (!rawToken || !rawToken.startsWith('ky_')) return null;
  const hash = sha256Hex(rawToken);
  const store = readStore();
  const session = store.sessions.find((s) => s.tokenHash === hash);
  if (!session) return null;
  if (session.revokedAt) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;

  const account = store.accounts.find((a) => a.id === session.userId) ?? null;
  if (account && account.status !== 'active') return null;

  // Enforce user-level global revocation watermark
  const revokedBefore = store.userTokenRevokedBefore[session.userId];
  if (revokedBefore && new Date(session.createdAt).getTime() / 1000 < revokedBefore) {
    return null;
  }

  // Throttle lastSeenAt disk writes (every 60s)
  const lastMs = new Date(session.lastSeenAt).getTime();
  if (Date.now() - lastMs > 60_000) {
    session.lastSeenAt = new Date().toISOString();
    persistStore(store);
  }
  return { session, account };
}

export function revokeSessionById(sessionId: string, reason = 'Révoquée par administrateur'): boolean {
  const store = readStore();
  const session = store.sessions.find((s) => s.id === sessionId);
  if (!session) return false;
  if (!session.revokedAt) {
    session.revokedAt = new Date().toISOString();
    session.revokedReason = reason.slice(0, 160);
    persistStore(store);
  }
  return true;
}

export function revokeSessionByRawToken(rawToken: string, reason = 'Déconnexion'): boolean {
  if (!rawToken) return false;
  const hash = sha256Hex(rawToken);
  const store = readStore();
  const session = store.sessions.find((s) => s.tokenHash === hash);
  if (!session) return false;
  session.revokedAt = new Date().toISOString();
  session.revokedReason = reason.slice(0, 160);
  persistStore(store);
  return true;
}

export function revokeAllSessionsForUser(userId: string, reason = 'Révocation globale'): number {
  const store = readStore();
  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();
  store.userTokenRevokedBefore[userId] = nowSec;
  let count = 0;
  for (const s of store.sessions) {
    if (s.userId === userId && !s.revokedAt) {
      s.revokedAt = nowIso;
      s.revokedReason = reason.slice(0, 160);
      count += 1;
    }
  }
  persistStore(store);
  return count;
}

export function getUserRevokedBeforeEpoch(idOrUid: string): number {
  return readStore().userTokenRevokedBefore[idOrUid] ?? 0;
}

export function listSessionsSafe(userId?: string): Array<Omit<ServerSessionRecord, 'tokenHash'>> {
  const store = readStore();
  const list = userId ? store.sessions.filter((s) => s.userId === userId) : store.sessions;
  return list.slice(0, 200).map(({ tokenHash: _th, ...safe }) => safe);
}

// ---------- Blocked entities ----------

export function createBlockRecord(input: {
  entityType: BlockedEntityRecord['entityType'];
  target: string;
  targetLabel: string;
  reason: string;
  riskScore: number;
  permanent?: boolean;
  durationMinutes?: number;
  appealNote?: string;
  createdBy: string;
}): BlockedEntityRecord {
  const store = readStore();
  const now = new Date();
  const existing = store.blocks.find(
    (b) => b.status === 'active' && b.entityType === input.entityType && b.target === input.target,
  );
  if (existing) {
    existing.reason = input.reason.slice(0, 240);
    existing.riskScore = Math.max(existing.riskScore, Math.round(input.riskScore));
    if (input.durationMinutes && !input.permanent) {
      existing.expiresAt = new Date(now.getTime() + input.durationMinutes * 60_000).toISOString();
    }
    persistStore(store);
    return existing;
  }
  const block: BlockedEntityRecord = {
    id: `blk_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    entityType: input.entityType,
    target: input.target,
    targetLabel: input.targetLabel.slice(0, 120),
    reason: input.reason.slice(0, 240),
    riskScore: Math.max(0, Math.min(100, Math.round(input.riskScore))),
    status: 'active',
    permanent: Boolean(input.permanent),
    expiresAt:
      !input.permanent && input.durationMinutes
        ? new Date(now.getTime() + input.durationMinutes * 60_000).toISOString()
        : undefined,
    appealNote: input.appealNote?.slice(0, 240),
    createdBy: input.createdBy.slice(0, 80),
    createdAt: now.toISOString(),
  };
  store.blocks.unshift(block);
  persistStore(store);
  return block;
}

export function isEntityBlocked(
  entityType: BlockedEntityRecord['entityType'],
  target: string,
): BlockedEntityRecord | null {
  const store = readStore();
  const now = Date.now();
  let changed = false;
  for (const b of store.blocks) {
    if (b.status === 'active' && !b.permanent && b.expiresAt && new Date(b.expiresAt).getTime() <= now) {
      b.status = 'expired';
      changed = true;
    }
  }
  if (changed) persistStore(store);
  return (
    store.blocks.find(
      (b) => b.status === 'active' && b.entityType === entityType && b.target === target,
    ) ?? null
  );
}

export function liftBlockRecord(blockId: string, actor: string): BlockedEntityRecord | null {
  const store = readStore();
  const block = store.blocks.find((b) => b.id === blockId);
  if (!block) return null;
  block.status = 'lifted';
  block.liftedAt = new Date().toISOString();
  block.liftedBy = actor.slice(0, 80);
  persistStore(store);
  return block;
}

export function listBlockRecords(): BlockedEntityRecord[] {
  const store = readStore();
  const now = Date.now();
  let changed = false;
  for (const b of store.blocks) {
    if (b.status === 'active' && !b.permanent && b.expiresAt && new Date(b.expiresAt).getTime() <= now) {
      b.status = 'expired';
      changed = true;
    }
  }
  if (changed) persistStore(store);
  return store.blocks.slice(0, 200);
}

export function hashIpKey(ip: string): string {
  return `ip_${sha256Hex(ip || 'unknown').slice(0, 24)}`;
}
