import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  getBuild,
  getQueueJob,
  isValidId,
  pruneOldProjectVersions,
  recordServerError,
  updateBuild,
  updateQueueJob,
} from './buildStore.ts';
import { runProjectBuild } from './buildEngine.ts';

const execFileAsync = promisify(execFile);

async function probeVersion(bin: string, args: string[]): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: 3000,
      shell: false,
    });
    const out = `${stdout}\n${stderr}`.trim().split(/\r?\n/)[0] || '';
    return out.slice(0, 64) || null;
  } catch {
    return null;
  }
}

async function main() {
  const buildId = process.argv[2] ?? '';
  if (!isValidId(buildId)) {
    console.error('[build-worker] Identifiant de build invalide.');
    process.exit(2);
  }

  const build = getBuild(buildId);
  const job = getQueueJob(buildId);
  if (!build || !job) {
    console.error(`[build-worker] Build ou tâche de file introuvable pour ${buildId}.`);
    process.exit(2);
  }

  const archivePath = path.resolve(job.archivePath);
  if (!fs.existsSync(archivePath)) {
    const msg = 'Archive source introuvable dans la file d’attente persistante (le disque temporaire a peut-être été réinitialisé).';
    updateBuild(build.id, {
      buildStatus: 'failed',
      errorCode: 'storage_error',
      errorOrigin: 'storage',
      errorMessage: msg,
      canRetry: false,
      finishedAt: new Date().toISOString(),
      logs: [
        ...build.logs,
        { ts: new Date().toISOString(), stage: 'worker', level: 'error', message: msg },
      ],
    });
    updateQueueJob(build.id, { status: 'failed', lastError: msg, workerPid: undefined });
    recordServerError('build-worker', msg);
    process.exit(1);
  }

  let archiveBuffer: Buffer;
  try {
    archiveBuffer = fs.readFileSync(archivePath);
  } catch (err) {
    const msg = `Impossible de lire l'archive en file : ${err instanceof Error ? err.message : 'Erreur disque'}`;
    updateBuild(build.id, {
      buildStatus: 'failed',
      errorCode: 'storage_error',
      errorOrigin: 'storage',
      errorMessage: msg,
      canRetry: false,
      finishedAt: new Date().toISOString(),
      logs: [
        ...build.logs,
        { ts: new Date().toISOString(), stage: 'worker', level: 'error', message: msg },
      ],
    });
    updateQueueJob(build.id, { status: 'failed', lastError: msg, workerPid: undefined });
    recordServerError('build-worker', msg);
    process.exit(1);
  }

  const nodeVer = process.version;
  const npmVer = await probeVersion('npm', ['-v']);
  updateBuild(build.id, {
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    logs: [
      ...build.logs,
      {
        ts: new Date().toISOString(),
        stage: 'worker',
        level: 'info',
        message: `Worker isolé démarré (PID ${process.pid}, tentative ${job.attempts}/${job.maxAttempts}, Node ${nodeVer}, npm ${npmVer || 'indisponible'}).`,
      },
    ],
  });

  const refreshed = getBuild(build.id)!;
  const result = await runProjectBuild(refreshed, archiveBuffer, {
    allowStaticWithoutPackageJson: job.allowStaticWithoutPackageJson,
  });

  if (result.buildStatus === 'succeeded') {
    updateQueueJob(build.id, {
      status: 'completed',
      workerPid: undefined,
      lastError: undefined,
    });
    try {
      const pruned = pruneOldProjectVersions(build.projectId, 3);
      if (pruned > 0) {
        updateBuild(build.id, {
          logs: [
            ...result.logs,
            {
              ts: new Date().toISOString(),
              stage: 'storage',
              level: 'info',
              message: `${pruned} ancienne(s) version(s) non publiée(s) nettoyée(s).`,
            },
          ],
        });
      }
    } catch {
      // ignore pruning failure
    }
    process.exit(0);
  }

  const canRetry = fs.existsSync(archivePath);
  updateBuild(build.id, {
    canRetry,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
  });
  updateQueueJob(build.id, {
    status: 'failed',
    workerPid: undefined,
    lastError: result.errorMessage || 'Compilation échouée.',
  });
  if (result.errorOrigin === 'storage' || result.errorOrigin === 'worker' || result.errorOrigin === 'server') {
    recordServerError(`build-worker:${build.id}`, result.errorMessage || 'Erreur worker');
  }
  process.exit(1);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : 'Erreur fatale dans le worker de compilation.';
  const buildId = process.argv[2] ?? '';
  if (isValidId(buildId)) {
    const existing = getBuild(buildId);
    if (existing) {
      updateBuild(buildId, {
        buildStatus: 'failed',
        errorCode: 'server_error',
        errorOrigin: 'worker',
        errorMessage: msg,
        finishedAt: new Date().toISOString(),
        logs: [
          ...existing.logs,
          { ts: new Date().toISOString(), stage: 'worker', level: 'error', message: msg },
        ],
      });
    }
    updateQueueJob(buildId, { status: 'failed', lastError: msg, workerPid: undefined });
  }
  recordServerError('build-worker-fatal', msg);
  process.exit(1);
});
