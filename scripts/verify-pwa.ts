import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

let passed = 0;
let failed = 0;

function check(id: string, label: string, ok: boolean, detail?: string) {
  if (ok) {
    passed++;
    console.log(`PASS [${id}] ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`FAIL [${id}] ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function readPngDimensions(filePath: string): { valid: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buf.length < 24) return { valid: false, width: 0, height: 0 };
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return { valid: false, width: 0, height: 0 };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { valid: true, width, height };
}

const root = process.cwd();
const publicDir = path.join(root, 'public');

// P1: Manifest exists and is valid JSON with required fields
const manifestPath = path.join(publicDir, 'manifest.webmanifest');
let manifest: Record<string, any> | null = null;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch {
  manifest = null;
}
check(
  'P1',
  'manifest.webmanifest valide',
  Boolean(manifest),
  manifest ? `name="${manifest.name}"` : 'Introuvable ou JSON invalide',
);

// P2: Manifest identity, short_name <= 12, display standalone, theme_color
if (manifest) {
  const shortOk = typeof manifest.short_name === 'string' && manifest.short_name.length > 0 && manifest.short_name.length <= 12;
  check(
    'P2',
    'Champs manifest requis (name, short_name <= 12, standalone, start_url, scope, couleurs)',
    Boolean(
      manifest.id === '/' &&
        manifest.name &&
        shortOk &&
        manifest.start_url === '/' &&
        manifest.scope === '/' &&
        manifest.display === 'standalone' &&
        manifest.theme_color === '#080A09' &&
        manifest.background_color === '#080A09' &&
        manifest.lang === 'fr',
    ),
    `short_name="${manifest.short_name}" (${String(manifest.short_name || '').length} car.), display=${manifest.display}`,
  );

  // P3: Separate any 192, any 512, maskable 512 icons
  const icons: Array<{ src: string; sizes: string; type: string; purpose?: string }> = Array.isArray(manifest.icons)
    ? manifest.icons
    : [];
  const has192 = icons.some((i) => i.sizes === '192x192' && i.type === 'image/png' && (i.purpose || 'any') === 'any');
  const has512 = icons.some((i) => i.sizes === '512x512' && i.type === 'image/png' && (i.purpose || 'any') === 'any');
  const hasMaskable = icons.some((i) => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'maskable');
  check('P3', 'Déclarations icônes 192, 512 et maskable 512 séparées', has192 && has512 && hasMaskable);

  // P4: Every icon file referenced exists with valid PNG dimensions
  let allIconsValid = icons.length >= 3;
  const dimsInfo: string[] = [];
  for (const icon of icons) {
    const file = path.join(publicDir, icon.src.replace(/^\//, ''));
    if (!fs.existsSync(file)) {
      allIconsValid = false;
      dimsInfo.push(`${icon.src}=MISSING`);
      continue;
    }
    const dim = readPngDimensions(file);
    const [ew, eh] = icon.sizes.split('x').map(Number);
    if (!dim.valid || dim.width !== ew || dim.height !== eh) {
      allIconsValid = false;
    }
    dimsInfo.push(`${icon.src}=${dim.width}x${dim.height}`);
  }
  check('P4', 'Fichiers PNG du manifest valides et aux dimensions exactes', allIconsValid, dimsInfo.join(', '));
}

// P5: Apple touch icon (180x180) and real PNG/ICO favicons exist (no stale synthetic icon.svg)
const applePath = path.join(publicDir, 'apple-touch-icon.png');
const fav32Path = path.join(publicDir, 'favicon-32x32.png');
const fav16Path = path.join(publicDir, 'favicon-16x16.png');
const favIcoPath = path.join(publicDir, 'favicon.ico');
const appleDim = fs.existsSync(applePath) ? readPngDimensions(applePath) : { valid: false, width: 0, height: 0 };
const fav32Dim = fs.existsSync(fav32Path) ? readPngDimensions(fav32Path) : { valid: false, width: 0, height: 0 };
const fav16Dim = fs.existsSync(fav16Path) ? readPngDimensions(fav16Path) : { valid: false, width: 0, height: 0 };
const favIcoValid = fs.existsSync(favIcoPath) && fs.statSync(favIcoPath).size > 1000;
const noStaleSvg = !fs.existsSync(path.join(publicDir, 'icon.svg'));
check(
  'P5',
  'apple-touch-icon.png (180x180), favicons PNG/ICO officiels et suppression de icon.svg obsolète',
  appleDim.valid &&
    appleDim.width === 180 &&
    appleDim.height === 180 &&
    fav32Dim.valid &&
    fav32Dim.width === 32 &&
    fav32Dim.height === 32 &&
    fav16Dim.valid &&
    fav16Dim.width === 16 &&
    fav16Dim.height === 16 &&
    favIcoValid &&
    noStaleSvg,
  `apple=${appleDim.width}x${appleDim.height}, fav32=${fav32Dim.width}x${fav32Dim.height}, fav16=${fav16Dim.width}x${fav16Dim.height}, ico=${favIcoValid}`,
);

// P6: offline.html exists, matches brand theme, and uses official icon
const offlinePath = path.join(publicDir, 'offline.html');
const offlineHtml = fs.existsSync(offlinePath) ? fs.readFileSync(offlinePath, 'utf8') : '';
check(
  'P6',
  'Page hors ligne public/offline.html présente, cohérente et avec l’icône officielle',
  offlineHtml.includes('#080a09') &&
    offlineHtml.includes('#20d65a') &&
    offlineHtml.includes('Réessayer') &&
    offlineHtml.includes('/pwa-192x192.png'),
);

// P7: sw.js syntax valid via vm.Script compilation check
const swPath = path.join(publicDir, 'sw.js');
const swSource = fs.existsSync(swPath) ? fs.readFileSync(swPath, 'utf8') : '';
let swSyntaxOk = false;
let swSyntaxErr = '';
try {
  new vm.Script(swSource, { filename: 'sw.js' });
  swSyntaxOk = true;
} catch (err) {
  swSyntaxErr = err instanceof Error ? err.message : String(err);
}
check('P7', 'Syntaxe JavaScript de public/sw.js valide', swSyntaxOk, swSyntaxErr || `${swSource.length} octets`);

// P8: sw.js strictly excludes sensitive endpoints, auth headers, opaque responses, non-GET, admin, previews, Supabase
const swExclusionsOk = [
  "CACHE_VERSION = 'ky-static-v2'",
  "request.method !== 'GET'",
  "request.headers.has('authorization')",
  "request.headers.has('cookie')",
  "request.credentials === 'include'",
  "response.type !== 'basic' && response.type !== 'cors'",
  '.supabase.co',
  '/api/',
  '/previews/',
  '/admin',
  "url.searchParams.has('code')",
  "url.searchParams.has('access_token')",
  "cacheControl.includes('no-store')",
  "cacheControl.includes('private')",
].every((needle) => swSource.includes(needle));
check('P8', 'Exclusions de cache de sécurité et blocage des réponses opaques dans sw.js (v2)', swExclusionsOk);

// P9: sw.js never auto-skips waiting (user-controlled update only)
const installBlockMatch = swSource.match(/addEventListener\('install'[\s\S]*?\n\}\);/);
const installCodeOnly = installBlockMatch
  ? installBlockMatch[0].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  : '';
const autoSkipWaiting = installBlockMatch ? /self\.skipWaiting\(\)/.test(installCodeOnly) : true;
const listensMessageSkip = swSource.includes("event.data.type === 'SKIP_WAITING'") && swSource.includes('self.skipWaiting()');
check('P9', 'Mise à jour contrôlée (pas de skipWaiting automatique dans install)', !autoSkipWaiting && listensMessageSkip);

// P10: index.html links manifest, apple-touch-icon PNG, real favicons, and theme-color
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
check(
  'P10',
  'index.html inclut manifest, meta iOS, theme-color, apple-touch-icon et favicons officiels',
  indexHtml.includes('rel="manifest" href="/manifest.webmanifest"') &&
    indexHtml.includes('apple-mobile-web-app-capable') &&
    indexHtml.includes('apple-mobile-web-app-title" content="KING YVAN"') &&
    indexHtml.includes('href="/apple-touch-icon.png"') &&
    indexHtml.includes('href="/favicon.ico"') &&
    indexHtml.includes('href="/favicon-32x32.png"') &&
    !indexHtml.includes('/icon.svg') &&
    indexHtml.includes('name="theme-color" content="#080A09"'),
);

// P11: server.ts configures manifest MIME & sw.js no-cache, CSP allows worker-src/manifest-src 'self'
const serverTs = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
const secMw = fs.readFileSync(path.join(root, 'server/securityMiddleware.ts'), 'utf8');
check(
  'P11',
  'server.ts + CSP configurés pour manifest.webmanifest et sw.js no-cache',
  serverTs.includes('application/manifest+json') &&
    serverTs.includes("app.get('/sw.js'") &&
    serverTs.includes('no-cache, no-store, must-revalidate') &&
    secMw.includes("worker-src 'self'") &&
    secMw.includes("manifest-src 'self'"),
);

// P12: UI hook and components preserve no-admin-section constraint & safe update reload guard
const hookSrc = fs.readFileSync(path.join(root, 'src/hooks/usePWAInstall.ts'), 'utf8');
const promptSrc = fs.readFileSync(path.join(root, 'src/components/PWAInstallPrompt.tsx'), 'utf8');
const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
const profileSrc = fs.readFileSync(path.join(root, 'src/components/client/ProfileView.tsx'), 'utf8');
check(
  'P12',
  'Garde anti-rechargement initial, anti-boucle, icône officielle dans UI PWA et Profil client',
  hookSrc.includes('hadController') &&
    hookSrc.includes('userTriggeredUpdateRef.current') &&
    hookSrc.includes('reloadingRef.current') &&
    hookSrc.includes('beforeinstallprompt') &&
    hookSrc.includes('SKIP_WAITING') &&
    promptSrc.includes('/pwa-192x192.png') &&
    appSrc.includes('usePWAInstall()') &&
    appSrc.includes('<PWAInstallBanner') &&
    appSrc.includes('<PWAUpdateBanner') &&
    profileSrc.includes('<PWAInstallProfileItem'),
);

console.log(`\nPWA verification summary: ${passed} PASS, ${failed} FAIL`);
if (failed > 0) process.exit(1);
