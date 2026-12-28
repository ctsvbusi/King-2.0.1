/**
 * Strictly server-side durable persistence adapter for DJASSA builds, archives,
 * upload sessions, queue jobs, and shared projects.
 *
 * - Uses Supabase Storage (private buckets) + Supabase PostgreSQL REST when
 *   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured.
 * - Falls back cleanly to local disk (STORAGE_ROOT) when Supabase is not
 *   configured (e.g., local development / AI Studio preview).
 * - Never exposes SUPABASE_SERVICE_ROLE_KEY or storage credentials to clients.
 * - Validates all storage keys and external URLs to prevent path traversal and SSRF.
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

export function getArchivesBucket(): string {
  const raw = (process.env.SUPABASE_ARCHIVES_BUCKET || '').trim();
  return /^[a-z0-9][a-z0-9._-]{1,62}$/i.test(raw) ? raw : DEFAULT_ARCHIVES_BUCKET;
}

export function getBuildsBucket(): string {
  const raw = (process.env.SUPABASE_BUILDS_BUCKET || '').trim();
  return /^[a-z0-9][a-z0-9._-]{1,62}$/i.test(raw) ? raw : DEFAULT_BUILDS_BUCKET;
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

function getJsonHeaders(serviceRoleKey: string, prefer = 'return=minimal'): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
    Prefer: prefer,
  };
}

async function restRequest(
  pathAndQuery: string,
  init: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    prefer?: string;
    timeoutMs?: number;
  },
): Promise<{ ok: boolean; status: number; json?: unknown }> {
  const cfg = getBaseUrlAndKey();
  if (!cfg) return { ok: false, status: 0 };
  if (!pathAndQuery.startsWith('/rest/v1/')) return { ok: false, status: 0 };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 8000);
  try {
    const res = await fetch(`${cfg.baseUrl}${pathAndQuery}`, {
      method: init.method,
      headers: getJsonHeaders(cfg.serviceRoleKey, init.prefer),
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    if (res.ok && (init.method === 'GET' || init.prefer?.includes('return=representation'))) {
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

export async function uploadStorageObject(
  bucket: string,
  rawKey: string,
  data: Buffer,
  contentType = 'application/octet-stream',
  timeoutMs = 30_000,
): Promise<boolean> {
  const cfg = getBaseUrlAndKey();
  const key = sanitizeStorageKey(rawKey);
  if (!cfg || !key) return false;

  const encodedPath = encodeStoragePath(key);
  const url = `${cfg.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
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
    return res.ok;
  } catch {
    return false;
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
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function listStorageObjects(
  bucket: string,
  rawPrefix: string,
  limit = 500,
): Promise<Array<{ name: string; id?: string | null }>> {
  const cfg = getBaseUrlAndKey();
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!cfg || !prefix) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${cfg.baseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: getJsonHeaders(cfg.serviceRoleKey),
      body: JSON.stringify({ prefix, limit, offset: 0 }),
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => []);
    return Array.isArray(data) ? (data as Array<{ name: string; id?: string | null }>) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteStoragePrefix(bucket: string, rawPrefix: string): Promise<void> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!prefix) return;

  const walk = async (currentPrefix: string, depth: number): Promise<string[]> => {
    if (depth > 8) return [];
    const entries = await listStorageObjects(bucket, currentPrefix, 500);
    const keys: string[] = [];
    for (const entry of entries) {
      if (!entry?.name) continue;
      const fullKey = `${currentPrefix}/${entry.name}`;
      // Supabase list returns id=null for virtual folders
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
    if (!res.ok) return null;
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
  maxFiles = 400,
): Promise<{ downloaded: number; failed: number }> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!isDurableStorageConfigured() || !prefix) {
    return { downloaded: 0, failed: 0 };
  }

  const keys: Array<{ key: string; relPath: string }> = [];
  const walk = async (currentPrefix: string, relBase: string, depth: number): Promise<void> => {
    if (depth > 8 || keys.length >= maxFiles) return;
    const entries = await listStorageObjects(bucket, currentPrefix, 500);
    for (const entry of entries) {
      if (keys.length >= maxFiles || !entry?.name) continue;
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
  return { downloaded, failed };
}

export async function uploadDirectoryToStorage(
  bucket: string,
  rawPrefix: string,
  localDir: string,
  getMimeTypeFn: (filePath: string) => string,
  maxFiles = 400,
): Promise<{ uploaded: number; failed: number }> {
  const prefix = sanitizeStorageKey(rawPrefix);
  if (!isDurableStorageConfigured() || !prefix || !fs.existsSync(localDir)) {
    return { uploaded: 0, failed: 0 };
  }

  const files: Array<{ absPath: string; relPath: string }> = [];
  const walk = (dir: string, relBase: string) => {
    if (files.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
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
  return { uploaded, failed };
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
  received_chunks: Record<string, number> | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export async function upsertUploadSessionDb(
  session: DurableUploadSession,
  ttlMs: number,
): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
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
      received_chunks: session.receivedChunks,
      created_at: new Date(session.createdAtMs).toISOString(),
      updated_at: new Date(session.updatedAtMs).toISOString(),
      expires_at: new Date(session.updatedAtMs + ttlMs).toISOString(),
    },
  });
  return res.ok;
}

export async function fetchUploadSessionDb(uploadId: string): Promise<DurableUploadSession | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_upload_sessions?select=*&upload_id=eq.${encodeURIComponent(uploadId)}&limit=1`,
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as UploadSessionRow;
  if (!row?.upload_id) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await deleteUploadSessionDb(uploadId);
    return null;
  }
  const receivedChunks: Record<number, number> = {};
  if (row.received_chunks && typeof row.received_chunks === 'object') {
    for (const [k, v] of Object.entries(row.received_chunks)) {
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

export async function upsertBuildDb(record: BuildRecord): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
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
  return res.ok;
}

export async function fetchBuildDb(buildId: string): Promise<BuildRecord | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_builds?select=record&id=eq.${encodeURIComponent(buildId)}&limit=1`,
    { method: 'GET' },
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
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ record?: BuildRecord }>)
    .map((r) => r.record)
    .filter((r): r is BuildRecord => Boolean(r?.id));
}

export async function deleteBuildDb(buildId: string): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
  const res = await restRequest(`/rest/v1/djassa_builds?id=eq.${encodeURIComponent(buildId)}`, {
    method: 'DELETE',
  });
  return res.ok;
}

// ---------- Durable Queue Jobs ----------

export async function upsertQueueJobDb(
  job: BuildQueueJob,
  archiveStorageKey?: string,
): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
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
  return res.ok;
}

export async function fetchQueueJobDb(buildId: string): Promise<BuildQueueJob | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_build_jobs?select=job&build_id=eq.${encodeURIComponent(buildId)}&limit=1`,
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { job?: BuildQueueJob };
  return row?.job?.buildId ? row.job : null;
}

export async function listQueueJobsDb(): Promise<BuildQueueJob[] | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    '/rest/v1/djassa_build_jobs?select=job&order=created_at.asc&limit=100',
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ job?: BuildQueueJob }>)
    .map((r) => r.job)
    .filter((j): j is BuildQueueJob => Boolean(j?.buildId));
}

export async function deleteQueueJobDb(buildId: string): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
  const res = await restRequest(
    `/rest/v1/djassa_build_jobs?build_id=eq.${encodeURIComponent(buildId)}`,
    { method: 'DELETE' },
  );
  return res.ok;
}

// ---------- Durable Shared Projects ----------

export async function upsertSharedProjectDb(snapshot: SharedProjectSnapshot): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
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
  return res.ok;
}

export async function fetchSharedProjectDb(
  projectId: string,
): Promise<SharedProjectSnapshot | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    `/rest/v1/djassa_projects?select=snapshot&id=eq.${encodeURIComponent(projectId)}&limit=1`,
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json) || res.json.length === 0) return null;
  const row = res.json[0] as { snapshot?: SharedProjectSnapshot };
  return row?.snapshot?.id ? row.snapshot : null;
}

export async function listSharedProjectsDb(): Promise<SharedProjectSnapshot[] | null> {
  if (!isDurableStorageConfigured()) return null;
  const res = await restRequest(
    '/rest/v1/djassa_projects?select=snapshot&order=updated_at.desc&limit=200',
    { method: 'GET' },
  );
  if (!res.ok || !Array.isArray(res.json)) return null;
  return (res.json as Array<{ snapshot?: SharedProjectSnapshot }>)
    .map((r) => r.snapshot)
    .filter((s): s is SharedProjectSnapshot => Boolean(s?.id));
}

export async function deleteSharedProjectDb(projectId: string): Promise<boolean> {
  if (!isDurableStorageConfigured()) return false;
  const res = await restRequest(
    `/rest/v1/djassa_projects?id=eq.${encodeURIComponent(projectId)}`,
    { method: 'DELETE' },
  );
  return res.ok;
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
