import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BuildLogEntry,
  BuildQueueJob,
  BuildRecord,
  ServerErrorRecord,
  SharedProjectSnapshot,
  SourceTreeManifest,
} from './buildTypes.ts';

const IS_READONLY_SERVERLESS = Boolean(
  process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME,
);
export const STORAGE_ROOT = IS_READONLY_SERVERLESS
  ? path.join(os.tmpdir(), 'djassa-storage')
  : path.resolve(process.cwd(), 'storage');
export const BUILDS_ROOT = path.join(STORAGE_ROOT, 'builds');
export const SOURCES_ROOT = path.join(STORAGE_ROOT, 'sources');
export const QUEUE_ARCHIVES_ROOT = path.join(STORAGE_ROOT, 'queue-archives');
const REGISTRY_PATH = path.join(STORAGE_ROOT, 'registry.json');
const PROJECTS_PATH = path.join(STORAGE_ROOT, 'projects.json');
const QUEUE_PATH = path.join(STORAGE_ROOT, 'queue.json');
const SERVER_STATE_PATH = path.join(STORAGE_ROOT, 'server-state.json');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export function isValidId(id: string): boolean {
  return typeof id === 'string' && SAFE_ID_RE.test(id);
}

export function generateBuildId(): string {
  const rand = crypto.randomBytes(4).toString('hex');
  return `bld_${Date.now().toString(36)}_${rand}`;
}

export function generateProjectSlugId(): string {
  const rand = crypto.randomBytes(4).toString('hex');
  return `proj_${Date.now().toString(36)}_${rand}`;
}

export function ensureStorageDirs(): void {
  fs.mkdirSync(BUILDS_ROOT, { recursive: true });
  fs.mkdirSync(SOURCES_ROOT, { recursive: true });
  fs.mkdirSync(QUEUE_ARCHIVES_ROOT, { recursive: true });
}

export function checkStorageWritable(): { writable: boolean; error: string | null } {
  try {
    ensureStorageDirs();
    const probe = path.join(STORAGE_ROOT, `.probe_${crypto.randomBytes(4).toString('hex')}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { writable: true, error: null };
  } catch (err) {
    return {
      writable: false,
      error: err instanceof Error ? err.message : 'Écriture disque impossible.',
    };
  }
}

export function resolveConfinedPath(baseDir: string, relPath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, relPath);
  if (candidate === normalizedBase) return candidate;
  if (!candidate.startsWith(normalizedBase + path.sep)) return null;
  return candidate;
}

export function getBuildOutputDir(projectId: string, version: number): string | null {
  if (!isValidId(projectId) || !Number.isInteger(version) || version < 1) return null;
  return resolveConfinedPath(BUILDS_ROOT, path.join(projectId, `v${version}`));
}

export function getBuildSourceDir(projectId: string, version: number): string | null {
  if (!isValidId(projectId) || !Number.isInteger(version) || version < 1) return null;
  return resolveConfinedPath(SOURCES_ROOT, path.join(projectId, `v${version}`));
}

export function getBuildSourceFilesDir(projectId: string, version: number): string | null {
  const base = getBuildSourceDir(projectId, version);
  if (!base) return null;
  return path.join(base, 'files');
}

export function getBuildSourceManifestPath(projectId: string, version: number): string | null {
  const base = getBuildSourceDir(projectId, version);
  if (!base) return null;
  return path.join(base, 'manifest.json');
}

export function getBuildSourceArchivePath(projectId: string, version: number): string | null {
  const base = getBuildSourceDir(projectId, version);
  if (!base) return null;
  return path.join(base, 'archive.zip');
}

export function getQueuedArchivePath(buildId: string): string | null {
  if (!isValidId(buildId)) return null;
  return resolveConfinedPath(QUEUE_ARCHIVES_ROOT, `${buildId}.zip`);
}

// Block secrets, private keys, and environment files from ever being persisted for public browsing or download.
const SENSITIVE_BASENAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'credentials.json',
  'secrets.json',
]);

export function isSensitiveSourcePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) return true;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..' || p === '.git' || p === 'node_modules' || p === '.ssh' || p === '.aws')) {
    return true;
  }
  const base = parts[parts.length - 1].toLowerCase();
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (base.startsWith('.env.') && base !== '.env.example' && base !== '.env.sample' && base !== '.env.template') {
    return true;
  }
  if (/\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i.test(base)) return true;
  if (/^service[-_]?account.*\.json$/i.test(base)) return true;
  return false;
}

export function saveSourceManifest(projectId: string, version: number, manifest: SourceTreeManifest): void {
  const manifestPath = getBuildSourceManifestPath(projectId, version);
  if (!manifestPath) return;
  writeJsonAtomic(manifestPath, manifest);
}

export function readSourceManifest(projectId: string, version: number): SourceTreeManifest | null {
  const manifestPath = getBuildSourceManifestPath(projectId, version);
  if (!manifestPath || !fs.existsSync(manifestPath)) return null;
  return readJsonFile<SourceTreeManifest | null>(manifestPath, null);
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureStorageDirs();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

// ---------- Server State & Error Diagnostics ----------

interface ServerStateFile {
  lastServerError: ServerErrorRecord | null;
}

export function recordServerError(context: string, message: string): void {
  try {
    const state: ServerStateFile = {
      lastServerError: {
        ts: new Date().toISOString(),
        context,
        message: message.slice(0, 1200),
      },
    };
    writeJsonAtomic(SERVER_STATE_PATH, state);
  } catch {
    // avoid recursive failure when disk is read-only
  }
}

export function getLastServerError(): ServerErrorRecord | null {
  const state = readJsonFile<ServerStateFile>(SERVER_STATE_PATH, { lastServerError: null });
  return state.lastServerError ?? null;
}

// ---------- Build Records ----------

export function listBuilds(projectId?: string): BuildRecord[] {
  const all = readJsonFile<BuildRecord[]>(REGISTRY_PATH, []);
  const sorted = all.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  if (projectId) {
    return sorted.filter((b) => b.projectId === projectId);
  }
  return sorted;
}

export function getBuild(buildId: string): BuildRecord | null {
  if (!isValidId(buildId)) return null;
  const all = readJsonFile<BuildRecord[]>(REGISTRY_PATH, []);
  return all.find((b) => b.id === buildId) ?? null;
}

export function getNextVersionForProject(projectId: string): number {
  const builds = listBuilds(projectId);
  if (builds.length === 0) return 1;
  return Math.max(...builds.map((b) => b.version || 0)) + 1;
}

export function saveBuild(record: BuildRecord): BuildRecord {
  const all = readJsonFile<BuildRecord[]>(REGISTRY_PATH, []);
  const idx = all.findIndex((b) => b.id === record.id);
  if (idx >= 0) {
    all[idx] = record;
  } else {
    all.unshift(record);
  }
  const trimmed = all.slice(0, 200);
  writeJsonAtomic(REGISTRY_PATH, trimmed);
  return record;
}

export function appendBuildLog(buildId: string, entry: BuildLogEntry): BuildRecord | null {
  const existing = getBuild(buildId);
  if (!existing) return null;
  const nextLogs = [...existing.logs, entry];
  if (nextLogs.length > 400) {
    nextLogs.splice(0, nextLogs.length - 400);
  }
  existing.logs = nextLogs;
  return saveBuild(existing);
}

export function updateBuild(
  buildId: string,
  patch: Partial<BuildRecord>,
): BuildRecord | null {
  const existing = getBuild(buildId);
  if (!existing) return null;
  const updated: BuildRecord = { ...existing, ...patch, id: existing.id };
  return saveBuild(updated);
}

export function deleteQueuedArchive(buildId: string): void {
  const p = getQueuedArchivePath(buildId);
  if (!p) return;
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

export function deleteBuildFilesAndRecord(buildId: string): boolean {
  const existing = getBuild(buildId);
  if (!existing) return false;
  const outDir = getBuildOutputDir(existing.projectId, existing.version);
  if (outDir && fs.existsSync(outDir)) {
    try {
      fs.rmSync(outDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
  const srcDir = getBuildSourceDir(existing.projectId, existing.version);
  if (srcDir && fs.existsSync(srcDir)) {
    try {
      fs.rmSync(srcDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
  deleteQueuedArchive(buildId);
  removeQueueJob(buildId);
  const all = readJsonFile<BuildRecord[]>(REGISTRY_PATH, []);
  const filtered = all.filter((b) => b.id !== buildId);
  writeJsonAtomic(REGISTRY_PATH, filtered);
  return true;
}

export function pruneOldProjectVersions(projectId: string, keepLatestCount = 3): number {
  const builds = listBuilds(projectId);
  if (builds.length <= keepLatestCount) return 0;
  let removed = 0;
  const sorted = [...builds].sort((a, b) => (b.version || 0) - (a.version || 0));
  for (let i = 0; i < sorted.length; i += 1) {
    const b = sorted[i];
    if (i < keepLatestCount) continue;
    if (b.publishStatus === 'published') continue;
    const outDir = getBuildOutputDir(b.projectId, b.version);
    if (outDir && fs.existsSync(outDir)) {
      try {
        fs.rmSync(outDir, { recursive: true, force: true });
        removed += 1;
      } catch {
        // ignore
      }
    }
    const srcDir = getBuildSourceDir(b.projectId, b.version);
    if (srcDir && fs.existsSync(srcDir)) {
      try {
        fs.rmSync(srcDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    deleteQueuedArchive(b.id);
    if (b.canRetry) {
      updateBuild(b.id, { canRetry: false });
    }
  }
  return removed;
}

export function getStorageTotalBytes(): number {
  let total = 0;
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  };
  walk(BUILDS_ROOT);
  walk(SOURCES_ROOT);
  walk(QUEUE_ARCHIVES_ROOT);
  return total;
}

// ---------- Persistent Build Queue ----------

export function listQueueJobs(): BuildQueueJob[] {
  return readJsonFile<BuildQueueJob[]>(QUEUE_PATH, []).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
}

export function getQueueJob(buildId: string): BuildQueueJob | null {
  if (!isValidId(buildId)) return null;
  const all = readJsonFile<BuildQueueJob[]>(QUEUE_PATH, []);
  return all.find((j) => j.buildId === buildId) ?? null;
}

export function saveQueueJob(job: BuildQueueJob): BuildQueueJob {
  const all = readJsonFile<BuildQueueJob[]>(QUEUE_PATH, []);
  const idx = all.findIndex((j) => j.buildId === job.buildId);
  if (idx >= 0) {
    all[idx] = job;
  } else {
    all.push(job);
  }
  // Keep latest 100 jobs
  const trimmed = all.slice(-100);
  writeJsonAtomic(QUEUE_PATH, trimmed);
  return job;
}

export function updateQueueJob(
  buildId: string,
  patch: Partial<BuildQueueJob>,
): BuildQueueJob | null {
  const existing = getQueueJob(buildId);
  if (!existing) return null;
  return saveQueueJob({
    ...existing,
    ...patch,
    buildId: existing.buildId,
    updatedAt: new Date().toISOString(),
  });
}

export function removeQueueJob(buildId: string): void {
  const all = readJsonFile<BuildQueueJob[]>(QUEUE_PATH, []);
  const filtered = all.filter((j) => j.buildId !== buildId);
  if (filtered.length !== all.length) {
    writeJsonAtomic(QUEUE_PATH, filtered);
  }
}

export function recoverInterruptedJobsOnBoot(): number {
  const jobs = listQueueJobs();
  let recovered = 0;
  for (const job of jobs) {
    if (job.status === 'running') {
      if (job.attempts < job.maxAttempts && fs.existsSync(job.archivePath)) {
        updateQueueJob(job.buildId, {
          status: 'queued',
          workerPid: undefined,
          lastError: 'Redémarrage du serveur détecté : tâche replanifiée.',
        });
        updateBuild(job.buildId, {
          buildStatus: 'queued',
        });
        recovered += 1;
      } else {
        const msg = 'Compilation interrompue par un redémarrage du serveur.';
        updateQueueJob(job.buildId, {
          status: 'failed',
          workerPid: undefined,
          lastError: msg,
        });
        updateBuild(job.buildId, {
          buildStatus: 'failed',
          errorCode: 'server_error',
          errorOrigin: 'worker',
          errorMessage: msg,
          canRetry: fs.existsSync(job.archivePath),
        });
        recordServerError('queue-recovery', msg);
      }
    }
  }
  return recovered;
}

// ---------- Shared Published Projects ----------

export function listSharedProjects(): SharedProjectSnapshot[] {
  const all = readJsonFile<SharedProjectSnapshot[]>(PROJECTS_PATH, []);
  return all.sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime(),
  );
}

export function getSharedProject(projectId: string): SharedProjectSnapshot | null {
  if (!isValidId(projectId)) return null;
  const all = readJsonFile<SharedProjectSnapshot[]>(PROJECTS_PATH, []);
  return all.find((p) => p.id === projectId) ?? null;
}

export function upsertSharedProject(snapshot: SharedProjectSnapshot): SharedProjectSnapshot {
  const all = readJsonFile<SharedProjectSnapshot[]>(PROJECTS_PATH, []);
  const idx = all.findIndex((p) => p.id === snapshot.id);
  if (idx >= 0) {
    all[idx] = snapshot;
  } else {
    all.unshift(snapshot);
  }
  writeJsonAtomic(PROJECTS_PATH, all);
  return snapshot;
}

export function deleteSharedProject(projectId: string): boolean {
  const all = readJsonFile<SharedProjectSnapshot[]>(PROJECTS_PATH, []);
  const filtered = all.filter((p) => p.id !== projectId);
  if (filtered.length === all.length) return false;
  writeJsonAtomic(PROJECTS_PATH, filtered);
  return true;
}
