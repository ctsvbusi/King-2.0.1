import JSZip from 'jszip';
import type { PreviewKind } from '../types';

export interface StoredPreview {
  id: string;
  fileName: string;
  mimeType: string;
  kind: PreviewKind;
  content: string;
  sourceCode?: string;
  updatedAt: number;
}

const DB_NAME = 'king_yvan_previews_v1';
const STORE_NAME = 'previews';
const DB_VERSION = 1;
const LS_FALLBACK_PREFIX = 'king_yvan_preview_fb_';
const LS_MAX_CHARS = 1_800_000;

const memoryCache = new Map<string, StoredPreview>();

function openPreviewDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function saveFallbackLocalStorage(preview: StoredPreview): boolean {
  try {
    const serialized = JSON.stringify(preview);
    if (serialized.length > LS_MAX_CHARS) return false;
    localStorage.setItem(`${LS_FALLBACK_PREFIX}${preview.id}`, serialized);
    return true;
  } catch {
    return false;
  }
}

function loadFallbackLocalStorage(fileId: string): StoredPreview | null {
  try {
    const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${fileId}`);
    if (!raw) return null;
    return JSON.parse(raw) as StoredPreview;
  } catch {
    return null;
  }
}

function deleteFallbackLocalStorage(fileId: string): void {
  try {
    localStorage.removeItem(`${LS_FALLBACK_PREFIX}${fileId}`);
  } catch {
    // ignore
  }
}

export async function savePreview(preview: StoredPreview): Promise<boolean> {
  memoryCache.set(preview.id, preview);
  const db = await openPreviewDb();
  let idbOk = false;
  if (db) {
    idbOk = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(preview);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        db.close();
        resolve(false);
      }
    });
  }
  if (!idbOk) {
    return saveFallbackLocalStorage(preview);
  }
  return true;
}

export async function getPreview(fileId: string): Promise<StoredPreview | null> {
  if (memoryCache.has(fileId)) {
    return memoryCache.get(fileId) ?? null;
  }
  const db = await openPreviewDb();
  if (db) {
    const idbResult = await new Promise<StoredPreview | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(fileId);
        req.onsuccess = () => {
          const result = (req.result as StoredPreview | undefined) ?? null;
          db.close();
          resolve(result);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
    if (idbResult) {
      memoryCache.set(fileId, idbResult);
      return idbResult;
    }
  }
  const fb = loadFallbackLocalStorage(fileId);
  if (fb) memoryCache.set(fileId, fb);
  return fb;
}

export async function deletePreview(fileId: string): Promise<void> {
  memoryCache.delete(fileId);
  deleteFallbackLocalStorage(fileId);
  const db = await openPreviewDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(fileId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

// Comprehensive sandbox compatibility & error-reporting shim injected into srcDoc iframes.
// Keeps sandbox strictly isolated (no allow-same-origin) while preventing common opaque-origin crashes
// (localStorage, sessionStorage, history.pushState/replaceState, document.cookie, serviceWorker).
const SANDBOX_SHIM = `<script>(function(){
function reportErr(msg,line){try{var m=String(msg||'Erreur JavaScript');if(/ResizeObserver loop|Script error\.?$/i.test(m))return;window.parent&&window.parent.postMessage({type:'ky-preview-error',message:m,line:line||undefined},'*');}catch(_){}}
window.addEventListener('error',function(e){if(e&&e.message){reportErr(e.message,e.lineno);}});
window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;reportErr(r&&r.message?r.message:String(r||'Promesse rejetée'));});
window.addEventListener('webglcontextlost',function(){reportErr('Contexte WebGL perdu ou indisponible pour le rendu 3D.');},true);
function makeMem(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};},key:function(i){return Object.keys(s)[i]||null;},get length(){return Object.keys(s).length;}};}
try{window.localStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'localStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{window.sessionStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'sessionStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{var _ck='';document.cookie; }catch(_){var _cks='';try{Object.defineProperty(document,'cookie',{get:function(){return _cks;},set:function(v){_cks=String(v||'');},configurable:true});}catch(__){}}
try{var _origPush=history.pushState.bind(history);var _origReplace=history.replaceState.bind(history);
history.pushState=function(s,t,u){try{_origPush(s,t,u);}catch(_){try{_origPush(s,t);}catch(__){}}};
history.replaceState=function(s,t,u){try{_origReplace(s,t,u);}catch(_){try{_origReplace(s,t);}catch(__){}}};
}catch(_){}
try{if(!window.process){window.process={env:{NODE_ENV:'production'}};}}catch(_){}
try{if(!navigator.serviceWorker){Object.defineProperty(navigator,'serviceWorker',{value:{register:function(){return Promise.resolve({scope:'/',unregister:function(){return Promise.resolve(true);},addEventListener:function(){}});},ready:Promise.resolve({}),addEventListener:function(){},getRegistrations:function(){return Promise.resolve([]);}},configurable:true});}}catch(_){}
})();</script>`;

function toUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toJsDataUrl(jsCode: string): string {
  return `data:text/javascript;base64,${toUtf8Base64(jsCode)}`;
}

export function isRenderableHtml(code: string): boolean {
  const sample = code.trim().slice(0, 2000).toLowerCase();
  if (!sample) return false;
  return (
    sample.includes('<!doctype html') ||
    /<html[\s>]/i.test(sample) ||
    (/<body[\s>]/i.test(sample) && /<\/body>/i.test(code)) ||
    (/<head[\s>]/i.test(sample) && /<\/head>/i.test(code)) ||
    (/<div[\s>]/i.test(sample) &&
      /<\/div>/i.test(code) &&
      !/\b(export\s+default|import\s+.*from\s+['"]react['"]|className=)/i.test(code))
  );
}

export function isLikelyTruncatedHtml(code: string): boolean {
  const trimmed = code.trim();
  if (trimmed.length < 11500) return false;
  const startsAsDoc = /^<!doctype html/i.test(trimmed) || /<html[\s>]/i.test(trimmed.slice(0, 500));
  return startsAsDoc && !/<\/html>/i.test(trimmed);
}

export function isRenderableSvg(code: string): boolean {
  const sample = code.trim().slice(0, 1000);
  return /^(\s*<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(sample) && /<\/svg>/i.test(code);
}

export function prepareHtmlSrcDoc(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  const hasHtmlTag = /<html[\s>]/i.test(trimmed);
  const fullDoc = hasHtmlTag
    ? trimmed
    : `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${trimmed}</body></html>`;

  if (/<head[^>]*>/i.test(fullDoc)) {
    return fullDoc.replace(/<head[^>]*>/i, (match) => `${match}${SANDBOX_SHIM}`);
  }
  if (/<html[^>]*>/i.test(fullDoc)) {
    return fullDoc.replace(/<html[^>]*>/i, (match) => `${match}<head>${SANDBOX_SHIM}</head>`);
  }
  return `${SANDBOX_SHIM}${fullDoc}`;
}

export function wrapSvgPreviewHtml(svgContent: string): string {
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #0d120f; display: flex; align-items: center; justify-content: center; overflow: auto; }
  svg { max-width: 96%; max-height: 96%; width: auto; height: auto; }
</style>
</head>
<body>${svgContent}</body>
</html>`;
}

export function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = match?.[1]?.trim();
  return title && title.length > 0 ? title.slice(0, 100) : null;
}

function getMimeTypeForPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    cjs: 'text/javascript',
    json: 'application/json',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    ico: 'image/x-icon',
    avif: 'image/avif',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    wasm: 'application/wasm',
    glb: 'model/gltf-binary',
    gltf: 'model/gltf+json',
    hdr: 'application/octet-stream',
    exr: 'image/x-exr',
    bin: 'application/octet-stream',
    obj: 'text/plain',
    mtl: 'text/plain',
    fbx: 'application/octet-stream',
    stl: 'model/stl',
    dae: 'model/vnd.collada+xml',
    ply: 'application/octet-stream',
    usdz: 'model/vnd.usdz+zip',
    ktx2: 'image/ktx2',
    dds: 'image/vnd.ms-dds',
    env: 'application/octet-stream',
    drc: 'application/octet-stream',
    basis: 'application/octet-stream',
    glsl: 'text/plain',
    vert: 'text/plain',
    frag: 'text/plain',
    wgsl: 'text/plain',
    vs: 'text/plain',
    fs: 'text/plain',
  };
  return map[ext] ?? 'application/octet-stream';
}

function normalizeZipPath(baseDir: string, relativeRef: string): string | null {
  const cleanRef = relativeRef.split('?')[0].split('#')[0].trim();
  if (!cleanRef || /^(https?:|data:|blob:|mailto:|tel:|javascript:|\/\/)/i.test(cleanRef)) {
    return null;
  }
  const combined = cleanRef.startsWith('/') ? cleanRef.slice(1) : `${baseDir}${cleanRef}`;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function stripSecurityAttrs(attrs: string): string {
  return attrs
    .replace(/\bintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isRelativeModuleSpec(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/');
}

function isBareNpmPackage(spec: string): boolean {
  return (
    Boolean(spec) &&
    !isRelativeModuleSpec(spec) &&
    !/^(https?:|data:|blob:|node:)/i.test(spec)
  );
}

function getPackageBaseName(spec: string): string {
  if (spec.startsWith('@')) {
    const parts = spec.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec;
  }
  return spec.split('/')[0];
}

function cleanVersionRange(range?: string): string | null {
  if (!range) return null;
  const cleaned = range.trim().replace(/^[\^~>=<*\s]+/, '');
  return /^\d+\.\d+/.test(cleaned) ? cleaned : null;
}

function detectReactVersion(depsMap: Record<string, string> = {}): string {
  const raw = depsMap.react ?? depsMap['react-dom'];
  const cleaned = cleanVersionRange(raw);
  if (cleaned && cleaned.startsWith('18.')) return '18.3.1';
  if (cleaned && cleaned.startsWith('17.')) return '17.0.2';
  // @react-three/fiber v8 requires React 18 (crashes with React 19 internals)
  const r3fVer = cleanVersionRange(depsMap['@react-three/fiber']);
  if (r3fVer && r3fVer.startsWith('8.')) return '18.3.1';
  return '19.0.0';
}

function isThreeEcosystemPackage(baseName: string): boolean {
  return (
    baseName.startsWith('@react-three/') ||
    baseName.startsWith('@pmndrs/') ||
    baseName.startsWith('three-') ||
    baseName === 'postprocessing' ||
    baseName === 'leva' ||
    baseName === 'troika-three-text' ||
    baseName === 'three-mesh-bvh' ||
    baseName === 'three-stdlib'
  );
}

function buildImportMapForPackages(
  packages: Set<string>,
  depsMap: Record<string, string> = {},
): string {
  const reactVer = detectReactVersion(depsMap);
  const imports: Record<string, string> = {
    react: `https://esm.sh/react@${reactVer}`,
    'react-dom': `https://esm.sh/react-dom@${reactVer}`,
    'react-dom/client': `https://esm.sh/react-dom@${reactVer}/client`,
    'react/jsx-runtime': `https://esm.sh/react@${reactVer}/jsx-runtime`,
    'react/jsx-dev-runtime': `https://esm.sh/react@${reactVer}/jsx-dev-runtime`,
  };

  let usesThree = Boolean(depsMap.three || depsMap['@react-three/fiber'] || depsMap['@react-three/drei']);
  for (const spec of packages) {
    const baseName = getPackageBaseName(spec);
    if (baseName === 'three' || isThreeEcosystemPackage(baseName)) {
      usesThree = true;
      break;
    }
  }

  // Always pin a single Three.js singleton + addon subpath prefixes so lights, shadows, and R3F never split across 2 Three copies
  if (usesThree) {
    const threeVer = cleanVersionRange(depsMap.three) ?? '0.170.0';
    imports.three = `https://esm.sh/three@${threeVer}`;
    imports['three/'] = `https://esm.sh/three@${threeVer}/`;
    imports['three/addons/'] = `https://esm.sh/three@${threeVer}/examples/jsm/`;
  }

  for (const spec of packages) {
    if (imports[spec]) continue;
    if (spec === 'react' || spec === 'react-dom' || spec.startsWith('react/') || spec.startsWith('react-dom/')) {
      continue;
    }
    if (spec === 'three' || spec.startsWith('three/')) {
      continue;
    }
    const baseName = getPackageBaseName(spec);
    const ver = cleanVersionRange(depsMap[baseName]);
    const suffix = spec.slice(baseName.length);
    const versionPart = ver ? `@${ver}` : '';
    const externalParam =
      usesThree && isThreeEcosystemPackage(baseName)
        ? '?external=react,react-dom,three'
        : '?external=react,react-dom';
    imports[spec] = `https://esm.sh/${baseName}${versionPart}${suffix}${externalParam}`;
  }

  return `<script type="importmap">${JSON.stringify({ imports })}</script>`;
}

function extractModuleSpecifiers(code: string): string[] {
  const specs = new Set<string>();
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s+from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const regex of patterns) {
    for (const m of code.matchAll(regex)) {
      if (m[1]) specs.add(m[1]);
    }
  }
  return Array.from(specs);
}

function findZipEntry(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const exact = zip.file(targetPath);
  if (exact && !exact.dir) return exact;
  const lower = targetPath.toLowerCase();
  const keys = Object.keys(zip.files);
  const found = keys.find((k) => !zip.files[k].dir && k.toLowerCase() === lower);
  return found ? zip.files[found] : null;
}

interface PathAliasRule {
  prefix: string;
  target: string;
}

function parseJsonLoose(raw: string): unknown {
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(stripped);
}

function resolveAliasSpec(spec: string, aliases: PathAliasRule[]): string[] {
  const resolved: string[] = [];
  for (const rule of aliases) {
    if (spec.startsWith(rule.prefix)) {
      const rest = spec.slice(rule.prefix.length);
      resolved.push(`${rule.target}${rest}`);
    }
  }
  return resolved;
}

function findZipModule(
  zip: JSZip,
  projectRoot: string,
  baseDir: string,
  spec: string,
  aliases: PathAliasRule[] = [],
): { path: string; obj: JSZip.JSZipObject } | null {
  const candidates: string[] = [];
  const pushWithExts = (clean: string) => {
    if (!clean) return;
    candidates.push(clean);
    if (!/\.[a-z0-9]+$/i.test(clean)) {
      for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '.css']) {
        candidates.push(`${clean}${ext}`);
      }
      for (const ext of ['.tsx', '.ts', '.jsx', '.js']) {
        candidates.push(`${clean}/index${ext}`);
      }
    }
  };
  const tryBase = (root: string, ref: string) => {
    const clean = normalizeZipPath(root, ref);
    if (clean) pushWithExts(clean);
  };

  const aliasTargets = resolveAliasSpec(spec, aliases);
  for (const target of aliasTargets) {
    tryBase(projectRoot, target);
    tryBase('', target);
  }

  if (spec.startsWith('/')) {
    tryBase(projectRoot, spec);
    tryBase(`${projectRoot}public/`, spec);
    tryBase('', spec);
  } else {
    tryBase(baseDir, spec);
    if (projectRoot && baseDir !== projectRoot) tryBase(projectRoot, spec);
    tryBase(`${projectRoot}public/`, spec);
  }

  for (const cand of candidates) {
    const obj = findZipEntry(zip, cand);
    if (obj) return { path: obj.name, obj };
  }
  return null;
}

function stripCssImportStatements(code: string): { cleaned: string; cssSpecs: string[] } {
  const cssSpecs: string[] = [];
  const cleaned = code.replace(
    /^\s*import\s+['"]([^'"]+\.css(?:\?[^'"]*)?)['"]\s*;?\s*$/gm,
    (_m, spec: string) => {
      cssSpecs.push(spec.split('?')[0]);
      return '';
    },
  );
  return { cleaned, cssSpecs };
}

function rewriteJsSpecifiers(
  code: string,
  replacements: Map<string, string>,
): string {
  const replaceSpec = (spec: string) => replacements.get(spec) ?? spec;
  let out = code;
  out = out.replace(
    /(\b(?:import|export)\s+(?:\{[^}]*\}|\*\s+as\s+[\w$]+|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?)\s+from\s*)(['"])([^'"]+)\2/g,
    (full, prefix: string, quote: string, spec: string) => {
      const next = replaceSpec(spec);
      return next === spec ? full : `${prefix}${quote}${next}${quote}`;
    },
  );
  out = out.replace(
    /(\bimport\s*)(['"])([^'"]+)\2/g,
    (full, prefix: string, quote: string, spec: string) => {
      const next = replaceSpec(spec);
      return next === spec ? full : `${prefix}${quote}${next}${quote}`;
    },
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])([^'"]+)\2(\s*\))/g,
    (full, prefix: string, quote: string, spec: string, suffix: string) => {
      const next = replaceSpec(spec);
      return next === spec ? full : `${prefix}${quote}${next}${quote}${suffix}`;
    },
  );
  return out;
}

function hasSourceExtension(path: string): boolean {
  return /\.(tsx|ts|jsx)$/i.test(path.split('?')[0]);
}

function detectNeedsTailwind(cssText: string, codeText: string): boolean {
  if (/@import\s+["']tailwindcss["']/i.test(cssText) || /@tailwind\s+(base|components|utilities)/i.test(cssText)) {
    return true;
  }
  return /\bclassName\s*=\s*["'][^"']*\b(flex|grid|bg-|text-|px-|py-|p-\d|rounded-|space-y-|gap-)/.test(
    codeText,
  );
}

function cleanTailwindDirectives(cssText: string): string {
  return cssText
    .replace(/@import\s+["']tailwindcss["']\s*;?/gi, '')
    .replace(/@tailwind\s+(?:base|components|utilities)\s*;?/gi, '')
    .replace(/@plugin\s+["'][^"']+["']\s*;?/gi, '');
}

async function transpileWithBabel(code: string, filename: string): Promise<string> {
  const Babel = await import('@babel/standalone');
  const isTs = /\.tsx?$/i.test(filename);
  const isJsx = /\.(tsx|jsx)$/i.test(filename);
  const hasJsxSyntax =
    isJsx ||
    /<[A-Z][A-Za-z0-9]*[\s/>]/.test(code) ||
    /<\/[a-z][a-z0-9-]*>/.test(code) ||
    /<[a-z][a-z0-9-]*[^>]*\/>/.test(code);
  const effectiveFilename =
    isTs && hasJsxSyntax && !/\.tsx$/i.test(filename) ? `${filename}.tsx` : filename;
  const presets: Array<string | [string, Record<string, unknown>]> = [];
  if (isTs) {
    presets.push('typescript');
  }
  if (hasJsxSyntax) {
    presets.push(['react', { runtime: 'automatic' }]);
  }
  const result = Babel.transform(code, {
    filename: effectiveFilename,
    presets,
    sourceType: 'module',
    comments: false,
  });
  return result.code ?? code;
}

function findBestDefaultExportName(code: string): string | null {
  const fnMatch = code.match(/\bexport\s+default\s+function\s+([A-Z][A-Za-z0-9_]*)/);
  if (fnMatch) return fnMatch[1];
  const classMatch = code.match(/\bexport\s+default\s+class\s+([A-Z][A-Za-z0-9_]*)/);
  if (classMatch) return classMatch[1];
  const namedFn = code.match(/\bexport\s+function\s+([A-Z][A-Za-z0-9_]*)\s*\(/);
  if (namedFn) return namedFn[1];
  const namedConst = code.match(/\bexport\s+const\s+([A-Z][A-Za-z0-9_]*)\s*=/);
  if (namedConst) return namedConst[1];
  const anyFn = code.match(/\bfunction\s+([A-Z][A-Za-z0-9_]*)\s*\(/);
  if (anyFn) return anyFn[1];
  return null;
}

export async function buildSingleFilePreviewHtml(
  rawCode: string,
  fileName: string,
): Promise<{ html: string; modeLabel: string } | null> {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const hasExportOrImport = /^\s*(import|export)\s/m.test(rawCode);
  const looksLikeReact =
    ext === 'tsx' ||
    ext === 'jsx' ||
    /from\s+['"]react['"]/.test(rawCode) ||
    /React\.createElement|className=/.test(rawCode);

  if (ext === 'css') {
    return null;
  }

  // Plain classic browser JS (not React/ES module)
  if ((ext === 'js' || ext === 'mjs') && !looksLikeReact && !hasExportOrImport) {
    const safeJs = rawCode.replace(/<\/script/gi, '<\\/script');
    return {
      modeLabel: 'JavaScript exécuté',
      html: `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;min-height:100vh;font-family:system-ui,-apple-system,sans-serif;background:#080a09;color:#f3f5f4;}</style>
</head>
<body>
<div id="root"></div>
<div id="app"></div>
<script>${safeJs}</script>
</body>
</html>`,
    };
  }

  // React / TSX / JSX / TS / ES Module file
  const { cleaned } = stripCssImportStatements(rawCode);
  const transpiled = await transpileWithBabel(cleaned, fileName);

  const specs = extractModuleSpecifiers(transpiled);
  const npmPackages = new Set<string>();
  for (const spec of specs) {
    if (isBareNpmPackage(spec)) npmPackages.add(spec);
  }
  npmPackages.add('react');
  npmPackages.add('react-dom/client');
  npmPackages.add('react/jsx-runtime');

  const importMapTag = buildImportMapForPackages(npmPackages);
  const needsTailwind = detectNeedsTailwind('', rawCode);
  const tailwindTag = needsTailwind ? `<script src="https://cdn.tailwindcss.com"></script>` : '';

  const hasDefaultExport = /\bexport\s+default\b/.test(rawCode);
  const fallbackName = findBestDefaultExportName(rawCode);
  const selfMounts = /\bcreateRoot\s*\(|\bReactDOM\.render\s*\(/.test(rawCode);

  const looksLike3DModule =
    /(?:\bWebGLRenderer\b|\bnew\s+THREE\.|@react-three\/|\bfrom\s+['"]three(?:\/[^'"]*)?['"]|\bgetContext\s*\(\s*['"]webgl)/i.test(
      rawCode,
    );

  const moduleDataUrl = toJsDataUrl(transpiled);
  let bootstrapCode: string;

  if (selfMounts || (!looksLikeReact && (looksLike3DModule || hasExportOrImport))) {
    bootstrapCode = `import ${JSON.stringify(moduleDataUrl)};`;
  } else if (hasDefaultExport) {
    bootstrapCode = `import React from 'react';
import { createRoot } from 'react-dom/client';
import Component from ${JSON.stringify(moduleDataUrl)};
const rootEl = document.getElementById('root');
if (rootEl && Component) {
  createRoot(rootEl).render(React.createElement(Component));
}`;
  } else if (fallbackName) {
    bootstrapCode = `import React from 'react';
import { createRoot } from 'react-dom/client';
import * as Mod from ${JSON.stringify(moduleDataUrl)};
const Component = Mod[${JSON.stringify(fallbackName)}] || Mod.default;
const rootEl = document.getElementById('root');
if (rootEl && Component) {
  createRoot(rootEl).render(React.createElement(Component));
}`;
  } else {
    return null;
  }

  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${tailwindTag}
${importMapTag}
<style>html,body,#root{margin:0;padding:0;width:100%;min-height:100vh;height:100%;font-family:system-ui,-apple-system,sans-serif;background:#080a09;color:#f3f5f4;}canvas{display:block;}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${bootstrapCode.replace(/<\/script/gi, '<\\/script')}</script>
</body>
</html>`;

  return {
    modeLabel: looksLikeReact
      ? looksLike3DModule
        ? 'Scène 3D React compilée'
        : 'Composant React compilé'
      : looksLike3DModule
        ? 'Scène 3D exécutée'
        : 'Module exécuté',
    html,
  };
}

export interface ZipPreviewResult {
  html: string;
  entryName: string;
  fileCount: number;
  transpiledSource: boolean;
  synthesizedEntry: boolean;
  inlinedStylesCount: number;
  inlinedScriptsCount: number;
  inlinedAssetsCount: number;
  npmPackagesCount: number;
  detectedTitle: string | null;
  detectedDescription: string | null;
  detectedTechStack: string[];
  warnings: string[];
}

function detectTechStackFromDeps(depsMap: Record<string, string>, entries: string[]): string[] {
  const stack = new Set<string>();
  const hasPkg = (name: string) => Boolean(depsMap[name]);
  if (hasPkg('react') || entries.some((e) => /\.(tsx|jsx)$/i.test(e))) stack.add('React');
  if (hasPkg('typescript') || entries.some((e) => /\.tsx?$/i.test(e))) stack.add('TypeScript');
  if (hasPkg('tailwindcss') || hasPkg('@tailwindcss/vite')) stack.add('Tailwind CSS');
  if (hasPkg('vite')) stack.add('Vite');
  if (hasPkg('next')) stack.add('Next.js');
  if (hasPkg('vue')) stack.add('Vue');
  if (hasPkg('three') || hasPkg('@react-three/fiber')) stack.add('Three.js');
  if (hasPkg('framer-motion')) stack.add('Framer Motion');
  if (hasPkg('recharts') || hasPkg('chart.js')) stack.add('Charts');
  if (hasPkg('lucide-react')) stack.add('Lucide Icons');
  if (hasPkg('firebase')) stack.add('Firebase');
  if (stack.size === 0) {
    if (entries.some((e) => /\.html?$/i.test(e))) stack.add('HTML5');
    if (entries.some((e) => /\.css$/i.test(e))) stack.add('CSS3');
    if (entries.some((e) => /\.m?js$/i.test(e))) stack.add('JavaScript');
  }
  return Array.from(stack).slice(0, 6);
}

function replaceImportMetaEnv(code: string): string {
  return code.replace(
    /\bimport\.meta\.env\b/g,
    '({MODE:"production",DEV:false,PROD:true,SSR:false,BASE_URL:"/"})',
  );
}

export async function buildZipPreviewHtml(file: File): Promise<ZipPreviewResult | null> {
  const zip = await JSZip.loadAsync(file);
  const entries = Object.keys(zip.files).filter(
    (name) =>
      !zip.files[name].dir &&
      !name.startsWith('__MACOSX/') &&
      !name.includes('/node_modules/') &&
      !name.startsWith('node_modules/') &&
      !name.includes('/.git/') &&
      !name.startsWith('.git/'),
  );
  if (entries.length === 0) return null;

  const warnings: string[] = [];

  // Detect project root (where package.json lives)
  const pkgEntryName = entries
    .filter((n) => /(^|\/)package\.json$/i.test(n))
    .sort((a, b) => a.split('/').length - b.split('/').length)[0];
  let projectRoot = '';
  let depsMap: Record<string, string> = {};
  let detectedTitle: string | null = null;
  let detectedDescription: string | null = null;

  if (pkgEntryName) {
    const pkgSlash = pkgEntryName.lastIndexOf('/');
    projectRoot = pkgSlash >= 0 ? pkgEntryName.slice(0, pkgSlash + 1) : '';
    try {
      const pkgText = await zip.file(pkgEntryName)!.async('string');
      const pkgJson = JSON.parse(pkgText) as {
        name?: string;
        description?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      depsMap = { ...(pkgJson.devDependencies ?? {}), ...(pkgJson.dependencies ?? {}) };
      if (typeof pkgJson.name === 'string' && pkgJson.name.trim() && pkgJson.name !== 'react-example') {
        detectedTitle = pkgJson.name.replace(/[-_]+/g, ' ').trim();
      }
      if (typeof pkgJson.description === 'string' && pkgJson.description.trim()) {
        detectedDescription = pkgJson.description.trim();
      }
    } catch {
      // ignore invalid package.json
    }
  } else {
    // Detect common top-level wrapper folder
    const topFolders = new Set(
      entries
        .map((e) => (e.includes('/') ? e.slice(0, e.indexOf('/') + 1) : ''))
        .filter(Boolean),
    );
    if (topFolders.size === 1 && entries.every((e) => e.includes('/'))) {
      projectRoot = Array.from(topFolders)[0];
    }
  }

  // Extract description from README.md if missing
  if (!detectedDescription) {
    const readmeEntry = entries
      .filter((n) => /(^|\/)readme\.md$/i.test(n))
      .sort((a, b) => a.split('/').length - b.split('/').length)[0];
    if (readmeEntry) {
      try {
        const readmeText = await zip.file(readmeEntry)!.async('string');
        const firstPara = readmeText
          .split(/\r?\n\r?\n/)
          .map((p) => p.replace(/^[#>*\s]+/, '').replace(/[`*_]/g, '').trim())
          .find((p) => p.length > 25 && !p.startsWith('http') && !p.startsWith('!'));
        if (firstPara) detectedDescription = firstPara.slice(0, 320);
      } catch {
        // ignore
      }
    }
  }

  // Parse path aliases from tsconfig.json / jsconfig.json + add default Vite @/ and ~/ aliases
  const aliases: PathAliasRule[] = [];
  const tsconfigEntry = entries
    .filter((n) => /(^|\/)(tsconfig|jsconfig)(\.app)?\.json$/i.test(n))
    .sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (tsconfigEntry) {
    try {
      const text = await zip.file(tsconfigEntry)!.async('string');
      const parsed = parseJsonLoose(text) as {
        compilerOptions?: { paths?: Record<string, string[]> };
      };
      const pathsObj = parsed?.compilerOptions?.paths;
      if (pathsObj && typeof pathsObj === 'object') {
        for (const [pattern, targets] of Object.entries(pathsObj)) {
          if (!Array.isArray(targets) || targets.length === 0) continue;
          const prefix = pattern.replace(/\*$/, '');
          const rawTarget = targets[0].replace(/\*$/, '').replace(/^\.\//, '');
          if (prefix) aliases.push({ prefix, target: rawTarget });
        }
      }
    } catch {
      // ignore invalid tsconfig
    }
  }
  if (!aliases.some((a) => a.prefix === '@/')) {
    aliases.push({ prefix: '@/', target: 'src/' });
    aliases.push({ prefix: '@/', target: '' });
  }
  if (!aliases.some((a) => a.prefix === '~/')) {
    aliases.push({ prefix: '~/', target: '' });
  }

  // Prefer built production output (dist/, build/, out/) over unbuilt source index.html
  const htmlEntries = entries
    .filter((name) => /\.html?$/i.test(name))
    .sort((a, b) => {
      const score = (p: string): number => {
        const lower = p.toLowerCase();
        if (/(^|\/)(dist|build|out)\/index\.html?$/.test(lower)) return 0;
        if (/(^|\/)(dist|build|out)\/[^/]+\.html?$/.test(lower)) return 1;
        if (/^index\.html?$/.test(lower)) return 2;
        if (/(^|\/)index\.html?$/.test(lower)) return 3;
        return 4;
      };
      const sa = score(a);
      const sb = score(b);
      if (sa !== sb) return sa - sb;
      return a.split('/').length - b.split('/').length;
    });

  let entryName = htmlEntries[0] ?? '';
  let baseDir = '';
  let html = '';
  let synthesizedEntry = false;
  let syntheticMountSpec: string | null = null;
  let syntheticMountCss: string[] = [];

  if (entryName) {
    const entryFile = zip.file(entryName);
    if (!entryFile) return null;
    html = await entryFile.async('string');
    const lastSlash = entryName.lastIndexOf('/');
    baseDir = lastSlash >= 0 ? entryName.slice(0, lastSlash + 1) : '';
  } else {
    // Synthesize a complete entry HTML when the ZIP has no index.html
    synthesizedEntry = true;
    baseDir = projectRoot;

    const codeCandidates = entries
      .filter((n) => /\.(tsx|jsx|ts|js|mjs)$/i.test(n) && !/\.config\.|\.d\.ts$|\.(test|spec)\./i.test(n))
      .sort((a, b) => {
        const score = (p: string): number => {
          const lower = p.toLowerCase();
          if (/(^|\/)(src\/)?main\.(tsx|jsx|ts|js)$/.test(lower)) return 0;
          if (/(^|\/)(src\/)?index\.(tsx|jsx)$/.test(lower)) return 1;
          if (/(^|\/)(src\/)?app\.(tsx|jsx)$/.test(lower)) return 2;
          if (/(^|\/)(src\/)?(app|index|script)\.(js|mjs)$/.test(lower)) return 3;
          if (/\.(tsx|jsx)$/i.test(lower)) return 4;
          return 5;
        };
        const sa = score(a);
        const sb = score(b);
        if (sa !== sb) return sa - sb;
        return a.split('/').length - b.split('/').length;
      });

    syntheticMountCss = entries.filter((n) => /\.css$/i.test(n));

    if (codeCandidates.length > 0) {
      entryName = codeCandidates[0];
      syntheticMountSpec = entryName;
      html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${detectedTitle ?? file.name.replace(/\.zip$/i, '')}</title>
</head>
<body>
<div id="root"></div>
<div id="app"></div>
</body>
</html>`;
    } else {
      // Fallback: gallery preview if archive contains only images/SVG/media
      const mediaEntries = entries.filter((n) => /\.(png|jpe?g|webp|gif|svg)$/i.test(n));
      if (mediaEntries.length === 0) return null;
      entryName = `${mediaEntries.length} média(s)`;
      const imgTags: string[] = [];
      for (const mPath of mediaEntries.slice(0, 24)) {
        const obj = zip.file(mPath);
        if (!obj) continue;
        const b64 = await obj.async('base64');
        const label = mPath.split('/').pop() ?? mPath;
        imgTags.push(
          `<figure style="margin:0;background:#101412;border:1px solid #222925;border-radius:12px;padding:12px;text-align:center;"><img src="data:${getMimeTypeForPath(mPath)};base64,${b64}" alt="${label.replace(/"/g, '&quot;')}" style="max-width:100%;max-height:320px;border-radius:8px;object-fit:contain;" /><figcaption style="margin-top:8px;font-size:12px;color:#9BA59F;font-family:monospace;">${label}</figcaption></figure>`,
        );
      }
      html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${detectedTitle ?? file.name.replace(/\.zip$/i, '')}</title></head><body style="margin:0;padding:20px;background:#080A09;color:#fff;font-family:system-ui,sans-serif;"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;">${imgTags.join('')}</div></body></html>`;
    }
  }

  let inlinedStylesCount = 0;
  let inlinedScriptsCount = 0;
  let inlinedAssetsCount = 0;

  const dataUrlCache = new Map<string, string>();
  const getAssetDataUrl = async (assetPath: string, fromDir = baseDir): Promise<string | null> => {
    const resolved = normalizeZipPath(fromDir, assetPath);
    if (!resolved) return null;
    if (dataUrlCache.has(resolved)) return dataUrlCache.get(resolved) ?? null;
    const assetObj =
      findZipEntry(zip, resolved) ??
      findZipEntry(zip, normalizeZipPath(`${projectRoot}public/`, assetPath) ?? '') ??
      (projectRoot && fromDir !== projectRoot
        ? findZipEntry(zip, normalizeZipPath(projectRoot, assetPath) ?? '')
        : null) ??
      findZipEntry(zip, assetPath.replace(/^\/+/, ''));
    if (!assetObj) return null;
    const base64 = await assetObj.async('base64');
    const url = `data:${getMimeTypeForPath(assetObj.name)};base64,${base64}`;
    dataUrlCache.set(resolved, url);
    inlinedAssetsCount += 1;
    return url;
  };

  const inlineCssUrls = async (cssText: string, cssBaseDir: string): Promise<string> => {
    const matches = Array.from(cssText.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi));
    let out = cssText;
    for (const m of matches) {
      const rawUrl = m[2];
      const dataUrl = await getAssetDataUrl(rawUrl, cssBaseDir);
      if (dataUrl) {
        out = out.replace(m[0], () => `url("${dataUrl}")`);
      }
    }
    return out;
  };

  const collectedCssBlocks: string[] = [];
  const moduleCssBlocks: string[] = [];
  const collectedNpmPackages = new Set<string>();
  const collectedRawCode: string[] = [];
  const inlinedCssPaths = new Set<string>();
  let transpiledSource = false;

  const moduleUrlCache = new Map<string, string>();
  const moduleInProgress = new Set<string>();

  const bundleModuleToDataUrl = async (
    modPath: string,
    modObj: JSZip.JSZipObject,
  ): Promise<string> => {
    if (moduleUrlCache.has(modPath)) return moduleUrlCache.get(modPath)!;
    if (moduleInProgress.has(modPath)) {
      return toJsDataUrl('export {};');
    }
    moduleInProgress.add(modPath);

    try {
      const modSlash = modPath.lastIndexOf('/');
      const modDir = modSlash >= 0 ? modPath.slice(0, modSlash + 1) : '';
      const ext = modPath.split('.').pop()?.toLowerCase() ?? '';

      if (ext === 'json') {
        const jsonText = await modObj.async('string');
        const url = toJsDataUrl(`export default ${jsonText};`);
        moduleUrlCache.set(modPath, url);
        return url;
      }

      if (ext === 'css') {
        if (!inlinedCssPaths.has(modPath)) {
          inlinedCssPaths.add(modPath);
          const cssRaw = await modObj.async('string');
          const withUrls = await inlineCssUrls(cssRaw, modDir);
          collectedCssBlocks.push(withUrls);
          moduleCssBlocks.push(withUrls);
          inlinedStylesCount += 1;
        }
        const url = toJsDataUrl('export default new Proxy({}, { get: (_, k) => String(k) });');
        moduleUrlCache.set(modPath, url);
        return url;
      }

      if (
        [
          'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif',
          'mp3', 'wav', 'ogg', 'mp4', 'webm',
          'woff', 'woff2', 'ttf', 'otf',
          'glb', 'gltf', 'hdr', 'exr', 'bin', 'fbx', 'stl', 'dae', 'ply',
          'usdz', 'ktx2', 'dds', 'env', 'obj', 'mtl', 'wasm', 'drc', 'basis',
        ].includes(ext)
      ) {
        const base64 = await modObj.async('base64');
        inlinedAssetsCount += 1;
        const url = toJsDataUrl(`export default "data:${getMimeTypeForPath(modPath)};base64,${base64}";`);
        moduleUrlCache.set(modPath, url);
        return url;
      }

      if (['glsl', 'vert', 'frag', 'wgsl', 'vs', 'fs'].includes(ext)) {
        const shaderText = await modObj.async('string');
        const url = toJsDataUrl(`export default ${JSON.stringify(shaderText)};`);
        moduleUrlCache.set(modPath, url);
        return url;
      }

      let rawCode = await modObj.async('string');
      collectedRawCode.push(rawCode);

      // Extract & inline side-effect CSS imports inside JS/TSX modules
      const { cleaned, cssSpecs } = stripCssImportStatements(rawCode);
      rawCode = cleaned;
      for (const cssSpec of cssSpecs) {
        const foundCss = findZipModule(zip, projectRoot, modDir, cssSpec, aliases);
        if (foundCss && !inlinedCssPaths.has(foundCss.path)) {
          inlinedCssPaths.add(foundCss.path);
          const cssSlash = foundCss.path.lastIndexOf('/');
          const cssDir = cssSlash >= 0 ? foundCss.path.slice(0, cssSlash + 1) : '';
          const cssRaw = await foundCss.obj.async('string');
          const withUrls = await inlineCssUrls(cssRaw, cssDir);
          collectedCssBlocks.push(withUrls);
          moduleCssBlocks.push(withUrls);
          inlinedStylesCount += 1;
        }
      }

      // Safely replace Vite's import.meta.env
      rawCode = replaceImportMetaEnv(rawCode);

      // Transpile TS / TSX / JSX (or JS containing JSX/TS)
      const needsBabel =
        hasSourceExtension(modPath) ||
        /className=/.test(rawCode) ||
        (/\breturn\s*\(\s*</.test(rawCode) && /\/>|<\//.test(rawCode));
      if (needsBabel) {
        transpiledSource = true;
        rawCode = await transpileWithBabel(rawCode, modPath);
      }

      // Resolve local/alias imports recursively & record bare npm imports
      const specs = extractModuleSpecifiers(rawCode);
      const replacements = new Map<string, string>();
      for (const spec of specs) {
        const aliasMatched = resolveAliasSpec(spec, aliases).length > 0;
        if (isRelativeModuleSpec(spec) || aliasMatched) {
          const child = findZipModule(zip, projectRoot, modDir, spec, aliases);
          if (child) {
            const childUrl = await bundleModuleToDataUrl(child.path, child.obj);
            replacements.set(spec, childUrl);
          } else {
            warnings.push(`Module introuvable ignoré : ${spec}`);
            replacements.set(spec, toJsDataUrl('export default {};'));
          }
          continue;
        }
        if (isBareNpmPackage(spec)) {
          collectedNpmPackages.add(spec);
        }
      }

      const rewritten = replacements.size > 0 ? rewriteJsSpecifiers(rawCode, replacements) : rawCode;
      const url = toJsDataUrl(rewritten);
      moduleUrlCache.set(modPath, url);
      inlinedScriptsCount += 1;
      return url;
    } finally {
      moduleInProgress.delete(modPath);
    }
  };

  // Strip modulepreload links (they would fail inside opaque srcDoc origin)
  html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*\/?>/gi, '');

  // If synthesized entry has a JS/TS/TSX entry file, bundle and mount it
  if (syntheticMountSpec) {
    const mountObj = zip.file(syntheticMountSpec);
    if (mountObj) {
      for (const cssPath of syntheticMountCss.slice(0, 12)) {
        if (inlinedCssPaths.has(cssPath)) continue;
        const cssObj = zip.file(cssPath);
        if (!cssObj) continue;
        inlinedCssPaths.add(cssPath);
        const cssSlash = cssPath.lastIndexOf('/');
        const cssDir = cssSlash >= 0 ? cssPath.slice(0, cssSlash + 1) : '';
        const rawCss = await cssObj.async('string');
        const withUrls = await inlineCssUrls(rawCss, cssDir);
        collectedCssBlocks.push(withUrls);
        moduleCssBlocks.push(withUrls);
        inlinedStylesCount += 1;
      }

      const entryText = await mountObj.async('string');
      const entryUrl = await bundleModuleToDataUrl(syntheticMountSpec, mountObj);
      const selfMounts = /\bcreateRoot\s*\(|\bReactDOM\.render\s*\(/.test(entryText);
      const isReactEntry =
        /\.(tsx|jsx)$/i.test(syntheticMountSpec) ||
        /from\s+['"]react['"]/.test(entryText) ||
        /className=/.test(entryText);

      let scriptTag = '';
      if (!isReactEntry && !/^\s*(import|export)\s/m.test(entryText)) {
        scriptTag = `<script type="module" src="${entryUrl}"></script>`;
      } else if (selfMounts) {
        scriptTag = `<script type="module" src="${entryUrl}"></script>`;
      } else {
        collectedNpmPackages.add('react');
        collectedNpmPackages.add('react-dom/client');
        const hasDefault = /\bexport\s+default\b/.test(entryText);
        const fallbackName = findBestDefaultExportName(entryText);
        const boot = hasDefault
          ? `import React from 'react';import {createRoot} from 'react-dom/client';import App from ${JSON.stringify(entryUrl)};const r=document.getElementById('root');if(r&&App){createRoot(r).render(React.createElement(App));}`
          : fallbackName
            ? `import React from 'react';import {createRoot} from 'react-dom/client';import * as M from ${JSON.stringify(entryUrl)};const App=M[${JSON.stringify(fallbackName)}]||M.default;const r=document.getElementById('root');if(r&&App){createRoot(r).render(React.createElement(App));}`
            : `import ${JSON.stringify(entryUrl)};`;
        scriptTag = `<script type="module">${boot.replace(/<\/script/gi, '<\\/script')}</script>`;
      }

      html = html.replace('</body>', () => `${scriptTag}\n</body>`);
    }
  }

  // Inline <link rel="stylesheet" href="...">
  const linkTags = Array.from(html.matchAll(/<link\b([^>]*)\/?>/gi));
  for (const m of linkTags) {
    const attrs = m[1];
    if (!/\brel\s*=\s*["'][^"']*stylesheet[^"']*["']/i.test(attrs)) continue;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const href = hrefMatch[1];
    if (/^(https?:|data:|blob:|\/\/)/i.test(href)) continue;
    const resolved = normalizeZipPath(baseDir, href);
    if (!resolved) continue;
    const cssObj =
      findZipEntry(zip, resolved) ??
      findZipEntry(zip, normalizeZipPath(`${projectRoot}public/`, href) ?? '') ??
      findZipEntry(zip, href.replace(/^\/+/, ''));
    if (!cssObj) continue;
    const rawCss = await cssObj.async('string');
    inlinedCssPaths.add(cssObj.name);
    const cssSlash = cssObj.name.lastIndexOf('/');
    const cssBase = cssSlash >= 0 ? cssObj.name.slice(0, cssSlash + 1) : '';
    const inlinedCss = await inlineCssUrls(rawCss, cssBase);
    collectedCssBlocks.push(inlinedCss);
    inlinedStylesCount += 1;
    html = html.replace(m[0], () => `<style data-inlined="${cssObj.name}">${cleanTailwindDirectives(inlinedCss)}</style>`);
  }

  // Inline <script src="...">...</script> and rewrite local imports in inline <script type="module">
  const scriptTags = Array.from(
    html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi),
  );
  for (const m of scriptTags) {
    const attrs = m[1];
    const body = m[2];
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const isInlineModule = !srcMatch && /\btype\s*=\s*["']module["']/i.test(attrs);
    if (isInlineModule && body.trim()) {
      const specs = extractModuleSpecifiers(body);
      const replacements = new Map<string, string>();
      for (const spec of specs) {
        const aliasMatched = resolveAliasSpec(spec, aliases).length > 0;
        if (isRelativeModuleSpec(spec) || aliasMatched) {
          const child = findZipModule(zip, projectRoot, baseDir, spec, aliases);
          if (child) {
            replacements.set(spec, await bundleModuleToDataUrl(child.path, child.obj));
          }
        } else if (isBareNpmPackage(spec)) {
          collectedNpmPackages.add(spec);
        }
      }
      if (replacements.size > 0) {
        const rewritten = rewriteJsSpecifiers(body, replacements);
        html = html.replace(m[0], () => `<script${attrs}>${rewritten}</script>`);
      }
      continue;
    }
    if (!srcMatch) continue;
    const src = srcMatch[1];
    if (/^(https?:|data:|blob:|\/\/)/i.test(src)) continue;

    const foundScript = findZipModule(zip, projectRoot, baseDir, src, aliases);
    if (!foundScript) {
      warnings.push(`Script introuvable ignoré : ${src}`);
      continue;
    }

    const isModule = /\btype\s*=\s*["']module["']/i.test(attrs) || hasSourceExtension(foundScript.path);
    const cleanAttrs = stripSecurityAttrs(attrs.replace(/\bsrc\s*=\s*["'][^"']+["']/i, ''));

    if (isModule) {
      const dataUrl = await bundleModuleToDataUrl(foundScript.path, foundScript.obj);
      const moduleAttr = /\btype\s*=/i.test(cleanAttrs) ? cleanAttrs : `type="module" ${cleanAttrs}`.trim();
      html = html.replace(m[0], () => `<script ${moduleAttr} src="${dataUrl}"></script>`);
    } else {
      const rawJs = await foundScript.obj.async('string');
      collectedRawCode.push(rawJs);
      const safeJs = rawJs.replace(/<\/script/gi, '<\\/script');
      inlinedScriptsCount += 1;
      html = html.replace(m[0], () => `<script ${cleanAttrs}>${safeJs}</script>`);
    }
  }

  // Inline <img src="...">, <source src="...">, <video poster="...">, <model-viewer src="...">, <a-asset-item src="...">
  const srcAttrMatches = Array.from(
    html.matchAll(/(<(?:img|source|video|audio|model-viewer|a-asset-item)\b[^>]*\b(?:src|poster)=)(["'])([^"']+)\2/gi),
  );
  for (const m of srcAttrMatches) {
    const dataUrl = await getAssetDataUrl(m[3], baseDir);
    if (dataUrl) {
      html = html.replace(m[0], () => `${m[1]}${m[2]}${dataUrl}${m[2]}`);
    }
  }

  const iconMatches = Array.from(html.matchAll(/<link\b[^>]*rel=["'][^"']*icon[^"']*["'][^>]*\/?>/gi));
  for (const m of iconMatches) {
    const hrefMatch = m[0].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const dataUrl = await getAssetDataUrl(hrefMatch[1], baseDir);
    if (dataUrl) {
      html = html.replace(m[0], () => m[0].replace(hrefMatch[1], () => dataUrl));
    }
  }

  // Inline url(...) inside inline <style> blocks
  const styleBlockMatches = Array.from(html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi));
  for (const m of styleBlockMatches) {
    if (m[0].includes('data-inlined=')) continue;
    collectedCssBlocks.push(m[1]);
    const rewritten = await inlineCssUrls(m[1], baseDir);
    if (rewritten !== m[1]) {
      html = html.replace(m[1], () => rewritten);
    }
  }

  // Inject CSS collected from JS/TSX imports + Tailwind CDN if needed + Import Map for bare npm deps
  const extraHeadParts: string[] = [];
  const allCss = collectedCssBlocks.join('\n');
  const allCode = collectedRawCode.join('\n');

  if (transpiledSource && detectNeedsTailwind(allCss, allCode)) {
    extraHeadParts.push(`<script src="https://cdn.tailwindcss.com"></script>`);
  }
  const htmlHasImportMap = /<script\b[^>]*type\s*=\s*["']importmap["']/i.test(html);
  if (collectedNpmPackages.size > 0 && (transpiledSource || !htmlHasImportMap)) {
    extraHeadParts.push(buildImportMapForPackages(collectedNpmPackages, depsMap));
  }
  for (const cssBlock of moduleCssBlocks) {
    extraHeadParts.push(`<style data-module-css>${cleanTailwindDirectives(cssBlock)}</style>`);
  }

  if (extraHeadParts.length > 0) {
    const injection = extraHeadParts.join('\n');
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${injection}\n`);
    } else if (/<html[^>]*>/i.test(html)) {
      html = html.replace(/<html[^>]*>/i, (match) => `${match}<head>${injection}</head>`);
    } else {
      html = `${injection}\n${html}`;
    }
  }

  const htmlTitle = extractHtmlTitle(html);
  const finalTitle = htmlTitle && !/^vite\s*\+\s*react/i.test(htmlTitle) ? htmlTitle : detectedTitle ?? htmlTitle;

  return {
    html,
    entryName,
    fileCount: entries.length,
    transpiledSource,
    synthesizedEntry,
    inlinedStylesCount,
    inlinedScriptsCount,
    inlinedAssetsCount,
    npmPackagesCount: collectedNpmPackages.size,
    detectedTitle: finalTitle,
    detectedDescription,
    detectedTechStack: detectTechStackFromDeps(depsMap, entries),
    warnings: Array.from(new Set(warnings)).slice(0, 6),
  };
}
