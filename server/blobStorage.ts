import {
  BlobAccessError,
  BlobFileTooLargeError,
  BlobNotFoundError,
  BlobStoreNotFoundError,
  BlobStoreSuspendedError,
  del,
  get,
  head,
  list,
  put,
} from '@vercel/blob';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BlobOpResult {
  ok: boolean;
  status: number;
  code?:
    | 'not_configured'
    | 'invalid_token_format'
    | 'store_id_mismatch'
    | 'store_not_found'
    | 'store_suspended'
    | 'oidc_env_not_allowed'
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

export interface BlobCredentialsDiagnostic {
  configured: boolean;
  authMode: 'read_write_token' | 'oidc' | 'none';
  storeName: string;
  hasRawToken: boolean;
  tokenHadQuotes: boolean;
  tokenFormatValid: boolean;
  tokenStoreId: string | null;
  envStoreId: string | null;
  storeIdMatch: 'match' | 'mismatch' | 'store_id_unset' | 'invalid_token' | 'none';
  oidcAvailable: boolean;
  webhookKeyConfigured: boolean;
  ok: boolean;
  code?: BlobOpResult['code'];
  message?: string;
}

export interface BlobHealthReport {
  configured: boolean;
  ok: boolean;
  code?: BlobOpResult['code'];
  message?: string;
  storeName: string;
  authMode: BlobCredentialsDiagnostic['authMode'];
  tokenStoreId: string | null;
  envStoreId: string | null;
  storeIdMatch: BlobCredentialsDiagnostic['storeIdMatch'];
  webhookKeyConfigured: boolean;
}

export const BLOB_ARCHIVES_PREFIX = 'archives';
export const BLOB_BUILDS_PREFIX = 'builds-store';
export const DEFAULT_BLOB_STORE_NAME = 'king-project-storage';

const RW_TOKEN_RE = /^vercel_blob_rw_([a-zA-Z0-9]+)_([a-zA-Z0-9_-]{10,})$/;

function stripWrappingQuotes(raw: string): { value: string; hadQuotes: boolean } {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return { value: trimmed.slice(1, -1).trim(), hadQuotes: true };
  }
  return { value: trimmed, hadQuotes: false };
}

export function normalizeStoreId(raw: string | undefined | null): string | null {
  const { value } = stripWrappingQuotes(String(raw || ''));
  if (!value) return null;
  return value.startsWith('store_') ? value.slice('store_'.length) : value;
}

export function parseStoreIdFromToken(token: string): string | null {
  const m = token.match(RW_TOKEN_RE);
  return m ? m[1] : null;
}

export function getBlobToken(): string {
  const { value } = stripWrappingQuotes(process.env.BLOB_READ_WRITE_TOKEN || '');
  return value;
}

export function getBlobStoreId(): string | null {
  return normalizeStoreId(process.env.BLOB_STORE_ID);
}

export function getBlobStoreName(): string {
  const { value } = stripWrappingQuotes(process.env.VERCEL_BLOB_STORE_NAME || '');
  return value || DEFAULT_BLOB_STORE_NAME;
}

export function isBlobWebhookPublicKeyConfigured(): boolean {
  const { value } = stripWrappingQuotes(process.env.BLOB_WEBHOOK_PUBLIC_KEY || '');
  return value.length >= 16;
}

export function validateBlobCredentials(): BlobCredentialsDiagnostic {
  const storeName = getBlobStoreName();
  const rawToken = process.env.BLOB_READ_WRITE_TOKEN || '';
  const { value: token, hadQuotes: tokenHadQuotes } = stripWrappingQuotes(rawToken);
  const envStoreId = getBlobStoreId();
  const oidcToken = (process.env.VERCEL_OIDC_TOKEN || '').trim();
  const oidcAvailable = oidcToken.length >= 20;
  const webhookKeyConfigured = isBlobWebhookPublicKeyConfigured();

  if (token) {
    const tokenStoreId = parseStoreIdFromToken(token);
    if (!tokenStoreId) {
      return {
        configured: true,
        authMode: 'read_write_token',
        storeName,
        hasRawToken: true,
        tokenHadQuotes,
        tokenFormatValid: false,
        tokenStoreId: null,
        envStoreId,
        storeIdMatch: 'invalid_token',
        oidcAvailable,
        webhookKeyConfigured,
        ok: false,
        code: 'invalid_token_format',
        message:
          'Format de BLOB_READ_WRITE_TOKEN invalide : il doit commencer par « vercel_blob_rw_<storeId>_ ». Vérifiez que vous n’avez pas copié BLOB_STORE_ID ou BLOB_WEBHOOK_PUBLIC_KEY à la place.',
      };
    }

    if (envStoreId && envStoreId !== tokenStoreId) {
      return {
        configured: true,
        authMode: 'read_write_token',
        storeName,
        hasRawToken: true,
        tokenHadQuotes,
        tokenFormatValid: true,
        tokenStoreId,
        envStoreId,
        storeIdMatch: 'mismatch',
        oidcAvailable,
        webhookKeyConfigured,
        ok: false,
        code: 'store_id_mismatch',
        message: `Incohérence de stockage Vercel Blob : BLOB_READ_WRITE_TOKEN cible le store « ${tokenStoreId} » alors que BLOB_STORE_ID cible « ${envStoreId} ». Régénérez et synchronisez les variables pour « ${storeName} ».`,
      };
    }

    return {
      configured: true,
      authMode: 'read_write_token',
      storeName,
      hasRawToken: true,
      tokenHadQuotes,
      tokenFormatValid: true,
      tokenStoreId,
      envStoreId,
      storeIdMatch: envStoreId ? 'match' : 'store_id_unset',
      oidcAvailable,
      webhookKeyConfigured,
      ok: true,
    };
  }

  // Fallback to native Vercel OIDC authentication when deployed on Vercel with BLOB_STORE_ID
  if (oidcAvailable && envStoreId) {
    return {
      configured: true,
      authMode: 'oidc',
      storeName,
      hasRawToken: false,
      tokenHadQuotes: false,
      tokenFormatValid: false,
      tokenStoreId: null,
      envStoreId,
      storeIdMatch: 'match',
      oidcAvailable: true,
      webhookKeyConfigured,
      ok: true,
    };
  }

  return {
    configured: false,
    authMode: 'none',
    storeName,
    hasRawToken: false,
    tokenHadQuotes: false,
    tokenFormatValid: false,
    tokenStoreId: null,
    envStoreId,
    storeIdMatch: 'none',
    oidcAvailable,
    webhookKeyConfigured,
    ok: false,
    code: 'not_configured',
    message:
      'BLOB_READ_WRITE_TOKEN absent (et authentification OIDC Vercel + BLOB_STORE_ID indisponibles).',
  };
}

export function isVercelBlobConfigured(): boolean {
  const diag = validateBlobCredentials();
  return diag.configured;
}

type BlobAuthOption =
  | { ok: true; auth: { token: string } | { storeId: string }; diag: BlobCredentialsDiagnostic }
  | { ok: false; error: BlobOpResult; diag: BlobCredentialsDiagnostic };

function resolveBlobAuthOption(): BlobAuthOption {
  const diag = validateBlobCredentials();
  if (!diag.ok) {
    return {
      ok: false,
      diag,
      error: {
        ok: false,
        status: diag.code === 'not_configured' ? 503 : 401,
        code: diag.code || 'unauthorized_or_bad_key',
        message: diag.message || 'Identifiants Vercel Blob invalides ou absents.',
      },
    };
  }
  if (diag.authMode === 'read_write_token') {
    return { ok: true, auth: { token: getBlobToken() }, diag };
  }
  return { ok: true, auth: { storeId: diag.envStoreId! }, diag };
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

export function redactBlobText(input: string): string {
  return String(input || '')
    .replace(/vercel_blob_rw_[a-zA-Z0-9_-]+/g, '[vercel_blob_token_redacted]')
    .replace(/Bearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[jwt_redacted]')
    .slice(0, 320);
}

function classifyBlobError(err: unknown, context: string, diag?: BlobCredentialsDiagnostic): BlobOpResult {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Erreur Vercel Blob inconnue');
  const redacted = redactBlobText(rawMessage);
  const name = err instanceof Error ? err.name : '';
  const lower = `${name} ${rawMessage}`.toLowerCase();
  const storeHint = diag?.tokenStoreId ? ` (store ciblé : ${diag.tokenStoreId})` : diag?.envStoreId ? ` (store ciblé : ${diag.envStoreId})` : '';

  if (err instanceof BlobNotFoundError || lower.includes('blobnotfounderror') || lower.includes('not found')) {
    return {
      ok: false,
      status: 404,
      code: 'not_found',
      message: `Objet introuvable dans Vercel Blob (${context})${storeHint}.`,
    };
  }
  if (err instanceof BlobStoreNotFoundError || lower.includes('store does not exist')) {
    return {
      ok: false,
      status: 404,
      code: 'store_not_found',
      message: `Stockage Vercel Blob introuvable${storeHint}. Vérifiez que le store « ${getBlobStoreName()} » existe toujours et reliez-le au projet.`,
    };
  }
  if (err instanceof BlobStoreSuspendedError || lower.includes('store has been suspended')) {
    return {
      ok: false,
      status: 403,
      code: 'store_suspended',
      message: `Stockage Vercel Blob suspendu${storeHint}. Vérifiez le quota et l’état de « ${getBlobStoreName()} » dans Vercel.`,
    };
  }
  if (lower.includes('oidc is enabled for this project, but not for the')) {
    return {
      ok: false,
      status: 401,
      code: 'oidc_env_not_allowed',
      message: `Jeton OIDC Vercel non autorisé pour cet environnement (${context})${storeHint}.`,
    };
  }
  if (
    err instanceof BlobAccessError ||
    lower.includes('access denied') ||
    lower.includes('please provide a valid token') ||
    lower.includes('accesserror') ||
    lower.includes('forbidden') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid token') ||
    lower.includes('no token') ||
    lower.includes('no blob credentials') ||
    /failed to fetch blob:\s*(401|403)\b/.test(lower)
  ) {
    return {
      ok: false,
      status: 401,
      code: 'unauthorized_or_bad_key',
      message: `Accès refusé par Vercel Blob (${context})${storeHint} : vérifiez que BLOB_READ_WRITE_TOKEN est actif, sans guillemets, identique entre Vercel et GitHub Actions, et qu’il appartient bien au store privé « ${getBlobStoreName()} ».`,
    };
  }
  if (/failed to fetch blob:\s*404\b/.test(lower)) {
    return {
      ok: false,
      status: 404,
      code: 'not_found',
      message: `Objet introuvable dans Vercel Blob (${context})${storeHint}.`,
    };
  }
  if (err instanceof BlobFileTooLargeError || lower.includes('too large') || lower.includes('filetoolarge')) {
    return {
      ok: false,
      status: 413,
      code: 'file_too_large',
      message: `Fichier trop volumineux pour Vercel Blob (${context}).`,
    };
  }
  if (lower.includes('cannot use private access') || lower.includes('cannot use public access')) {
    return {
      ok: false,
      status: 400,
      code: 'rls_or_permission_denied',
      message: `Mode d’accès incompatible sur le store « ${getBlobStoreName()} » (${context}) : vérifiez que le store est configuré en PRIVÉ (access: 'private').`,
    };
  }
  if (lower.includes('abort') || lower.includes('timeout')) {
    return {
      ok: false,
      status: 504,
      code: 'timeout',
      message: `Délai dépassé lors de l’échange avec Vercel Blob (${context}).`,
    };
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('econn')) {
    return {
      ok: false,
      status: 502,
      code: 'network_error',
      message: `Erreur réseau vers Vercel Blob (${context}).`,
    };
  }
  return {
    ok: false,
    status: 502,
    code: 'storage_error',
    message: `Erreur Vercel Blob (${context}) : ${redacted}`,
  };
}

function logRedactedBlobError(op: string, result: BlobOpResult): void {
  if (result.code === 'not_found') return;
  console.error(`[vercel-blob] ${op} failed (${result.code || 'storage_error'}): ${redactBlobText(result.message || '')}`);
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
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('upload', authRes.error);
    return authRes.error;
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
      ...authRes.auth,
    });
    return { ok: true, status: 200, pathname: res.pathname, actualSize: body.length };
  } catch (err) {
    const classified = classifyBlobError(err, pathname, authRes.diag);
    logRedactedBlobError('upload', classified);
    return classified;
  }
}

export async function uploadBlobFileDetailed(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  filePath: string,
  contentType: string,
): Promise<BlobOpResult> {
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('upload-file', authRes.error);
    return authRes.error;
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
      ...authRes.auth,
    });
    return { ok: true, status: 200, pathname: res.pathname, actualSize: stat.size };
  } catch (err) {
    const classified = classifyBlobError(err, pathname, authRes.diag);
    logRedactedBlobError('upload-file', classified);
    return classified;
  }
}

export async function downloadBlobObjectDetailed(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
): Promise<{ ok: true; buffer: Buffer } | { ok: false; error: BlobOpResult }> {
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('download', authRes.error);
    return { ok: false, error: authRes.error };
  }
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) {
    return {
      ok: false,
      error: { ok: false, status: 400, code: 'invalid_key', message: 'Chemin Vercel Blob invalide.' },
    };
  }
  try {
    const result = await get(pathname, { access: 'private', useCache: false, ...authRes.auth });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return {
        ok: false,
        error: {
          ok: false,
          status: 404,
          code: 'not_found',
          message: `Objet introuvable dans Vercel Blob (${pathname}).`,
        },
      };
    }
    const buffer = await readWebStreamToBuffer(result.stream);
    return { ok: true, buffer };
  } catch (err) {
    const classified = classifyBlobError(err, pathname, authRes.diag);
    logRedactedBlobError('download', classified);
    return { ok: false, error: classified };
  }
}

export async function downloadBlobObject(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
): Promise<Buffer | null> {
  const res = await downloadBlobObjectDetailed(logicalArea, relativeKey);
  return res.ok ? res.buffer : null;
}

export async function verifyBlobObjectIntegrity(
  logicalArea: 'archives' | 'builds',
  relativeKey: string,
  expectedSize: number,
  checkZipSignature = false,
): Promise<BlobOpResult> {
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('verify', authRes.error);
    return authRes.error;
  }
  const pathname = buildBlobPathname(logicalArea, relativeKey);
  if (!pathname) {
    return { ok: false, status: 400, code: 'invalid_key', message: 'Chemin Vercel Blob invalide.' };
  }
  try {
    const meta = await head(pathname, { ...authRes.auth });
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
      const result = await get(pathname, { access: 'private', useCache: false, ...authRes.auth });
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
    const classified = classifyBlobError(err, pathname, authRes.diag);
    logRedactedBlobError('verify', classified);
    return classified;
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
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('list', authRes.error);
    return [];
  }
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
        ...authRes.auth,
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
  } catch (err) {
    logRedactedBlobError('list', classifyBlobError(err, fullPrefix, authRes.diag));
    return results;
  }
  return results;
}

export async function deleteBlobObjects(
  logicalArea: 'archives' | 'builds',
  rawKeys: string[],
): Promise<boolean> {
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('delete', authRes.error);
    return false;
  }
  const pathnames = rawKeys
    .map((k) => buildBlobPathname(logicalArea, k))
    .filter((k): k is string => Boolean(k));
  if (pathnames.length === 0) return true;
  try {
    await del(pathnames, { ...authRes.auth });
    return true;
  } catch (err) {
    logRedactedBlobError('delete', classifyBlobError(err, pathnames[0] || 'delete', authRes.diag));
    return false;
  }
}

export async function deleteBlobPrefix(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
): Promise<void> {
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) return;
  const objects = await listBlobObjects(logicalArea, rawPrefix, 2000);
  if (objects.length === 0) return;
  const chunkSize = 100;
  for (let i = 0; i < objects.length; i += chunkSize) {
    const slice = objects.slice(i, i + chunkSize).map((o) => o.pathname);
    await del(slice, { ...authRes.auth }).catch((err) => {
      logRedactedBlobError('delete-prefix', classifyBlobError(err, rawPrefix, authRes.diag));
    });
  }
}

export async function uploadDirectoryToBlob(
  logicalArea: 'archives' | 'builds',
  rawPrefix: string,
  localDir: string,
  mimeFn: (filePath: string) => string,
  maxFiles = 1000,
): Promise<{
  uploaded: number;
  failed: number;
  truncated: boolean;
  firstErrorCode?: BlobOpResult['code'];
  firstErrorMessage?: string;
}> {
  const safePrefix = sanitizeBlobPathname(rawPrefix);
  if (!safePrefix || !fs.existsSync(localDir)) {
    return { uploaded: 0, failed: 0, truncated: false };
  }
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    logRedactedBlobError('upload-dir', authRes.error);
    return {
      uploaded: 0,
      failed: 1,
      truncated: false,
      firstErrorCode: authRes.error.code,
      firstErrorMessage: authRes.error.message,
    };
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
  let firstErrorCode: BlobOpResult['code'] | undefined;
  let firstErrorMessage: string | undefined;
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
        } catch (err) {
          return {
            ok: false,
            status: 500,
            code: 'storage_error' as const,
            message: err instanceof Error ? err.message : 'Erreur lecture fichier local.',
          };
        }
      }),
    );
    for (const r of results) {
      if (r.ok) {
        uploaded += 1;
      } else {
        failed += 1;
        if (!firstErrorCode) {
          firstErrorCode = r.code;
          firstErrorMessage = r.message;
        }
      }
    }
    // Fail fast on credentials / store errors so we don't spam hundreds of failing requests
    if (
      firstErrorCode === 'unauthorized_or_bad_key' ||
      firstErrorCode === 'invalid_token_format' ||
      firstErrorCode === 'store_id_mismatch' ||
      firstErrorCode === 'store_not_found' ||
      firstErrorCode === 'store_suspended'
    ) {
      break;
    }
  }
  return { uploaded, failed, truncated, firstErrorCode, firstErrorMessage };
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
  const authRes = resolveBlobAuthOption();
  if (!authRes.ok) {
    return {
      configured: authRes.diag.configured,
      ok: false,
      code: authRes.error.code,
      message: authRes.error.message,
      storeName: authRes.diag.storeName,
      authMode: authRes.diag.authMode,
      tokenStoreId: authRes.diag.tokenStoreId,
      envStoreId: authRes.diag.envStoreId,
      storeIdMatch: authRes.diag.storeIdMatch,
      webhookKeyConfigured: authRes.diag.webhookKeyConfigured,
    };
  }
  try {
    await list({ limit: 1, ...authRes.auth });
    return {
      configured: true,
      ok: true,
      storeName: authRes.diag.storeName,
      authMode: authRes.diag.authMode,
      tokenStoreId: authRes.diag.tokenStoreId,
      envStoreId: authRes.diag.envStoreId,
      storeIdMatch: authRes.diag.storeIdMatch,
      webhookKeyConfigured: authRes.diag.webhookKeyConfigured,
    };
  } catch (err) {
    const classified = classifyBlobError(err, 'health-probe', authRes.diag);
    return {
      configured: true,
      ok: false,
      code: classified.code,
      message: classified.message,
      storeName: authRes.diag.storeName,
      authMode: authRes.diag.authMode,
      tokenStoreId: authRes.diag.tokenStoreId,
      envStoreId: authRes.diag.envStoreId,
      storeIdMatch: authRes.diag.storeIdMatch,
      webhookKeyConfigured: authRes.diag.webhookKeyConfigured,
    };
  }
}

export function computeSha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
