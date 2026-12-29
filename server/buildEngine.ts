import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import {
  getBuildOutputDir,
  getBuildSourceArchivePath,
  getBuildSourceDir,
  getBuildSourceFilesDir,
  isSensitiveSourcePath,
  resolveConfinedPath,
  saveSourceManifest,
  updateBuild,
} from './buildStore.ts';
import type {
  BuildErrorCode,
  BuildLogEntry,
  BuildOutputStats,
  BuildRecord,
  FrameworkKind,
  PackageManagerKind,
  SourceFileEntry,
  SourceStats,
  ToolAvailability,
} from './buildTypes.ts';

const execFileAsync = promisify(execFile);

// Chunked upload handles large archives safely past Cloud Run's ~32 MiB HTTP/1.1 per-request ceiling.
export const MAX_ARCHIVE_BYTES = 65 * 1024 * 1024; // 65 MiB (covers any file advertised as 60 Mo)
const MAX_ENTRIES = 5000;
const MAX_SINGLE_FILE_BYTES = 60 * 1024 * 1024; // 60 MiB uncompressed per file
const MAX_TOTAL_UNCOMPRESSED_BYTES = 500 * 1024 * 1024; // 500 MiB total uncompressed
const MAX_LOG_BUFFER_CHARS = 180_000;
const INSTALL_TIMEOUT_MS = 180_000; // 3 min
const BUILD_TIMEOUT_MS = 120_000; // 2 min
export const MAX_CONCURRENT_BUILDS = 2;

const SAFE_NATIVE_REBUILD_PACKAGES = ['esbuild', 'lightningcss'] as const;

let activeBuilds = 0;

export function getActiveBuildCount(): number {
  return activeBuilds;
}

export function canStartBuild(): boolean {
  return activeBuilds < MAX_CONCURRENT_BUILDS;
}

class BuildStageError extends Error {
  code: BuildErrorCode;
  stage: BuildLogEntry['stage'];
  origin: NonNullable<BuildRecord['errorOrigin']>;
  hasStaticHtml?: boolean;

  constructor(
    code: BuildErrorCode,
    stage: BuildLogEntry['stage'],
    message: string,
    origin: NonNullable<BuildRecord['errorOrigin']> = 'compiler',
    hasStaticHtml = false,
  ) {
    super(message);
    this.code = code;
    this.stage = stage;
    this.origin = origin;
    this.hasStaticHtml = hasStaticHtml;
  }
}

interface PackageJsonShape {
  name?: string;
  description?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'tiff']);
const FONT_EXTS = new Set(['woff', 'woff2', 'ttf', 'otf', 'eot']);
const ICON_EXTS = new Set(['ico', 'svg']);
const IGNORED_PATH_PARTS = new Set(['__MACOSX', '.git', 'node_modules']);

function shouldIgnoreZipPath(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.endsWith('/')) return true;
  const parts = normalized.split('/');
  return parts.some((p) => IGNORED_PATH_PARTS.has(p) || p === '.DS_Store');
}

function isSymlinkEntry(obj: JSZip.JSZipObject): boolean {
  const unixPerms = (obj as unknown as { unixPermissions?: number | null }).unixPermissions;
  if (typeof unixPerms === 'number' && (unixPerms & 0o170000) === 0o120000) {
    return true;
  }
  return false;
}

const DANGEROUS_EXECUTABLE_EXTS = new Set([
  'exe',
  'dll',
  'msi',
  'scr',
  'com',
  'pif',
  'vbs',
  'hta',
  'jar',
  'apk',
  'so',
  'dylib',
  'elf',
  'bat',
  'cmd',
  'ps1',
]);
const MAX_ENTRY_NAME_CHARS = 240;
const MAX_COMPRESSION_RATIO = 100; // Reject ZIP bombs (>100:1 when uncompressed > 1 MB)

export function isUnsafeZipPath(entryName: string): boolean {
  if (!entryName || entryName.length > MAX_ENTRY_NAME_CHARS) return true;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(entryName)) return true;
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return true;
  const parts = normalized.split('/');
  if (parts.some((p) => p === '..' || p === '.ssh' || p === '.aws')) return true;
  // Reject Windows reserved device names
  if (parts.some((p) => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) return true;
  return false;
}

export function isDangerousBinaryExt(entryName: string): boolean {
  const ext = path.extname(entryName).slice(1).toLowerCase();
  return DANGEROUS_EXECUTABLE_EXTS.has(ext);
}

function stripLeadingAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '');
}

function detectPackageManager(projectDir: string): PackageManagerKind {
  if (fs.existsSync(path.join(projectDir, 'bun.lock')) || fs.existsSync(path.join(projectDir, 'bun.lockb'))) {
    return 'bun';
  }
  if (fs.existsSync(path.join(projectDir, 'pnpm-lock.yaml'))) {
    return 'pnpm';
  }
  if (fs.existsSync(path.join(projectDir, 'yarn.lock'))) {
    return 'yarn';
  }
  return 'npm';
}

export function buildSafePath(extraFront?: string): string {
  const parts: string[] = [];
  if (extraFront) parts.push(extraFront);
  const nodeBinDir = path.dirname(process.execPath);
  if (nodeBinDir) parts.push(nodeBinDir);
  parts.push('/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin');
  const seen = new Set<string>();
  return parts
    .filter((p) => {
      if (!p || seen.has(p)) return false;
      seen.add(p);
      return true;
    })
    .join(path.delimiter);
}

function findExecutable(cmd: string): string | null {
  const pathEnv = `${process.env.PATH ?? ''}${path.delimiter}${buildSafePath()}`;
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const full = path.join(d, cmd);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // continue
    }
  }
  return null;
}

function commandExists(cmd: string): boolean {
  return findExecutable(cmd) !== null;
}

function prependDirToPath(basePath: string | undefined, dir: string | null | undefined): string {
  const safeBase = basePath || buildSafePath();
  if (!dir) return safeBase;
  const parts = [dir, ...safeBase.split(path.delimiter)].filter(Boolean);
  const seen = new Set<string>();
  return parts
    .filter((p) => {
      if (seen.has(p)) return false;
      seen.add(p);
      return true;
    })
    .join(path.delimiter);
}

function buildToolEnv(baseEnv: NodeJS.ProcessEnv, binPath: string): NodeJS.ProcessEnv {
  const binDir = path.isAbsolute(binPath) ? path.dirname(binPath) : null;
  if (!binDir) return baseEnv;
  return {
    ...baseEnv,
    PATH: prependDirToPath(baseEnv.PATH, binDir),
  };
}

function resolveUsablePackageManager(preferred: PackageManagerKind): PackageManagerKind {
  if (preferred === 'npm') return 'npm';
  if (commandExists(preferred)) return preferred;
  return 'npm';
}

function isSpawnEnoentError(res: ExecResult): boolean {
  return !res.timedOut && res.exitCode !== 0 && /\bspawn\s+\S+\s+ENOENT\b|\bENOENT\b.*(bun|pnpm|yarn|npm)/i.test(`${res.stderr}\n${res.stdout}`);
}

function isNetworkInstallError(res: ExecResult): boolean {
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|CERT_|SELF_SIGNED_CERT/i.test(`${res.stderr}\n${res.stdout}`);
}

function isPeerConflictError(res: ExecResult): boolean {
  return /ERESOLVE|peer dep|Could not resolve dependency/i.test(`${res.stderr}\n${res.stdout}`);
}

async function probeSingleTool(cmd: string, versionArgs = ['-v']): Promise<ToolAvailability> {
  const resolved = cmd === 'node' ? process.execPath : findExecutable(cmd);
  if (!resolved) {
    return { available: false, version: null, path: null };
  }
  if (cmd === 'node') {
    return { available: true, version: process.version, path: resolved };
  }
  try {
    const { stdout, stderr } = await execFileAsync(resolved, versionArgs, {
      timeout: 3000,
      shell: false,
      env: { PATH: buildSafePath(path.dirname(resolved)) },
    });
    const firstLine = `${stdout}\n${stderr}`.trim().split(/\r?\n/)[0]?.trim() || null;
    return {
      available: true,
      version: firstLine ? firstLine.slice(0, 64) : null,
      path: resolved,
    };
  } catch {
    return { available: true, version: null, path: resolved };
  }
}

export async function probeBuildToolchain(): Promise<{
  node: ToolAvailability;
  npm: ToolAvailability;
  npx: ToolAvailability;
  bun: ToolAvailability;
  pnpm: ToolAvailability;
  yarn: ToolAvailability;
}> {
  const [node, npm, npx, bun, pnpm, yarn] = await Promise.all([
    probeSingleTool('node'),
    probeSingleTool('npm', ['-v']),
    probeSingleTool('npx', ['-v']),
    probeSingleTool('bun', ['-v']),
    probeSingleTool('pnpm', ['-v']),
    probeSingleTool('yarn', ['-v']),
  ]);
  return { node, npm, npx, bun, pnpm, yarn };
}

function detectFramework(pkg: PackageJsonShape, projectDir: string): FrameworkKind {
  const deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
  if (deps.next) return 'nextjs';
  if (deps.astro) return 'astro';
  if (deps['@angular/core']) return 'angular';
  if (deps['react-scripts']) return 'cra';
  if (deps.vite || hasViteConfig(projectDir)) {
    if (deps.react) return 'vite-react';
    if (deps.vue) return 'vite-vue';
    if (deps.svelte) return 'vite-svelte';
    return 'vite';
  }
  return 'unknown';
}

function hasViteConfig(dir: string): boolean {
  return ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts'].some((f) =>
    fs.existsSync(path.join(dir, f)),
  );
}

function detectTechStack(pkg: PackageJsonShape, framework: FrameworkKind): {
  techStack: string[];
  versions: Record<string, string>;
} {
  const deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
  const techStack = new Set<string>();
  const versions: Record<string, string> = {};
  const record = (pkgName: string, label: string) => {
    if (deps[pkgName]) {
      techStack.add(label);
      versions[pkgName] = deps[pkgName];
    }
  };
  record('react', 'React');
  record('typescript', 'TypeScript');
  record('vite', 'Vite');
  record('tailwindcss', 'Tailwind CSS');
  record('@tailwindcss/vite', 'Tailwind CSS');
  record('lucide-react', 'Lucide React');
  record('next', 'Next.js');
  record('vue', 'Vue');
  record('svelte', 'Svelte');
  record('astro', 'Astro');
  record('framer-motion', 'Framer Motion');
  record('recharts', 'Recharts');
  record('three', 'Three.js');
  record('@react-three/fiber', 'React Three Fiber');
  record('@react-three/drei', 'Drei');
  record('@babylonjs/core', 'Babylon.js');
  record('babylonjs', 'Babylon.js');
  record('aframe', 'A-Frame');
  if (techStack.size === 0 && framework !== 'unknown') {
    techStack.add(framework);
  }
  return {
    techStack: Array.from(techStack).slice(0, 8),
    versions,
  };
}

function extractViteOutDir(projectDir: string): string {
  for (const name of ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts']) {
    const cfgPath = path.join(projectDir, name);
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const content = fs.readFileSync(cfgPath, 'utf8');
      const m = content.match(/outDir\s*:\s*['"]([^'"]+)['"]/);
      if (m && m[1] && !m[1].includes('..') && !path.isAbsolute(m[1])) {
        return m[1].replace(/^\.\//, '');
      }
    } catch {
      // ignore
    }
  }
  return 'dist';
}

function extractHtmlTitleFromFile(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const html = fs.readFileSync(filePath, 'utf8');
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = match?.[1]?.trim();
    return title && title.length > 0 ? title.slice(0, 100) : null;
  } catch {
    return null;
  }
}

const NETWORK_PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'CURL_CA_BUNDLE',
  'NODE_USE_ENV_PROXY',
] as const;

export function getAllowedNetworkEnv(): Record<string, string> {
  const allowed: Record<string, string> = {};
  for (const key of NETWORK_PROXY_ENV_KEYS) {
    const val = process.env[key];
    if (typeof val === 'string' && val.length > 0) {
      allowed[key] = val;
    }
  }
  return allowed;
}

function createIsolatedEnv(
  workDir: string,
  projectDir: string,
  nodeEnv: 'development' | 'production' = 'production',
): NodeJS.ProcessEnv {
  const safeHome = path.join(workDir, '__home');
  const safeTmp = path.join(workDir, '__tmp');
  const cacheDir = path.join(os.tmpdir(), 'king-yvan-pkg-cache');
  fs.mkdirSync(safeHome, { recursive: true });
  fs.mkdirSync(safeTmp, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const localBin = path.join(projectDir, 'node_modules', '.bin');
  // Preserve ONLY non-secret outbound proxy / TLS CA variables so npm works behind egress proxies.
  // Never pass GEMINI_API_KEY, tokens, DB URLs, or app secrets into imported builds.
  return {
    ...getAllowedNetworkEnv(),
    PATH: buildSafePath(localBin),
    HOME: safeHome,
    TMPDIR: safeTmp,
    TEMP: safeTmp,
    TMP: safeTmp,
    LANG: 'C.UTF-8',
    NODE_ENV: nodeEnv,
    CI: 'true',
    FORCE_COLOR: '0',
    NO_COLOR: '1',
    NODE_OPTIONS: '--max-old-space-size=1536',
    npm_config_cache: cacheDir,
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    npm_config_update_notifier: 'false',
    npm_config_ignore_scripts: 'true',
    npm_config_prefer_offline: 'true',
  };
}

interface ExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function runIsolatedCommand(
  bin: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  onLine?: (level: 'info' | 'warn' | 'error', line: string) => void,
): Promise<ExecResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const child = spawn(bin, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    const killTree = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);

    const handleChunk = (chunk: Buffer, isErr: boolean) => {
      const clean = stripLeadingAnsi(chunk.toString('utf8'));
      if (isErr) {
        if (stderr.length < MAX_LOG_BUFFER_CHARS) {
          stderr += clean.slice(0, MAX_LOG_BUFFER_CHARS - stderr.length);
        }
      } else if (stdout.length < MAX_LOG_BUFFER_CHARS) {
        stdout += clean.slice(0, MAX_LOG_BUFFER_CHARS - stdout.length);
      }
      if (onLine) {
        const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (const line of lines.slice(0, 12)) {
          const level =
            isErr && /error|ERR!|failed|cannot find/i.test(line)
              ? 'error'
              : /warn/i.test(line)
                ? 'warn'
                : 'info';
          onLine(level, line.slice(0, 320));
        }
      }
    };

    child.stdout?.on('data', (c: Buffer) => handleChunk(c, false));
    child.stderr?.on('data', (c: Buffer) => handleChunk(c, true));

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        timedOut: false,
      });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });
  });
}

function summarizeErrorOutput(stdout: string, stderr: string, fallback: string): string {
  const combined = `${stderr}\n${stdout}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (combined.length === 0) return fallback;
  const meaningful = combined.filter((l) =>
    /(error|ERR!|TS\d{4}|cannot find|failed|ENOENT|SyntaxError|Module not found|Could not resolve|Invalid)/i.test(
      l,
    ),
  );
  const picked = (meaningful.length > 0 ? meaningful : combined).slice(0, 12);
  return picked.join('\n').slice(0, 1800);
}

function listFilesRelative(rootDir: string): string[] {
  const results: string[] = [];
  const walk = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        results.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  };
  if (fs.existsSync(rootDir)) walk(rootDir);
  return results;
}

function scanOutputStats(outDir: string, publicDir: string): BuildOutputStats {
  const files = listFilesRelative(outDir);
  let totalBytes = 0;
  let htmlCount = 0;
  let cssCount = 0;
  let jsCount = 0;
  let imageCount = 0;
  let fontCount = 0;
  let iconCount = 0;
  let otherCount = 0;
  const sampleAssetPaths: string[] = [];

  for (const rel of files) {
    const full = path.join(outDir, rel);
    try {
      totalBytes += fs.statSync(full).size;
    } catch {
      // ignore
    }
    const ext = path.extname(rel).slice(1).toLowerCase();
    if (ext === 'html' || ext === 'htm') htmlCount += 1;
    else if (ext === 'css') cssCount += 1;
    else if (ext === 'js' || ext === 'mjs' || ext === 'cjs') jsCount += 1;
    else if (IMAGE_EXTS.has(ext)) {
      imageCount += 1;
      if (sampleAssetPaths.length < 16) sampleAssetPaths.push(`/${rel}`);
    } else if (FONT_EXTS.has(ext)) fontCount += 1;
    else if (ICON_EXTS.has(ext)) {
      iconCount += 1;
      if (sampleAssetPaths.length < 16) sampleAssetPaths.push(`/${rel}`);
    } else otherCount += 1;
  }

  const publicTopDirs = fs.existsSync(outDir)
    ? fs
        .readdirSync(outDir, { withFileTypes: true })
        .filter((e) => e.name !== 'index.html')
        .map((e) => e.name)
    : [];

  let publicAssetsCount = 0;
  let publicAssetsMissing = 0;
  if (fs.existsSync(publicDir)) {
    const pubFiles = listFilesRelative(publicDir);
    publicAssetsCount = pubFiles.length;
    for (const rel of pubFiles) {
      if (!fs.existsSync(path.join(outDir, rel))) {
        publicAssetsMissing += 1;
      }
    }
  }

  return {
    totalFiles: files.length,
    totalBytes,
    htmlCount,
    cssCount,
    jsCount,
    imageCount,
    fontCount,
    iconCount,
    otherCount,
    publicTopDirs,
    publicAssetsCount,
    publicAssetsMissing,
    sampleAssetPaths,
  };
}

function findProjectRoot(extractDir: string): {
  projectDir: string;
  hasPackageJson: boolean;
  staticIndexHtmlPath: string | null;
} {
  const allFiles = listFilesRelative(extractDir);
  const pkgFiles = allFiles
    .filter((f) => /(^|\/)package\.json$/i.test(f))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  if (pkgFiles.length > 0) {
    const rel = pkgFiles[0];
    const dirRel = path.dirname(rel);
    const projectDir = dirRel === '.' ? extractDir : path.join(extractDir, dirRel);
    return { projectDir, hasPackageJson: true, staticIndexHtmlPath: null };
  }

  const htmlFiles = allFiles
    .filter((f) => /(^|\/)index\.html?$/i.test(f))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  if (htmlFiles.length > 0) {
    const fullHtml = path.join(extractDir, htmlFiles[0]);
    return {
      projectDir: path.dirname(fullHtml),
      hasPackageJson: false,
      staticIndexHtmlPath: fullHtml,
    };
  }

  return { projectDir: extractDir, hasPackageJson: false, staticIndexHtmlPath: null };
}

export async function extractZipSafely(
  buffer: Buffer,
  targetDir: string,
  log: (stage: BuildLogEntry['stage'], level: 'info' | 'warn' | 'error', message: string) => void,
): Promise<number> {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new BuildStageError(
      'invalid_archive',
      'validate',
      'Archive ZIP invalide : signature de fichier ZIP manquante ou fichier corrompu.',
      'archive',
    );
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Format illisible';
    throw new BuildStageError(
      'invalid_archive',
      'validate',
      `Archive ZIP invalide ou corrompue : ${detail}`,
      'archive',
    );
  }

  const entryNames = Object.keys(zip.files).filter((n) => !shouldIgnoreZipPath(n));
  if (entryNames.length === 0) {
    throw new BuildStageError(
      'invalid_archive',
      'extract',
      'Archive ZIP vide : aucun fichier exploitable trouvé.',
      'archive',
    );
  }

  if (entryNames.length > MAX_ENTRIES) {
    throw new BuildStageError(
      'archive_too_large',
      'validate',
      `Archive trop volumineuse : ${entryNames.length} fichiers (limite : ${MAX_ENTRIES}).`,
      'archive',
    );
  }

  let totalBytes = 0;
  let extractedCount = 0;
  let skippedSymlinks = 0;
  let skippedDangerous = 0;
  const seenLowerPaths = new Set<string>();
  const compressedTotal = Math.max(1, buffer.length);

  for (const rawName of entryNames) {
    const obj = zip.files[rawName];
    if (!obj || obj.dir) continue;

    const unsafeOrig = (obj as unknown as { unsafeOriginalName?: string }).unsafeOriginalName;
    if (isUnsafeZipPath(rawName) || (unsafeOrig && isUnsafeZipPath(unsafeOrig))) {
      throw new BuildStageError(
        'invalid_archive',
        'extract',
        `Archive rejetée : chemin non sécurisé détecté (« ${(unsafeOrig || rawName).slice(0, 80)} »).`,
        'archive',
      );
    }

    const normalizedName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    const lowerKey = normalizedName.toLowerCase();
    if (seenLowerPaths.has(lowerKey)) {
      throw new BuildStageError(
        'invalid_archive',
        'extract',
        `Archive rejetée : collision de chemins détectée (« ${normalizedName.slice(0, 80)} »).`,
        'archive',
      );
    }
    seenLowerPaths.add(lowerKey);

    if (isSymlinkEntry(obj)) {
      skippedSymlinks += 1;
      continue;
    }

    if (isDangerousBinaryExt(normalizedName)) {
      skippedDangerous += 1;
      continue;
    }

    const destPath = resolveConfinedPath(targetDir, normalizedName);
    if (!destPath) {
      throw new BuildStageError(
        'invalid_archive',
        'extract',
        `Archive rejetée : tentative d'écriture hors du dossier isolé (« ${normalizedName.slice(0, 80)} »).`,
        'archive',
      );
    }

    const data = await obj.async('nodebuffer');
    if (data.length > MAX_SINGLE_FILE_BYTES) {
      throw new BuildStageError(
        'archive_too_large',
        'extract',
        `Fichier trop volumineux dans l'archive : « ${normalizedName} » (${Math.round(data.length / (1024 * 1024))} Mo, limite ${Math.round(MAX_SINGLE_FILE_BYTES / (1024 * 1024))} Mo).`,
        'archive',
      );
    }

    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new BuildStageError(
        'archive_too_large',
        'extract',
        `Archive décompressée trop volumineuse (limite : ${Math.round(MAX_TOTAL_UNCOMPRESSED_BYTES / (1024 * 1024))} Mo).`,
        'archive',
      );
    }

    if (totalBytes > 1024 * 1024 && totalBytes / compressedTotal > MAX_COMPRESSION_RATIO) {
      throw new BuildStageError(
        'archive_too_large',
        'extract',
        'Archive rejetée : taux de compression anormalement élevé (protection anti ZIP bomb).',
        'archive',
      );
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, data);
    extractedCount += 1;
  }

  if (skippedSymlinks > 0) {
    log('extract', 'warn', `${skippedSymlinks} lien(s) symbolique(s) ignoré(s) par sécurité.`);
  }
  if (skippedDangerous > 0) {
    log('extract', 'warn', `${skippedDangerous} fichier(s) exécutable(s) potentiellement dangereux ignoré(s) par sécurité.`);
  }

  log(
    'extract',
    'info',
    `${extractedCount} fichiers extraits en toute sécurité (${(totalBytes / (1024 * 1024)).toFixed(2)} Mo décompressés).`,
  );

  return extractedCount;
}

function classifyBuildError(
  framework: FrameworkKind,
  stdout: string,
  stderr: string,
  isTypecheckStep: boolean,
): BuildErrorCode {
  const combined = `${stderr}\n${stdout}`;
  if (isTypecheckStep || /\berror\s+TS\d{4}:/i.test(combined) || /tsc\b.*exited/i.test(combined)) {
    return 'typescript_error';
  }
  if (framework.startsWith('vite') || /\bvite\b|\brolldown\b|\brollup\b/i.test(combined)) {
    return 'vite_error';
  }
  return 'build_error';
}

function hasTscStepInBuildScript(buildScript: string): { hasTsc: boolean; tscArgs: string[] } {
  const normalized = buildScript.trim();
  const match = normalized.match(/\btsc\b([^&|;]*?)&&/);
  if (!match) return { hasTsc: false, tscArgs: [] };
  const rawArgs = (match[1] ?? '').trim();
  if (/(?:^|\s)(?:-b|--build)(?:\s|$)/.test(rawArgs)) return { hasTsc: true, tscArgs: ['-b', '--noEmit'] };
  return { hasTsc: true, tscArgs: ['--noEmit'] };
}

function findBinScript(projectDir: string, binName: string): string | null {
  const binPath = path.join(projectDir, 'node_modules', '.bin', binName);
  if (fs.existsSync(binPath)) return binPath;
  return null;
}

function copyDirRecursive(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(src, dest);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
}

const KNOWN_BINARY_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'tiff', 'ico',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'pdf', 'zip', 'gz', 'tar', 'rar', '7z',
  'mp3', 'wav', 'ogg', 'mp4', 'webm', 'mov', 'avi',
  'wasm', 'exe', 'dll', 'so', 'dylib', 'bin',
  'glb', 'hdr', 'exr', 'fbx', 'stl', 'ply', 'usdz', 'ktx2', 'dds', 'drc', 'basis', 'env',
]);

function isLikelyBinary(ext: string, buffer: Buffer): boolean {
  if (KNOWN_BINARY_EXTS.has(ext)) return true;
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return true;
  }
  return false;
}

function countLinesFast(buffer: Buffer): number {
  if (buffer.length === 0) return 0;
  let lines = 1;
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] === 10) lines += 1;
  }
  return lines;
}

async function persistSanitizedProjectSources(
  build: BuildRecord,
  projectDir: string,
  log: (stage: BuildLogEntry['stage'], level: 'info' | 'warn' | 'error', message: string) => void,
): Promise<SourceStats | null> {
  const srcRoot = getBuildSourceDir(build.projectId, build.version);
  const srcFilesDir = getBuildSourceFilesDir(build.projectId, build.version);
  const srcArchivePath = getBuildSourceArchivePath(build.projectId, build.version);
  if (!srcRoot || !srcFilesDir || !srcArchivePath) return null;

  try {
    fs.rmSync(srcRoot, { recursive: true, force: true });
    fs.mkdirSync(srcFilesDir, { recursive: true });

    const allFiles = listFilesRelative(projectDir);
    const outZip = new JSZip();
    const manifestFiles: SourceFileEntry[] = [];
    let totalBytes = 0;
    let textFiles = 0;
    let binaryFiles = 0;
    let skippedSensitiveCount = 0;

    for (const rel of allFiles) {
      const normalized = rel.replace(/\\/g, '/');
      const parts = normalized.split('/');
      if (parts.some((p) => p === 'node_modules' || p === '.git' || p === '__MACOSX' || p === '.DS_Store')) {
        continue;
      }
      if (isSensitiveSourcePath(normalized)) {
        skippedSensitiveCount += 1;
        continue;
      }
      const fullSrc = resolveConfinedPath(projectDir, normalized);
      const fullDest = resolveConfinedPath(srcFilesDir, normalized);
      if (!fullSrc || !fullDest || !fs.existsSync(fullSrc)) continue;

      const data = fs.readFileSync(fullSrc);
      const ext = path.extname(normalized).slice(1).toLowerCase();
      const binary = isLikelyBinary(ext, data);
      const lineCount = !binary && data.length <= 2 * 1024 * 1024 ? countLinesFast(data) : undefined;

      fs.mkdirSync(path.dirname(fullDest), { recursive: true });
      fs.writeFileSync(fullDest, data);
      outZip.file(normalized, data);

      totalBytes += data.length;
      if (binary) binaryFiles += 1;
      else textFiles += 1;

      manifestFiles.push({
        path: normalized,
        name: path.basename(normalized),
        ext,
        size: data.length,
        isBinary: binary,
        lineCount,
      });
    }

    manifestFiles.sort((a, b) => a.path.localeCompare(b.path, 'en'));

    const MAX_REZIP_SOURCE_BYTES = 150 * 1024 * 1024;
    let hasSourceArchive = false;
    if (totalBytes <= MAX_REZIP_SOURCE_BYTES) {
      const sanitizedZipBuf = await outZip.generateAsync({
        type: 'nodebuffer',
        compression: totalBytes > 30 * 1024 * 1024 ? 'STORE' : 'DEFLATE',
        compressionOptions: { level: 1 },
      });
      fs.writeFileSync(srcArchivePath, sanitizedZipBuf);
      hasSourceArchive = true;
    }

    const stats: SourceStats = {
      totalFiles: manifestFiles.length,
      totalBytes,
      textFiles,
      binaryFiles,
      skippedSensitiveCount,
      hasSourceArchive,
    };

    saveSourceManifest(build.projectId, build.version, {
      buildId: build.id,
      projectId: build.projectId,
      projectTitle: build.projectTitle,
      version: build.version,
      totalFiles: manifestFiles.length,
      totalBytes,
      skippedSensitiveCount,
      hasSourceArchive,
      files: manifestFiles,
    });

    log(
      'storage',
      'info',
      `Sources originales enregistrées séparément (${manifestFiles.length} fichiers, ${(totalBytes / 1024).toFixed(1)} Ko)${
        skippedSensitiveCount > 0 ? ` — ${skippedSensitiveCount} fichier(s) sensible(s) (.env/clé) exclu(s) par sécurité.` : '.'
      }`,
    );
    return stats;
  } catch (err) {
    log(
      'storage',
      'warn',
      `Conservation des sources originales impossible : ${err instanceof Error ? err.message : 'erreur disque'}.`,
    );
    return null;
  }
}

export async function runProjectBuild(
  build: BuildRecord,
  archiveBuffer: Buffer,
  options: { allowStaticWithoutPackageJson?: boolean } = {},
): Promise<BuildRecord> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const logs: BuildLogEntry[] = [...build.logs];
  const log = (
    stage: BuildLogEntry['stage'],
    level: BuildLogEntry['level'],
    message: string,
  ) => {
    const entry: BuildLogEntry = { ts: new Date().toISOString(), stage, level, message };
    logs.push(entry);
    if (logs.length > 400) logs.shift();
  };

  activeBuilds += 1;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `king-build-${build.id}-`));
  const extractDir = path.join(workDir, 'src');
  fs.mkdirSync(extractDir, { recursive: true });

  const syncState = (patch: Partial<BuildRecord>) => {
    updateBuild(build.id, { ...patch, logs: [...logs] });
  };

  try {
    syncState({ buildStatus: 'extracting', startedAt });
    log('validate', 'info', `Réception de « ${build.fileName} » (${(archiveBuffer.length / 1024).toFixed(1)} Ko).`);

    if (archiveBuffer.length > MAX_ARCHIVE_BYTES) {
      throw new BuildStageError(
        'archive_too_large',
        'validate',
        `Archive trop volumineuse (${(archiveBuffer.length / (1024 * 1024)).toFixed(1)} Mo, limite : ${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} Mo).`,
        'archive',
      );
    }

    await extractZipSafely(archiveBuffer, extractDir, log);

    const { projectDir, hasPackageJson, staticIndexHtmlPath } = findProjectRoot(extractDir);
    const publicDir = path.join(projectDir, 'public');

    // Persist clean original source files & sanitized downloadable ZIP separately BEFORE node_modules/build
    const sourceStats = await persistSanitizedProjectSources(build, projectDir, log);
    if (sourceStats) {
      syncState({
        sourceStats,
        hasSourceArchive: sourceStats.hasSourceArchive,
      });
    }

    // Static-only explicit path (when admin explicitly requests hosting static HTML without compilation)
    if (!hasPackageJson && options.allowStaticWithoutPackageJson && staticIndexHtmlPath) {
      log('detect', 'warn', 'Aucun package.json : hébergement statique sans compilation.');
      const finalDir = getBuildOutputDir(build.projectId, build.version);
      if (!finalDir) {
        throw new BuildStageError('storage_error', 'storage', 'Impossible de déterminer le dossier de stockage.', 'storage');
      }
      fs.rmSync(finalDir, { recursive: true, force: true });
      copyDirRecursive(projectDir, finalDir);
      const stats = scanOutputStats(finalDir, finalDir);
      const title = extractHtmlTitleFromFile(path.join(finalDir, 'index.html'));
      const finishedAt = new Date().toISOString();
      const updated = updateBuild(build.id, {
        mode: 'static',
        framework: 'static',
        detectedTitle: title,
        buildStatus: 'succeeded',
        previewUrl: `/previews/${build.id}/`,
        entryFile: 'index.html',
        outputStats: stats,
        sourceStats,
        hasSourceArchive: Boolean(sourceStats?.hasSourceArchive),
        hasStaticHtml: true,
        errorCode: undefined,
        errorOrigin: undefined,
        errorMessage: undefined,
        finishedAt,
        lastBuiltAt: finishedAt,
        durationMs: Date.now() - startedAtMs,
        logs: [...logs],
      });
      return updated!;
    }

    if (!hasPackageJson) {
      throw new BuildStageError(
        'missing_package_json',
        'detect',
        staticIndexHtmlPath
          ? 'Aucun fichier package.json trouvé dans l’archive. Un fichier index.html statique est présent : vous pouvez soit ajouter un package.json, soit l’héberger en mode statique sans compilation.'
          : 'Projet sans package.json : impossible de lancer une compilation automatisée (React, Vite, Next.js, TypeScript...).',
        'archive',
        Boolean(staticIndexHtmlPath),
      );
    }

    let pkg: PackageJsonShape;
    try {
      const rawPkg = fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8');
      pkg = JSON.parse(rawPkg) as PackageJsonShape;
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'JSON invalide';
      throw new BuildStageError(
        'invalid_archive',
        'detect',
        `package.json illisible ou invalide : ${detail}`,
        'archive',
      );
    }

    const preferredPm = detectPackageManager(projectDir);
    const pm = resolveUsablePackageManager(preferredPm);
    const framework = detectFramework(pkg, projectDir);
    const { techStack, versions } = detectTechStack(pkg, framework);
    const htmlTitle = extractHtmlTitleFromFile(path.join(projectDir, 'index.html'));
    const detectedTitle =
      htmlTitle && !/^vite\s*\+\s*react/i.test(htmlTitle)
        ? htmlTitle
        : typeof pkg.name === 'string' && pkg.name.trim() && pkg.name !== 'react-example'
          ? pkg.name.replace(/[-_]+/g, ' ').trim()
          : htmlTitle;
    const detectedDescription =
      typeof pkg.description === 'string' && pkg.description.trim()
        ? pkg.description.trim()
        : null;

    log(
      'detect',
      'info',
      `Environnement détecté : ${framework} · Gestionnaire : ${pm}${preferredPm !== pm ? ` (repli depuis ${preferredPm})` : ''} · Stack : ${techStack.join(', ') || 'JavaScript'}`,
    );

    if (fs.existsSync(publicDir)) {
      const pubCount = listFilesRelative(publicDir).length;
      log('detect', 'info', `Dossier public/ détecté (${pubCount} ressource(s) statique(s) à préserver).`);
    }

    syncState({
      framework,
      packageManager: pm,
      detectedTitle,
      detectedDescription,
      detectedTechStack: techStack,
      detectedVersions: versions,
      buildStatus: 'installing',
    });

    const installEnv = createIsolatedEnv(workDir, projectDir, 'development');
    const buildEnv = createIsolatedEnv(workDir, projectDir, 'production');

    // Step 1: Install dependencies (including devDependencies like Vite, TypeScript, Tailwind CSS) inside isolated temp env
    let activePm: PackageManagerKind = pm;
    const resolvePmCommand = (manager: PackageManagerKind): { bin: string; env: NodeJS.ProcessEnv } => {
      const resolved = findExecutable(manager);
      const bin = resolved || manager;
      return { bin, env: buildToolEnv(installEnv, bin) };
    };
    const getInstallArgs = (manager: PackageManagerKind, legacyPeerDeps = false): string[] => {
      if (manager === 'bun') {
        return ['install', '--ignore-scripts'];
      }
      if (manager === 'pnpm') {
        return ['install', '--ignore-scripts', '--prod=false'];
      }
      if (manager === 'yarn') {
        return ['install', '--ignore-scripts', '--production=false'];
      }
      return legacyPeerDeps
        ? ['install', '--include=dev', '--no-audit', '--no-fund', '--ignore-scripts', '--legacy-peer-deps']
        : ['install', '--include=dev', '--no-audit', '--no-fund', '--ignore-scripts'];
    };
    const onInstallLine = (level: 'info' | 'warn' | 'error', line: string) => {
      if (level !== 'info' || /added|packages|up to date/i.test(line)) {
        log('install', level, line);
      }
    };

    log('install', 'info', `Installation isolée des dépendances via ${activePm} (scripts externes désactivés)...`);
    const primaryPm = resolvePmCommand(activePm);
    let installRes = await runIsolatedCommand(
      primaryPm.bin,
      getInstallArgs(activePm),
      projectDir,
      primaryPm.env,
      INSTALL_TIMEOUT_MS,
      onInstallLine,
    );

    // If bun/pnpm/yarn fails to spawn (ENOENT) or hits a non-network install incompatibility (e.g. lockfile format/peer conflict), fall back to npm
    if (
      !installRes.timedOut &&
      installRes.exitCode !== 0 &&
      activePm !== 'npm' &&
      (isSpawnEnoentError(installRes) || !isNetworkInstallError(installRes)) &&
      commandExists('npm')
    ) {
      const reason = isSpawnEnoentError(installRes)
        ? `Exécutable « ${activePm} » introuvable dans l’environnement isolé`
        : `Échec d’installation via ${activePm}`;
      log('install', 'warn', `${reason} — repli automatique vers npm...`);
      activePm = 'npm';
      syncState({ packageManager: activePm });
      const npmPm = resolvePmCommand('npm');
      installRes = await runIsolatedCommand(
        npmPm.bin,
        getInstallArgs('npm'),
        projectDir,
        npmPm.env,
        INSTALL_TIMEOUT_MS,
        onInstallLine,
      );
    }

    // If npm hits peer dependency resolution conflicts (common with React 19 / Vite 8 ecosystems), retry once with --legacy-peer-deps
    if (
      !installRes.timedOut &&
      installRes.exitCode !== 0 &&
      activePm === 'npm' &&
      isPeerConflictError(installRes)
    ) {
      log('install', 'warn', 'Conflit de dépendances peer détecté — nouvelle tentative avec --legacy-peer-deps...');
      const npmPm = resolvePmCommand('npm');
      installRes = await runIsolatedCommand(
        npmPm.bin,
        getInstallArgs('npm', true),
        projectDir,
        npmPm.env,
        INSTALL_TIMEOUT_MS,
        onInstallLine,
      );
    }

    if (installRes.timedOut) {
      throw new BuildStageError(
        'dependency_install_error',
        'install',
        `Délai dépassé lors de l'installation des dépendances (${INSTALL_TIMEOUT_MS / 1000}s).`,
        'install',
      );
    }

    if (installRes.exitCode !== 0) {
      const isNetError = isNetworkInstallError(installRes);
      const detail = summarizeErrorOutput(
        installRes.stdout,
        installRes.stderr,
        `Échec de ${activePm} install (code ${installRes.exitCode}).`,
      );
      throw new BuildStageError(
        isNetError ? 'network_error' : 'dependency_install_error',
        'install',
        isNetError
          ? `Erreur réseau lors de l'installation des dépendances (${activePm}) : ${detail}`
          : `Impossible d'installer les dépendances : ${detail}`,
        'install',
      );
    }

    log('install', 'info', 'Dépendances installées avec succès.');
    syncState({ buildStatus: 'building', packageManager: activePm });

    const previewBase = `/previews/${build.id}/`;
    const buildScript = pkg.scripts?.build ?? '';
    let outDirRel = 'dist';

    // Step 2: Execute real compilation appropriate for the detected framework
    if (framework.startsWith('vite')) {
      outDirRel = extractViteOutDir(projectDir);
      const { hasTsc, tscArgs } = hasTscStepInBuildScript(buildScript);
      if (hasTsc) {
        const tscBin = findBinScript(projectDir, 'tsc');
        if (tscBin) {
          log('typecheck', 'info', `Vérification TypeScript (tsc ${tscArgs.join(' ')})...`);
          const tscRes = await runIsolatedCommand(
            tscBin,
            tscArgs,
            projectDir,
            buildEnv,
            BUILD_TIMEOUT_MS,
            (level, line) => log('typecheck', level, line),
          );
          if (tscRes.timedOut) {
            throw new BuildStageError('typescript_error', 'typecheck', 'Délai dépassé pendant la vérification TypeScript.');
          }
          if (tscRes.exitCode !== 0) {
            const detail = summarizeErrorOutput(tscRes.stdout, tscRes.stderr, 'Erreurs de types TypeScript détectées.');
            throw new BuildStageError('typescript_error', 'typecheck', detail);
          }
          log('typecheck', 'info', 'Vérification TypeScript réussie.');
        }
      }

      const viteBin = findBinScript(projectDir, 'vite');
      if (!viteBin) {
        throw new BuildStageError(
          'vite_error',
          'build',
          'Binaire Vite introuvable après installation des dépendances (vérifiez vite dans package.json).',
        );
      }

      log('build', 'info', `Compilation Vite réelle (vite build --base=${previewBase})...`);
      let viteRes = await runIsolatedCommand(
        viteBin,
        ['build', `--base=${previewBase}`],
        projectDir,
        buildEnv,
        BUILD_TIMEOUT_MS,
        (level, line) => log('build', level, line),
      );

      // Safe allowlisted binary rebuild ONLY for esbuild/lightningcss when --ignore-scripts skipped native setup.
      // Never runs arbitrary postinstall scripts from imported packages.
      const missingNativeTargets = SAFE_NATIVE_REBUILD_PACKAGES.filter((pkgName) =>
        new RegExp(`(${pkgName}.*(not found|cannot find|binary|platform|version.*does not match)|failed to load native binding.*${pkgName})`, 'i').test(
          `${viteRes.stderr}\n${viteRes.stdout}`,
        ) && fs.existsSync(path.join(projectDir, 'node_modules', pkgName)),
      );
      if (!viteRes.timedOut && viteRes.exitCode !== 0 && missingNativeTargets.length > 0 && commandExists('npm')) {
        log(
          'build',
          'warn',
          `Binaire natif manquant détecté (${missingNativeTargets.join(', ')}). Reconstruction contrôlée (liste blanche)...`,
        );
        const npmBin = findExecutable('npm') || 'npm';
        const rebuildEnv = buildToolEnv({ ...buildEnv, npm_config_ignore_scripts: 'false' }, npmBin);
        await runIsolatedCommand(
          npmBin,
          ['rebuild', ...missingNativeTargets],
          projectDir,
          rebuildEnv,
          60_000,
          (level, line) => log('install', level, line),
        );
        viteRes = await runIsolatedCommand(
          viteBin,
          ['build', `--base=${previewBase}`],
          projectDir,
          buildEnv,
          BUILD_TIMEOUT_MS,
          (level, line) => log('build', level, line),
        );
      }

      if (viteRes.timedOut) {
        throw new BuildStageError('vite_error', 'build', `Délai dépassé pendant la compilation Vite (${BUILD_TIMEOUT_MS / 1000}s).`, 'compiler');
      }
      if (viteRes.exitCode !== 0) {
        const code = classifyBuildError(framework, viteRes.stdout, viteRes.stderr, false);
        const detail = summarizeErrorOutput(viteRes.stdout, viteRes.stderr, 'La compilation Vite a échoué.');
        throw new BuildStageError(code, 'build', detail, 'compiler');
      }
      log('build', 'info', 'Compilation Vite terminée avec succès.');
    } else if (framework === 'nextjs') {
      const nextBin = findBinScript(projectDir, 'next');
      if (!nextBin) {
        throw new BuildStageError('build_error', 'build', 'Binaire Next.js introuvable après installation.');
      }
      log('build', 'info', 'Compilation Next.js réelle (next build)...');
      const nextRes = await runIsolatedCommand(
        nextBin,
        ['build'],
        projectDir,
        buildEnv,
        BUILD_TIMEOUT_MS,
        (level, line) => log('build', level, line),
      );
      if (nextRes.timedOut) {
        throw new BuildStageError('build_error', 'build', 'Délai dépassé pendant la compilation Next.js.');
      }
      if (nextRes.exitCode !== 0) {
        const detail = summarizeErrorOutput(nextRes.stdout, nextRes.stderr, 'Échec de next build.');
        throw new BuildStageError('build_error', 'build', detail);
      }
      if (fs.existsSync(path.join(projectDir, 'out', 'index.html'))) {
        outDirRel = 'out';
      } else {
        throw new BuildStageError(
          'build_error',
          'verify',
          "Compilation Next.js réussie mais aucun export statique out/index.html généré. Ajoutez output: 'export' dans next.config pour la preview isolée.",
        );
      }
    } else if (framework === 'cra') {
      const craBin = findBinScript(projectDir, 'react-scripts');
      if (!craBin) {
        throw new BuildStageError('build_error', 'build', 'Binaire react-scripts introuvable.');
      }
      outDirRel = 'build';
      log('build', 'info', 'Compilation Create React App réelle...');
      const craRes = await runIsolatedCommand(
        craBin,
        ['build'],
        projectDir,
        { ...buildEnv, PUBLIC_URL: previewBase.replace(/\/$/, '') },
        BUILD_TIMEOUT_MS,
        (level, line) => log('build', level, line),
      );
      if (craRes.timedOut || craRes.exitCode !== 0) {
        const detail = summarizeErrorOutput(craRes.stdout, craRes.stderr, 'Échec de react-scripts build.');
        throw new BuildStageError('build_error', 'build', detail);
      }
    } else if (framework === 'astro') {
      const astroBin = findBinScript(projectDir, 'astro');
      if (!astroBin) {
        throw new BuildStageError('build_error', 'build', 'Binaire Astro introuvable.');
      }
      outDirRel = 'dist';
      log('build', 'info', 'Compilation Astro réelle...');
      const astroRes = await runIsolatedCommand(
        astroBin,
        ['build', '--base', previewBase],
        projectDir,
        buildEnv,
        BUILD_TIMEOUT_MS,
        (level, line) => log('build', level, line),
      );
      if (astroRes.timedOut || astroRes.exitCode !== 0) {
        const detail = summarizeErrorOutput(astroRes.stdout, astroRes.stderr, 'Échec de astro build.');
        throw new BuildStageError('build_error', 'build', detail);
      }
    } else if (pkg.scripts?.build) {
      log('build', 'info', `Exécution de la compilation via ${activePm} run build...`);
      const buildPmBin = findExecutable(activePm) || activePm;
      const genericRes = await runIsolatedCommand(
        buildPmBin,
        ['run', 'build'],
        projectDir,
        buildToolEnv(buildEnv, buildPmBin),
        BUILD_TIMEOUT_MS,
        (level, line) => log('build', level, line),
      );
      if (genericRes.timedOut || genericRes.exitCode !== 0) {
        const code = classifyBuildError(framework, genericRes.stdout, genericRes.stderr, false);
        const detail = summarizeErrorOutput(genericRes.stdout, genericRes.stderr, 'Échec du script de compilation.');
        throw new BuildStageError(code, 'build', detail);
      }
      const candidateOut = ['dist', 'build', 'out'].find((d) =>
        fs.existsSync(path.join(projectDir, d, 'index.html')),
      );
      if (!candidateOut) {
        throw new BuildStageError(
          'build_error',
          'verify',
          'La compilation s’est terminée mais aucun dossier de production contenant index.html (dist/, build/, out/) n’a été trouvé.',
        );
      }
      outDirRel = candidateOut;
    } else {
      throw new BuildStageError(
        'build_error',
        'detect',
        'Aucun script "build" détecté dans package.json et framework non reconnu.',
      );
    }

    // Step 3: Verify output directory & entry file
    const builtDir = resolveConfinedPath(projectDir, outDirRel);
    if (!builtDir || !fs.existsSync(builtDir)) {
      throw new BuildStageError(
        'build_error',
        'verify',
        `Dossier de production « ${outDirRel}/ » introuvable après compilation.`,
      );
    }

    const entryFilePath = path.join(builtDir, 'index.html');
    if (!fs.existsSync(entryFilePath) || fs.statSync(entryFilePath).size === 0) {
      throw new BuildStageError(
        'build_error',
        'verify',
        `Fichier d'entrée « ${outDirRel}/index.html » manquant ou vide après compilation.`,
      );
    }

    // Preserve any public/ resources that a custom build config might have omitted
    if (fs.existsSync(publicDir)) {
      const pubFiles = listFilesRelative(publicDir);
      let restored = 0;
      for (const rel of pubFiles) {
        const target = path.join(builtDir, rel);
        if (!fs.existsSync(target)) {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(path.join(publicDir, rel), target);
          restored += 1;
        }
      }
      if (restored > 0) {
        log('verify', 'warn', `${restored} ressource(s) de public/ copiée(s) manuellement dans ${outDirRel}/.`);
      } else if (pubFiles.length > 0) {
        log('verify', 'info', `Toutes les ressources publiques (${pubFiles.length}) sont présentes dans ${outDirRel}/.`);
      }
    }

    const stats = scanOutputStats(builtDir, publicDir);
    log(
      'verify',
      'info',
      `Sortie vérifiée : ${stats.totalFiles} fichiers (${(stats.totalBytes / 1024).toFixed(1)} Ko) — ${stats.cssCount} CSS, ${stats.jsCount} JS, ${stats.imageCount} image(s), ${stats.fontCount} police(s), ${stats.iconCount} icône(s).`,
    );

    // Step 4: Store compiled artifacts in shared storage
    const finalStorageDir = getBuildOutputDir(build.projectId, build.version);
    if (!finalStorageDir) {
      throw new BuildStageError('storage_error', 'storage', 'Impossible de créer le répertoire de stockage sécurisé.', 'storage');
    }

    try {
      fs.rmSync(finalStorageDir, { recursive: true, force: true });
      copyDirRecursive(builtDir, finalStorageDir);
      const copiedEntry = path.join(finalStorageDir, 'index.html');
      if (!fs.existsSync(copiedEntry) || fs.statSync(copiedEntry).size === 0) {
        throw new Error('Fichier index.html manquant ou vide après copie vers le stockage.');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Erreur d’écriture disque';
      throw new BuildStageError('storage_error', 'storage', `Erreur de stockage des fichiers compilés : ${detail}`, 'storage');
    }

    const finishedAt = new Date().toISOString();
    const durationMs = Date.now() - startedAtMs;
    log('storage', 'info', `Build v${build.version} enregistré dans le stockage local (${previewBase}) en ${(durationMs / 1000).toFixed(1)}s.`);

    const completed = updateBuild(build.id, {
      mode: 'compiled',
      framework,
      packageManager: activePm,
      detectedTitle,
      detectedDescription,
      detectedTechStack: techStack,
      detectedVersions: versions,
      buildStatus: 'succeeded',
      previewUrl: previewBase,
      entryFile: 'index.html',
      outputStats: stats,
      sourceStats,
      hasSourceArchive: Boolean(sourceStats?.hasSourceArchive),
      finishedAt,
      lastBuiltAt: finishedAt,
      durationMs,
      errorCode: undefined,
      errorOrigin: undefined,
      errorMessage: undefined,
      logs: [...logs],
    });
    return completed!;
  } catch (err) {
    const finishedAt = new Date().toISOString();
    const durationMs = Date.now() - startedAtMs;
    const stageErr =
      err instanceof BuildStageError
        ? err
        : new BuildStageError(
            'build_error',
            'build',
            err instanceof Error ? err.message : 'Erreur inattendue durant la compilation.',
            'worker',
          );
    log(stageErr.stage, 'error', stageErr.message);
    const failed = updateBuild(build.id, {
      buildStatus: 'failed',
      previewUrl: null,
      entryFile: null,
      hasStaticHtml: stageErr.hasStaticHtml,
      errorCode: stageErr.code,
      errorOrigin: stageErr.origin,
      errorMessage: stageErr.message,
      finishedAt,
      lastBuiltAt: finishedAt,
      durationMs,
      logs: [...logs],
    });
    return failed!;
  } finally {
    activeBuilds = Math.max(0, activeBuilds - 1);
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
