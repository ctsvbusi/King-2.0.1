import crypto from 'node:crypto';
import JSZip from 'jszip';
import {
  checkVercelBlobHealth,
  deleteBlobObjects,
  downloadBlobObjectDetailed,
  uploadBlobObjectDetailed,
  validateBlobCredentials,
  verifyBlobObjectIntegrity,
} from '../server/blobStorage.ts';

async function main(): Promise<void> {
  const diag = validateBlobCredentials();
  console.log('[blob-test] Configuration (valeurs sensibles masquées) :', {
    storeName: diag.storeName,
    authMode: diag.authMode,
    hasRawToken: diag.hasRawToken,
    tokenHadQuotes: diag.tokenHadQuotes,
    tokenFormatValid: diag.tokenFormatValid,
    tokenStoreId: diag.tokenStoreId,
    envStoreId: diag.envStoreId,
    storeIdMatch: diag.storeIdMatch,
    oidcAvailable: diag.oidcAvailable,
    webhookKeyConfigured: diag.webhookKeyConfigured,
    ok: diag.ok,
    code: diag.code ?? null,
    message: diag.message ?? null,
  });

  if (!diag.ok) {
    console.error('[blob-test] ÉCHEC pré-vérification :', diag.message);
    process.exitCode = 1;
    return;
  }

  console.log('[blob-test] 1/5 Test de connexion (list limit=1)...');
  const health = await checkVercelBlobHealth();
  if (!health.ok) {
    console.error('[blob-test] ÉCHEC connexion :', health.code, health.message);
    process.exitCode = 1;
    return;
  }
  console.log('[blob-test] OK connexion au store :', health.storeName);

  const testKey = `diagnostics/probe-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.zip`;
  const zip = new JSZip();
  zip.file('probe.txt', `KING 2.0 blob probe ${new Date().toISOString()}`);
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
  const expectedSha = crypto.createHash('sha256').update(zipBuf).digest('hex');

  try {
    console.log('[blob-test] 2/5 Test d’envoi d’une archive ZIP privée...');
    const up = await uploadBlobObjectDetailed('archives', testKey, zipBuf, 'application/zip');
    if (!up.ok) {
      console.error('[blob-test] ÉCHEC upload :', up.code, up.message);
      process.exitCode = 1;
      return;
    }
    console.log('[blob-test] OK upload :', up.pathname, `(${up.actualSize} octets)`);

    console.log('[blob-test] 3/5 Test de vérification head + signature ZIP...');
    const ver = await verifyBlobObjectIntegrity('archives', testKey, zipBuf.length, true);
    if (!ver.ok) {
      console.error('[blob-test] ÉCHEC intégrité :', ver.code, ver.message);
      process.exitCode = 1;
      return;
    }
    console.log('[blob-test] OK intégrité vérifiée.');

    console.log('[blob-test] 4/5 Test de lecture privée + contrôle SHA-256...');
    const dl = await downloadBlobObjectDetailed('archives', testKey);
    if (!dl.ok) {
      console.error('[blob-test] ÉCHEC lecture :', dl.error.code, dl.error.message);
      process.exitCode = 1;
      return;
    }
    const actualSha = crypto.createHash('sha256').update(dl.buffer).digest('hex');
    if (actualSha !== expectedSha) {
      console.error('[blob-test] ÉCHEC SHA-256 :', { expectedSha, actualSha });
      process.exitCode = 1;
      return;
    }
    console.log('[blob-test] OK lecture privée + SHA-256 identique.');
  } finally {
    console.log('[blob-test] 5/5 Nettoyage de l’archive de test...');
    const cleaned = await deleteBlobObjects('archives', [testKey]);
    console.log('[blob-test] Nettoyage :', cleaned ? 'OK' : 'ÉCHEC');
  }
}

main().catch((err) => {
  console.error('[blob-test] Erreur inattendue :', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
