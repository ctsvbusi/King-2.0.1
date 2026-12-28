import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MAX_ARCHIVE_BYTES, runProjectBuild } from '../server/buildEngine.ts';
import {
  getBuildOutputDir,
  getBuildSourceArchivePath,
  getBuildSourceFilesDir,
  getBuildSourceManifestPath,
  isValidId,
  saveBuild,
} from '../server/buildStore.ts';
import type { BuildRecord } from '../server/buildTypes.ts';

function readArg(flag: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return String(process.argv[idx + 1] || '').trim();
  }
  return '';
}

function copyDirectoryWithoutSymlinks(srcDir: string, destDir: string): number {
  if (!fs.existsSync(srcDir)) return 0;
  const resolvedSrc = path.resolve(srcDir);
  fs.mkdirSync(destDir, { recursive: true });
  let copied = 0;

  const walk = (current: string, target: string) => {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absSrc = path.join(current, entry.name);
      const resolved = path.resolve(absSrc);
      if (!resolved.startsWith(resolvedSrc + path.sep)) continue;
      const absDst = path.join(target, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(absDst, { recursive: true });
        walk(absSrc, absDst);
      } else if (entry.isFile()) {
        fs.copyFileSync(absSrc, absDst);
        copied += 1;
      }
    }
  };

  walk(resolvedSrc, path.resolve(destDir));
  return copied;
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

async function main(): Promise<void> {
  const buildId = readArg('--build-id');
  const projectId = readArg('--project-id');
  const version = Number(readArg('--version') || '1');
  const fileName = path.basename(readArg('--file-name') || 'project.zip').slice(0, 120) || 'project.zip';
  const projectTitle = (readArg('--project-title') || fileName.replace(/\.zip$/i, '')).slice(0, 100);
  const archivePath = path.resolve(readArg('--archive') || '');
  const outputDir = path.resolve(readArg('--output-dir') || '');
  const allowStatic = readArg('--allow-static') === '1' || readArg('--allow-static') === 'true';
  const expectedSha256 = readArg('--expected-sha256').toLowerCase();

  if (!isValidId(buildId) || !isValidId(projectId) || !Number.isInteger(version) || version < 1) {
    throw new Error('Paramètres build_id, project_id ou version invalides.');
  }
  if (!archivePath || !outputDir) {
    throw new Error('Arguments --archive et --output-dir requis.');
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const resultPath = path.join(outputDir, 'result.json');
  const now = new Date().toISOString();

  const writeFailure = (code: BuildRecord['errorCode'], message: string, origin: BuildRecord['errorOrigin'] = 'worker') => {
    const payload = {
      buildId,
      projectId,
      version,
      buildStatus: 'failed' as const,
      errorCode: code || 'build_error',
      errorOrigin: origin,
      errorMessage: message.slice(0, 2000),
      logs: [{ ts: new Date().toISOString(), stage: 'worker', level: 'error', message: message.slice(0, 1000) }],
      finishedAt: new Date().toISOString(),
    };
    fs.writeFileSync(resultPath, JSON.stringify(payload, null, 2), 'utf8');
  };

  if (!fs.existsSync(archivePath)) {
    writeFailure('storage_error', 'Archive ZIP absente du runner de compilation.', 'storage');
    process.exitCode = 1;
    return;
  }

  const stat = fs.statSync(archivePath);
  if (stat.size <= 0 || stat.size > MAX_ARCHIVE_BYTES) {
    writeFailure(
      stat.size > MAX_ARCHIVE_BYTES ? 'archive_too_large' : 'invalid_archive',
      `Taille d’archive invalide (${stat.size} octets, plafond ${MAX_ARCHIVE_BYTES} octets).`,
      'archive',
    );
    process.exitCode = 1;
    return;
  }

  const archiveBuffer = fs.readFileSync(archivePath);
  if (!isZipMagicBytes(archiveBuffer)) {
    writeFailure('invalid_archive', 'Signature binaire ZIP invalide.', 'archive');
    process.exitCode = 1;
    return;
  }

  const actualSha256 = crypto.createHash('sha256').update(archiveBuffer).digest('hex');
  if (expectedSha256 && /^[a-f0-9]{64}$/.test(expectedSha256) && actualSha256 !== expectedSha256) {
    writeFailure('invalid_archive', 'Empreinte SHA-256 non conforme avant compilation.', 'archive');
    process.exitCode = 1;
    return;
  }

  const initialRecord: BuildRecord = {
    id: buildId,
    projectId,
    projectTitle,
    version,
    fileName,
    archiveSize: archiveBuffer.length,
    archiveSha256: actualSha256,
    mode: allowStatic ? 'static' : 'compiled',
    framework: 'unknown',
    packageManager: 'npm',
    detectedTitle: null,
    detectedDescription: null,
    detectedTechStack: [],
    detectedVersions: {},
    buildStatus: 'queued',
    publishStatus: 'unpublished',
    previewUrl: null,
    entryFile: null,
    outputStats: null,
    logs: [
      {
        ts: now,
        stage: 'worker',
        level: 'info',
        message: 'Exécution de la compilation dans le runner GitHub Actions isolé (sans secrets de production).',
      },
    ],
    createdAt: now,
  };

  saveBuild(initialRecord);
  const finalBuild = await runProjectBuild(initialRecord, archiveBuffer, {
    allowStaticWithoutPackageJson: allowStatic,
  });

  if (finalBuild.buildStatus === 'succeeded') {
    const outSrcDir = getBuildOutputDir(projectId, version);
    if (!outSrcDir || !fs.existsSync(outSrcDir)) {
      writeFailure('build_error', 'Dossier de sortie compilé introuvable après compilation.', 'compiler');
      process.exitCode = 1;
      return;
    }
    const entryFile = finalBuild.entryFile || 'index.html';
    const entryAbs = path.join(outSrcDir, entryFile);
    if (!fs.existsSync(entryAbs) || fs.statSync(entryAbs).size === 0) {
      writeFailure('build_error', `Fichier d’entrée ${entryFile} absent ou vide après compilation.`, 'compiler');
      process.exitCode = 1;
      return;
    }

    copyDirectoryWithoutSymlinks(outSrcDir, path.join(outputDir, 'dist'));

    const srcFilesDir = getBuildSourceFilesDir(projectId, version);
    if (srcFilesDir && fs.existsSync(srcFilesDir)) {
      copyDirectoryWithoutSymlinks(srcFilesDir, path.join(outputDir, 'source-files'));
    }

    const manifestPath = getBuildSourceManifestPath(projectId, version);
    if (manifestPath && fs.existsSync(manifestPath)) {
      fs.copyFileSync(manifestPath, path.join(outputDir, 'source-manifest.json'));
    }

    const srcArchivePath = getBuildSourceArchivePath(projectId, version);
    if (srcArchivePath && fs.existsSync(srcArchivePath)) {
      fs.copyFileSync(srcArchivePath, path.join(outputDir, 'source-archive.zip'));
    }
  }

  const resultPayload = {
    buildId: finalBuild.id,
    projectId: finalBuild.projectId,
    version: finalBuild.version,
    mode: finalBuild.mode,
    framework: finalBuild.framework,
    packageManager: finalBuild.packageManager,
    detectedTitle: finalBuild.detectedTitle,
    detectedDescription: finalBuild.detectedDescription,
    detectedTechStack: finalBuild.detectedTechStack,
    detectedVersions: finalBuild.detectedVersions,
    buildStatus: finalBuild.buildStatus,
    entryFile: finalBuild.entryFile,
    outputStats: finalBuild.outputStats,
    sourceStats: finalBuild.sourceStats,
    hasSourceArchive: Boolean(finalBuild.hasSourceArchive),
    errorCode: finalBuild.errorCode,
    errorOrigin: finalBuild.errorOrigin,
    errorMessage: finalBuild.errorMessage,
    logs: finalBuild.logs.slice(-400),
    finishedAt: finalBuild.finishedAt || new Date().toISOString(),
    durationMs: finalBuild.durationMs,
  };

  fs.writeFileSync(resultPath, JSON.stringify(resultPayload, null, 2), 'utf8');
  console.log(`[king-build-worker] build=${buildId} status=${finalBuild.buildStatus} framework=${finalBuild.framework}`);
  if (finalBuild.buildStatus !== 'succeeded') {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : 'Erreur inattendue dans le worker de compilation.';
  console.error(`[king-build-worker] fatal: ${message}`);
  const outputDir = readArg('--output-dir');
  const buildId = readArg('--build-id');
  const projectId = readArg('--project-id');
  const version = Number(readArg('--version') || '1');
  if (outputDir && buildId && projectId) {
    try {
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(
        path.join(outputDir, 'result.json'),
        JSON.stringify(
          {
            buildId,
            projectId,
            version,
            buildStatus: 'failed',
            errorCode: 'server_error',
            errorOrigin: 'worker',
            errorMessage: message.slice(0, 2000),
            logs: [{ ts: new Date().toISOString(), stage: 'worker', level: 'error', message: message.slice(0, 1000) }],
            finishedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
        'utf8',
      );
    } catch {
      // ignore
    }
  }
  process.exitCode = 1;
});
