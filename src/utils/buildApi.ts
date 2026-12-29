import type {
  ArtworkKey,
  BuildErrorCode,
  BuildStatus,
  DemoAccessMode,
  DemoType,
  ProjectCategory,
  ProjectItem,
  ProjectStatus,
  ProjectType,
  PublishStatus,
} from '../types';

export const MAX_ARCHIVE_MB = 65;
export const MAX_ARCHIVE_BYTES = MAX_ARCHIVE_MB * 1024 * 1024;

export type BuildErrorOrigin =
  | 'client'
  | 'proxy'
  | 'server'
  | 'worker'
  | 'archive'
  | 'install'
  | 'compiler'
  | 'storage'
  | 'publish';

export interface BuildLogEntry {
  ts: string;
  stage:
    | 'validate'
    | 'queue'
    | 'worker'
    | 'extract'
    | 'detect'
    | 'install'
    | 'typecheck'
    | 'build'
    | 'verify'
    | 'storage'
    | 'publish';
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface BuildOutputStats {
  totalFiles: number;
  totalBytes: number;
  htmlCount: number;
  cssCount: number;
  jsCount: number;
  imageCount: number;
  fontCount: number;
  iconCount: number;
  otherCount: number;
  publicTopDirs: string[];
  publicAssetsCount: number;
  publicAssetsMissing: number;
  sampleAssetPaths: string[];
}

export interface SourceFileEntry {
  path: string;
  name: string;
  ext: string;
  size: number;
  isBinary: boolean;
  lineCount?: number;
}

export interface SourceStats {
  totalFiles: number;
  totalBytes: number;
  textFiles: number;
  binaryFiles: number;
  skippedSensitiveCount: number;
  hasSourceArchive: boolean;
}

export interface SourceTreeManifest {
  buildId: string;
  projectId: string;
  projectTitle: string;
  version: number;
  totalFiles: number;
  totalBytes: number;
  skippedSensitiveCount: number;
  hasSourceArchive: boolean;
  allowDownload?: boolean;
  files: SourceFileEntry[];
}

export interface SourceFileContent {
  path: string;
  name: string;
  ext: string;
  size: number;
  isBinary: boolean;
  truncated: boolean;
  lineCount: number;
  content: string | null;
}

export interface ServerBuildRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  version: number;
  fileName: string;
  archiveSize: number;
  mode: 'compiled' | 'static';
  framework: string;
  packageManager: string;
  detectedTitle: string | null;
  detectedDescription: string | null;
  detectedTechStack: string[];
  detectedVersions: Record<string, string>;
  buildStatus: BuildStatus;
  publishStatus: PublishStatus;
  previewUrl: string | null;
  entryFile: string | null;
  outputStats: BuildOutputStats | null;
  sourceStats?: SourceStats | null;
  hasSourceArchive?: boolean;
  hasStaticHtml?: boolean;
  canRetry?: boolean;
  attempts?: number;
  maxAttempts?: number;
  errorCode?: BuildErrorCode;
  errorMessage?: string;
  errorOrigin?: BuildErrorOrigin;
  logs: BuildLogEntry[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  lastBuiltAt?: string;
  publishedAt?: string;
  durationMs?: number;
}

export interface BuildQueueJob {
  buildId: string;
  projectId: string;
  version: number;
  archivePath: string;
  allowStaticWithoutPackageJson: boolean;
  status: 'queued' | 'running' | 'completed' | 'failed';
  attempts: number;
  maxAttempts: number;
  workerPid?: number;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
}

export interface ServerErrorRecord {
  ts: string;
  context: string;
  message: string;
}

export interface ToolAvailability {
  available: boolean;
  version: string | null;
  path: string | null;
}

export interface ServerDiagnostics {
  server: {
    status: 'ok';
    mode: 'production' | 'development';
    uptimeSeconds: number;
    nodeVersion: string;
    platform: string;
    arch: string;
    memoryUsedMb: number;
    memoryTotalMb: number;
    maxArchiveMb: number;
    isCloudRun: boolean;
    proxyConfigured: boolean;
    caCertConfigured: boolean;
  };
  engine: {
    architecture: 'isolated-worker-process';
    status: 'idle' | 'busy' | 'external';
    activeWorkers: number;
    maxConcurrentWorkers: number;
    queuedJobs: number;
    runningJobs: number;
    externalWorkerConfigured: boolean;
  };
  tools: {
    node: ToolAvailability;
    npm: ToolAvailability;
    npx: ToolAvailability;
    bun: ToolAvailability;
    pnpm: ToolAvailability;
    yarn: ToolAvailability;
  };
  storage: {
    backend: 'local-disk' | 'cloud';
    writable: boolean;
    durable: boolean;
    cloudStorageConfigured: boolean;
    supabaseAuthConfigured: boolean;
    totalBuilds: number;
    publishedProjects: number;
    totalBytes: number;
    warning: string | null;
    archivesBucket?: string;
    buildsBucket?: string;
    storageChecks?: {
      archivesBucketOk: boolean;
      archivesBucketCode?: string;
      archivesBucketMessage?: string;
      archivesBucketPublic?: boolean;
      archivesBucketFromEnv?: boolean;
      buildsBucketOk: boolean;
      buildsBucketCode?: string;
      buildsBucketMessage?: string;
      buildsBucketPublic?: boolean;
      buildsBucketFromEnv?: boolean;
      supabaseProjectHost?: string;
      tables: Record<string, { ok: boolean; code?: string }>;
    };
    planSizeLimitNote?: string;
    callbackUrlWarning?: string | null;
  };
  lastServerError: ServerErrorRecord | null;
  latestBuild: {
    id: string;
    projectTitle: string;
    version: number;
    fileName: string;
    buildStatus: BuildStatus;
    publishStatus: PublishStatus;
    framework: string;
    packageManager: string;
    errorCode?: BuildErrorCode;
    errorMessage?: string;
    errorOrigin?: BuildErrorOrigin;
    currentStage: string | null;
    lastBuiltAt?: string;
    logs: BuildLogEntry[];
  } | null;
}

export interface SharedProjectSnapshot {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  type: ProjectType;
  artworkKey: string;
  description: string;
  objectives: string;
  features: string[];
  techStack: string[];
  promptText: string;
  codeSnippet: string;
  hasDemo: boolean;
  demoType: string;
  demoUrl?: string;
  demoAccessMode?: DemoAccessMode;
  allowedDemoUserIds?: string[];
  allowDownload?: boolean;
  isPublished: boolean;
  status: ProjectStatus;
  linkedClientId?: string;
  linkedClientName?: string;
  linkedRequestId?: string;
  createdAt: string;
  updatedAt: string;
  archived?: boolean;
  baseLikes: number;
  buildId: string;
  buildVersion: number;
  buildStatus: BuildStatus;
  publishStatus: PublishStatus;
  previewUrl: string;
  lastBuiltAt?: string;
  framework?: string;
  packageManager?: string;
  hasSourceArchive?: boolean;
  sourceFileCount?: number;
}

export const BUILD_ERROR_LABELS: Record<BuildErrorCode, string> = {
  invalid_archive: 'Archive invalide',
  archive_too_large: 'Archive trop volumineuse',
  missing_package_json: 'Projet sans package.json',
  dependency_install_error: 'Dépendance impossible à installer',
  typescript_error: 'Erreur TypeScript',
  vite_error: 'Erreur Vite',
  build_error: 'Erreur de compilation',
  storage_error: 'Erreur de stockage',
  publish_error: 'Erreur de publication',
  network_error: 'Erreur réseau',
  server_error: 'Erreur serveur / worker',
};

export const ERROR_ORIGIN_LABELS: Record<BuildErrorOrigin, string> = {
  client: 'Origine : client navigateur',
  proxy: 'Origine : proxy / hébergeur',
  server: 'Origine : serveur KING',
  worker: 'Origine : worker de compilation',
  archive: 'Origine : archive ZIP',
  install: 'Origine : gestionnaire de paquets',
  compiler: 'Origine : compilateur (tsc / Vite)',
  storage: 'Origine : stockage disque',
  publish: 'Origine : publication',
};

export const BUILD_STATUS_LABELS: Record<BuildStatus, string> = {
  queued: 'En file d’attente',
  extracting: 'Extraction isolée',
  installing: 'Installation des dépendances',
  building: 'Compilation en cours',
  verifying: 'Vérification et stockage',
  succeeded: 'Compilation réussie',
  failed: 'Compilation échouée',
};

export const FRAMEWORK_LABELS: Record<string, string> = {
  'vite-react': 'Vite + React',
  'vite-vue': 'Vite + Vue',
  'vite-svelte': 'Vite + Svelte',
  vite: 'Vite',
  nextjs: 'Next.js',
  cra: 'Create React App',
  astro: 'Astro',
  angular: 'Angular',
  static: 'Statique (sans compilation)',
  unknown: 'Projet web',
};

function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function readBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  const prefix = `${name}=`;
  for (const rawPart of document.cookie.split(';')) {
    const part = rawPart.trim();
    if (part.startsWith(prefix)) {
      const value = part.slice(prefix.length).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

const COMMON_HEADERS: Record<string, string> = {
  'X-Requested-With': 'KING-Platform',
};

function buildBaseHeaders(): Record<string, string> {
  const headers: Record<string, string> = { ...COMMON_HEADERS };
  if (isRunningInIframe()) {
    headers['X-Djassa-Iframe'] = '1';
  }
  const csrf = readBrowserCookie('djassa_csrf');
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }
  return headers;
}

// Session token is held strictly in JavaScript memory (never written to localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;

export function setApiAuthToken(token: string | null): void {
  inMemoryAuthToken = token && token.trim() ? token.trim() : null;
}

export function getApiAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function getApiAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...buildBaseHeaders(),
    ...(inMemoryAuthToken ? { Authorization: `Bearer ${inMemoryAuthToken}` } : {}),
    ...extra,
  };
}

export class BuildApiError extends Error {
  errorCode?: BuildErrorCode;
  errorOrigin?: BuildErrorOrigin;
  status: number;

  constructor(
    message: string,
    status: number,
    errorCode?: BuildErrorCode,
    errorOrigin?: BuildErrorOrigin,
  ) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.errorOrigin = errorOrigin;
  }
}

function summarizeRawTextBody(raw: string): string {
  const withoutTags = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutTags.slice(0, 260);
}

async function readApiResponse<T>(
  res: Response,
  fallbackMessage: string,
  fallbackCode: BuildErrorCode = 'server_error',
): Promise<T> {
  const raw = await res.text().catch(() => '');
  let parsed: (T & { error?: string; errorCode?: BuildErrorCode; errorOrigin?: BuildErrorOrigin }) | null = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as T & {
        error?: string;
        errorCode?: BuildErrorCode;
        errorOrigin?: BuildErrorOrigin;
      };
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    if (parsed?.error) {
      throw new BuildApiError(
        parsed.error,
        res.status,
        parsed.errorCode || fallbackCode,
        parsed.errorOrigin || 'server',
      );
    }
    const snippet = summarizeRawTextBody(raw);
    const isProxyFailure = res.status === 413 || res.status === 502 || res.status === 503 || res.status === 504;
    const message = isProxyFailure
      ? `Réponse HTTP ${res.status} du proxy/hébergeur${snippet ? ` : ${snippet}` : ''}.`
      : `${fallbackMessage} (HTTP ${res.status}${snippet ? ` : ${snippet}` : ''})`;
    throw new BuildApiError(
      message,
      res.status,
      res.status === 413 ? 'archive_too_large' : fallbackCode,
      isProxyFailure ? 'proxy' : 'server',
    );
  }

  if (parsed === null) {
    throw new BuildApiError(
      `Réponse serveur invalide (format non-JSON, HTTP ${res.status}).`,
      res.status,
      'server_error',
      'server',
    );
  }

  return parsed;
}

const CHUNKED_UPLOAD_THRESHOLD_BYTES = Math.floor(3.5 * 1024 * 1024);
const DEFAULT_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
const RESUME_KEY_PREFIX = 'djassa:upload-resume:';

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getResumeStorageKey(file: File): string {
  return `${RESUME_KEY_PREFIX}${encodeURIComponent(file.name)}:${file.size}:${file.lastModified}`;
}

function loadSavedUploadId(file: File): string | null {
  try {
    return window.sessionStorage.getItem(getResumeStorageKey(file));
  } catch {
    return null;
  }
}

function saveUploadIdForResume(file: File, uploadId: string): void {
  try {
    window.sessionStorage.setItem(getResumeStorageKey(file), uploadId);
  } catch {
    // ignore storage quota errors
  }
}

function clearSavedUploadId(file: File): void {
  try {
    window.sessionStorage.removeItem(getResumeStorageKey(file));
  } catch {
    // ignore
  }
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

async function computeFileSha256Hex(file: File): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  if (file.size > 68 * 1024 * 1024) return undefined;
  try {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const arr = new Uint8Array(digest);
    return Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

interface DirectUploadInitResponse {
  directUploadAvailable: boolean;
  uploadId?: string;
  buildId?: string;
  bucket?: string;
  objectKey?: string;
  signedUrl?: string;
  token?: string;
  tusEndpoint?: string;
  tusChunkSize?: number;
  useTus?: boolean;
}

async function uploadFileTusDirect(
  file: File,
  init: Required<Pick<DirectUploadInitResponse, 'bucket' | 'objectKey' | 'token' | 'tusEndpoint'>> & {
    tusChunkSize?: number;
  },
  onProgress?: (percent: number, sentBytes: number, totalBytes: number) => void,
): Promise<void> {
  const chunkSize = init.tusChunkSize && init.tusChunkSize > 0 ? init.tusChunkSize : 6 * 1024 * 1024;
  const metadata = [
    `bucketName ${encodeBase64Utf8(init.bucket)}`,
    `objectName ${encodeBase64Utf8(init.objectKey)}`,
    `contentType ${encodeBase64Utf8('application/zip')}`,
    `cacheControl ${encodeBase64Utf8('3600')}`,
  ].join(',');

  const createRes = await fetch(init.tusEndpoint, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(file.size),
      'Upload-Metadata': metadata,
      'x-signature': init.token,
      'x-upsert': 'true',
    },
  });
  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => '');
    const lower = txt.toLowerCase();
    const isBucketMissing = lower.includes('bucket not found') || (lower.includes('bucket') && lower.includes('not found'));
    throw new BuildApiError(
      isBucketMissing
        ? `Bucket Supabase Storage « ${init.bucket} » introuvable (HTTP ${createRes.status}). Créez ce bucket privé ou exécutez la migration 007 dans Supabase SQL Editor.`
        : createRes.status === 413
          ? 'Fichier refusé par Supabase Storage (limite globale 50 Mo sur plan Free ; plan Pro requis pour 50–65 Mo).'
          : `Initialisation TUS refusée par Supabase Storage (HTTP ${createRes.status})${txt ? ` : ${txt.slice(0, 120)}` : ''}.`,
      isBucketMissing ? 503 : createRes.status,
      createRes.status === 413 ? 'archive_too_large' : 'storage_error',
      'storage',
    );
  }
  const location = createRes.headers.get('location') || '';
  if (!location) {
    throw new BuildApiError('Réponse TUS incomplète (en-tête Location manquant).', createRes.status, 'storage_error', 'storage');
  }
  const uploadUrl = /^https?:\/\//i.test(location)
    ? location
    : new URL(location, init.tusEndpoint).toString();

  let offset = 0;
  const retryDelays = [500, 1500, 3000];
  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunkSize);
    const slice = file.slice(offset, end);
    let ok = false;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      try {
        const patchRes = await fetch(uploadUrl, {
          method: 'PATCH',
          headers: {
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(offset),
            'Content-Type': 'application/offset+octet-stream',
            'x-signature': init.token,
            'x-upsert': 'true',
          },
          body: slice,
        });
        if (patchRes.ok) {
          const nextHdr = patchRes.headers.get('upload-offset');
          const parsed = nextHdr ? Number(nextHdr) : end;
          offset = Number.isFinite(parsed) && parsed >= offset ? parsed : end;
          ok = true;
          break;
        }
        if (patchRes.status === 409 && attempt < retryDelays.length) {
          const headRes = await fetch(uploadUrl, {
            method: 'HEAD',
            headers: {
              'Tus-Resumable': '1.0.0',
              'x-signature': init.token,
            },
          }).catch(() => null);
          const srvOffset = headRes?.headers.get('upload-offset');
          if (srvOffset && Number.isFinite(Number(srvOffset))) {
            offset = Number(srvOffset);
            ok = true;
            break;
          }
        }
        const retryable = patchRes.status === 429 || patchRes.status >= 500;
        if (retryable && attempt < retryDelays.length) {
          await sleepMs(retryDelays[attempt]);
          continue;
        }
        throw new BuildApiError(
          patchRes.status === 413
            ? 'Fichier refusé par Supabase Storage (limite globale 50 Mo sur plan Free ; plan Pro requis pour 50–65 Mo).'
            : `Échec du segment TUS à ${Math.round((offset / file.size) * 100)} % (HTTP ${patchRes.status}).`,
          patchRes.status,
          patchRes.status === 413 ? 'archive_too_large' : 'storage_error',
          'storage',
        );
      } catch (err) {
        lastErr = err;
        if (err instanceof BuildApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
          throw err;
        }
        if (attempt < retryDelays.length) {
          await sleepMs(retryDelays[attempt]);
          continue;
        }
      }
    }
    if (!ok) {
      throw lastErr instanceof Error
        ? lastErr
        : new BuildApiError('Connexion interrompue pendant l’envoi TUS vers Supabase Storage.', 0, 'network_error', 'client');
    }
    onProgress?.(Math.min(99, Math.round((offset / file.size) * 100)), offset, file.size);
  }
}

export async function uploadArchiveForBuild(
  file: File,
  options: {
    projectId?: string;
    projectTitle?: string;
    allowStaticWithoutPackageJson?: boolean;
    onProgress?: (percent: number, sentBytes: number, totalBytes: number) => void;
  } = {},
): Promise<ServerBuildRecord> {
  const expectedSha256 = await computeFileSha256Hex(file);

  if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
    // 1. Try direct browser-to-Supabase signed/TUS upload (bypasses Vercel 4.5 MB body & 30 s assembly timeout)
    let directTried = false;
    try {
      const directInitRes = await fetch('/api/builds/upload/direct-init', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          fileName: file.name,
          totalSize: file.size,
          expectedSha256,
          projectId: options.projectId,
          projectTitle: options.projectTitle,
          allowStaticWithoutPackageJson: options.allowStaticWithoutPackageJson,
        }),
      });
      if (directInitRes.ok) {
        const direct = (await directInitRes.json()) as DirectUploadInitResponse;
        if (direct.directUploadAvailable && direct.uploadId && direct.signedUrl) {
          directTried = true;
          options.onProgress?.(1, 0, file.size);
          let directUploaded = false;
          if (direct.useTus && direct.token && direct.tusEndpoint && direct.bucket && direct.objectKey) {
            try {
              await uploadFileTusDirect(
                file,
                {
                  bucket: direct.bucket,
                  objectKey: direct.objectKey,
                  token: direct.token,
                  tusEndpoint: direct.tusEndpoint,
                  tusChunkSize: direct.tusChunkSize,
                },
                options.onProgress,
              );
              directUploaded = true;
            } catch (tusErr) {
              // Surface explicit config/bucket/size/MIME errors immediately instead of masking them
              if (
                tusErr instanceof BuildApiError &&
                (tusErr.status === 413 ||
                  tusErr.status === 415 ||
                  tusErr.status === 403 ||
                  tusErr.status === 404 ||
                  tusErr.status === 503 ||
                  /bucket.*introuvable|bucket not found/i.test(tusErr.message))
              ) {
                throw tusErr;
              }
              // Otherwise fall through to resumable 2 MB chunked proxy upload
            }
          } else {
            const putRes = await fetch(direct.signedUrl, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/zip',
                'x-upsert': 'true',
              },
              body: file,
            }).catch(() => null);
            if (putRes?.ok) {
              options.onProgress?.(98, file.size, file.size);
              directUploaded = true;
            } else if (putRes && (putRes.status === 413 || putRes.status === 415)) {
              throw new BuildApiError(
                putRes.status === 413
                  ? 'Fichier refusé par Supabase Storage (limite globale 50 Mo sur plan Free ; plan Pro requis pour 50–65 Mo).'
                  : 'Type MIME refusé par le bucket Supabase Storage (exécutez la migration 007).',
                putRes.status,
                putRes.status === 413 ? 'archive_too_large' : 'storage_error',
                'storage',
              );
            }
          }

          if (directUploaded) {
            const completeRes = await fetch('/api/builds/upload/direct-complete', {
              method: 'POST',
              credentials: 'same-origin',
              headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ uploadId: direct.uploadId, sha256: expectedSha256 }),
            });
            const record = await readApiResponse<ServerBuildRecord>(
              completeRes,
              'Erreur lors de la vérification finale de l’archive',
              'storage_error',
            );
            clearSavedUploadId(file);
            options.onProgress?.(100, file.size, file.size);
            return record;
          }
        }
      } else if (!directTried && (directInitRes.status === 413 || directInitRes.status === 401 || directInitRes.status === 403 || directInitRes.status === 502 || directInitRes.status === 503)) {
        await readApiResponse(directInitRes, 'Impossible d’initialiser l’envoi de l’archive', 'storage_error');
      }
    } catch (directErr) {
      if (
        directErr instanceof BuildApiError &&
        (
          (directErr.status >= 400 && directErr.status < 500 && directErr.status !== 404 && directErr.status !== 408 && directErr.status !== 429) ||
          directErr.status === 502 ||
          directErr.status === 503
        )
      ) {
        throw directErr;
      }
      // Fallback transparently to resumable 2 MB chunked proxy upload
    }

    // 2. Resumable 2 MB chunked proxy upload (works across Vercel 4.5 MB limit & recovers after network drops)
    let uploadId: string | null = loadSavedUploadId(file);
    let chunkSize = DEFAULT_CHUNK_SIZE_BYTES;
    let receivedSet = new Set<number>();

    if (uploadId) {
      try {
        const statusRes = await fetch(`/api/builds/upload/${encodeURIComponent(uploadId)}`, {
          credentials: 'same-origin',
          headers: getApiAuthHeaders(),
        });
        if (statusRes.ok) {
          const status = (await statusRes.json()) as {
            uploadId: string;
            chunkSize: number;
            receivedChunkIndices?: number[];
            totalSize: number;
          };
          if (status.totalSize === file.size) {
            chunkSize = status.chunkSize > 0 ? status.chunkSize : DEFAULT_CHUNK_SIZE_BYTES;
            receivedSet = new Set(status.receivedChunkIndices || []);
          } else {
            uploadId = null;
            clearSavedUploadId(file);
          }
        } else {
          uploadId = null;
          clearSavedUploadId(file);
        }
      } catch {
        uploadId = null;
      }
    }

    if (!uploadId) {
      const totalChunks = Math.ceil(file.size / DEFAULT_CHUNK_SIZE_BYTES);
      let initRes: Response;
      try {
        initRes = await fetch('/api/builds/upload/init', {
          method: 'POST',
          credentials: 'same-origin',
          headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            fileName: file.name,
            totalSize: file.size,
            totalChunks,
            expectedSha256,
            projectId: options.projectId,
            projectTitle: options.projectTitle,
            allowStaticWithoutPackageJson: options.allowStaticWithoutPackageJson,
          }),
        });
      } catch (err) {
        throw new BuildApiError(
          `Connexion impossible au serveur KING lors de l’initialisation (${err instanceof Error ? err.message : 'erreur réseau'}).`,
          0,
          'network_error',
          'client',
        );
      }

      const session = await readApiResponse<{
        uploadId: string;
        chunkSize: number;
        totalChunks: number;
      }>(initRes, 'Impossible d’initialiser l’envoi de l’archive', 'invalid_archive');

      uploadId = session.uploadId;
      chunkSize = session.chunkSize > 0 ? session.chunkSize : DEFAULT_CHUNK_SIZE_BYTES;
      saveUploadIdForResume(file, uploadId);
    }

    const actualTotalChunks = Math.ceil(file.size / chunkSize);
    let sentBytes = 0;
    for (let idx = 0; idx < actualTotalChunks; idx += 1) {
      if (receivedSet.has(idx)) {
        const start = idx * chunkSize;
        sentBytes += Math.min(file.size, start + chunkSize) - start;
      }
    }
    if (sentBytes > 0) {
      options.onProgress?.(Math.min(99, Math.round((sentBytes / file.size) * 100)), sentBytes, file.size);
    }

    try {
      for (let idx = 0; idx < actualTotalChunks; idx += 1) {
        if (receivedSet.has(idx)) continue;
        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);

        let chunkUploaded = false;
        let lastError: unknown = null;
        const retryDelays = [500, 1500, 3000];
        for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
          try {
            const chunkRes = await fetch(
              `/api/builds/upload/${encodeURIComponent(uploadId)}/chunk/${idx}`,
              {
                method: 'PUT',
                credentials: 'same-origin',
                headers: getApiAuthHeaders({ 'Content-Type': 'application/octet-stream' }),
                body: slice,
              },
            );
            const isRetryable =
              chunkRes.status === 429 || chunkRes.status === 502 || chunkRes.status === 503 || chunkRes.status === 504 || chunkRes.status >= 500;
            if (!chunkRes.ok && isRetryable && attempt < retryDelays.length) {
              await sleepMs(retryDelays[attempt]);
              continue;
            }
            await readApiResponse(
              chunkRes,
              `Erreur lors de l’envoi du segment ${idx + 1}/${actualTotalChunks}`,
              'storage_error',
            );
            chunkUploaded = true;
            break;
          } catch (err) {
            lastError = err;
            if (err instanceof BuildApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
              throw err;
            }
            if (attempt < retryDelays.length) {
              await sleepMs(retryDelays[attempt]);
              continue;
            }
          }
        }
        if (!chunkUploaded) {
          throw lastError ?? new BuildApiError(
            `Échec de l’envoi du segment ${idx + 1}/${actualTotalChunks}.`,
            0,
            'network_error',
            'client',
          );
        }

        sentBytes += end - start;
        options.onProgress?.(Math.min(99, Math.round((sentBytes / file.size) * 100)), sentBytes, file.size);
      }

      const completeRes = await fetch(
        `/api/builds/upload/${encodeURIComponent(uploadId)}/complete`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: getApiAuthHeaders(),
        },
      );
      const record = await readApiResponse<ServerBuildRecord>(
        completeRes,
        'Erreur lors de l’assemblage final de l’archive',
        'storage_error',
      );
      clearSavedUploadId(file);
      options.onProgress?.(100, file.size, file.size);
      return record;
    } catch (err) {
      // Only wipe the server session on explicit invalid-archive rejection (HTTP 400).
      // Preserve uploaded chunks on network/storage failures so retrying resumes cleanly!
      if (err instanceof BuildApiError && err.status === 400 && err.errorCode === 'invalid_archive') {
        clearSavedUploadId(file);
        void fetch(`/api/builds/upload/${encodeURIComponent(uploadId)}`, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: getApiAuthHeaders(),
        }).catch(() => {});
      }
      throw err;
    }
  }

  // 3. Raw upload for small archives (<= 3.5 MB) with progress + transient retry
  options.onProgress?.(10, 0, file.size);
  let lastRawErr: unknown = null;
  const rawRetryDelays = [500, 1500];
  for (let attempt = 0; attempt <= rawRetryDelays.length; attempt += 1) {
    try {
      const res = await fetch('/api/builds/upload', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getApiAuthHeaders({
          'Content-Type': 'application/zip',
          'X-File-Name': encodeURIComponent(file.name),
          ...(options.projectId ? { 'X-Project-Id': options.projectId } : {}),
          ...(options.projectTitle ? { 'X-Project-Title': encodeURIComponent(options.projectTitle) } : {}),
          ...(options.allowStaticWithoutPackageJson ? { 'X-Allow-Static': '1' } : {}),
        }),
        body: file,
      });
      const retryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
      if (!res.ok && retryable && attempt < rawRetryDelays.length) {
        await sleepMs(rawRetryDelays[attempt]);
        continue;
      }
      const record = await readApiResponse<ServerBuildRecord>(
        res,
        'Erreur serveur lors de l’envoi de l’archive',
        'storage_error',
      );
      options.onProgress?.(100, file.size, file.size);
      return record;
    } catch (err) {
      lastRawErr = err;
      if (err instanceof BuildApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (attempt < rawRetryDelays.length) {
        await sleepMs(rawRetryDelays[attempt]);
        continue;
      }
    }
  }
  if (lastRawErr instanceof BuildApiError) throw lastRawErr;
  throw new BuildApiError(
    `Connexion impossible au serveur KING lors de l’envoi (${lastRawErr instanceof Error ? lastRawErr.message : 'erreur réseau'}).`,
    0,
    'network_error',
    'client',
  );
}

export async function retryBuildOnServer(
  buildId: string,
  allowStaticWithoutPackageJson = false,
): Promise<ServerBuildRecord> {
  let res: Response;
  try {
    res = await fetch(`/api/builds/${encodeURIComponent(buildId)}/retry`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: getApiAuthHeaders({
        ...(allowStaticWithoutPackageJson ? { 'X-Allow-Static': '1' } : {}),
      }),
    });
  } catch (err) {
    throw new BuildApiError(
      `Connexion impossible pour relancer la compilation (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }

  return readApiResponse<ServerBuildRecord>(
    res,
    'Impossible de relancer cette compilation',
    'server_error',
  );
}

export async function fetchServerDiagnostics(): Promise<ServerDiagnostics> {
  let res: Response;
  try {
    res = await fetch('/api/diagnostics', { headers: getApiAuthHeaders(), credentials: 'same-origin' });
  } catch (err) {
    throw new BuildApiError(
      `Serveur KING injoignable (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }
  return readApiResponse<ServerDiagnostics>(
    res,
    'Impossible de charger le diagnostic serveur',
    'server_error',
  );
}

export async function fetchBuildRecord(buildId: string): Promise<ServerBuildRecord> {
  let res: Response;
  try {
    res = await fetch(`/api/builds/${encodeURIComponent(buildId)}`, {
      headers: getApiAuthHeaders(),
      credentials: 'same-origin',
    });
  } catch (err) {
    throw new BuildApiError(
      `Impossible de consulter l’état du build (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }
  return readApiResponse<ServerBuildRecord>(res, 'Build introuvable', 'server_error');
}

export async function fetchBuildsList(projectId?: string): Promise<ServerBuildRecord[]> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetch(`/api/builds${qs}`, { headers: getApiAuthHeaders(), credentials: 'same-origin' });
  return readApiResponse<ServerBuildRecord[]>(
    res,
    'Impossible de charger la liste des compilations',
    'server_error',
  );
}

export async function publishBuildOnServer(
  buildId: string,
  metadata: Partial<ProjectItem>,
): Promise<{ build: ServerBuildRecord; project: SharedProjectSnapshot }> {
  let res: Response;
  try {
    res = await fetch(`/api/builds/${encodeURIComponent(buildId)}/publish`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: getApiAuthHeaders({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(metadata),
    });
  } catch (err) {
    throw new BuildApiError(
      `Erreur réseau lors de la publication (${err instanceof Error ? err.message : 'inconnue'}).`,
      0,
      'network_error',
      'client',
    );
  }
  const data = await readApiResponse<{
    build?: ServerBuildRecord;
    project?: SharedProjectSnapshot;
  }>(res, 'Impossible de publier ce build', 'publish_error');
  if (!data.build || !data.project) {
    throw new BuildApiError(
      'Réponse de publication incomplète.',
      res.status,
      'publish_error',
      'server',
    );
  }
  return { build: data.build, project: data.project };
}

export async function unpublishBuildOnServer(buildId: string): Promise<ServerBuildRecord> {
  const res = await fetch(`/api/builds/${encodeURIComponent(buildId)}/unpublish`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: getApiAuthHeaders(),
  });
  const data = await readApiResponse<{ build?: ServerBuildRecord }>(
    res,
    'Impossible de dépublier ce build',
    'publish_error',
  );
  if (!data.build) {
    throw new BuildApiError('Réponse incomplète lors de la dépublication.', res.status, 'publish_error', 'server');
  }
  return data.build;
}

export async function deleteBuildOnServer(buildId: string): Promise<void> {
  const res = await fetch(`/api/builds/${encodeURIComponent(buildId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: getApiAuthHeaders(),
  });
  if (!res.ok) {
    await readApiResponse(res, 'Impossible de supprimer cette compilation sur le serveur', 'server_error');
  }
}

export async function fetchSharedProjects(): Promise<SharedProjectSnapshot[]> {
  try {
    const res = await fetch('/api/projects', { headers: getApiAuthHeaders(), credentials: 'same-origin' });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as SharedProjectSnapshot[]) : [];
  } catch {
    return [];
  }
}

export async function syncSharedProjectMetadata(
  projectId: string,
  payload: Partial<ProjectItem>,
): Promise<SharedProjectSnapshot | null> {
  try {
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: getApiAuthHeaders({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(payload),
    });
    return await readApiResponse<SharedProjectSnapshot>(
      res,
      'Erreur de synchronisation serveur',
      'publish_error',
    );
  } catch (err) {
    if (err instanceof BuildApiError) throw err;
    return null;
  }
}

export async function deleteSharedProjectOnServer(projectId: string): Promise<void> {
  try {
    await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: getApiAuthHeaders(),
    });
  } catch {
    // ignore offline delete
  }
}

export function mapSharedSnapshotToProject(snap: SharedProjectSnapshot): ProjectItem {
  return {
    id: snap.id,
    title: snap.title,
    subtitle: snap.subtitle,
    category: (snap.category || 'Productivité') as ProjectCategory,
    type: snap.type,
    artworkKey: (snap.artworkKey || 'gestionPwa') as ArtworkKey,
    description: snap.description,
    objectives: snap.objectives,
    features: snap.features,
    techStack: snap.techStack,
    promptText: snap.promptText,
    codeSnippet: snap.codeSnippet,
    hasDemo: true,
    demoType: (snap.demoType || 'gestionPwa') as DemoType,
    demoUrl: snap.previewUrl,
    demoAccessMode: snap.demoAccessMode ?? 'everyone',
    allowedDemoUserIds: snap.allowedDemoUserIds ?? [],
    allowDownload: snap.allowDownload ?? true,
    isPublished: snap.isPublished,
    status: snap.status,
    linkedClientId: snap.linkedClientId,
    linkedClientName: snap.linkedClientName,
    linkedRequestId: snap.linkedRequestId,
    createdAt: snap.createdAt,
    updatedAt: snap.updatedAt,
    archived: snap.archived,
    baseLikes: snap.baseLikes ?? 0,
    buildId: snap.buildId,
    buildVersion: snap.buildVersion,
    buildStatus: snap.buildStatus,
    publishStatus: snap.publishStatus,
    previewUrl: snap.previewUrl,
    lastBuiltAt: snap.lastBuiltAt,
    buildFramework: snap.framework,
    buildPackageManager: snap.packageManager,
    hasSourceArchive: snap.hasSourceArchive,
    sourceFileCount: snap.sourceFileCount,
  };
}

export interface SourceAccessOptions {
  buildId?: string;
  userRole?: string;
  userId?: string;
}

function buildSourceHeaders(_opts?: SourceAccessOptions): Record<string, string> {
  // Never send client-claimed role/user headers; identity is strictly verified via Bearer token.
  return getApiAuthHeaders();
}

export function getProjectDownloadUrl(projectId: string, buildId?: string): string {
  const qs = buildId ? `?buildId=${encodeURIComponent(buildId)}` : '';
  return `/api/projects/${encodeURIComponent(projectId)}/download${qs}`;
}

export async function fetchProjectSourceTree(
  projectId: string,
  opts?: SourceAccessOptions,
): Promise<SourceTreeManifest> {
  const qs = opts?.buildId ? `?buildId=${encodeURIComponent(opts.buildId)}` : '';
  let res: Response;
  try {
    res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/source/tree${qs}`, {
      headers: buildSourceHeaders(opts),
      credentials: 'same-origin',
    });
  } catch (err) {
    throw new BuildApiError(
      `Serveur KING injoignable (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }
  return readApiResponse<SourceTreeManifest>(
    res,
    'Arborescence source indisponible',
    'server_error',
  );
}

export async function fetchProjectSourceFile(
  projectId: string,
  filePath: string,
  opts?: SourceAccessOptions,
): Promise<SourceFileContent> {
  const params = new URLSearchParams({ path: filePath });
  if (opts?.buildId) params.set('buildId', opts.buildId);
  let res: Response;
  try {
    res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/source/file?${params.toString()}`,
      { headers: buildSourceHeaders(opts), credentials: 'same-origin' },
    );
  } catch (err) {
    throw new BuildApiError(
      `Impossible de charger le fichier (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }
  return readApiResponse<SourceFileContent>(
    res,
    'Fichier source indisponible',
    'server_error',
  );
}

export async function fetchProjectSourceRawBlob(
  projectId: string,
  filePath: string,
  opts?: SourceAccessOptions,
): Promise<Blob> {
  const params = new URLSearchParams({ path: filePath });
  if (opts?.buildId) params.set('buildId', opts.buildId);
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/source/raw?${params.toString()}`,
    { headers: buildSourceHeaders(opts), credentials: 'same-origin' },
  );
  if (!res.ok) {
    const msg = await res.text().catch(() => '');
    throw new BuildApiError(msg || 'Aperçu image indisponible.', res.status, 'server_error', 'server');
  }
  return res.blob();
}

export async function downloadProjectSourceArchive(
  projectId: string,
  fallbackFileName: string,
  opts?: SourceAccessOptions,
): Promise<void> {
  const url = getProjectDownloadUrl(projectId, opts?.buildId);
  const res = await fetch(url, { headers: buildSourceHeaders(opts), credentials: 'same-origin' });
  if (!res.ok) {
    await readApiResponse<never>(res, 'Téléchargement impossible', 'server_error');
    return;
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] || `${fallbackFileName || 'project'}.zip`;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export function getAbsolutePreviewUrl(previewUrl?: string | null): string | null {
  if (!previewUrl) return null;
  if (/^https?:\/\//i.test(previewUrl)) return previewUrl;
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${previewUrl.startsWith('/') ? '' : '/'}${previewUrl}`;
  }
  return previewUrl;
}

// ---------- Server Auth & Security Center API Helpers ----------

export interface ServerPublicUser {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  handle: string;
  email: string;
  role: 'client' | 'admin';
  status: 'active' | 'suspended' | 'banned';
  emailVerified: boolean;
  suspensionReason?: string;
  createdAt: string;
  lastActiveAt: string;
}

export interface ServerAuthResponse {
  token: string;
  sessionId: string;
  expiresAt: string;
  isNewDevice?: boolean;
  user: ServerPublicUser;
  supabaseSession?: {
    accessToken: string;
    refreshToken: string;
    expiresAt?: number;
  };
}

export interface SecurityEventView {
  id: string;
  ts: string;
  eventType: string;
  userId?: string;
  userEmailMasked?: string;
  ipMasked: string;
  endpoint: string;
  method: string;
  riskScore: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  decision: string;
  reason: string;
}

export interface SecuritySessionView {
  id: string;
  userId: string;
  role: 'client' | 'admin';
  authProvider: 'local' | 'supabase';
  ipMasked: string;
  userAgent: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt?: string;
  revokedReason?: string;
}

export interface SecurityBlockView {
  id: string;
  entityType: 'user' | 'session' | 'ip_temp';
  target: string;
  targetLabel: string;
  reason: string;
  riskScore: number;
  permanent: boolean;
  status: 'active' | 'expired' | 'lifted';
  appealNote?: string;
  createdAt: string;
  expiresAt?: string;
  createdBy: string;
  liftedAt?: string;
  liftedBy?: string;
}

export interface SecurityOverviewPayload {
  integrations: {
    supabaseAuth: {
      configured: boolean;
      hasUrl: boolean;
      hasPublicKey: boolean;
      hasServiceRoleKey: boolean;
    };
    supabase: { configured: boolean; urlPresent?: boolean; serviceRolePresent?: boolean };
    demoAuthEnabled: boolean;
    envAdminPasswordSet: boolean;
  };
  summary: {
    totalEvents: number;
    highRiskEvents: number;
    honeypotHits: number;
    activeSessions: number;
    activeBlocks: number;
    accountsCount: number;
  };
  events: SecurityEventView[];
  sessions: SecuritySessionView[];
  blocks: SecurityBlockView[];
  accounts: ServerPublicUser[];
}

export interface OtpPolicySummary {
  codeDigits: number;
  ttlSeconds: number;
  resendCooldownSeconds: number;
  windowSeconds: number;
  maxEmailSends: number;
  maxIpSends: number;
  maxVerifyAttempts: number;
}

export interface ServerAuthStatus {
  supabaseAuthConfigured: boolean;
  supabaseConfigured: boolean;
  demoAuthEnabled: boolean;
  trustProxyEnabled?: boolean;
  turnstileEnabled?: boolean;
  otpPolicy?: OtpPolicySummary;
  adminSetupRequired: boolean;
}

export async function fetchAuthStatus(): Promise<ServerAuthStatus> {
  try {
    const res = await fetch('/api/auth/status', {
      headers: buildBaseHeaders(),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      return {
        supabaseAuthConfigured: false,
        supabaseConfigured: false,
        demoAuthEnabled: false,
        adminSetupRequired: false,
      };
    }
    return (await res.json()) as ServerAuthStatus;
  } catch {
    return {
      supabaseAuthConfigured: false,
      supabaseConfigured: false,
      demoAuthEnabled: false,
      adminSetupRequired: false,
    };
  }
}

export async function serverCheckSession(): Promise<
  { ok: true; user: ServerPublicUser; authProvider: 'local' | 'supabase'; sessionId?: string } | { ok: false; status: number }
> {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      headers: getApiAuthHeaders(),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as {
      user?: ServerPublicUser;
      authProvider?: 'local' | 'supabase';
      sessionId?: string;
    };
    if (!data.user) {
      return { ok: false, status: 401 };
    }
    return {
      ok: true,
      user: data.user,
      authProvider: data.authProvider ?? 'local',
      sessionId: data.sessionId,
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function serverRefreshSession(): Promise<
  { ok: true; data: ServerAuthResponse } | { ok: false }
> {
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: getApiAuthHeaders(),
      credentials: 'same-origin',
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse;
    if (data.token) setApiAuthToken(data.token);
    if (!data.user) return { ok: false };
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export async function serverDemoLogin(
  role: 'client' | 'admin',
): Promise<{ ok: true; data: ServerAuthResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/demo-login', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify({ role }),
    });
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse & { error?: string };
    if (!res.ok || !data.user) {
      return { ok: false, error: data.error || 'Connexion démonstration indisponible.' };
    }
    if (data.token) setApiAuthToken(data.token);
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Serveur d’authentification inaccessible.' };
  }
}

export async function serverSupabaseLogin(
  accessToken: string,
  rememberMe?: boolean,
): Promise<
  | { ok: true; data: ServerAuthResponse & { picture?: string; isNewAccount?: boolean } }
  | { ok: false; code?: string; error: string }
> {
  try {
    const res = await fetch('/api/auth/supabase', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify({ accessToken, rememberMe: rememberMe === true }),
    });
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse & {
      picture?: string;
      isNewAccount?: boolean;
      code?: string;
      error?: string;
    };
    if (!res.ok || !data.user) {
      return {
        ok: false,
        code: data.code,
        error: data.error || 'Connexion refusée par le serveur.',
      };
    }
    if (data.token) setApiAuthToken(data.token);
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Serveur d’authentification inaccessible.' };
  }
}

export async function serverAdminClaim(input: {
  name: string;
  email: string;
  password: string;
}): Promise<{ ok: true; data: ServerAuthResponse } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/admin-claim', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse & { error?: string };
    if (!res.ok || !data.user) {
      return { ok: false, error: data.error || 'Initialisation administrateur impossible.' };
    }
    if (data.token) setApiAuthToken(data.token);
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Serveur d’authentification inaccessible.' };
  }
}

export async function fetchSecurityChallenge(): Promise<string | null> {
  try {
    const res = await fetch('/api/security/challenge', {
      headers: buildBaseHeaders(),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string };
    return typeof data.token === 'string' ? data.token : null;
  } catch {
    return null;
  }
}

export async function verifyFormSubmissionGuard(input: {
  formName: string;
  website_url_hp: string;
  challengeToken: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/security/verify-submission', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) {
      return { ok: false, error: data.error || 'Vérification anti-robot refusée.' };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

export async function serverLogin(
  email: string,
  password: string,
  rememberMe?: boolean,
): Promise<
  { ok: true; data: ServerAuthResponse } | { ok: false; code?: string; error: string }
> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify({ email, password, rememberMe: rememberMe === true }),
    });
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse & {
      code?: string;
      error?: string;
    };
    if (!res.ok || !data.user) {
      const fallbackError =
        res.status === 404 || res.status >= 500
          ? `Service d’authentification indisponible (HTTP ${res.status}).`
          : 'Adresse e-mail ou mot de passe incorrect.';
      return {
        ok: false,
        code: data.code,
        error: data.error || fallbackError,
      };
    }
    if (data.token) setApiAuthToken(data.token);
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Serveur d’authentification inaccessible.' };
  }
}

export async function serverRegister(input: {
  name: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email: string;
  password: string;
  rememberMe?: boolean;
  website_url_hp?: string;
  challengeToken?: string | null;
  turnstileToken?: string | null;
}): Promise<
  | { ok: true; data: ServerAuthResponse }
  | { ok: false; code?: string; captchaRequired?: boolean; error: string }
> {
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as ServerAuthResponse & {
      code?: string;
      captchaRequired?: boolean;
      error?: string;
    };
    if (!res.ok || !data.user) {
      const fallbackError =
        res.status === 404 || res.status >= 500
          ? `Service d’authentification indisponible (HTTP ${res.status}).`
          : 'Impossible de créer ce compte pour le moment.';
      return {
        ok: false,
        code: data.code,
        captchaRequired: Boolean(data.captchaRequired),
        error: data.error || fallbackError,
      };
    }
    if (data.token) setApiAuthToken(data.token);
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Serveur d’authentification inaccessible.' };
  }
}

export type OtpPurpose = 'signup' | 'recovery';

export interface ServerOtpStatus {
  ok: boolean;
  cooldownSeconds: number;
  expiresInSeconds: number;
  remainingSends: number;
  remainingAttempts: number;
  captchaRequired: boolean;
}

export async function fetchOtpStatus(
  email: string,
  purpose: OtpPurpose,
): Promise<ServerOtpStatus | null> {
  try {
    const res = await fetch('/api/auth/otp/status', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ email, purpose }),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerOtpStatus;
  } catch {
    return null;
  }
}

export async function serverOtpRequestGuard(input: {
  email: string;
  purpose: OtpPurpose;
  website_url_hp?: string;
  challengeToken?: string | null;
  turnstileToken?: string | null;
}): Promise<
  | {
      ok: true;
      cooldownSeconds: number;
      expiresInSeconds: number;
      remainingSends: number;
      message: string;
    }
  | {
      ok: false;
      code?: string;
      retryAfterSeconds?: number;
      captchaRequired?: boolean;
      error: string;
    }
> {
  try {
    const res = await fetch('/api/auth/otp/request-guard', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      cooldownSeconds?: number;
      expiresInSeconds?: number;
      remainingSends?: number;
      captchaRequired?: boolean;
      message?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        code: data.code,
        retryAfterSeconds: data.retryAfterSeconds,
        captchaRequired: Boolean(data.captchaRequired),
        error: data.error || 'Trop de demandes. Patientez quelques instants.',
      };
    }
    return {
      ok: true,
      cooldownSeconds: data.cooldownSeconds ?? 60,
      expiresInSeconds: data.expiresInSeconds ?? 300,
      remainingSends: data.remainingSends ?? 0,
      message:
        data.message ||
        'Un code de vérification à 6 chiffres a été envoyé à votre adresse e-mail.',
    };
  } catch {
    return { ok: false, error: 'Serveur inaccessible. Vérifiez votre connexion.' };
  }
}

export async function serverOtpVerify(input: {
  email: string;
  purpose: OtpPurpose;
  code: string;
}): Promise<
  | {
      ok: true;
      purpose: OtpPurpose;
      message: string;
      accessToken?: string;
      refreshToken?: string;
    }
  | {
      ok: false;
      code?: string;
      remainingAttempts?: number;
      retryAfterSeconds?: number;
      error: string;
    }
> {
  try {
    const res = await fetch('/api/auth/otp/verify', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      purpose?: OtpPurpose;
      message?: string;
      accessToken?: string;
      refreshToken?: string;
      code?: string;
      remainingAttempts?: number;
      retryAfterSeconds?: number;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        code: data.code,
        remainingAttempts: data.remainingAttempts,
        retryAfterSeconds: data.retryAfterSeconds,
        error: data.error || 'Code incorrect. Vérifiez votre saisie.',
      };
    }
    return {
      ok: true,
      purpose: data.purpose || input.purpose,
      message: data.message || 'Vérification réussie.',
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    };
  } catch {
    return { ok: false, error: 'Serveur inaccessible. Vérifiez votre connexion.' };
  }
}

export async function serverCheckVerificationResendGuard(input: {
  email: string;
  website_url_hp?: string;
  challengeToken?: string | null;
  turnstileToken?: string | null;
}): Promise<{
  ok: boolean;
  code?: string;
  retryAfterSeconds?: number;
  cooldownSeconds?: number;
  expiresInSeconds?: number;
  remainingSends?: number;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/verification-resend-check', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      cooldownSeconds?: number;
      expiresInSeconds?: number;
      remainingSends?: number;
      message?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        code: data.code,
        retryAfterSeconds: data.retryAfterSeconds,
        error: data.error || 'Limite de renvoi atteinte.',
      };
    }
    return {
      ok: true,
      cooldownSeconds: data.cooldownSeconds,
      expiresInSeconds: data.expiresInSeconds,
      remainingSends: data.remainingSends,
      message: data.message,
    };
  } catch {
    return { ok: false, error: 'Serveur inaccessible. Vérifiez votre connexion.' };
  }
}

export async function serverRevokeAllMySessions(
  supabaseAccessToken?: string | null,
): Promise<{ ok: true; revokedCount: number } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/revoke-all', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(
        supabaseAccessToken ? { supabaseAccessToken } : {},
      ),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      revokedCount?: number;
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, error: data.error || 'Révocation des sessions impossible.' };
    }
    setApiAuthToken(null);
    return { ok: true, revokedCount: data.revokedCount ?? 0 };
  } catch {
    return { ok: false, error: 'Serveur inaccessible.' };
  }
}

export async function serverForgotPassword(input: {
  email: string;
  website_url_hp?: string;
  challengeToken?: string | null;
  turnstileToken?: string | null;
}): Promise<{
  ok: boolean;
  code?: string;
  retryAfterSeconds?: number;
  cooldownSeconds?: number;
  expiresInSeconds?: number;
  remainingSends?: number;
  captchaRequired?: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      retryAfterSeconds?: number;
      cooldownSeconds?: number;
      expiresInSeconds?: number;
      remainingSends?: number;
      captchaRequired?: boolean;
      message?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        code: data.code,
        retryAfterSeconds: data.retryAfterSeconds,
        captchaRequired: Boolean(data.captchaRequired),
        error: data.error || 'Demande impossible pour le moment.',
      };
    }
    return {
      ok: true,
      cooldownSeconds: data.cooldownSeconds,
      expiresInSeconds: data.expiresInSeconds,
      remainingSends: data.remainingSends,
      message:
        data.message ||
        'Si un compte est associé à cette adresse e-mail, un code de vérification à 6 chiffres a été envoyé.',
    };
  } catch {
    return { ok: false, error: 'Serveur inaccessible.' };
  }
}

export async function serverLogout(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: getApiAuthHeaders(),
      credentials: 'same-origin',
    });
  } catch {
    // ignore network error on logout
  } finally {
    setApiAuthToken(null);
  }
}

export async function serverChangePassword(
  currentPassword: string,
  newPassword: string,
  newEmail?: string,
): Promise<{ ok: boolean; code?: string; error?: string; user?: ServerPublicUser }> {
  try {
    const cleanEmail = newEmail?.trim().toLowerCase();
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'same-origin',
      body: JSON.stringify({
        currentPassword,
        newPassword,
        ...(cleanEmail ? { newEmail: cleanEmail } : {}),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      code?: string;
      error?: string;
      user?: ServerPublicUser;
    };
    if (!res.ok) {
      return {
        ok: false,
        code: data.code,
        error: data.error || 'Impossible de modifier vos identifiants.',
      };
    }
    if (data.token) {
      setApiAuthToken(data.token);
    }
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, error: 'Serveur inaccessible.' };
  }
}

export async function fetchSecurityOverview(): Promise<SecurityOverviewPayload> {
  const res = await fetch('/api/security/overview', {
    headers: getApiAuthHeaders(),
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return readApiResponse<SecurityOverviewPayload>(
    res,
    'Impossible de charger le centre de sécurité',
    'server_error',
  );
}

export async function revokeSecuritySession(sessionId: string): Promise<void> {
  const res = await fetch(`/api/security/sessions/${encodeURIComponent(sessionId)}/revoke`, {
    method: 'POST',
    headers: getApiAuthHeaders(),
    credentials: 'same-origin',
  });
  await readApiResponse<{ ok: boolean }>(res, 'Impossible de révoquer cette session', 'server_error');
}

export async function revokeAllUserSessions(userId: string): Promise<number> {
  const res = await fetch(`/api/security/users/${encodeURIComponent(userId)}/revoke-all`, {
    method: 'POST',
    headers: getApiAuthHeaders(),
    credentials: 'same-origin',
  });
  const data = await readApiResponse<{ ok: boolean; revokedCount?: number }>(
    res,
    'Impossible de révoquer les sessions',
    'server_error',
  );
  return data.revokedCount ?? 0;
}

export async function liftSecurityBlock(blockId: string): Promise<void> {
  const res = await fetch(`/api/security/blocks/${encodeURIComponent(blockId)}`, {
    method: 'DELETE',
    headers: getApiAuthHeaders(),
    credentials: 'same-origin',
  });
  await readApiResponse<{ ok: boolean }>(res, 'Impossible de lever ce blocage', 'server_error');
}

export async function createSecurityBlock(payload: {
  entityType: 'user' | 'session' | 'ip_temp';
  target: string;
  targetLabel?: string;
  reason: string;
  permanent?: boolean;
  durationMinutes?: number;
}): Promise<SecurityBlockView> {
  const res = await fetch('/api/security/blocks', {
    method: 'POST',
    headers: getApiAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  const data = await readApiResponse<{ ok: boolean; block: SecurityBlockView }>(
    res,
    'Impossible de créer ce blocage',
    'server_error',
  );
  return data.block;
}

