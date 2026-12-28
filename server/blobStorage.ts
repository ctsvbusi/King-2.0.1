import { del, get, head, list, put } from '@vercel/blob';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BlobOpResult {
  ok: boolean;
  status: number;
  code?:
    | 'not_configured'
    | 'invalid_key'
    | 'invalid_archive'
    | 'file_too_large'
    | 'unauthorized_or_bad_key'
    | 'rls_or_permission_denied'
    | 'not_found'
    | 'integrity_mismatch'
    | 'network_error'
    | 'timeout'
    | 'storage_error';
  message?: string;
  actualSize?: number;
  pathname?: string;
  sha256?: string;
}

export interface BlobHealthReport {
  configured: boolean;
  ok: boolean;
  code?: BlobOpResult['code'];
  message?: string;
  storeName: string;
}

export const BLOB_ARCHIVES_PREFIX = 'archives';
export const BLOB_BUILDS_PREFIX = 'builds-store';
export const DEFAULT_BLOB_STORE_NAME = 'king-project-storage';

export function getBlobToken(): string {
  return (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
}

export function isVercelBlobConfigured(): boolean {
  return getBlobToken().length >= 20;
}

export function getBlobStoreName(): string {
  return (process.env.VERCEL_BLOB_STORE_NAME || DEFAULT_BLOB_STORE_NAME).trim() || DEFAULT_BLOB_STORE_NAME;
}

export function sanitizeBlobPathname(rawKey: string): string | null {
  const cleaned = String(rawKey || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned || cleaned.includes('\0') || cleaned.length > 512) return null;
  if (/[\r\n]/.test(cleaned)) return null;
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (part === '.' || part === '..') return null;
    if (!/^[a-zA-Z0-9._\- ()@+]+$/.test(part)) return null;
  }
  return parts.join('/');
}

/**
 * Namespaces relative storage keys under the logical bucket name so archives and
 * compiled outputs stay cleanly separated inside the single private Vercel Blob store.
 */
export function buildBlobPathname(logicalArea: 'archives' | 'builds', relativeKey: string): string | null {
  const safe = sanitizeBlobPathname(relativeKey);
  if (!safe) return null;
  const prefix = logicalArea === 'archives' ? BLOB_ARCHIVES_PREFIX : BLOB_BUILDS_PREFIX;
  if (safe.startsWith(`${prefix}/`)) return safe;
  return `${prefix}/${safe}`;
}

function classifyBlobError(err: unknown, context: string): BlobOpResult {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Erreur Vercel Blob inconnue');
  const redacted = rawMessage
    .replace(/vercel_blob_rw_[a-zA-Z0-9_]+/g, '[redacted]')
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .slice(0, 260);
  const name = err instanceof Error ? err.name : '';
  const lower = `${name} ${rawMessage}`.toLowerCase();

  if (lower.includes('not found') || lower.includes('blobnotfounderror')) {
    return { ok: false, status: 404, code: 'not_found', message: `Objet introuvable dans Vercel Blob (${context}).` };
  }
  if (
    lower.includes('accesserror') ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid token') ||
    lower.includes('no token')
  ) {
    return {
      ok: false,
      status: 401,
      code: 'unauthorized_or_bad_key',
      message: `Jeton BLOB_READ_WRITE_TOKEN invalide ou permissions insuffisantes pour Vercel Blob (${context}).`,
    };
  }
  if (lower.includes('too large') || lower.includes('filetoolarge')) {
    return { ok: false, status: 413, code: 'file_too_large', message: `Fichier trop volumineux pour Vercel Blob (${context}).` };
  }
  if (lower.includes('abort') || lower.includes('timeout')) {
    return { ok: false, status: 504, code: 'timeout', message: `Délai dépassé lors de l’échange avec Vercel Blob (${context}).` };
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('econn')) {
    return { ok: false, status: 502, code: 'network_error', message: `Erreur réseau vers Vercel Blob (${context}).` };
  }
  return {
    ok: false,
    status: 502,
    code: 'storage_error',
    message: `Erreur Vercel Blob (${context}) : ${redacted}`,
  };
}

function isZipMagicBytes(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  return (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08))
  );
}

async function readWebStreamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      const buf = Buffer.from(value);
      total += buf.length;
      if (total > 80 * 1024 * 1024) {
        throw new Error('Blob payload exceeds 80 MiB server safety cap.');
      }
      chunks.push(buf);
    }
  }
  return Buffer.concat(chunks, total);
}

export async function uploadBlobObjectDetailed(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  body: Buffer,
  contentType: string,
): Promise<BlobOpResult> {
  const token = getBlobToken();
  if (!token) {
    return { ok: false, status: 503, code: 'not_configured', message: 'BLOB_READ_WRITE_TOKEN non configuré.' };
  }
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Chemin Vercel Blob invalide.' };
  }
  try {
    const res = await put(pathname, body, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: contentType || 'application/octet-stream',
      token,
    });
    return { ok: true, status: 200, pathname: res.pathname, actualSize: body.length };
  } catch (err) {
    return classifyBlobError(err, pathname);
  }
}

export async function uploadBlobFileDetailed(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  filePath: string,
  contentType: string,
): Promise<BlobOpResult> {
  const token = getBlobToken();
  if (!token) {
    return { ok: false, status: 503, code: 'not_configured', message: 'BLOB_READ_WRITE_TOKEN non configuré.' };
  }
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Chemin Vercel Blob invalide.' };
  }
  try {
    const stat = fs.statSync(filePath);
    const body = fs.readFileSync(filePath);
    const res = await put(pathname, body, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: contentType || 'application/octet-stream',
      token,
    });
    return { ok: true, status: 200, pathname: res.pathname, actualSize: stat.size };
  } catch (err) {
    return classifyBlobError(err, pathname);
  }
}

export async function downloadBlobObject(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
): Promise<Buffer | null> {
  const token = getBlobToken();
  if (!token) return null;
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) return null;
  try {
    const result = await get(pathname, { access: 'private', token, useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    return await readWebStreamToBuffer(result.stream);
  } catch {
    return null;
  }
}

export async function verifyBlobObjectIntegrity(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  expectedSize: number,
  checkZipSignature = false,
): Promise<BlobOpResult> {
  const token = getBlobToken();
  if (!token) {
    return { ok: false, status: 503, code: 'not_configured', message: 'BLOB_READ_WRITE_TOKEN non configuré.' };
  }
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Chemin Vercel Blob invalide.' };
  }
  try {
    const meta = await head(pathname, { token });
    if (!meta || typeof meta.size !== 'number') {
      return { ok: false, status: 404, code: 'not_found', message: 'Archive introuvable dans Vercel Blob.' };
    }
    if (expectedSize > 0 && meta.size !== expectedSize) {
      return {
        ok: false,
        status: 502,
        code: 'integrity_mismatch',
        actualSize: meta.size,
        message: `Taille incohérente dans Vercel Blob (reçu ${meta.size} octets, attendu ${expectedSize}).`,
      };
    }
    if (checkZipSignature) {
      const result = await get(pathname, { access: 'private', token, useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) {
        return { ok: false, status: 404, code: 'not_found', message: 'Impossible de lire l’archive dans Vercel Blob.' };
      }
      const reader = result.stream.getReader();
      const firstRead = await reader.read();
      await reader.cancel().catch(() => {});
      const firstBytes = firstRead.value ? Buffer.from(firstRead.value) : Buffer.alloc(0);
      if (!isZipMagicBytes(firstBytes)) {
        return {
          ok: false,
          status: 400,
          code: 'invalid_archive',
          message: 'Signature binaire ZIP invalide dans Vercel Blob.',
        };
      }
    }
    return { ok: true, status: 200, actualSize: meta.size, pathname: meta.pathname };
  } catch (err) {
    return classifyBlobError(err, pathname);
  }
}

export async function ensureBlobObjectLocal(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  localDest: string,
): Promise<boolean> {
  if (fs.existsSync(localDest)) return true;
  const buf = await downloadBlobObject(logicalArea, relativeKey);
  if (!buf) return false;
  try {
    fs.mkdirSync(path.dirname(localDest), { recursive: true });
    fs.writeFileSync(localDest, buf);
    return true;
  } catch {
    return false;
  }
}

export async function listBlobObjects(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
  limit = 1000,
): Promise<Array<{ pathname: string; relativeKey: string; size: number }>> {
  const token = getBlobToken();
  if (!token) return [];
  const fullPrefix = buildBlobPathname(logicalArea, rawPrefix);
  if (!fullPrefix) return [];
  const areaPrefix = logicalArea === 'archives' ? `${BLOB_ARCHIVES_PREFIX}/` : `${BLOB_BUILDS_PREFIX}/`;
  const results: Array<{ pathname: string; relativeKey: string; size: number }> = [];
  let cursor: string | undefined;

  try {
    while (results.length < limit) {
      const page = await list({
        prefix: `${fullPrefix.replace(/\/+$/, '')}/`,
        limit: Math.min(1000, limit - results.length),
        cursor,
        token,
      });
      for (const blob of page.blobs) {
        const rel = blob.pathname.startsWith(areaPrefix)
          ? blob.pathname.slice(areaPrefix.length)
          : blob.pathname;
        results.push({ pathname: blob.pathname, relativeKey: rel, size: blob.size });
      }
      if (!page.hasMore || !page.cursor) break;
      cursor = page.cursor;
    }
  } catch {
    return results;
  }
  return results;
}

export async function deleteBlobObjects(
  logicalArea: 'archives' | 'builds',
  rawKeys: string[],
): Promise<boolean> {
  const token = getBlobToken();
  if (!token) return false;
  const pathnames = rawKeys
    .map((k) => buildBlobPathname(logicalArea, k))
    .filter((k): k is string => Boolean(k));
  if (pathnames.length === 0) return true;
  try {
    await del(pathnames, { token });
    return true;
  } catch {
    return false;
  }
}

export async function deleteBlobPrefix(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
): Promise<void> {
  const token = getBlobToken();
  if (!token) return;
  const objects = await listBlobObjects(logicalArea, rawPrefix, 2000);
  if (objects.length === 0) return;
  const chunkSize = 100;
  for (let i = 0; i < objects.length; i += chunkSize) {
    const slice = objects.slice(i, i + chunkSize).map((o) => o.pathname);
    await del(slice, { token }).catch(() => {});
  }
}

export async function uploadDirectoryToBlob(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
  localDir: string,
  mimeFn: (filePath: string) => string,
  maxFiles = 1000,
): Promise<{ uploaded: number; failed: number; truncated: boolean }> {
  const safePrefix = sanitizeBlobPathname(rawPrefix);
  if (!safePrefix || !fs.existsSync(localDir)) {
    return { uploaded: 0, failed: 0, truncated: false };
  }
  const files: Array<{ abs: string; rel: string }> = [];
  const baseResolved = path.resolve(localDir);

  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const resolved = path.resolve(full);
      if (!resolved.startsWith(baseResolved + path.sep)) continue;
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(baseResolved, resolved).replace(/\\/g, '/');
        if (sanitizeBlobPathname(rel)) {
          files.push({ abs: resolved, rel });
        }
      }
    }
  };
  walk(baseResolved);

  const truncated = files.length > maxFiles;
  const capped = truncated ? files.slice(0, maxFiles) : files;
  let uploaded = 0;
  let failed = 0;
  const concurrency = 6;

  for (let i = 0; i < capped.length; i += concurrency) {
    const batch = capped.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async ({ abs, rel }) => {
        try {
          const buf = fs.readFileSync(abs);
          return await uploadBlobObjectDetailed(
            logicalArea,
            `${safePrefix}/${rel}`,
            buf,
            mimeFn(abs),
          );
        } catch {
          return { ok: false, status: 500, code: 'storage_error' as const };
        }
      }),
    );
    for (const r of results) {
      if (r.ok) uploaded += 1;
      else failed += 1;
    }
  }
  return { uploaded, failed, truncated };
}

export async function downloadDirectoryFromBlob(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
  localDir: string,
  maxFiles = 500,
): Promise<number> {
  const safePrefix = sanitizeBlobPathname(rawPrefix);
  if (!safePrefix) return 0;
  const objects = await listBlobObjects(logicalArea, safePrefix, maxFiles);
  if (objects.length === 0) return 0;
  const baseResolved = path.resolve(localDir);
  fs.mkdirSync(baseResolved, { recursive: true });
  let downloaded = 0;
  const concurrency = 6;
  const prefixWithSlash = `${safePrefix}/`;

  for (let i = 0; i < objects.length; i += concurrency) {
    const batch = objects.slice(i, i + concurrency);
    const counts = await Promise.all(
      batch.map(async (obj) => {
        if (!obj.relativeKey.startsWith(prefixWithSlash)) return 0;
        const rel = obj.relativeKey.slice(prefixWithSlash.length);
        if (!rel || rel.includes('..') || rel.includes('\0')) return 0;
        const dest = path.resolve(baseResolved, rel);
        if (!dest.startsWith(baseResolved + path.sep)) return 0;
        const ok = await ensureBlobObjectLocal(logicalArea, obj.relativeKey, dest);
        return ok ? 1 : 0;
      }),
    );
    for (const c of counts) downloaded += c;
  }
  return downloaded;
}

export async function checkVercelBlobHealth(): Promise<BlobHealthReport> {
  const storeName = getBlobStoreName();
  const token = getBlobToken();
  if (!token) {
    return {
      configured: false,
      ok: false,
      code: 'not_configured',
      message: 'BLOB_READ_WRITE_TOKEN absent.',
      storeName,
    };
  }
  try {
    await list({ limit: 1, token });
    return { configured: true, ok: true, storeName };
  } catch (err) {
    const classified = classifyBlobError(err, 'health-probe');
    return {
      configured: true,
      ok: false,
      code: classified.code,
      message: classified.message,
      storeName,
    };
  }
}

export function computeSha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
