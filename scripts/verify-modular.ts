import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { EMPTY_DATABASE } from '../src/data/emptyDatabase';
import {
  EmptyState,
  ErrorState,
  ForbiddenState,
  LoadingState,
  MaintenanceState,
  ModuleErrorBoundary,
  NotFoundState,
  OfflineState,
} from '../src/components/states';

interface TestResult {
  name: string;
  status: 'PASS' | 'FAIL';
  detail?: string;
}

const results: TestResult[] = [];

function runTest(name: string, fn: () => void): void {
  try {
    fn();
    results.push({ name, status: 'PASS' });
  } catch (err) {
    results.push({
      name,
      status: 'FAIL',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

const root = process.cwd();

runTest('M01: Deleted fake mock files and legacy server/data do not exist', () => {
  const forbiddenPaths = [
    'src/data/adminMockData.ts',
    'src/data/advertisingMockData.ts',
    'src/data/companyMockData.ts',
    'src/data/companyZonesData.ts',
    'src/data/deliveryCompaniesData.ts',
    'src/data/mockData.ts',
    'src/data/seedData.ts',
    'server/data',
  ];
  for (const rel of forbiddenPaths) {
    assert.equal(fs.existsSync(path.join(root, rel)), false, `Still exists: ${rel}`);
  }
});

runTest('M02: Deleted empty leftover architecture folders do not exist', () => {
  const removedDirs = [
    'src/components/driver-app',
    'src/components/seller-app',
    'src/components/company-app',
    'src/components/admin-app',
    'djassa-work',
    'server/repositories',
    'server/migrations',
    'server/backups',
    'server/backups_offsite_copy',
    'server/restore_sandbox',
  ];
  for (const rel of removedDirs) {
    assert.equal(fs.existsSync(path.join(root, rel)), false, `Still exists: ${rel}`);
  }
});

runTest('M03: EMPTY_DATABASE contains zero fake entities and disables public registration', () => {
  assert.equal(EMPTY_DATABASE.users.length, 0);
  assert.equal(EMPTY_DATABASE.projects.length, 0);
  assert.equal(EMPTY_DATABASE.likes.length, 0);
  assert.equal(EMPTY_DATABASE.requests.length, 0);
  assert.equal(EMPTY_DATABASE.conversations.length, 0);
  assert.equal(EMPTY_DATABASE.messages.length, 0);
  assert.equal(EMPTY_DATABASE.notifications.length, 0);
  assert.equal(EMPTY_DATABASE.activities.length, 0);
  assert.equal(EMPTY_DATABASE.settings.platformName, 'DJASSA');
  assert.equal(EMPTY_DATABASE.settings.allowPublicRegistration, false);
});

runTest('M04: EmptyState renders clean French empty message without fake numbers', () => {
  const html = renderToStaticMarkup(
    React.createElement(EmptyState, {
      title: 'Aucun projet publié',
      description: 'Les projets réels apparaîtront ici dès leur publication.',
      actionLabel: 'Actualiser',
      onAction: () => undefined,
    }),
  );
  assert.match(html, /Aucun projet publié/);
  assert.match(html, /Actualiser/);
  assert.match(html, /role="status"/);
});

runTest('M05: ErrorState hides technical reference for regular users and shows it for admins', () => {
  const userHtml = renderToStaticMarkup(
    React.createElement(ErrorState, {
      title: 'Erreur module',
      description: 'Indisponible temporairement.',
      errorId: 'ERR-SECRET1',
      showTechnicalId: false,
      onRetry: () => undefined,
    }),
  );
  assert.equal(userHtml.includes('ERR-SECRET1'), false, 'User HTML leaked technical error ID');
  assert.match(userHtml, /Réessayer/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(ErrorState, {
      title: 'Erreur module',
      description: 'Indisponible temporairement.',
      errorId: 'ERR-ADMIN01',
      showTechnicalId: true,
    }),
  );
  assert.equal(adminHtml.includes('ERR-ADMIN01'), true, 'Admin HTML missing technical error ID');
});

runTest('M06: MaintenanceState supports global, per-module, and ETA rendering', () => {
  const globalHtml = renderToStaticMarkup(
    React.createElement(MaintenanceState, {
      fullScreen: true,
      message: 'Mise à jour de sécurité en cours.',
      etaText: '18 h 00 GMT',
    }),
  );
  assert.match(globalHtml, /Maintenance en cours/);
  assert.match(globalHtml, /Mise à jour de sécurité en cours/);
  assert.match(globalHtml, /18 h 00 GMT/);

  const moduleHtml = renderToStaticMarkup(
    React.createElement(MaintenanceState, {
      moduleLabel: 'Discussions',
      message: 'Module en révision.',
    }),
  );
  assert.match(moduleHtml, /Discussions/);
  assert.match(moduleHtml, /Module en révision/);
});

runTest('M07: OfflineState renders both banner and full-page variants', () => {
  const bannerHtml = renderToStaticMarkup(
    React.createElement(OfflineState, { variant: 'banner', onRetry: () => undefined }),
  );
  assert.match(bannerHtml, /hors connexion/);
  assert.match(bannerHtml, /brouillons locaux/);

  const pageHtml = renderToStaticMarkup(
    React.createElement(OfflineState, { variant: 'page', checking: true, onRetry: () => undefined }),
  );
  assert.match(pageHtml, /Connexion Internet interrompue/);
  assert.match(pageHtml, /Vérification/);
});

runTest('M08: NotFoundState (404) and ForbiddenState (403) render clear actions', () => {
  const html404 = renderToStaticMarkup(
    React.createElement(NotFoundState, { path: '/inexistant', onGoHome: () => undefined }),
  );
  assert.match(html404, /Erreur 404/);
  assert.match(html404, /Page introuvable/);
  assert.match(html404, /\/inexistant/);

  const html403 = renderToStaticMarkup(
    React.createElement(ForbiddenState, {
      onGoHome: () => undefined,
      onLogin: () => undefined,
    }),
  );
  assert.match(html403, /Erreur 403/);
  assert.match(html403, /Accès refusé/);
  assert.match(html403, /Se connecter/);
});

runTest('M09: LoadingState renders inline, section, and cards variants', () => {
  const inlineHtml = renderToStaticMarkup(
    React.createElement(LoadingState, { variant: 'inline', label: 'Synchronisation' }),
  );
  assert.match(inlineHtml, /Synchronisation/);

  const sectionHtml = renderToStaticMarkup(
    React.createElement(LoadingState, { variant: 'section', label: 'Chargement du module' }),
  );
  assert.match(sectionHtml, /Chargement du module/);

  const cardsHtml = renderToStaticMarkup(
    React.createElement(LoadingState, { variant: 'cards', count: 3 }),
  );
  assert.match(cardsHtml, /animate-pulse/);
});

runTest('M10: ModuleErrorBoundary isolates errors and hides stack traces', () => {
  const derived = ModuleErrorBoundary.getDerivedStateFromError();
  assert.equal(derived.hasError, true);
  assert.match(derived.errorId ?? '', /^ERR-[A-Z0-9]+$/);

  const userBoundary = new ModuleErrorBoundary({
    moduleName: 'Explorer',
    showTechnicalId: false,
    children: React.createElement('div', null, 'OK'),
  });
  userBoundary.state = derived;
  const userFallbackHtml = renderToStaticMarkup(userBoundary.render() as React.ReactElement);
  assert.match(userFallbackHtml, /Explorer/);
  assert.equal(userFallbackHtml.includes(derived.errorId ?? 'IMPOSSIBLE'), false);
  assert.equal(userFallbackHtml.includes('Error:'), false);

  const adminBoundary = new ModuleErrorBoundary({
    moduleName: 'Administration',
    showTechnicalId: true,
    children: React.createElement('div', null, 'OK'),
  });
  adminBoundary.state = derived;
  const adminFallbackHtml = renderToStaticMarkup(adminBoundary.render() as React.ReactElement);
  assert.equal(adminFallbackHtml.includes(derived.errorId ?? 'IMPOSSIBLE'), true);
});

runTest('M11: App.tsx wraps independent sections with keyed ModuleErrorBoundary', () => {
  const appSource = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const boundaryCount = (appSource.match(/<ModuleErrorBoundary\b/g) ?? []).length;
  assert.ok(boundaryCount >= 8, `Expected >= 8 ModuleErrorBoundary wrappers, got ${boundaryCount}`);
  assert.match(appSource, /key=\{`admin_\$\{adminTab\}`\}/);
  assert.match(appSource, /key=\{`client_\$\{clientTab\}`\}/);
  assert.match(appSource, /<NotFoundState\b/);
  assert.match(appSource, /<ForbiddenState\b/);
  assert.match(appSource, /<OfflineState\b/);
  assert.match(appSource, /<MaintenanceState\b/);
});

let passed = 0;
let failed = 0;
for (const r of results) {
  if (r.status === 'PASS') {
    passed += 1;
    console.log(`PASS  ${r.name}`);
  } else {
    failed += 1;
    console.log(`FAIL  ${r.name} — ${r.detail}`);
  }
}
console.log(`\nSummary: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) {
  process.exitCode = 1;
}
