import fs from 'node:fs';
import path from 'node:path';
import {
  getBlobStoreName,
  redactBlobText,
  uploadBlobFileDetailed,
  uploadDirectoryToBlob,
  validateBlobCredentials,
} from '../server/blobStorage.ts';
import type { BuildLogEntry, SourceTreeManifest } from '../server/buildTypes.ts';
import { isValidId } from '../server/buildStore.ts';
import {
  buildOutputStoragePrefix,
  buildSourceArchiveStorageKey,
  buildSourceFilesStoragePrefix,
  buildSourceManifestStorageKey,
} from '../server/durableStorage.ts';

interface BuildResultFile {
  buildId: string;
  projectId: string;
  version: number;
  mode?: 'compiled' | 'static';
  framework?: string;
  packageManager?: string;
  detectedTitle?: string | null;
  detectedDescription?: string | null;
  detectedTechStack?: string[];
  detectedVersions?: Record<string, string>;
  buildStatus: 'succeeded' | 'failed';
  entryFile?: string | null;
  outputStats?: Record<string, unknown> | null;
  sourceStats?: Record<string, unknown> | null;
  hasSourceArchive?: boolean;
  errorCode?: string;
  errorOrigin?: string;
  errorMessage?: string;
  logs?: BuildLogEntry[];
  finishedAt?: string;
  durationMs?: number;
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

const DANGEROUS_EXTS = new Set([
  '.exe', '.dll', '.msi', '.scr', '.com', '.pif', '.vbs', '.hta',
  '.jar', '.apk', '.so', '.dylib', '.elf', '.bat', '.cmd', '.ps1',
]);

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function readArg(flag: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return String(process.argv[idx + 1] || '').trim();
  }
  return '';
}

function validateSafeDirectory(dirPath: string): { ok: boolean; reason?: string } {
  if (!fs.existsSync(dirPath)) return { ok: true };
  const base = path.resolve(dirPath);
  const stack: string[] = [base];
  let count = 0;
  let totalBytes = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        return { ok: false, reason: `Lien symbolique interdit détecté (${entry.name}).` };
      }
      const full = path.join(current, entry.name);
      const resolved = path.resolve(full);
      if (!resolved.startsWith(base + path.sep)) {
        return { ok: false, reason: 'Chemin sortant du dossier de compilation.' };
      }
      if (entry.isDirectory()) {
        stack.push(resolved);
      } else if (entry.isFile()) {
        count += 1;
        if (count > 2000) {
          return { ok: false, reason: 'Trop de fichiers dans le dossier de sortie (> 2000).' };
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (DANGEROUS_EXTS.has(ext)) {
          return { ok: false, reason: `Extension binaire interdite détectée (${entry.name}).` };
        }
        totalBytes += fs.statSync(resolved).size;
        if (totalBytes > 250 * 1024 * 1024) {
          return { ok: false, reason: 'Taille totale de sortie supérieure à 250 Mo.' };
        }
      }
    }
  }
  return { ok: true };
}

function validateCallbackBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('URL de callback HTTPS obligatoire.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    throw new Error('Hôte de callback privé ou loopback interdit.');
  }
  return parsed.origin;
}

async function postCallback(
  callbackOrigin: string,
  buildId: string,
  projectId: string,
  version: number,
  token: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const endpoint = `${callbackOrigin}/api/internal/builds/${encodeURIComponent(buildId)}/callback`;
  const body = JSON.stringify({ ...payload, projectId, version });
  const delays = [1000, 3000];
  let lastErr: Error | null = null;

  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body,
        signal: controller.signal,
      });
      if (resp.ok) return;

      const text = redactBlobText(await resp.text().catch(() => '')).slice(0, 300);
      const retryable = resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504;
      lastErr = new Error(`Callback KING YVAN refusé (HTTP ${resp.status}) : ${text}`);
      if (retryable && attempt < delays.length) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw lastErr;
    } catch (err) {
      if (err === lastErr) throw err;
      const msg = redactBlobText(err instanceof Error ? err.message : 'erreur réseau');
      lastErr = new Error(`Callback KING YVAN inaccessible : ${msg}`);
      if (attempt < delays.length) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastErr) throw lastErr;
}

async function main(): Promise<void> {
  const buildId = readArg('--build-id');
  const projectId = readArg('--project-id');
  const version = Number(readArg('--version') || '1');
  const inputDir = path.resolve(readArg('--input-dir') || '');
  const callbackRaw = readArg('--callback-base-url') || process.env.CALLBACK_BASE_URL || '';
  const workerToken = (process.env.BUILD_WORKER_TOKEN || '').trim();
  const githubRunId = (process.env.GITHUB_RUN_ID || '').trim() || undefined;
  const buildJobOutcome = readArg('--build-job-result') || 'unknown';

  if (!isValidId(buildId) || !isValidId(projectId) || !Number.isInteger(version) || version < 1) {
    throw new Error('Paramètres build_id, project_id ou version invalides.');
  }
  if (workerToken.length < 16) {
    throw new Error('Secret BUILD_WORKER_TOKEN absent ou trop court.');
  }
  const callbackOrigin = validateCallbackBaseUrl(callbackRaw);

  const resultPath = path.join(inputDir, 'result.json');
  let result: BuildResultFile | null = null;
  if (inputDir && fs.existsSync(resultPath)) {
    try {
      result = JSON.parse(fs.readFileSync(resultPath, 'utf8')) as BuildResultFile;
    } catch {
      result = null;
    }
  }

  // Handle unexpected crash / timeout in Job 1 or Job 2 gracefully
  if (!result) {
    const msg = `La compilation GitHub Actions s’est interrompue (statut runner : ${buildJobOutcome}). Aucun résultat structuré produit.`;
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'server_error',
      errorOrigin: 'worker',
      errorMessage: msg,
      githubRunId,
      logs: [{ ts: new Date().toISOString(), stage: 'worker', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  const logs: BuildLogEntry[] = Array.isArray(result.logs) ? [...result.logs] : [];

  // Guard against mismatched artifact metadata (cross-build / cross-project spoofing)
  if (
    result.buildId !== buildId ||
    result.projectId !== projectId ||
    Number(result.version) !== version
  ) {
    const msg = 'Incohérence détectée dans result.json (buildId, projectId ou version différent du workflow). Publication annulée par sécurité.';
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'server_error',
      errorOrigin: 'worker',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'verify', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  // Never publish a build as succeeded if the isolated build job itself did not finish with "success"
  if (result.buildStatus === 'succeeded' && buildJobOutcome !== 'success') {
    const msg = `Résultat de compilation rejeté : le job build_untrusted s’est terminé avec le statut « ${buildJobOutcome} » (attendu : success).`;
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'build_error',
      errorOrigin: 'worker',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'verify', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  if (result.buildStatus !== 'succeeded') {
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      mode: result.mode,
      framework: result.framework,
      packageManager: result.packageManager,
      detectedTitle: result.detectedTitle,
      detectedDescription: result.detectedDescription,
      detectedTechStack: result.detectedTechStack,
      detectedVersions: result.detectedVersions,
      sourceStats: result.sourceStats,
      hasSourceArchive: result.hasSourceArchive,
      errorCode: result.errorCode || 'build_error',
      errorOrigin: result.errorOrigin || 'compiler',
      errorMessage: result.errorMessage || 'Compilation échouée sur GitHub Actions.',
      githubRunId,
      logs,
    });
    process.exitCode = 1;
    return;
  }

  // Notify verifying stage (keeps stale-job watchdog happy)
  await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
    buildStatus: 'verifying',
    githubRunId,
    logs: [
      ...logs,
      {
        ts: new Date().toISOString(),
        stage: 'verify',
        level: 'info',
        message: 'Vérification de sécurité des fichiers compilés avant transfert vers Vercel Blob privé.',
      },
    ],
  }).catch(() => {});

  const distDir = path.join(inputDir, 'dist');
  const sourceFilesDir = path.join(inputDir, 'source-files');
  const manifestPath = path.join(inputDir, 'source-manifest.json');
  const sourceArchivePath = path.join(inputDir, 'source-archive.zip');

  const distCheck = validateSafeDirectory(distDir);
  if (!distCheck.ok) {
    const msg = `Sortie compilée refusée par le contrôle de sécurité : ${distCheck.reason}`;
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'build_error',
      errorOrigin: 'worker',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'verify', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  const entryFile = (result.entryFile || 'index.html').replace(/\\/g, '/').replace(/^\/+/, '');
  const entryAbs = path.join(distDir, entryFile);
  if (entryFile.includes('..') || !fs.existsSync(entryAbs) || fs.statSync(entryAbs).size === 0) {
    const msg = `Fichier d’entrée compilé introuvable ou vide (${entryFile}).`;
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'build_error',
      errorOrigin: 'compiler',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'verify', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  const blobDiag = validateBlobCredentials();
  if (!blobDiag.ok) {
    const msg =
      blobDiag.message ||
      'Secret BLOB_READ_WRITE_TOKEN absent ou invalide dans le job de publication GitHub Actions.';
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'storage_error',
      errorOrigin: 'storage',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'storage', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  const outputPrefix = buildOutputStoragePrefix(projectId, version);
  const outUpload = await uploadDirectoryToBlob('builds', outputPrefix, distDir, getMimeType, 1500);
  if (outUpload.failed > 0 || outUpload.truncated || outUpload.uploaded === 0) {
    const detail = outUpload.firstErrorMessage ? ` Cause : ${outUpload.firstErrorMessage}` : '';
    const msg = `Échec du transfert des fichiers compilés vers Vercel Blob (${outUpload.uploaded} envoyés, ${outUpload.failed} échecs${outUpload.truncated ? ', tronqué' : ''}).${detail}`;
    await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
      buildStatus: 'failed',
      errorCode: 'storage_error',
      errorOrigin: 'storage',
      errorMessage: msg,
      githubRunId,
      logs: [...logs, { ts: new Date().toISOString(), stage: 'storage', level: 'error', message: msg }],
    });
    process.exitCode = 1;
    return;
  }

  let sourceManifest: SourceTreeManifest | undefined;
  if (fs.existsSync(manifestPath)) {
    try {
      const raw = fs.readFileSync(manifestPath);
      sourceManifest = JSON.parse(raw.toString('utf8')) as SourceTreeManifest;
      const manifestUp = await uploadBlobFileDetailed(
        'builds',
        buildSourceManifestStorageKey(projectId, version),
        manifestPath,
        'application/json',
      );
      if (!manifestUp.ok) {
        logs.push({
          ts: new Date().toISOString(),
          stage: 'storage',
          level: 'warn',
          message: `Le manifeste des sources n’a pas pu être envoyé vers Vercel Blob : ${manifestUp.message || 'erreur'}`,
        });
      }
    } catch {
      logs.push({
        ts: new Date().toISOString(),
        stage: 'storage',
        level: 'warn',
        message: 'Le manifeste des sources n’a pas pu être lu ou envoyé vers Vercel Blob.',
      });
    }
  }

  let hasSourceArchive = Boolean(result.hasSourceArchive);
  if (fs.existsSync(sourceArchivePath)) {
    const zipUp = await uploadBlobFileDetailed(
      'archives',
      buildSourceArchiveStorageKey(projectId, version),
      sourceArchivePath,
      'application/zip',
    );
    if (!zipUp.ok) {
      hasSourceArchive = false;
      logs.push({
        ts: new Date().toISOString(),
        stage: 'storage',
        level: 'warn',
        message: `Archive source non sauvegardée dans Vercel Blob : ${zipUp.message || 'erreur'}`,
      });
    }
  }

  if (fs.existsSync(sourceFilesDir)) {
    const srcCheck = validateSafeDirectory(sourceFilesDir);
    if (srcCheck.ok) {
      const srcUpload = await uploadDirectoryToBlob(
        'builds',
        buildSourceFilesStoragePrefix(projectId, version),
        sourceFilesDir,
        getMimeType,
        1500,
      );
      if (srcUpload.failed > 0 || srcUpload.truncated) {
        logs.push({
          ts: new Date().toISOString(),
          stage: 'storage',
          level: 'warn',
          message: `Sources partiellement synchronisées vers Vercel Blob (${srcUpload.uploaded} envoyés, ${srcUpload.failed} échecs).`,
        });
      }
    }
  }

  logs.push({
    ts: new Date().toISOString(),
    stage: 'storage',
    level: 'info',
    message: `Artefacts compilés transférés vers Vercel Blob privé (${getBlobStoreName()}, ${outUpload.uploaded} fichier(s)).`,
  });

  await postCallback(callbackOrigin, buildId, projectId, version, workerToken, {
    buildStatus: 'succeeded',
    mode: result.mode,
    framework: result.framework,
    packageManager: result.packageManager,
    detectedTitle: result.detectedTitle,
    detectedDescription: result.detectedDescription,
    detectedTechStack: result.detectedTechStack,
    detectedVersions: result.detectedVersions,
    entryFile,
    outputStats: result.outputStats,
    sourceStats: result.sourceStats,
    hasSourceArchive,
    storageBackend: 'vercel-blob',
    blobPrefix: outputPrefix,
    githubRunId,
    sourceManifest,
    logs,
  });

  console.log(`[king-publish-result] build=${buildId} published_to_blob=${outUpload.uploaded} files`);
}

main().catch((err) => {
  const raw = err instanceof Error ? err.message : 'Erreur inattendue lors de la publication.';
  console.error(`[king-publish-result] fatal: ${redactBlobText(raw)}`);
  process.exitCode = 1;
});
