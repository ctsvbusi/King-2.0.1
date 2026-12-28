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

const COMMON_HEADERS = {
  'X-Requested-With': 'KING-Platform',
};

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
    ...COMMON_HEADERS,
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

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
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

    const chunkSize = session.chunkSize > 0 ? session.chunkSize : DEFAULT_CHUNK_SIZE_BYTES;
    const actualTotalChunks = Math.ceil(file.size / chunkSize);
    let sentBytes = 0;

    try {
      for (let idx = 0; idx < actualTotalChunks; idx += 1) {
        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);

        let chunkUploaded = false;
        let lastError: unknown = null;
        const retryDelays = [500, 1500, 3000];
        for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
          try {
            const chunkRes = await fetch(
              `/api/builds/upload/${encodeURIComponent(session.uploadId)}/chunk/${idx}`,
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
              'invalid_archive',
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

        sentBytes = end;
        options.onProgress?.(Math.min(99, Math.round((sentBytes / file.size) * 100)), sentBytes, file.size);
      }

      const completeRes = await fetch(
        `/api/builds/upload/${encodeURIComponent(session.uploadId)}/complete`,
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: getApiAuthHeaders(),
        },
      );
      const record = await readApiResponse<ServerBuildRecord>(
        completeRes,
        'Erreur lors de l’assemblage final de l’archive',
        'invalid_archive',
      );
      options.onProgress?.(100, file.size, file.size);
      return record;
    } catch (err) {
      // Best-effort server cleanup of partial upload session
      void fetch(`/api/builds/upload/${encodeURIComponent(session.uploadId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: getApiAuthHeaders(),
      }).catch(() => {});
      throw err;
    }
  }

  let res: Response;
  try {
    res = await fetch('/api/builds/upload', {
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
  } catch (err) {
    throw new BuildApiError(
      `Connexion impossible au serveur KING lors de l’envoi (${err instanceof Error ? err.message : 'erreur réseau'}).`,
      0,
      'network_error',
      'client',
    );
  }

  return readApiResponse<ServerBuildRecord>(
    res,
    'Erreur serveur lors de l’envoi de l’archive',
    'invalid_archive',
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
  if (!res.ok) return [];
  return (await res.json()) as ServerBuildRecord[];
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
  await fetch(`/api/builds/${encodeURIComponent(buildId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: getApiAuthHeaders(),
  });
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
      headers: COMMON_HEADERS,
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
      headers: COMMON_HEADERS,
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

