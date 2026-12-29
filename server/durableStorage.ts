/**
 * Strictly server-side durable persistence adapter for DJASSA builds, archives,
 * upload sessions, queue jobs, and shared projects.
 *
 * - Uses Supabase Storage (private buckets) + Supabase PostgreSQL REST when
 *   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured.
 * - Supports TUS 1.0.0 resumable uploads (6 MB streamed chunks) for large ZIP
 *   archives and short-lived signed direct upload URLs so Vercel Serverless
 *   never hits its 4.5 MB request body or 30 s timeout limits.
 * - Surfaces safe, structured HTTP/Supabase diagnostic codes without ever
 *   exposing secrets, keys, signed tokens, or stack traces.
 * - Falls back cleanly to local disk (STORAGE_ROOT) when Supabase is not
 *   configured (e.g., local development / AI Studio preview).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getSupabaseStatus, validateSupabaseUrl } from './supabaseClient.ts';
import type {
  BuildQueueJob,
  BuildRecord,
  SharedProjectSnapshot,
} from './buildTypes.ts';

export const DEFAULT_ARCHIVES_BUCKET = 'klipora-project-archives';
export const DEFAULT_BUILDS_BUCKET = 'klipora-builds';
export const TUS_CHUNK_BYTES = 6 * 1024 * 1024; // Supabase recommended 6 MiB TUS chunk size
export const TUS_THRESHOLD_BYTES = 5 * 1024 * 1024; // Switch to TUS above 5 MiB

export type StorageErrorCode =
  | 'invalid_config'
  | 'invalid_key'
  | 'bucket_not_found'
  | 'object_not_found'
  | 'file_too_large'
  | 'mime_type_not_allowed'
  | 'unauthorized_or_bad_key'
  | 'table_missing'
  | 'rls_or_permission_denied'
  | 'integrity_mismatch'
  | 'invalid_archive'
  | 'timeout'
  | 'network_error'
  | 'storage_error'
  | 'db_error';

export interface StorageOpResult {
  ok: boolean;
  status: number;
  code?: StorageErrorCode;
  message?: string;
  bytesWritten?: number;
}

export interface SignedUploadInitResult {
  ok: boolean;
  status: number;
  code?: StorageErrorCode;
  message?: string;
  signedUrl?: string;
  token?: string;
  tusEndpoint?: string;
  objectKey?: string;
  bucket?: string;
  expiresInSeconds?: number;
}

export interface StorageIntegrityResult {
  ok: boolean;
  status: number;
  code?: StorageErrorCode;
  message?: string;
  actualSize?: number;
  zipMagicValid?: boolean;
}

export interface BucketProbeResult {
  ok: boolean;
  bucket: string;
  status: number;
  code?: StorageErrorCode;
  message?: string;
  isPublic?: boolean;
  fileSizeLimit?: number | null;
  allowedMimeTypes?: string[] | null;
}

export interface DurableHealthReport {
  archivesBucket: string;
  buildsBucket: string;
  archivesBucketFromEnv: boolean;
  buildsBucketFromEnv: boolean;
  supabaseProjectHost?: string;
  archivesBucketOk: boolean;
  archivesBucketCode?: string;
  archivesBucketMessage?: string;
  archivesBucketPublic?: boolean;
  buildsBucketOk: boolean;
  buildsBucketCode?: string;
  buildsBucketMessage?: string;
  buildsBucketPublic?: boolean;
  tables: Record<string, { ok: boolean; code?: string }>;
}

const VALID_BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/i;

export function getArchivesBucket(): string {
  const raw = (process.env.SUPABASE_ARCHIVES_BUCKET || '').trim();
  return VALID_BUCKET_RE.test(raw) ? raw : DEFAULT_ARCHIVES_BUCKET;
}

export function getBuildsBucket(): string {
  const raw = (process.env.SUPABASE_BUILDS_BUCKET || '').trim();
  return VALID_BUCKET_RE.test(raw) ? raw : DEFAULT_BUILDS_BUCKET;
}

export function isArchivesBucketEnvSet(): boolean {
  return VALID_BUCKET_RE.test((process.env.SUPABASE_ARCHIVES_BUCKET || '').trim());
}

export function isBuildsBucketEnvSet(): boolean {
  return VALID_BUCKET_RE.test((process.env.SUPABASE_BUILDS_BUCKET || '').trim());
}

export function isDurableStorageConfigured(): boolean {
  return getSupabaseStatus().configured;
}

export function sanitizeStorageKey(rawKey: string): string | null {
  const normalized = String(rawKey || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.includes('//')) return null;
  const parts = normalized.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  if (normalized.length > 512) return null;
  return normalized;
}

function encodeStoragePath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function getBaseUrlAndKey(): { baseUrl: string; serviceRoleKey: string } | null {
  if (!getSupabaseStatus().configured) return null;
  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const check = validateSupabaseUrl(rawUrl);
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!check.ok || !check.normalized || !serviceRoleKey) return null;
  return { baseUrl: check.normalized, serviceRoleKey };
}

/**
 * Returns the direct Supabase Storage TUS hostname for official hosted projects
 * (`https://<project-ref>.storage.supabase.co/storage/v1/upload/resumable`),
 * or falls back to `<baseUrl>/storage/v1/upload/resumable` for self-hosted/local.
 */
export function getDirectStorageTusEndpoint(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    if (match && match[1]) {
      return `https://${match[1]}.storage.supabase.co/storage/v1/upload/resumable`;
    }
    return `${parsed.origin}/storage/v1/upload/resumable`;
  } catch {
    return `${baseUrl}/storage/v1/upload/resumable`;
  }
}

function getJsonHeaders(serviceRoleKey: string, prefer = 'return=minimal'): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    Prefer: prefer,
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redactSecrets(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/token=[A-Za-z0-9._-]+/gi, 'token=[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '[jwt-redacted]')
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[secret-redacted]')
    .slice(0, 240);
}

async function parseSupabaseError(
  res: Response,
  kind: 'storage' | 'db',
  bucketName?: string,
): Promise<{ code: StorageErrorCode; message: string }> {
  const status = res.status;
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    rawText = '';
  }

  let detail = '';
  let pgCode = '';
  let bodyStatusCode = '';
  try {
    const parsed = JSON.parse(rawText) as {
      error?: string;
      message?: string;
      msg?: string;
      code?: string;
      statusCode?: string | number;
    };
    detail = String(parsed.message || parsed.error || parsed.msg || '').trim();
    pgCode = String(parsed.code || '').trim();
    bodyStatusCode = parsed.statusCode !== undefined ? String(parsed.statusCode).trim() : '';
  } catch {
    detail = rawText.trim().slice(0, 180);
  }
  const combined = `${pgCode} ${bodyStatusCode} ${detail}`.toLowerCase();
  const safeBucket = bucketName ? bucketName.replace(/[^a-z0-9._-]/gi, '').slice(0, 64) : '';
  const bucketLabel = safeBucket ? `« ${safeBucket} » ` : '';

  if (kind === 'storage') {
    // Supabase Storage frequently returns HTTP 400 (with JSON statusCode "404") for missing buckets!
    const isNotFoundStatus = status === 404 || status === 400 || bodyStatusCode === '404';
    if (
      isNotFoundStatus &&
      (
        combined.includes('bucket not found') ||
        combined.includes('nosuchbucket') ||
        (combined.includes('bucket') && (combined.includes('not found') || combined.includes('does not exist')))
      )
    ) {
      return {
        code: 'bucket_not_found',
        message: `Bucket Supabase Storage ${bucketLabel}introuvable (HTTP ${status}). Vérifiez le projet Supabase (SUPABASE_URL), créez le bucket privé ${bucketLabel || 'requis '}ou exécutez supabase/migrations/007_djassa_platform_persistence.sql dans Supabase SQL Editor.`,
      };
    }
    if (
      isNotFoundStatus &&
      (combined.includes('object not found') || combined.includes('no such key') || (status === 404 && combined.includes('not found')))
    ) {
      return {
        code: 'object_not_found',
        message: `Objet introuvable dans le bucket Supabase Storage ${bucketLabel}(HTTP ${status}).`,
      };
    }
    if (
      status === 413 ||
      bodyStatusCode === '413' ||
      combined.includes('maximum allowed size') ||
      combined.includes('exceeded') ||
      combined.includes('payload too large') ||
      combined.includes('file size')
    ) {
      return {
        code: 'file_too_large',
        message:
          'Taille de fichier refusée par Supabase Storage (le plan Free applique une limite globale de 50 Mo par fichier même si le bucket est réglé à 65 Mo ; passez au plan Pro ou réduisez l’archive).',
      };
    }
    if (
      status === 415 ||
      bodyStatusCode === '415' ||
      combined.includes('mime type') ||
      combined.includes('content type') ||
      combined.includes('not supported')
    ) {
      return {
        code: 'mime_type_not_allowed',
        message:
          `Type MIME refusé par le bucket Supabase Storage ${bucketLabel}(exécutez la migration 007 pour autoriser application/octet-stream et application/zip).`,
      };
    }
    if (
      status === 401 ||
      status === 403 ||
      bodyStatusCode === '401' ||
      bodyStatusCode === '403' ||
      combined.includes('signature verification') ||
      combined.includes('invalid jwt') ||
      combined.includes('row-level security') ||
      combined.includes('unauthorized') ||
      combined.includes('permission denied')
    ) {
      return {
        code: 'unauthorized_or_bad_key',
        message:
          `Accès refusé au bucket Supabase Storage ${bucketLabel}(HTTP ${status}). Vérifiez que SUPABASE_SERVICE_ROLE_KEY correspond bien à la clé service_role serveur de ce projet Supabase (et non à la clé anon).`,
      };
    }
    if (status === 408 || status === 504) {
      return {
        code: 'timeout',
        message: `Délai d’attente dépassé auprès de Supabase Storage (HTTP ${status}).`,
      };
    }
    return {
      code: 'storage_error',
      message: detail
        ? `Erreur Supabase Storage ${bucketLabel}(HTTP ${status}) : ${redactSecrets(detail)}`
        : `Erreur Supabase Storage ${bucketLabel}(HTTP ${status}).`,
    };
  }

  // Database (PostgREST)
  if (
    pgCode === '42P01' ||
    pgCode === 'PGRST205' ||
    (status === 404 && combined.includes('does not exist')) ||
    combined.includes('could not find the table') ||
    combined.includes('relation ')
  ) {
    return {
      code: 'table_missing',
      message:
        'Table PostgreSQL introuvable dans Supabase (exécutez la migration 007 dans Supabase SQL Editor).',
    };
  }
  if (status === 401 || status === 403 || pgCode === '42501') {
    return {
      code: 'rls_or_permission_denied',
      message:
        'Permission refusée par Supabase PostgreSQL (vérifiez SUPABASE_SERVICE_ROLE_KEY et les privilèges service_role).',
    };
  }
  if (status === 408 || status === 504) {
    return {
      code: 'timeout',
      message: `Délai d’attente dépassé auprès de Supabase PostgreSQL (HTTP ${status}).`,
    };
  }
  return {
    code: 'db_error',
    message: detail
      ? `Erreur Supabase PostgreSQL (HTTP ${status}) : ${redactSecrets(detail)}`
      : `Erreur Supabase PostgreSQL (HTTP ${status}).`,
  };
}

function classifyFetchError(err: unknown, targetLabel: string): { code: StorageErrorCode; message: string } {
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      code: 'timeout',
      message: `Délai dépassé lors de la communication avec ${targetLabel}.`,
    };
  }
  const msg = err instanceof Error ? err.message : 'erreur réseau';
  return {
    code: 'network_error',
    message: `Erreur réseau avec ${targetLabel} : ${redactSecrets(msg)}`,
  };
}

const MISSING_TABLE_COOLDOWN_MS = 60_000;
const missingTableCooldownUntil = new Map<string, number>();

function extractRestTableName(pathAndQuery: string): string | null {
  const match = pathAndQuery.match(/^\/rest\/v1\/([a-z0-9_]+)/i);
  return match ? match[1].toLowerCase() : null;
}

function isMissingTableCooldownActive(table: string | null): boolean {
  if (!table) return false;
  const until = missingTableCooldownUntil.get(table);
  if (!until) return false;
  if (Date.now() >= until) {
    missingTableCooldownUntil.delete(table);
    return false;
  }
  return true;
}

function markTableMissingCooldown(table: string | null, shouldLogWarn: boolean, message: string): void {
  if (!table) return;
  const alreadyCooling = isMissingTableCooldownActive(table);
  missingTableCooldownUntil.set(table, Date.now() + MISSING_TABLE_COOLDOWN_MS);
  if (shouldLogWarn && !alreadyCooling) {
    console.warn(`[djassa-db] Table "${table}" introuvable dans Supabase (${message}). Mode local utilisé en repli pendant 60 s.`);
  }
}

function clearTableMissingCooldown(table: string | null): void {
  if (!table) return;
  missingTableCooldownUntil.delete(table);
}

async function restRequest(
  pathAndQuery: string,
  init: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    prefer?: string;
    timeoutMs?: number;
    retries?: number;
    /** Skip hitting Supabase for 60s on GET hydration reads once table_missing is seen */
    respectMissingCooldown?: boolean;
    /** Log table_missing as a single throttled warning instead of repeated errors */
    quietOnTableMissing?: boolean;
  },
): Promise<{ ok: boolean; status: number; json?: unknown; code?: StorageErrorCode; message?: string }> {
  const cfg = getBaseUrlAndKey();
  if (!cfg) {
    return {
      ok: false,
      status: 0,
      code: 'invalid_config',
      message: 'Supabase non configuré côté serveur (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
    };
  }
  if (!pathAndQuery.startsWith('/rest/v1/')) {
    return { ok: false, status: 0, code: 'invalid_key', message: 'Chemin REST invalide.' };
  }

  const tableName = extractRestTableName(pathAndQuery);
  // Only GET hydration reads may use the missing-table cooldown; writes MUST always hit Supabase.
  if (init.method === 'GET' && init.respectMissingCooldown && isMissingTableCooldownActive(tableName)) {
    return {
      ok: false,
      status: 404,
      code: 'table_missing',
      message: 'Table PostgreSQL introuvable dans Supabase (exécutez la migration 007 dans Supabase SQL Editor).',
    };
  }

  const maxRetries = init.retries ?? 2;
  const delays = [250, 750];

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 8000);
    try {
      const res = await fetch(`${cfg.baseUrl}${pathAndQuery}`, {
        method: init.method,
        headers: getJsonHeaders(cfg.serviceRoleKey, init.prefer),
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });
      if (res.ok) {
        clearTableMissingCooldown(tableName);
        if (init.method === 'GET' || init.prefer?.includes('return=representation')) {
          const json = await res.json().catch(() => undefined);
          return { ok: true, status: res.status, json };
        }
        return { ok: true, status: res.status };
      }
      if (isRetryableStatus(res.status) && attempt < maxRetries) {
        await sleep(delays[Math.min(attempt, delays.length - 1)]);
        continue;
      }
      const parsed = await parseSupabaseError(res, 'db');
      if (parsed.code === 'table_missing') {
        if (init.method === 'GET' && init.quietOnTableMissing) {
          markTableMissingCooldown(tableName, true, parsed.message);
        } else {
          markTableMissingCooldown(tableName, false, parsed.message);
          console.error(`[djassa-db] ${init.method} ${pathAndQuery.split('?')[0]} failed (${res.status} ${parsed.code}): ${parsed.message}`);
        }
      } else {
        console.error(`[djassa-db] ${init.method} ${pathAndQuery.split('?')[0]} failed (${res.status} ${parsed.code}): ${parsed.message}`);
      }
      return { ok: false, status: res.status, code: parsed.code, message: parsed.message };
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(delays[Math.min(attempt, delays.length - 1)]);
        continue;
      }
      const classified = classifyFetchError(err, 'Supabase PostgreSQL');
      console.error(`[djassa-db] ${init.method} ${pathAndQuery.split('?')[0]} error (${classified.code}): ${classified.message}`);
      return { ok: false, status: 0, code: classified.code, message: classified.message };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 0, code: 'db_error', message: 'Échec inattendu Supabase PostgreSQL.' };
}

// ---------- External Build Worker URL & Token Guards ----------

const WORKER_BLOCKED_HOST_PATTERNS = [
  /^169\.254\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\.0\.0\.0$/,
  /^metadata\.google\.internal$/i,
  /^::1$/,
  /^\[::1\]$/,
];

export function getWorkerBearerToken(): string {
  return (process.env.BUILD_WORKER_TOKEN || process.env.EXTERNAL_BUILD_WORKER_SECRET || '').trim();
}

export interface GitHubActionsConfig {
  token: string;
  owner: string;
  repo: string;
  workflowFile: string;
  ref: string;
}

const SAFE_GH_SEGMENT_RE = /^[a-zA-Z0-9._-]{1,100}$/;
const SAFE_GH_WORKFLOW_RE = /^[a-zA-Z0-9._-]{1,100}\.(yml|yaml)$/i;

export function getGitHubActionsConfig(): GitHubActionsConfig {
  const token = (process.env.GITHUB_DISPATCH_TOKEN || '').trim();
  const owner = (process.env.GITHUB_REPO_OWNER || '').trim();
  const repo = (process.env.GITHUB_REPO_NAME || '').trim();
  const rawWorkflow = (process.env.GITHUB_WORKFLOW_FILE || 'king-build-worker.yml').trim();
  const workflowFile = SAFE_GH_WORKFLOW_RE.test(rawWorkflow) ? rawWorkflow : 'king-build-worker.yml';
  const rawRef = (process.env.GITHUB_WORKFLOW_REF || 'main').trim();
  const ref = SAFE_GH_SEGMENT_RE.test(rawRef) ? rawRef : 'main';
  return { token, owner, repo, workflowFile, ref };
}

export function isGitHubActionsWorkerConfigured(): boolean {
  const cfg = getGitHubActionsConfig();
  return (
    cfg.token.length >= 20 &&
    SAFE_GH_SEGMENT_RE.test(cfg.owner) &&
    SAFE_GH_SEGMENT_RE.test(cfg.repo) &&
    SAFE_GH_WORKFLOW_RE.test(cfg.workflowFile) &&
    getWorkerBearerToken().length >= 16
  );
}

export function isExternalWorkerConfigured(): boolean {
  const raw = (process.env.EXTERNAL_BUILD_WORKER_URL || '').trim();
  return validateExternalWorkerUrl(raw).ok && getWorkerBearerToken().length >= 16;
}

export function validateExternalWorkerUrl(rawUrl: string): {
  ok: boolean;
  normalized?: string;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, reason: 'missing' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = host === '127.0.0.1' || host === 'localhost';
  const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';

  if (WORKER_BLOCKED_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, reason: 'blocked_private_host' };
  }

  if (isLocal) {
    if (isProd) return { ok: false, reason: 'loopback_forbidden_in_production' };
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'invalid_protocol' };
    }
    return { ok: true, normalized: parsed.toString() };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'https_required' };
  }

  return { ok: true, normalized: parsed.toString() };
}

export function verifyWorkerBearerToken(authHeader: string | undefined): boolean {
  const expected = getWorkerBearerToken();
  if (!expected || expected.length < 16) return false;
  if (!authHeader || !/^Bearer\s+/i.test(authHeader)) return false;
  const presented = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!presented) return false;

  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const presentedHash = crypto.createHash('sha256').update(presented).digest();
  return crypto.timingSafeEqual(expectedHash, presentedHash);
}

// ---------- Supabase Storage Private Bucket Helpers ----------

function isZipMagic(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  return (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08))
  );
}

function encodeTusMetadata(entries: Record<string, string>): string {
  return Object.entries(entries)
    .map(([k, v]) => `${k} ${Buffer.from(v, 'utf8').toString('base64')}`)
    .join(',');
}

export async function uploadStorageObjectDetailed(
  bucket: string,
  rawKey: string,
  data: Buffer,
  contentType = 'application/octet-stream',
  timeoutMs = 30_000,
): Promise<StorageOpResult> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg) {
    return {
      ok: false,
      status: 0,
      code: 'invalid_config',
      message: 'Supabase Storage non configuré côté serveur.',
    };
  }
  if (!key) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Clé de stockage invalide.' };
  }

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
  const retryDelays = [400, 1200];

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          'Content-Type': contentType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(data),
        signal: controller.signal,
      });
      if (res.ok) {
        return { ok: true, status: res.status, bytesWritten: data.length };
      }
      if (isRetryableStatus(res.status) && attempt < retryDelays.length) {
        await sleep(retryDelays[attempt]);
        continue;
      }
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      console.error(`[djassa-storage] POST ${bucket}/${key} failed (${res.status} ${parsed.code}): ${parsed.message}`);
      return { ok: false, status: res.status, code: parsed.code, message: parsed.message };
    } catch (err) {
      if (attempt < retryDelays.length) {
        await sleep(retryDelays[attempt]);
        continue;
      }
      const classified = classifyFetchError(err, 'Supabase Storage');
      console.error(`[djassa-storage] POST ${bucket}/${key} error (${classified.code}): ${classified.message}`);
      return { ok: false, status: 0, code: classified.code, message: classified.message };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 0, code: 'storage_error', message: 'Échec de téléversement Supabase Storage.' };
}

export async function uploadStorageObject(
  bucket: string,
  rawKey: string,
  data: Buffer,
  contentType = 'application/octet-stream',
  timeoutMs = 30_000,
): Promise<boolean> {
  const res = await uploadStorageObjectDetailed(bucket, rawKey, data, contentType, timeoutMs);
  return res.ok;
}

/**
 * Streams a local file to Supabase Storage using the TUS 1.0.0 resumable
 * protocol (6 MiB chunks, zero full-file RAM buffer, retry per chunk).
 * Falls back to classic single POST only when the server indicates TUS is
 * unavailable (HTTP 405/501) and the file is small enough.
 */
export async function uploadStorageFileTus(
  bucket: string,
  rawKey: string,
  localFilePath: string,
  contentType = 'application/zip',
  timeoutMsPerChunk = 30_000,
): Promise<StorageOpResult> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg) {
    return {
      ok: false,
      status: 0,
      code: 'invalid_config',
      message: 'Supabase Storage non configuré côté serveur.',
    };
  }
  if (!key) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Clé de stockage invalide.' };
  }

  let totalSize = 0;
  try {
    totalSize = fs.statSync(localFilePath).size;
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'object_not_found',
      message: 'Archive locale introuvable avant envoi vers Supabase Storage.',
    };
  }
  if (totalSize <= 0) {
    return { ok: false, status: 400, code: 'invalid_archive', message: 'Archive vide.' };
  }

  const tusEndpoint = getDirectStorageTusEndpoint(cfg.baseUrl);
  const metadata = encodeTusMetadata({
    bucketName: bucket,
    objectName: key,
    contentType,
    cacheControl: '3600',
  });

  // Step 1: Create resumable upload session
  let uploadUrl: string | null = null;
  {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const createRes = await fetch(tusEndpoint, {
        method: 'POST',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
          'Tus-Resumable': '1.0.0',
          'Upload-Length': String(totalSize),
          'Upload-Metadata': metadata,
          'x-upsert': 'true',
        },
        signal: controller.signal,
      });

      if (createRes.status === 405 || createRes.status === 501) {
        // Endpoint does not implement TUS (e.g., proxy/mock); fallback if <= 32 MB
        if (totalSize <= 32 * 1024 * 1024) {
          return uploadStorageObjectDetailed(
            bucket,
            key,
            fs.readFileSync(localFilePath),
            contentType,
            60_000,
          );
        }
        return {
          ok: false,
          status: createRes.status,
          code: 'storage_error',
          message: 'Le endpoint TUS Supabase Storage n’est pas disponible pour une archive > 32 Mo.',
        };
      }

      if (!createRes.ok) {
        const parsed = await parseSupabaseError(createRes, 'storage', bucket);
        console.error(`[djassa-tus] POST create ${bucket}/${key} failed (${createRes.status} ${parsed.code}): ${parsed.message}`);
        return { ok: false, status: createRes.status, code: parsed.code, message: parsed.message };
      }

      const loc = createRes.headers.get('location') || '';
      if (!loc) {
        return {
          ok: false,
          status: createRes.status,
          code: 'storage_error',
          message: 'Réponse TUS Supabase invalide (en-tête Location manquant).',
        };
      }
      uploadUrl = loc.startsWith('http://') || loc.startsWith('https://')
        ? loc
        : new URL(loc, tusEndpoint).toString();
    } catch (err) {
      const classified = classifyFetchError(err, 'Supabase Storage (TUS)');
      console.error(`[djassa-tus] POST create ${bucket}/${key} error (${classified.code}): ${classified.message}`);
      return { ok: false, status: 0, code: classified.code, message: classified.message };
    } finally {
      clearTimeout(timer);
    }
  }

  // Step 2: Stream 6 MiB chunks from disk via PATCH with retry & offset recovery
  const fd = fs.openSync(localFilePath, 'r');
  try {
    let offset = 0;
    while (offset < totalSize) {
      const chunkLen = Math.min(TUS_CHUNK_BYTES, totalSize - offset);
      const chunkBuf = Buffer.allocUnsafe(chunkLen);
      const readBytes = fs.readSync(fd, chunkBuf, 0, chunkLen, offset);
      if (readBytes <= 0) {
        return {
          ok: false,
          status: 0,
          code: 'integrity_mismatch',
          message: 'Lecture interrompue de l’archive locale durant l’envoi TUS.',
        };
      }
      const slice = readBytes === chunkLen ? chunkBuf : chunkBuf.subarray(0, readBytes);

      const retryDelays = [500, 1500, 3000];
      let patched = false;
      for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMsPerChunk);
        try {
          const patchRes = await fetch(uploadUrl, {
            method: 'PATCH',
            headers: {
              apikey: cfg.serviceRoleKey,
              Authorization: `Bearer ${cfg.serviceRoleKey}`,
              'Tus-Resumable': '1.0.0',
              'Upload-Offset': String(offset),
              'Content-Type': 'application/offset+octet-stream',
              'x-upsert': 'true',
            },
            body: new Uint8Array(slice),
            signal: controller.signal,
          });
          if (patchRes.ok) {
            const nextOffsetHdr = patchRes.headers.get('upload-offset');
            const parsedOffset = nextOffsetHdr ? Number(nextOffsetHdr) : offset + slice.length;
            offset = Number.isFinite(parsedOffset) && parsedOffset >= offset
              ? parsedOffset
              : offset + slice.length;
            patched = true;
            break;
          }
          // 409 Conflict -> query server offset via HEAD and continue cleanly
          if (patchRes.status === 409 && attempt < retryDelays.length) {
            const headRes = await fetch(uploadUrl, {
              method: 'HEAD',
              headers: {
                apikey: cfg.serviceRoleKey,
                Authorization: `Bearer ${cfg.serviceRoleKey}`,
                'Tus-Resumable': '1.0.0',
              },
            }).catch(() => null);
            const serverOffset = headRes?.headers.get('upload-offset');
            if (serverOffset && Number.isFinite(Number(serverOffset))) {
              offset = Number(serverOffset);
              patched = true;
              break;
            }
          }
          if (isRetryableStatus(patchRes.status) && attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
          const parsed = await parseSupabaseError(patchRes, 'storage', bucket);
          console.error(`[djassa-tus] PATCH ${bucket}/${key} @${offset} failed (${patchRes.status} ${parsed.code}): ${parsed.message}`);
          return { ok: false, status: patchRes.status, code: parsed.code, message: parsed.message };
        } catch (err) {
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
          const classified = classifyFetchError(err, 'Supabase Storage (TUS)');
          console.error(`[djassa-tus] PATCH ${bucket}/${key} @${offset} error (${classified.code}): ${classified.message}`);
          return { ok: false, status: 0, code: classified.code, message: classified.message };
        } finally {
          clearTimeout(timer);
        }
      }
      if (!patched) {
        return {
          ok: false,
          status: 0,
          code: 'network_error',
          message: 'Échec de transmission d’un segment TUS vers Supabase Storage.',
        };
      }
    }
    return { ok: true, status: 204, bytesWritten: offset };
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Generates a single-object short-lived signed upload URL/token so the browser
 * can upload large ZIP files directly to Supabase Storage (via TUS resumable
 * upload using `x-signature` or single PUT) without exposing service_role_key.
 */
export async function createSignedUploadUrlDetailed(
  bucket: string,
  rawKey: string,
): Promise<SignedUploadInitResult> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg) {
    return {
      ok: false,
      status: 0,
      code: 'invalid_config',
      message: 'Supabase Storage non configuré côté serveur.',
    };
  }
  if (!key) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Clé de stockage invalide.' };
  }

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodedPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...getJsonHeaders(cfg.serviceRoleKey),
        'x-upsert': 'true',
      },
      body: JSON.stringify({ upsert: true }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      console.error(`[djassa-storage] sign-upload ${bucket}/${key} failed (${res.status} ${parsed.code}): ${parsed.message}`);
      return { ok: false, status: res.status, code: parsed.code, message: parsed.message };
    }
    const json = (await res.json().catch(() => null)) as { url?: string; token?: string } | null;
    if (!json?.url) {
      return {
        ok: false,
        status: res.status,
        code: 'storage_error',
        message: 'Réponse de signature d’upload Supabase incomplète.',
      };
    }
    const fullSignedUrl =
      json.url.startsWith('http://') || json.url.startsWith('https://')
        ? json.url
        : `${cfg.baseUrl}/storage/v1${json.url.startsWith('/') ? '' : '/'}${json.url}`;
    let token = typeof json.token === 'string' && json.token ? json.token : '';
    if (!token) {
      try {
        token = new URL(fullSignedUrl).searchParams.get('token') || '';
      } catch {
        token = '';
      }
    }
    return {
      ok: true,
      status: res.status,
      signedUrl: fullSignedUrl,
      token: token || undefined,
      tusEndpoint: getDirectStorageTusEndpoint(cfg.baseUrl),
      objectKey: key,
      bucket,
      expiresInSeconds: 7200,
    };
  } catch (err) {
    const classified = classifyFetchError(err, 'Supabase Storage');
    console.error(`[djassa-storage] sign-upload ${bucket}/${key} error (${classified.code}): ${classified.message}`);
    return { ok: false, status: 0, code: classified.code, message: classified.message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies post-upload integrity directly against Supabase Storage:
 * - Object exists in the private bucket
 * - Stored byte size matches expectedSize (when provided)
 * - First 4 bytes match ZIP magic bytes (when checkZipMagic=true)
 */
export async function verifyStorageObjectIntegrity(
  bucket: string,
  rawKey: string,
  expectedSize?: number,
  checkZipMagic = false,
): Promise<StorageIntegrityResult> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase Storage non configuré.' };
  }
  if (!key) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Clé de stockage invalide.' };
  }

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodedPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const headers: Record<string, string> = {
      apikey: cfg.serviceRoleKey,
      Authorization: `Bearer ${cfg.serviceRoleKey}`,
    };
    if (checkZipMagic) {
      headers.Range = 'bytes=0-3';
    }
    const res = await fetch(url, {
      method: checkZipMagic ? 'GET' : 'HEAD',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      return { ok: false, status: res.status, code: parsed.code, message: parsed.message };
    }

    let actualSize: number | undefined;
    const contentRange = res.headers.get('content-range');
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m && m[1]) actualSize = Number(m[1]);
    }
    if (actualSize === undefined) {
      const len = res.headers.get('content-length');
      if (len && Number.isFinite(Number(len))) actualSize = Number(len);
    }

    if (expectedSize !== undefined && actualSize !== undefined && actualSize !== expectedSize) {
      // If server ignored Range on GET and returned full body, body length equals actualSize
      return {
        ok: false,
        status: res.status,
        code: 'integrity_mismatch',
        actualSize,
        message: `Taille d’archive incohérente dans Supabase Storage (reçu ${actualSize} octets, attendu ${expectedSize} octets).`,
      };
    }

    let zipMagicValid: boolean | undefined;
    if (checkZipMagic) {
      const sample = Buffer.from(await res.arrayBuffer());
      // When server ignored Range, record full body length if unknown
      if (actualSize === undefined) actualSize = sample.length;
      if (expectedSize !== undefined && !contentRange && sample.length >= 4 && sample.length !== expectedSize && res.status === 200) {
        return {
          ok: false,
          status: res.status,
          code: 'integrity_mismatch',
          actualSize: sample.length,
          message: `Taille d’archive incohérente dans Supabase Storage (reçu ${sample.length} octets, attendu ${expectedSize} octets).`,
        };
      }
      zipMagicValid = isZipMagic(sample);
      if (!zipMagicValid) {
        return {
          ok: false,
          status: res.status,
          code: 'invalid_archive',
          actualSize,
          zipMagicValid: false,
          message: 'Le fichier enregistré dans Supabase Storage n’est pas une archive ZIP valide (signature binaire incorrecte).',
        };
      }
    }

    return { ok: true, status: res.status, actualSize, zipMagicValid };
  } catch (err) {
    const classified = classifyFetchError(err, 'Supabase Storage');
    return { ok: false, status: 0, code: classified.code, message: classified.message };
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadStorageObject(
  bucket: string,
  rawKey: string,
  timeoutMs = 30_000,
): Promise<Buffer | null> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg || !key) return null;

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodedPath}`;
  const retryDelays = [300, 900];

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${cfg.serviceRoleKey}`,
        },
        signal: controller.signal,
      });
      if (res.ok) {
        const arr = await res.arrayBuffer();
        return Buffer.from(arr);
      }
      if (isRetryableStatus(res.status) && attempt < retryDelays.length) {
        await sleep(retryDelays[attempt]);
        continue;
      }
      if (res.status !== 404) {
        const parsed = await parseSupabaseError(res, 'storage', bucket);
        if (parsed.code !== 'object_not_found') {
          console.error(`[djassa-storage] GET ${bucket}/${key} failed (${res.status} ${parsed.code}): ${parsed.message}`);
        }
      }
      return null;
    } catch (err) {
      if (attempt < retryDelays.length) {
        await sleep(retryDelays[attempt]);
        continue;
      }
      const classified = classifyFetchError(err, 'Supabase Storage');
      console.error(`[djassa-storage] GET ${bucket}/${key} error (${classified.code}): ${classified.message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function deleteStorageObjects(bucket: string, rawKeys: string[]): Promise<boolean> {
  const cfg = getBaseUrlAndKey();
  if (!cfg) return false;
  const prefixes = rawKeys
    .map((k) => sanitizeStorageKey(k))
    .filter((k): k is string => Boolean(k));
  if (prefixes.length === 0) return true;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${cfg.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`, {
      method: 'DELETE',
      headers: getJsonHeaders(cfg.serviceRoleKey),
      body: JSON.stringify({ prefixes }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      console.error(`[djassa-storage] DELETE ${bucket} failed (${res.status} ${parsed.code}): ${parsed.message}`);
    }
    return res.ok;
  } catch (err) {
    const classified = classifyFetchError(err, 'Supabase Storage');
    console.error(`[djassa-storage] DELETE ${bucket} error (${classified.code}): ${classified.message}`);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function listStorageObjects(
  bucket: string,
  rawPrefix: string,
  limit = 500,
  offset = 0,
): Promise<Array<{ name: string; id?: string | null }>> {
  const cfg = getBaseUrlAndKey();
  const prefix = rawPrefix === '' ? '' : sanitizeStorageKey(rawPrefix);
  if (!cfg || prefix === null) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${cfg.baseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: getJsonHeaders(cfg.serviceRoleKey),
      body: JSON.stringify({ prefix, limit, offset }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      console.error(`[djassa-storage] LIST ${bucket}/${prefix} failed (${res.status} ${parsed.code}): ${parsed.message}`);
      return [];
    }
    const data = await res.json().catch(() => []);
    return Array.isArray(data) ? (data as Array<{ name: string; id?: string | null }>) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function listStorageObjectsPaginated(
  bucket: string,
  rawPrefix: string,
  maxItems = 2000,
): Promise<Array<{ name: string; id?: string | null }>> {
  const results: Array<{ name: string; id?: string | null }> = [];
  const pageSize = 200;
  let offset = 0;
  while (results.length < maxItems) {
    const page = await listStorageObjects(bucket, rawPrefix, pageSize, offset);
    if (page.length === 0) break;
    results.push(...page);
    if (page.length < pageSize) break;
    offset += page.length;
  }
  return results.slice(0, maxItems);
}

export async function deleteStoragePrefix(bucket: string, rawPrefix: string): Promise<void> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!prefix) return;

  const walk = async (currentPrefix: string, depth: number): Promise<string[]> => {
    if (depth > 10) return [];
    const entries = await listStorageObjectsPaginated(bucket, currentPrefix, 2000);
    const keys: string[] = [];
    for (const entry of entries) {
      if (!entry?.name) continue;
      const fullKey = `${currentPrefix}/${entry.name}`;
      if (entry.id === null || entry.id === undefined) {
        keys.push(...(await walk(fullKey, depth + 1)));
      } else {
        keys.push(fullKey);
      }
    }
    return keys;
  };

  const keys = await walk(prefix, 0);
  for (let i = 0; i < keys.length; i += 100) {
    await deleteStorageObjects(bucket, keys.slice(i, i + 100));
  }
}

export async function createSignedStorageUrl(
  bucket: string,
  rawKey: string,
  expiresInSeconds = 900,
): Promise<string | null> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg || !key) return null;

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodedPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: getJsonHeaders(cfg.serviceRoleKey),
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const parsed = await parseSupabaseError(res, 'storage', bucket);
      if (res.status !== 404 && parsed.code !== 'object_not_found') {
        console.error(`[djassa-storage] sign-download ${bucket}/${key} failed (${res.status} ${parsed.code}): ${parsed.message}`);
      }
      return null;
    }
    const json = (await res.json().catch(() => null)) as { signedURL?: string } | null;
    if (!json?.signedURL) return null;
    if (json.signedURL.startsWith('http://') || json.signedURL.startsWith('https://')) {
      return json.signedURL;
    }
    return `${cfg.baseUrl}/storage/v1${json.signedURL.startsWith('/') ? '' : '/'}${json.signedURL}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureRemoteObjectLocal(
  bucket: string,
  rawKey: string,
  localPath: string,
): Promise<boolean> {
  if (fs.existsSync(localPath)) return true;
  if (!isDurableStorageConfigured()) return false;
  const buf = await downloadStorageObject(bucket, rawKey);
  if (!buf) return false;
  try {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    fs.writeFileSync(localPath, buf);
    return true;
  } catch {
    return false;
  }
}

export async function downloadDirectoryFromStorage(
  bucket: string,
  rawPrefix: string,
  localDir: string,
  maxFiles = 1000,
): Promise<{ downloaded: number; failed: number; truncated: boolean }> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!isDurableStorageConfigured() || !prefix) {
    return { downloaded: 0, failed: 0, truncated: false };
  }

  let truncated = false;
  const keys: Array<{ key: string; relPath: string }> = [];
  const walk = async (currentPrefix: string, relBase: string, depth: number): Promise<void> => {
    if (depth > 10) return;
    if (keys.length >= maxFiles) {
      truncated = true;
      return;
    }
    const entries = await listStorageObjectsPaginated(bucket, currentPrefix, 1000);
    for (const entry of entries) {
      if (keys.length >= maxFiles) {
        truncated = true;
        break;
      }
      if (!entry?.name) continue;
      if (entry.name.includes('..') || entry.name.includes('\\')) continue;
      const fullKey = `${currentPrefix}/${entry.name}`;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.id === null || entry.id === undefined) {
        await walk(fullKey, rel, depth + 1);
      } else {
        keys.push({ key: fullKey, relPath: rel });
      }
    }
  };
  await walk(prefix, '', 0);

  const normalizedBase = path.resolve(localDir);
  let downloaded = 0;
  let failed = 0;
  const CONCURRENCY = 6;
  for (let i = 0; i < keys.length; i += CONCURRENCY) {
    const batch = keys.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (item) => {
        const target = path.resolve(normalizedBase, item.relPath);
        if (!target.startsWith(normalizedBase + path.sep)) return false;
        if (fs.existsSync(target)) return true;
        return ensureRemoteObjectLocal(bucket, item.key, target);
      }),
    );
    for (const ok of results) {
      if (ok) downloaded += 1;
      else failed += 1;
    }
  }
  return { downloaded, failed, truncated };
}

export async function uploadDirectoryToStorage(
  bucket: string,
  rawPrefix: string,
  localDir: string,
  getMimeTypeFn: (filePath: string) => string,
  maxFiles = 1000,
): Promise<{ uploaded: number; failed: number; truncated: boolean }> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!isDurableStorageConfigured() || !prefix || !fs.existsSync(localDir)) {
    return { uploaded: 0, failed: 0, truncated: false };
  }

  let truncated = false;
  const files: Array<{ absPath: string; relPath: string }> = [];
  const walk = (dir: string, relBase: string) => {
    if (files.length >= maxFiles) {
      truncated = true;
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }
      const abs = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(abs, rel);
      } else if (entry.isFile()) {
        files.push({ absPath: abs, relPath: rel });
      }
    }
  };
  walk(localDir, '');

  let uploaded = 0;
  let failed = 0;
  const CONCURRENCY = 6;
  for (let i = 0; i < files.length; i += CONCURRENCY) {
    const batch = files.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (f) => {
        try {
          const buf = fs.readFileSync(f.absPath);
          const ok = await uploadStorageObject(
            bucket,
            `${prefix}/${f.relPath}`,
            buf,
            getMimeTypeFn(f.absPath),
          );
          return ok;
        } catch {
          return false;
        }
      }),
    );
    for (const ok of results) {
      if (ok) uploaded += 1;
      else failed += 1;
    }
  }
  return { uploaded, failed, truncated };
}

export async function probeStorageBucket(bucket: string): Promise<BucketProbeResult> {
  const cfg = getBaseUrlAndKey();
  if (!cfg) {
    return {
      ok: false,
      bucket,
      status: 0,
      code: 'invalid_config',
      message: 'Supabase non configuré côté serveur (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${cfg.baseUrl}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      method: 'GET',
      headers: {
        apikey: cfg.serviceRoleKey,
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
      },
      signal: controller.signal,
    });
    if (res.ok) {
      const meta = (await res.json().catch(() => null)) as {
        public?: boolean;
        file_size_limit?: number | null;
        allowed_mime_types?: string[] | null;
      } | null;
      return {
        ok: true,
        bucket,
        status: res.status,
        isPublic: typeof meta?.public === 'boolean' ? meta.public : undefined,
        fileSizeLimit: meta?.file_size_limit ?? null,
        allowedMimeTypes: meta?.allowed_mime_types ?? null,
      };
    }
    const parsed = await parseSupabaseError(res, 'storage', bucket);
    return {
      ok: false,
      bucket,
      status: res.status,
      code: parsed.code,
      message: parsed.message,
    };
  } catch (err) {
    const classified = classifyFetchError(err, `Supabase Storage (${bucket})`);
    return {
      ok: false,
      bucket,
      status: 0,
      code: classified.code,
      message: classified.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lightweight live health check for admin diagnostics — probes both private
 * buckets and all 4 durable PostgreSQL tables without exposing secrets.
 */
export async function checkDurableHealth(): Promise<DurableHealthReport> {
  const archivesBucket = getArchivesBucket();
  const buildsBucket = getBuildsBucket();
  const archivesBucketFromEnv = isArchivesBucketEnvSet();
  const buildsBucketFromEnv = isBuildsBucketEnvSet();
  const supabaseProjectHost = getSupabaseStatus().supabaseProjectHost;
  const cfg = getBaseUrlAndKey();
  const tableNames = [
    'djassa_upload_sessions',
    'djassa_builds',
    'djassa_build_jobs',
    'djassa_projects',
  ];

  if (!cfg) {
    const tables: Record<string, { ok: boolean; code?: string }> = {};
    for (const t of tableNames) tables[t] = { ok: false, code: 'invalid_config' };
    return {
      archivesBucket,
      buildsBucket,
      archivesBucketFromEnv,
      buildsBucketFromEnv,
      supabaseProjectHost,
      archivesBucketOk: false,
      archivesBucketCode: 'invalid_config',
      archivesBucketMessage: 'Supabase non configuré côté serveur.',
      buildsBucketOk: false,
      buildsBucketCode: 'invalid_config',
      buildsBucketMessage: 'Supabase non configuré côté serveur.',
      tables,
    };
  }

  const probeTable = async (table: string): Promise<{ ok: boolean; code?: string }> => {
    const res = await restRequest(`/rest/v1/${table}?select=*&limit=1`, {
      method: 'GET',
      timeoutMs: 5000,
      retries: 0,
      quietOnTableMissing: true,
    });
    return res.ok ? { ok: true } : { ok: false, code: res.code || 'db_error' };
  };

  const [archCheck, buildCheck, ...tableChecks] = await Promise.all([
    probeStorageBucket(archivesBucket),
    probeStorageBucket(buildsBucket),
    ...tableNames.map((t) => probeTable(t)),
  ]);

  const tables: Record<string, { ok: boolean; code?: string }> = {};
  tableNames.forEach((t, idx) => {
    tables[t] = tableChecks[idx];
  });

  return {
    archivesBucket,
    buildsBucket,
    archivesBucketFromEnv,
    buildsBucketFromEnv,
    supabaseProjectHost,
    archivesBucketOk: archCheck.ok,
    archivesBucketCode: archCheck.code,
    archivesBucketMessage: archCheck.message,
    archivesBucketPublic: archCheck.isPublic,
    buildsBucketOk: buildCheck.ok,
    buildsBucketCode: buildCheck.code,
    buildsBucketMessage: buildCheck.message,
    buildsBucketPublic: buildCheck.isPublic,
    tables,
  };
}

// ---------- Durable Table Helpers (Supabase PostgreSQL REST) ----------

export interface DurableUploadSession {
  uploadId: string;
  userId: string;
  fileName: string;
  projectId: string;
  projectTitle: string;
  allowStatic: boolean;
  totalSize: number;
  totalChunks: number;
  receivedChunks: Record<number, number>;
  createdAtMs: number;
  updatedAtMs: number;
  /** Optional metadata for direct Supabase Storage uploads */
  mode?: 'chunked' | 'direct';
  buildId?: string;
  objectKey?: string;
  expectedSha256?: string;
}

interface UploadSessionRow {
  upload_id: string;
  user_id: string;
  file_name: string;
  project_id: string;
  project_title: string;
  allow_static: boolean;
  total_size: number;
  total_chunks: number;
  received_chunks: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export async function upsertUploadSessionDbDetailed(
  session: DurableUploadSession,
  ttlMs: number,
): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const storedChunksPayload: Record<string, unknown> = { ...session.receivedChunks };
  if (session.mode === 'direct' || session.buildId || session.expectedSha256 || session.objectKey) {
    storedChunksPayload.__direct = {
      mode: session.mode || 'chunked',
      buildId: session.buildId,
      objectKey: session.objectKey,
      expectedSha256: session.expectedSha256,
    };
  }
  const res = await restRequest('/rest/v1/djassa_upload_sessions?on_conflict=upload_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      upload_id: session.uploadId,
      user_id: session.userId,
      file_name: session.fileName,
      project_id: session.projectId,
      project_title: session.projectTitle,
      allow_static: session.allowStatic,
      total_size: session.totalSize,
      total_chunks: session.totalChunks,
      received_chunks: storedChunksPayload,
      created_at: new Date(session.createdAtMs).toISOString(),
      updated_at: new Date(session.updatedAtMs).toISOString(),
      expires_at: new Date(session.updatedAtMs + ttlMs).toISOString(),
    },
  });
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function upsertUploadSessionDb(
  session: DurableUploadSession,
  ttlMs: number,
): Promise<boolean> {
  return (await upsertUploadSessionDbDetailed(session, ttlMs)).ok;
}

export async function fetchUploadSessionDb(uploadId: string): Promise<DurableUploadSession | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_upload_sessions?select=*&upload_id=eq.${encodeURIComponent(uploadId)}&limit=1`,
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as UploadSessionRow;
  if (!row?.upload_id) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await deleteUploadSessionDb(uploadId);
    return null;
  }
  const receivedChunks: Record<number, number> = {};
  let mode: 'chunked' | 'direct' = 'chunked';
  let buildId: string | undefined;
  let objectKey: string | undefined;
  let expectedSha256: string | undefined;

  if (row.received_chunks && typeof row.received_chunks === 'object') {
    const directMeta = row.received_chunks.__direct;
    if (directMeta && typeof directMeta === 'object') {
      const dm = directMeta as { mode?: unknown; buildId?: unknown; objectKey?: unknown; expectedSha256?: unknown };
      mode = dm.mode === 'chunked' ? 'chunked' : 'direct';
      if (typeof dm.buildId === 'string') buildId = dm.buildId;
      if (typeof dm.objectKey === 'string') objectKey = dm.objectKey;
      if (typeof dm.expectedSha256 === 'string') expectedSha256 = dm.expectedSha256;
    }
    for (const [k, v] of Object.entries(row.received_chunks)) {
      if (k === '__direct') continue;
      const idx = Number(k);
      const sz = Number(v);
      if (Number.isInteger(idx) && idx >= 0 && Number.isFinite(sz) && sz > 0) {
        receivedChunks[idx] = sz;
      }
    }
  }
  return {
    uploadId: row.upload_id,
    userId: row.user_id,
    fileName: row.file_name,
    projectId: row.project_id,
    projectTitle: row.project_title,
    allowStatic: Boolean(row.allow_static),
    totalSize: Number(row.total_size),
    totalChunks: Number(row.total_chunks),
    receivedChunks,
    createdAtMs: new Date(row.created_at).getTime() || Date.now(),
    updatedAtMs: new Date(row.updated_at).getTime() || Date.now(),
    mode,
    buildId,
    objectKey,
    expectedSha256,
  };
}

export async function deleteUploadSessionDb(uploadId: string): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
  const res = await restRequest(
    `/rest/v1/djassa_upload_sessions?upload_id=eq.${encodeURIComponent(uploadId)}`,
    { method: 'DELETE' },
  );
  return res.ok;
}

// ---------- Durable Build Records ----------

export async function upsertBuildDbDetailed(record: BuildRecord): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest('/rest/v1/djassa_builds?on_conflict=id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      id: record.id,
      project_id: record.projectId,
      version: record.version,
      build_status: record.buildStatus,
      publish_status: record.publishStatus,
      record,
      created_at: record.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  });
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function upsertBuildDb(record: BuildRecord): Promise<boolean> {
  return (await upsertBuildDbDetailed(record)).ok;
}

export async function fetchBuildDb(buildId: string): Promise<BuildRecord | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_builds?select=record&id=eq.${encodeURIComponent(buildId)}&limit=1`,
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { record?: BuildRecord };
  return row?.record?.id ? row.record : null;
}

export async function listBuildsDb(projectId?: string): Promise<BuildRecord[] | null> {
  if (!isDurableStorageConfigured()) return null;
  const filter = projectId ? `&project_id=eq.${encodeURIComponent(projectId)}` : '';
  const res = await restRequest(
    `/rest/v1/djassa_builds?select=record${filter}&order=created_at.desc&limit=200`,
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ record?: BuildRecord }>)
    .map((r) => r.record)
    .filter((r): r is BuildRecord => Boolean(r?.id));
}

export async function deleteBuildDbDetailed(buildId: string): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest(`/rest/v1/djassa_builds?id=eq.${encodeURIComponent(buildId)}`, {
    method: 'DELETE',
  });
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function deleteBuildDb(buildId: string): Promise<boolean> {
  return (await deleteBuildDbDetailed(buildId)).ok;
}

// ---------- Durable Queue Jobs ----------

export async function upsertQueueJobDbDetailed(
  job: BuildQueueJob,
  archiveStorageKey?: string,
): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest('/rest/v1/djassa_build_jobs?on_conflict=build_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      build_id: job.buildId,
      project_id: job.projectId,
      version: job.version,
      status: job.status,
      archive_storage_key: archiveStorageKey ?? `queue-archives/${job.buildId}.zip`,
      attempts: job.attempts,
      max_attempts: job.maxAttempts,
      job,
      created_at: job.createdAt || new Date().toISOString(),
      updated_at: job.updatedAt || new Date().toISOString(),
    },
  });
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function upsertQueueJobDb(
  job: BuildQueueJob,
  archiveStorageKey?: string,
): Promise<boolean> {
  return (await upsertQueueJobDbDetailed(job, archiveStorageKey)).ok;
}

export async function fetchQueueJobDb(buildId: string): Promise<BuildQueueJob | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_build_jobs?select=job&build_id=eq.${encodeURIComponent(buildId)}&limit=1`,
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { job?: BuildQueueJob };
  return row?.job?.buildId ? row.job : null;
}

export async function listQueueJobsDb(): Promise<BuildQueueJob[] | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    '/rest/v1/djassa_build_jobs?select=job&order=created_at.asc&limit=100',
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ job?: BuildQueueJob }>)
    .map((r) => r.job)
    .filter((j): j is BuildQueueJob => Boolean(j?.buildId));
}

export async function deleteQueueJobDbDetailed(buildId: string): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest(
    `/rest/v1/djassa_build_jobs?build_id=eq.${encodeURIComponent(buildId)}`,
    { method: 'DELETE' },
  );
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function deleteQueueJobDb(buildId: string): Promise<boolean> {
  return (await deleteQueueJobDbDetailed(buildId)).ok;
}

// ---------- Durable Shared Projects ----------

export async function upsertSharedProjectDbDetailed(
  snapshot: SharedProjectSnapshot,
): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest('/rest/v1/djassa_projects?on_conflict=id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      id: snapshot.id,
      build_id: snapshot.buildId ?? null,
      is_published: Boolean(snapshot.isPublished),
      archived: Boolean(snapshot.archived),
      snapshot,
      created_at: snapshot.createdAt || new Date().toISOString(),
      updated_at: snapshot.updatedAt || new Date().toISOString(),
    },
  });
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function upsertSharedProjectDb(snapshot: SharedProjectSnapshot): Promise<boolean> {
  return (await upsertSharedProjectDbDetailed(snapshot)).ok;
}

export async function fetchSharedProjectDb(
  projectId: string,
): Promise<SharedProjectSnapshot | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_projects?select=snapshot&id=eq.${encodeURIComponent(projectId)}&limit=1`,
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { snapshot?: SharedProjectSnapshot };
  return row?.snapshot?.id ? row.snapshot : null;
}

export async function listSharedProjectsDb(): Promise<SharedProjectSnapshot[] | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    '/rest/v1/djassa_projects?select=snapshot&order=updated_at.desc&limit=200',
    { method: 'GET', respectMissingCooldown: true, quietOnTableMissing: true },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ snapshot?: SharedProjectSnapshot }>)
    .map((r) => r.snapshot)
    .filter((s): s is SharedProjectSnapshot => Boolean(s?.id));
}

export async function deleteSharedProjectDbDetailed(projectId: string): Promise<StorageOpResult> {
  if (!isDurableStorageConfigured()) {
    return { ok: false, status: 0, code: 'invalid_config', message: 'Supabase non configuré.' };
  }
  const res = await restRequest(
    `/rest/v1/djassa_projects?id=eq.${encodeURIComponent(projectId)}`,
    { method: 'DELETE' },
  );
  return { ok: res.ok, status: res.status, code: res.code, message: res.message };
}

export async function deleteSharedProjectDb(projectId: string): Promise<boolean> {
  return (await deleteSharedProjectDbDetailed(projectId)).ok;
}

// ---------- Storage Key Conventions ----------

export function chunkStorageKey(uploadId: string, index: number): string {
  return `upload-sessions/${uploadId}/chunk_${index}.part`;
}

export function chunkSessionPrefix(uploadId: string): string {
  return `upload-sessions/${uploadId}`;
}

export function queuedArchiveStorageKey(buildId: string): string {
  return `queue-archives/${buildId}.zip`;
}

export function buildOutputStoragePrefix(projectId: string, version: number): string {
  return `builds/${projectId}/v${version}`;
}

export function buildSourceFilesStoragePrefix(projectId: string, version: number): string {
  return `sources/${projectId}/v${version}/files`;
}

export function buildSourceManifestStorageKey(projectId: string, version: number): string {
  return `sources/${projectId}/v${version}/manifest.json`;
}

export function buildSourceArchiveStorageKey(projectId: string, version: number): string {
  return `sources/${projectId}/v${version}/archive.zip`;
}
