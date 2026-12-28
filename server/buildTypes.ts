export type BuildErrorCode =
  | 'invalid_archive'
  | 'archive_too_large'
  | 'missing_package_json'
  | 'dependency_install_error'
  | 'typescript_error'
  | 'vite_error'
  | 'build_error'
  | 'storage_error'
  | 'publish_error'
  | 'network_error'
  | 'server_error';

export type BuildStatus =
  | 'queued'
  | 'extracting'
  | 'installing'
  | 'building'
  | 'verifying'
  | 'succeeded'
  | 'failed';

export type PublishStatus = 'unpublished' | 'published';

export type FrameworkKind =
  | 'vite-react'
  | 'vite-vue'
  | 'vite-svelte'
  | 'vite'
  | 'nextjs'
  | 'cra'
  | 'astro'
  | 'angular'
  | 'static'
  | 'unknown';

export type PackageManagerKind = 'npm' | 'bun' | 'pnpm' | 'yarn';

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

export interface BuildRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  version: number;
  fileName: string;
  archiveSize: number;
  archiveSha256?: string;
  archiveStorageKey?: string;
  storageVerified?: boolean;
  storageBackend?: 'vercel-blob' | 'supabase-storage';
  blobPrefix?: string;
  githubRunId?: string;
  mode: 'compiled' | 'static';
  framework: FrameworkKind;
  packageManager: PackageManagerKind;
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
  errorOrigin?: 'client' | 'proxy' | 'server' | 'worker' | 'archive' | 'install' | 'compiler' | 'storage' | 'publish';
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
    githubActionsConfigured?: boolean;
    githubWorkflowFile?: string;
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
    blobStorageConfigured?: boolean;
    blobStoreName?: string;
    blobCheck?: {
      ok: boolean;
      code?: string;
      message?: string;
      authMode: 'read_write_token' | 'oidc' | 'none';
      tokenStoreId: string | null;
      envStoreId: string | null;
      storeIdMatch: 'match' | 'mismatch' | 'store_id_unset' | 'invalid_token' | 'none';
      webhookKeyConfigured: boolean;
    };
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
    framework: FrameworkKind;
    packageManager: PackageManagerKind;
    errorCode?: BuildErrorCode;
    errorMessage?: string;
    errorOrigin?: BuildRecord['errorOrigin'];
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
  type: 'application' | 'website';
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
  demoAccessMode?: 'everyone' | 'authenticated' | 'request_owner' | 'selected_users';
  allowedDemoUserIds?: string[];
  allowDownload?: boolean;
  isPublished: boolean;
  status: 'in_progress' | 'completed' | 'cancelled';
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
  framework?: FrameworkKind;
  packageManager?: PackageManagerKind;
  hasSourceArchive?: boolean;
  sourceFileCount?: number;
}
