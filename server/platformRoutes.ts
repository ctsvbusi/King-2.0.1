import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSafePath,
  getAllowedNetworkEnv,
  MAX_ARCHIVE_BYTES,
  MAX_CONCURRENT_BUILDS,
  probeBuildToolchain,
} from './buildEngine.ts';
import {
  checkStorageWritable,
  deleteBuildFilesAndRecord,
  deleteSharedProject,
  ensureStorageDirs,
  generateBuildId,
  generateProjectSlugId,
  getBuild,
  getBuildOutputDir,
  getBuildSourceArchivePath,
  getBuildSourceFilesDir,
  getBuildSourceManifestPath,
  getLastServerError,
  getNextVersionForProject,
  getQueuedArchivePath,
  getQueueJob,
  getSharedProject,
  getStorageTotalBytes,
  isSensitiveSourcePath,
  isValidId,
  listBuilds,
  listQueueJobs,
  listSharedProjects,
  readSourceManifest,
  recordServerError,
  recoverInterruptedJobsOnBoot,
  resolveConfinedPath,
  saveBuild,
  saveQueueJob,
  STORAGE_ROOT,
  updateBuild,
  updateQueueJob,
  upsertSharedProject,
} from './buildStore.ts';
import type {
  BuildLogEntry,
  BuildQueueJob,
  BuildRecord,
  ServerDiagnostics,
  SharedProjectSnapshot,
  SourceFileContent,
  SourceTreeManifest,
} from './buildTypes.ts';
import {
  apiCorsAndOriginMiddleware,
  attachAuthContext,
  createRateLimiter,
  getClientIp,
  parseTrustProxySetting,
  rejectDangerousJsonKeys,
  requireAdmin,
  requireSafeOriginHeader,
  securityHeadersMiddleware,
} from './securityMiddleware.ts';
import { registerAuthAndSecurityRoutes } from './authRoutes.ts';
import { recordSecurityEvent } from './securityStore.ts';
import { getSupabaseStatus } from './supabaseClient.ts';
import { isSupabaseAuthVerifierConfigured } from './supabaseAuthVerifier.ts';
import {
  buildOutputStoragePrefix,
  buildSourceArchiveStorageKey,
  buildSourceFilesStoragePrefix,
  buildSourceManifestStorageKey,
  chunkSessionPrefix,
  chunkStorageKey,
  createSignedStorageUrl,
  deleteBuildDb,
  deleteQueueJobDb,
  deleteSharedProjectDb,
  deleteStorageObjects,
  deleteStoragePrefix,
  deleteUploadSessionDb,
  downloadDirectoryFromStorage,
  downloadStorageObject,
  ensureRemoteObjectLocal,
  fetchBuildDb,
  fetchQueueJobDb,
  fetchSharedProjectDb,
  fetchUploadSessionDb,
  getArchivesBucket,
  getBuildsBucket,
  getWorkerBearerToken,
  isDurableStorageConfigured,
  isExternalWorkerConfigured,
  listBuildsDb,
  listQueueJobsDb,
  listSharedProjectsDb,
  queuedArchiveStorageKey,
  uploadDirectoryToStorage,
  uploadStorageObject,
  upsertBuildDb,
  upsertQueueJobDb,
  upsertSharedProjectDb,
  upsertUploadSessionDb,
  validateExternalWorkerUrl,
  verifyWorkerBearerToken,
  type DurableUploadSession,
} from './durableStorage.ts';

const MAX_SOURCE_TEXT_BYTES = 1024 * 1024; // 1 MB text read ceiling for source viewer
const SAFE_PREVIEW_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.ico']);
const PREVIEW_SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads; default-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob: https:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data: blob: https:; connect-src 'self' data: blob: https:; worker-src 'self' blob: data:; object-src 'none';";

const CHUNK_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB per chunk (safely below Vercel 4.5 MB limit)
const MAX_CHUNK_COUNT = 64;
const UPLOAD_SESSION_TTL_MS = 30 * 60 * 1000;
const UPLOAD_SESSIONS_ROOT = path.join(STORAGE_ROOT, 'upload-sessions');
const WORKER_HARD_TIMEOUT_MS = 6 * 60 * 1000; // 6 min safety kill ceiling
const MAX_BUILD_ATTEMPTS = 3;
const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'buildWorker.ts');
const MAX_INLINE_CSS_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_INLINE_TOTAL_BYTES = 24 * 1024 * 1024;

export interface PlatformController {
  dispatchQueue: () => void;
  getBuildWithHydration: (buildId: string) => Promise<BuildRecord | null>;
  canAccessBuildPreview: (
    build: BuildRecord,
    req: Request,
  ) => { allowed: boolean; status?: number; reason?: string };
  isBuildOutputReady: (build: BuildRecord) => { ok: boolean; outDir: string | null };
  ensureBuildOutputLocal: (build: BuildRecord) => Promise<{ ok: boolean; outDir: string | null }>;
  serveStaticBuildFile: (
    res: Response,
    build: BuildRecord,
    outDir: string,
    reqRelPath: string,
  ) => boolean;
}

export interface RegisterPlatformOptions {
  enableLocalWorker?: boolean;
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

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'application/octet-stream',
  '.exr': 'image/x-exr',
  '.bin': 'application/octet-stream',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.fbx': 'application/octet-stream',
  '.stl': 'model/stl',
  '.dae': 'model/vnd.collada+xml',
  '.ply': 'application/octet-stream',
  '.usdz': 'model/vnd.usdz+zip',
  '.ktx2': 'image/ktx2',
  '.dds': 'image/vnd.ms-dds',
  '.env': 'application/octet-stream',
  '.drc': 'application/octet-stream',
  '.basis': 'application/octet-stream',
  '.glsl': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.vs': 'text/plain; charset=utf-8',
  '.fs': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function buildSafeWorkerEnv(): NodeJS.ProcessEnv {
  // Never pass GEMINI_API_KEY, SUPABASE_SERVICE_ROLE_KEY, tokens, or app secrets into the build worker process.
  return {
    ...getAllowedNetworkEnv(),
    PATH: buildSafePath(),
    HOME: path.join(os.tmpdir(), 'king-worker-home'),
    TMPDIR: os.tmpdir(),
    TEMP: os.tmpdir(),
    TMP: os.tmpdir(),
    LANG: 'C.UTF-8',
    CI: 'true',
    NODE_ENV: 'production',
    NODE_OPTIONS: '--max-old-space-size=1536',
  };
}

function canAccessProjectByAuth(
  snap: SharedProjectSnapshot | null,
  req: Request,
): { allowed: boolean; status?: number; reason?: string } {
  const ctx = req.authCtx;
  if (ctx?.role === 'admin') {
    return { allowed: true };
  }
  if (!snap || !snap.isPublished || snap.archived) {
    return { allowed: false, status: ctx ? 403 : 401, reason: 'Ce projet n’est pas publié.' };
  }
  const mode = snap.demoAccessMode ?? 'everyone';
  if (mode === 'everyone') {
    return { allowed: true };
  }
  if (!ctx) {
    return {
      allowed: false,
      status: 401,
      reason: 'Connectez-vous pour accéder à ce projet protégé.',
    };
  }
  if (mode === 'authenticated') {
    return { allowed: true };
  }
  if (mode === 'request_owner') {
    return snap.linkedClientId && ctx.userId === snap.linkedClientId
      ? { allowed: true }
      : { allowed: false, status: 403, reason: 'Ce projet est réservé au client associé.' };
  }
  if (mode === 'selected_users') {
    return (snap.allowedDemoUserIds ?? []).includes(ctx.userId)
      ? { allowed: true }
      : { allowed: false, status: 403, reason: 'Vous n’êtes pas autorisé à accéder à ce projet.' };
  }
  return { allowed: false, status: 403, reason: 'Accès refusé.' };
}

function logPrivateAccessDenied(req: Request, reason: string, targetId?: string): void {
  recordSecurityEvent({
    eventType: 'private_data_probe',
    userId: req.authCtx?.userId,
    userEmail: req.authCtx?.email,
    ip: getClientIp(req),
    endpoint: req.originalUrl.split('?')[0],
    method: req.method,
    riskScore: req.authCtx ? 45 : 35,
    decision: 'denied',
    reason: targetId ? `${reason} (${targetId})` : reason,
  });
}

function buildPreviewShim(buildId: string, topEntries: string[]): string {
  const basePrefix = `/previews/${buildId}`;
  const safeDirsJson = JSON.stringify(topEntries.filter((n) => n && !n.includes('..'))).replace(/</g, '\\u003c');
  const safeBaseJson = JSON.stringify(basePrefix).replace(/</g, '\\u003c');

  return `<script>(function(){
var BASE=${safeBaseJson};
var TOP=${safeDirsJson};
var topSet={};
for(var i=0;i<TOP.length;i++){topSet[TOP[i].toLowerCase()]=true;}
function prefixUrl(val){
  if(typeof val!=='string'||val.charAt(0)!=='/'||val.charAt(1)==='/')return val;
  if(val===BASE||val.indexOf(BASE+'/')===0)return val;
  var rest=val.slice(1);
  var first=rest.split(/[/?#]/)[0].toLowerCase();
  if(first&&topSet[first]){return BASE+val;}
  return val;
}
function rewriteNode(el){
  if(!el||!el.getAttribute)return;
  var attrs=['src','href','poster'];
  for(var i=0;i<attrs.length;i++){
    var a=attrs[i];
    var v=el.getAttribute(a);
    if(v&&v.charAt(0)==='/'){
      var n=prefixUrl(v);
      if(n!==v){try{el.setAttribute(a,n);}catch(_){}}
    }
  }
  var ss=el.getAttribute('srcset');
  if(ss&&ss.indexOf('/')>=0){
    var nextSs=ss.split(',').map(function(part){
      var t=part.trim();
      var sp=t.split(/\\s+/);
      if(sp[0]&&sp[0].charAt(0)==='/'){sp[0]=prefixUrl(sp[0]);}
      return sp.join(' ');
    }).join(', ');
    if(nextSs!==ss){try{el.setAttribute('srcset',nextSs);}catch(_){}}
  }
}
if(typeof window.fetch==='function'){
  var origFetch=window.fetch.bind(window);
  window.fetch=function(input,init){
    if(typeof input==='string'){return origFetch(prefixUrl(input),init);}
    if(input&&typeof input.url==='string'){
      try{
        var u=new URL(input.url);
        var nextPath=prefixUrl(u.pathname+u.search+u.hash);
        if(nextPath!==u.pathname+u.search+u.hash){
          return origFetch(new Request(u.origin+nextPath,input),init);
        }
      }catch(_){}
    }
    return origFetch(input,init);
  };
}
var origSetAttr=Element.prototype.setAttribute;
Element.prototype.setAttribute=function(name,value){
  var ln=String(name||'').toLowerCase();
  if((ln==='src'||ln==='href'||ln==='poster')&&typeof value==='string'){
    value=prefixUrl(value);
  }
  return origSetAttr.call(this,name,value);
};
if(typeof MutationObserver==='function'){
  var obs=new MutationObserver(function(muts){
    for(var i=0;i<muts.length;i++){
      var m=muts[i];
      if(m.type==='attributes'){rewriteNode(m.target);}
      else if(m.addedNodes){
        for(var j=0;j<m.addedNodes.length;j++){
          var nd=m.addedNodes[j];
          if(nd.nodeType===1){
            rewriteNode(nd);
            var list=nd.querySelectorAll?nd.querySelectorAll('[src],[href],[poster],[srcset]'):[];
            for(var k=0;k<list.length;k++){rewriteNode(list[k]);}
          }
        }
      }
    }
  });
  obs.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','poster','srcset']});
}
function reportErr(msg,line){try{window.parent&&window.parent.postMessage({type:'ky-preview-error',message:String(msg||'Erreur JavaScript'),line:line||undefined},'*');}catch(_){}}
window.addEventListener('error',function(e){if(e&&e.message){reportErr(e.message,e.lineno);}});
window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;reportErr(r&&r.message?r.message:String(r||'Promesse rejetée'));});
function makeMem(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};},key:function(i){return Object.keys(s)[i]||null;},get length(){return Object.keys(s).length;}};}
try{window.localStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'localStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{window.sessionStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'sessionStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{var _ck=document.cookie;_ck;}catch(_){var _cks='';try{Object.defineProperty(document,'cookie',{get:function(){return _cks;},set:function(v){_cks=String(v||'');},configurable:true});}catch(__){}}
try{
  var _op=history.pushState.bind(history);
  var _or=history.replaceState.bind(history);
  history.pushState=function(s,t,u){try{_op(s,t,u);}catch(_){try{_op(s,t);}catch(__){}}};
  history.replaceState=function(s,t,u){try{_or(s,t,u);}catch(_){try{_or(s,t);}catch(__){}}};
}catch(_){}
})();</script>`;
}

function serveInjectedHtml(
  res: Response,
  htmlFilePath: string,
  build: BuildRecord,
  outDir: string,
): void {
  let html = fs.readFileSync(htmlFilePath, 'utf8');
  const topEntries =
    build.outputStats?.publicTopDirs && build.outputStats.publicTopDirs.length > 0
      ? build.outputStats.publicTopDirs
      : fs
          .readdirSync(outDir, { withFileTypes: true })
          .filter((e) => e.name !== 'index.html')
          .map((e) => e.name);

  const shim = buildPreviewShim(build.id, topEntries);
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${shim}\n`);
  } else {
    html = `${shim}\n${html}`;
  }

  html = html.replace(
    /(<(?:script|link)\b[^>]*?)\s+crossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi,
    '$1',
  );

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Security-Policy', PREVIEW_SANDBOX_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.send(html);
}

function serveStaticBuildFile(
  res: Response,
  build: BuildRecord,
  outDir: string,
  reqRelPath: string,
): boolean {
  let cleanRel: string;
  try {
    cleanRel = decodeURIComponent(reqRelPath).replace(/^\/+/, '');
  } catch {
    return false;
  }
  if (cleanRel.includes('\0') || cleanRel.split('/').includes('..')) {
    return false;
  }
  const target = cleanRel ? resolveConfinedPath(outDir, cleanRel) : path.join(outDir, 'index.html');
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return false;
  }
  const ext = path.extname(target).toLowerCase();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (ext === '.html' || ext === '.htm') {
    serveInjectedHtml(res, target, build, outDir);
    return true;
  }
  res.setHeader('Content-Type', getMimeType(target));
  res.setHeader('Cache-Control', cleanRel.startsWith('assets/') ? 'public, max-age=3600' : 'no-cache');
  res.sendFile(target);
  return true;
}

function isBuildOutputReady(build: BuildRecord): { ok: boolean; outDir: string | null } {
  if (build.buildStatus !== 'succeeded') return { ok: false, outDir: null };
  const outDir = getBuildOutputDir(build.projectId, build.version);
  if (!outDir) return { ok: false, outDir: null };
  const entryPath = path.join(outDir, build.entryFile || 'index.html');
  if (!fs.existsSync(entryPath)) return { ok: false, outDir: null };
  return { ok: true, outDir };
}

function resolvePreviewAssetPath(
  outDir: string,
  buildId: string,
  rawRef: string,
): { target: string; relPath: string } | null {
  const trimmed = rawRef.trim();
  if (!trimmed) return null;
  if (/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#)/i.test(trimmed) || trimmed.startsWith('//')) {
    return null;
  }
  const cleanNoQuery = trimmed.split('#')[0].split('?')[0];
  let rel = cleanNoQuery;
  const prefix = `/previews/${buildId}/`;
  if (rel.startsWith(prefix)) {
    rel = rel.slice(prefix.length);
  } else if (rel.startsWith('/')) {
    rel = rel.slice(1);
  } else if (rel.startsWith('./')) {
    rel = rel.slice(2);
  }
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (!rel || rel.includes('\0') || rel.includes('\\') || rel.split('/').includes('..')) {
    return null;
  }
  const target = resolveConfinedPath(outDir, rel);
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return null;
  }
  return { target, relPath: rel };
}

function inlineCssUrls(cssText: string, outDir: string, buildId: string, cssRelDir: string): string {
  return cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, rawUrl) => {
    const u = String(rawUrl || '').trim();
    if (!u || /^(?:https?:|data:|blob:|#)/i.test(u) || u.startsWith('//')) {
      return full;
    }
    const candidate = u.startsWith('/')
      ? u
      : path.posix.normalize(cssRelDir ? `${cssRelDir}/${u}` : u);
    const resolved = resolvePreviewAssetPath(outDir, buildId, candidate);
    if (!resolved) return full;
    try {
      const st = fs.statSync(resolved.target);
      if (st.size > MAX_INLINE_CSS_ASSET_BYTES) return full;
      const mime = getMimeType(resolved.target);
      const b64 = fs.readFileSync(resolved.target).toString('base64');
      return `url(${quote}data:${mime};base64,${b64}${quote})`;
    } catch {
      return full;
    }
  });
}

function buildInlineBridgeShim(buildId: string, topEntries: string[]): string {
  const safeBuildId = JSON.stringify(buildId).replace(/</g, '\\u003c');
  const safeDirsJson = JSON.stringify(topEntries.filter((n) => n && !n.includes('..'))).replace(/</g, '\\u003c');
  const transparentPixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  return `<script>(function(){
var BUILD_ID=${safeBuildId};
var BASE="/previews/"+BUILD_ID;
var TOP=${safeDirsJson};
var topSet={};
for(var i=0;i<TOP.length;i++){topSet[TOP[i].toLowerCase()]=true;}
var PIXEL=${JSON.stringify(transparentPixel)};
var assetCache={};
var pending={};
var pendingFetch={};
var reqSeq=0;

function normalizeLocalAsset(val){
  if(typeof val!=='string')return null;
  var t=val.trim();
  if(!t)return null;
  if(/^(?:data:|blob:|https?:|mailto:|tel:|javascript:|#)/i.test(t)||t.indexOf('//')===0)return null;
  if(t===BASE||t.indexOf(BASE+'/')===0){
    var stripped=t.slice(BASE.length);
    return stripped.charAt(0)==='/'?stripped:'/'+stripped;
  }
  if(t.charAt(0)==='/'){
    var clean=t.split(/[?#]/)[0];
    if(clean.indexOf('/api/')===0)return null;
    return clean;
  }
  if(t.indexOf('./')===0){return '/'+t.slice(2).split(/[?#]/)[0];}
  var first=t.split(/[/?#]/)[0].toLowerCase();
  if(first&&topSet[first]){return '/'+t.split(/[?#]/)[0];}
  return null;
}

function isMediaLike(el,attr){
  var tag=(el&&el.tagName||'').toLowerCase();
  if(attr==='poster')return true;
  if(attr==='src'&&(tag==='img'||tag==='video'||tag==='audio'||tag==='source'||tag==='model-viewer'||tag==='a-asset-item'))return true;
  if(attr==='href'&&tag==='link'){
    var rel=((el.getAttribute&&el.getAttribute('rel'))||'').toLowerCase();
    return rel.indexOf('icon')>=0||rel.indexOf('apple-touch-icon')>=0;
  }
  return false;
}

function requestAssetDataUrl(normPath,cb){
  if(Object.prototype.hasOwnProperty.call(assetCache,normPath)){
    cb(assetCache[normPath]);
    return;
  }
  if(!pending[normPath]){
    pending[normPath]=[];
    var id='a_'+(++reqSeq);
    pending[normPath].reqId=id;
    try{
      window.parent&&window.parent.postMessage({type:'ky-preview-asset',reqId:id,buildId:BUILD_ID,path:normPath,as:'dataUrl'},'*');
    }catch(_){
      var list=pending[normPath];delete pending[normPath];
      for(var i=0;i<list.length;i++){list[i](null);}
      return;
    }
  }
  pending[normPath].push(cb);
}

window.addEventListener('message',function(e){
  var d=e&&e.data;
  if(!d||d.buildId!==BUILD_ID)return;
  if(d.type==='ky-preview-asset-resp'){
    var p=d.path;
    if(p&&pending[p]){
      var list=pending[p];
      delete pending[p];
      if(d.ok&&d.dataUrl){assetCache[p]=d.dataUrl;}
      for(var i=0;i<list.length;i++){list[i](d.ok?d.dataUrl:null);}
    }
    if(d.reqId&&pendingFetch[d.reqId]){
      var fn=pendingFetch[d.reqId];
      delete pendingFetch[d.reqId];
      fn(d);
    }
  }
});

var origSetAttr=Element.prototype.setAttribute;

function applyBridgedAttr(el,attr,rawVal){
  var norm=normalizeLocalAsset(rawVal);
  if(!norm)return false;
  if(!isMediaLike(el,attr))return false;
  if(Object.prototype.hasOwnProperty.call(assetCache,norm)){
    try{origSetAttr.call(el,'data-ky-src',norm);}catch(_){}
    try{origSetAttr.call(el,attr,assetCache[norm]);}catch(_){}
    return true;
  }
  try{origSetAttr.call(el,'data-ky-src',norm);}catch(_){}
  if(attr==='src'){try{origSetAttr.call(el,attr,PIXEL);}catch(_){}}
  requestAssetDataUrl(norm,function(dataUrl){
    if(dataUrl&&el.getAttribute('data-ky-src')===norm){
      try{origSetAttr.call(el,attr,dataUrl);}catch(_){}
    }
  });
  return true;
}

function rewriteNode(el){
  if(!el||!el.getAttribute)return;
  var attrs=['src','href','poster'];
  for(var i=0;i<attrs.length;i++){
    var a=attrs[i];
    var v=el.getAttribute(a);
    if(v&&v.indexOf('data:')!==0&&v.indexOf('blob:')!==0){
      applyBridgedAttr(el,a,v);
    }
  }
}

Element.prototype.setAttribute=function(name,value){
  var ln=String(name||'').toLowerCase();
  if((ln==='src'||ln==='href'||ln==='poster')&&typeof value==='string'){
    if(applyBridgedAttr(this,ln,value))return;
  }
  return origSetAttr.call(this,name,value);
};

try{
  var imgDesc=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
  if(imgDesc&&imgDesc.set&&imgDesc.get){
    Object.defineProperty(HTMLImageElement.prototype,'src',{
      configurable:true,
      enumerable:imgDesc.enumerable,
      get:function(){return this.getAttribute('data-ky-src')||imgDesc.get.call(this);},
      set:function(val){
        if(typeof val==='string'&&applyBridgedAttr(this,'src',val))return;
        imgDesc.set.call(this,val);
      }
    });
  }
}catch(_){}

if(typeof window.fetch==='function'){
  var origFetch=window.fetch.bind(window);
  window.fetch=function(input,init){
    var urlStr=typeof input==='string'?input:(input&&typeof input.href==='string'?input.href:(input&&typeof input.url==='string'?input.url:''));
    var norm=normalizeLocalAsset(urlStr);
    if(!norm){return origFetch(input,init);}
    return new Promise(function(resolve,reject){
      var id='f_'+(++reqSeq);
      pendingFetch[id]=function(resp){
        if(!resp||!resp.ok){
          resolve(new Response(resp&&resp.error||'Not found',{status:(resp&&resp.status)||404}));
          return;
        }
        try{
          if(resp.base64){
            var bin=atob(resp.base64);
            var arr=new Uint8Array(bin.length);
            for(var i=0;i<bin.length;i++){arr[i]=bin.charCodeAt(i);}
            resolve(new Response(arr,{status:resp.status||200,headers:{'Content-Type':resp.contentType||'application/octet-stream'}}));
          }else{
            resolve(new Response(resp.text||'',{status:resp.status||200,headers:{'Content-Type':resp.contentType||'text/plain; charset=utf-8'}}));
          }
        }catch(err){reject(err);}
      };
      try{
        window.parent&&window.parent.postMessage({type:'ky-preview-asset',reqId:id,buildId:BUILD_ID,path:norm,as:'fetch'},'*');
      }catch(err){delete pendingFetch[id];reject(err);}
    });
  };
}

if(typeof window.XMLHttpRequest==='function'){
  var OrigXHR=window.XMLHttpRequest;
  window.XMLHttpRequest=function(){
    var real=new OrigXHR();
    var bridgeNorm=null;
    var bridgeRespType='';
    var bridgeHeaders={};
    var fakeState={status:0,statusText:'',readyState:0,response:null,responseText:'',responseURL:'',onreadystatechange:null,onload:null,onerror:null,onprogress:null};
    var listeners={};
    var fire=function(name,evt){
      if(typeof fakeState['on'+name]==='function'){try{fakeState['on'+name](evt);}catch(_){}}
      var list=listeners[name];
      if(list){for(var i=0;i<list.length;i++){try{list[i](evt);}catch(_){}}}
    };
    var origOpen=real.open.bind(real);
    var origSend=real.send.bind(real);
    var wrap={
      UNSENT:0,OPENED:1,HEADERS_RECEIVED:2,LOADING:3,DONE:4,
      open:function(method,url,async){
        var u=typeof url==='string'?url:(url&&typeof url.href==='string'?url.href:'');
        var n=normalizeLocalAsset(u);
        if(n&&async!==false&&String(method||'GET').toUpperCase()==='GET'){
          bridgeNorm=n;
          fakeState.readyState=1;
          fakeState.responseURL=u;
          return;
        }
        bridgeNorm=null;
        return origOpen.apply(real,arguments);
      },
      setRequestHeader:function(k,v){if(bridgeNorm){bridgeHeaders[k]=v;return;}return real.setRequestHeader(k,v);},
      getResponseHeader:function(k){if(bridgeNorm){return bridgeHeaders[String(k||'').toLowerCase()]||null;}return real.getResponseHeader(k);},
      getAllResponseHeaders:function(){if(bridgeNorm){return Object.keys(bridgeHeaders).map(function(k){return k+': '+bridgeHeaders[k];}).join('\\r\\n');}return real.getAllResponseHeaders();},
      overrideMimeType:function(m){if(!bridgeNorm&&real.overrideMimeType)return real.overrideMimeType(m);},
      abort:function(){if(!bridgeNorm)return real.abort();},
      addEventListener:function(name,fn){if(!bridgeNorm)return real.addEventListener(name,fn);if(!listeners[name])listeners[name]=[];listeners[name].push(fn);},
      removeEventListener:function(name,fn){if(!bridgeNorm)return real.removeEventListener(name,fn);if(!listeners[name])return;listeners[name]=listeners[name].filter(function(x){return x!==fn;});},
      send:function(body){
        if(!bridgeNorm)return origSend(body);
        var id='x_'+(++reqSeq);
        var rType=String(bridgeRespType||real.responseType||'').toLowerCase();
        pendingFetch[id]=function(resp){
          if(!resp||!resp.ok){
            fakeState.status=(resp&&resp.status)||404;
            fakeState.readyState=4;
            fire('readystatechange',{});
            fire('load',{});
            return;
          }
          try{
            var ct=resp.contentType||'application/octet-stream';
            bridgeHeaders['content-type']=ct;
            fakeState.status=resp.status||200;
            if(rType==='arraybuffer'){
              var bytes;
              if(resp.base64){
                var b=atob(resp.base64);
                bytes=new Uint8Array(b.length);
                for(var i=0;i<b.length;i++){bytes[i]=b.charCodeAt(i);}
              }else{
                bytes=new TextEncoder().encode(resp.text||'');
              }
              fakeState.response=bytes.buffer;
            }else if(rType==='blob'){
              if(resp.base64){
                var bb=atob(resp.base64);
                var ba=new Uint8Array(bb.length);
                for(var j=0;j<bb.length;j++){ba[j]=bb.charCodeAt(j);}
                fakeState.response=new Blob([ba],{type:ct});
              }else{
                fakeState.response=new Blob([resp.text||''],{type:ct});
              }
            }else if(rType==='json'){
              var rawJson=resp.text||'';
              fakeState.responseText=rawJson;
              try{fakeState.response=JSON.parse(rawJson);}catch(_){fakeState.response=null;}
            }else{
              var txt=resp.text!==undefined?resp.text:'';
              fakeState.responseText=txt;
              fakeState.response=txt;
            }
            fakeState.readyState=4;
            fire('readystatechange',{});
            fire('load',{});
          }catch(err){
            fakeState.readyState=4;
            fire('error',{error:err});
          }
        };
        try{
          window.parent&&window.parent.postMessage({type:'ky-preview-asset',reqId:id,buildId:BUILD_ID,path:bridgeNorm,as:'fetch'},'*');
        }catch(err){delete pendingFetch[id];fire('error',{error:err});}
      }
    };
    ['status','statusText','readyState','response','responseText','responseURL'].forEach(function(prop){
      Object.defineProperty(wrap,prop,{get:function(){return bridgeNorm?fakeState[prop]:real[prop];}});
    });
    Object.defineProperty(wrap,'responseType',{get:function(){return bridgeNorm?bridgeRespType:real.responseType;},set:function(v){bridgeRespType=v;if(!bridgeNorm)try{real.responseType=v;}catch(_){}}});
    ['onreadystatechange','onload','onerror','onprogress'].forEach(function(ev){
      Object.defineProperty(wrap,ev,{get:function(){return bridgeNorm?fakeState[ev]:real[ev];},set:function(v){fakeState[ev]=v;if(!bridgeNorm)real[ev]=v;}});
    });
    return wrap;
  };
}

if(typeof MutationObserver==='function'){
  var obs=new MutationObserver(function(muts){
    for(var i=0;i<muts.length;i++){
      var m=muts[i];
      if(m.type==='attributes'){rewriteNode(m.target);}
      else if(m.addedNodes){
        for(var j=0;j<m.addedNodes.length;j++){
          var nd=m.addedNodes[j];
          if(nd.nodeType===1){
            rewriteNode(nd);
            var list=nd.querySelectorAll?nd.querySelectorAll('[src],[href],[poster]'):[];
            for(var k=0;k<list.length;k++){rewriteNode(list[k]);}
          }
        }
      }
    }
  });
  obs.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','poster']});
}

function reportErr(msg,line){try{var m=String(msg||'Erreur JavaScript');if(/ResizeObserver loop|Script error\.?$/i.test(m))return;window.parent&&window.parent.postMessage({type:'ky-preview-error',buildId:BUILD_ID,message:m,line:line||undefined},'*');}catch(_){}}
window.addEventListener('error',function(e){if(e&&e.message){reportErr(e.message,e.lineno);}});
window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;reportErr(r&&r.message?r.message:String(r||'Promesse rejetée'));});
window.addEventListener('webglcontextlost',function(){reportErr('Contexte WebGL perdu ou indisponible pour le rendu 3D.');},true);

function makeMem(){var s={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};},key:function(i){return Object.keys(s)[i]||null;},get length(){return Object.keys(s).length;}};}
try{window.localStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'localStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{window.sessionStorage.getItem('__ky_t');}catch(_){try{Object.defineProperty(window,'sessionStorage',{value:makeMem(),configurable:true});}catch(__){}}
try{var _ck=document.cookie;_ck;}catch(_){var _cks='';try{Object.defineProperty(document,'cookie',{get:function(){return _cks;},set:function(v){_cks=String(v||'');},configurable:true});}catch(__){}}
try{
  var _op=history.pushState.bind(history);
  var _or=history.replaceState.bind(history);
  history.pushState=function(s,t,u){try{_op(s,t,u);}catch(_){try{_op(s,t);}catch(__){}}};
  history.replaceState=function(s,t,u){try{_or(s,t,u);}catch(_){try{_or(s,t);}catch(__){}}};
}catch(_){}
})();</script>`;
}

function buildInlinePreviewHtml(
  build: BuildRecord,
  outDir: string,
): {
  html: string;
  inlinedScripts: number;
  inlinedStyles: number;
  totalBytes: number;
} {
  const indexPath = path.join(outDir, build.entryFile || 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  let inlinedScripts = 0;
  let inlinedStyles = 0;
  let usedBytes = Buffer.byteLength(html, 'utf8');

  const topEntries =
    build.outputStats?.publicTopDirs && build.outputStats.publicTopDirs.length > 0
      ? build.outputStats.publicTopDirs
      : fs
          .readdirSync(outDir, { withFileTypes: true })
          .filter((e) => e.name !== 'index.html')
          .map((e) => e.name);

  html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*\/?>/gi, '');

  html = html.replace(/<link\b([^>]*?)>/gi, (full, attrs) => {
    if (!/rel\s*=\s*["']stylesheet["']/i.test(attrs)) return full;
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const rawHref = hrefMatch ? (hrefMatch[1] || hrefMatch[2] || hrefMatch[3] || '') : '';
    const resolved = resolvePreviewAssetPath(outDir, build.id, rawHref);
    if (!resolved) return full;
    try {
      const cssRaw = fs.readFileSync(resolved.target, 'utf8');
      const cssDir = path.posix.dirname(resolved.relPath);
      const cssDirClean = cssDir === '.' ? '' : cssDir;
      const cssProcessed = inlineCssUrls(cssRaw, outDir, build.id, cssDirClean).replace(
        /<\/(style)/gi,
        '<\\/$1',
      );
      const byteLen = Buffer.byteLength(cssProcessed, 'utf8');
      if (usedBytes + byteLen > MAX_INLINE_TOTAL_BYTES) return full;
      usedBytes += byteLen;
      inlinedStyles += 1;
      return `<style>${cssProcessed}</style>`;
    } catch {
      return full;
    }
  });

  const moduleKeys = new Map<string, string>();
  const moduleSources = new Map<string, string>();
  const moduleOrder: string[] = [];
  let moduleSeq = 0;

  const resolveRelativeJsModule = (
    fromRelPath: string,
    spec: string,
  ): { target: string; relPath: string } | null => {
    const clean = spec.trim().split('#')[0].split('?')[0];
    if (!clean || /^(?:https?:|data:|blob:|node:|__ky_m_)/i.test(clean) || clean.startsWith('//')) {
      return null;
    }
    if (!clean.startsWith('./') && !clean.startsWith('../') && !clean.startsWith('/')) {
      return null;
    }
    const fromDir = path.posix.dirname(fromRelPath);
    const baseDir = fromDir === '.' ? '' : fromDir;
    const candidate = clean.startsWith('/')
      ? clean
      : path.posix.normalize(baseDir ? `${baseDir}/${clean}` : clean);
    return resolvePreviewAssetPath(outDir, build.id, candidate);
  };

  const collectModuleGraph = (resolved: { target: string; relPath: string }): string | null => {
    const existing = moduleKeys.get(resolved.relPath);
    if (existing) return existing;
    if (moduleOrder.length >= 120) return null;
    let raw: string;
    try {
      const ext = path.extname(resolved.target).toLowerCase();
      if (ext !== '.js' && ext !== '.mjs' && ext !== '.cjs') return null;
      raw = fs.readFileSync(resolved.target, 'utf8');
    } catch {
      return null;
    }
    const byteLen = Buffer.byteLength(raw, 'utf8');
    if (usedBytes + byteLen > MAX_INLINE_TOTAL_BYTES) return null;
    usedBytes += byteLen;

    const key = `__ky_m_${moduleSeq++}`;
    moduleKeys.set(resolved.relPath, key);
    moduleOrder.push(resolved.relPath);

    const rewriteSpec = (fullMatch: string, spec: string, replaceFn: (k: string) => string): string => {
      const dep = resolveRelativeJsModule(resolved.relPath, spec);
      if (!dep) return fullMatch;
      const depKey = collectModuleGraph(dep);
      if (!depKey) return fullMatch;
      return replaceFn(depKey);
    };

    let rewritten = raw.replace(
      /(\b(?:import|export)(?:\s*[\w$*{}\s,]+\s*from\s*|\s*))['"]([^'"]+)['"]/g,
      (full, prefix: string, spec: string) =>
        rewriteSpec(full, spec, (depKey) => `${prefix}"${depKey}"`),
    );
    rewritten = rewritten.replace(
      /(\bimport\s*\(\s*)['"]([^'"]+)['"](\s*\))/g,
      (full, pre: string, spec: string, post: string) =>
        rewriteSpec(full, spec, (depKey) => `${pre}"${depKey}"${post}`),
    );
    rewritten = rewritten.replace(
      /new\s+URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)(?:\.href)?/g,
      (full, _q: string, spec: string) => {
        const asset = resolveRelativeJsModule(resolved.relPath, spec);
        if (!asset) return full;
        const bridgedPath = `/previews/${build.id}/${asset.relPath}`;
        return full.endsWith('.href')
          ? JSON.stringify(bridgedPath)
          : `({href:${JSON.stringify(bridgedPath)},toString:function(){return ${JSON.stringify(bridgedPath)};}})`;
      },
    );

    moduleSources.set(key, rewritten);
    return key;
  };

  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs: string, body: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
    if (!srcMatch) {
      if (!isModule || !body.trim()) return full;
      const inlineRewritten = body
        .replace(
          /(\b(?:import|export)(?:\s*[\w$*{}\s,]+\s*from\s*|\s*))['"]([^'"]+)['"]/g,
          (m, prefix: string, spec: string) => {
            const dep = resolvePreviewAssetPath(outDir, build.id, spec);
            if (!dep) return m;
            const depKey = collectModuleGraph(dep);
            return depKey ? `${prefix}"${depKey}"` : m;
          },
        )
        .replace(
          /(\bimport\s*\(\s*)['"]([^'"]+)['"](\s*\))/g,
          (m, pre: string, spec: string, post: string) => {
            const dep = resolvePreviewAssetPath(outDir, build.id, spec);
            if (!dep) return m;
            const depKey = collectModuleGraph(dep);
            return depKey ? `${pre}"${depKey}"${post}` : m;
          },
        );
      return `<script${attrs}>${inlineRewritten}</script>`;
    }
    if (body.trim()) return full;
    const rawSrc = srcMatch[1] || srcMatch[2] || srcMatch[3] || '';
    const resolved = resolvePreviewAssetPath(outDir, build.id, rawSrc);
    if (!resolved) return full;
    try {
      if (isModule) {
        const entryKey = collectModuleGraph(resolved);
        if (entryKey) {
          inlinedScripts += 1;
          return `<script type="module">import "${entryKey}";</script>`;
        }
      }
      const jsRaw = fs.readFileSync(resolved.target, 'utf8');
      const jsSafe = jsRaw.replace(/<\/(script)/gi, '<\\/$1');
      const byteLen = Buffer.byteLength(jsSafe, 'utf8');
      if (usedBytes + byteLen > MAX_INLINE_TOTAL_BYTES) return full;
      usedBytes += byteLen;
      inlinedScripts += 1;
      return isModule
        ? `<script type="module">${jsSafe}</script>`
        : `<script>${jsSafe}</script>`;
    } catch {
      return full;
    }
  });

  let importMapTag = '';
  if (moduleSources.size > 0) {
    const importsObj: Record<string, string> = {};
    for (const [key, code] of moduleSources.entries()) {
      importsObj[key] = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
    }
    const safeJson = JSON.stringify({ imports: importsObj }).replace(/</g, '\\u003c');
    importMapTag = `<script type="importmap">${safeJson}</script>`;
  }

  const shim = buildInlineBridgeShim(build.id, topEntries);
  const headInject = importMapTag ? `${shim}\n${importMapTag}\n` : `${shim}\n`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${headInject}`);
  } else {
    html = `${headInject}${html}`;
  }

  return {
    html,
    inlinedScripts,
    inlinedStyles,
    totalBytes: Buffer.byteLength(html, 'utf8'),
  };
}

function resolvePublicCallbackUrl(req: Request, buildId: string): string | null {
  const configuredAppUrl = (process.env.APP_URL || '').trim();
  const baseCandidate =
    configuredAppUrl ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL.trim()}` : '') ||
    `${req.protocol}://${req.get('host') || ''}`;
  if (!baseCandidate || !/^https?:\/\//i.test(baseCandidate)) return null;
  try {
    const u = new URL(`/api/internal/builds/${encodeURIComponent(buildId)}/callback`, baseCandidate);
    return u.toString();
  } catch {
    return null;
  }
}

export function registerPlatformApp(
  app: Express,
  options: RegisterPlatformOptions = {},
): PlatformController {
  const isProd = process.env.NODE_ENV === 'production';
  const isVercelServerless = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
  const enableLocalWorker = options.enableLocalWorker ?? !isVercelServerless;

  try {
    ensureStorageDirs();
  } catch {
    // Non-fatal on restricted environments; durable storage handles persistence
  }

  if (enableLocalWorker) {
    const recovered = recoverInterruptedJobsOnBoot();
    if (recovered > 0) {
      console.log(`[king-queue] ${recovered} tâche(s) interrompue(s) replanifiée(s).`);
    }
  }

  app.disable('x-powered-by');
  app.set('trust proxy', parseTrustProxySetting());

  // Global HTTP security headers
  app.use(securityHeadersMiddleware);

  // Explicit CORS allowlist on /api/* (NO wildcard)
  app.use('/api', apiCorsAndOriginMiddleware);

  // Attach verified server-side authentication context
  app.use(attachAuthContext);

  // Endpoint-level sliding window rate limiters
  const generalApiLimiter = createRateLimiter({
    name: 'api-general',
    windowMs: 60_000,
    maxRequests: 360,
    riskPointsOnHit: 10,
  });
  const uploadLimiter = createRateLimiter({
    name: 'zip-upload',
    windowMs: 10 * 60_000,
    maxRequests: 20,
    riskPointsOnHit: 25,
  });
  const chunkLimiter = createRateLimiter({
    name: 'zip-chunk-upload',
    windowMs: 10 * 60_000,
    maxRequests: 360,
    riskPointsOnHit: 20,
  });
  const downloadLimiter = createRateLimiter({
    name: 'source-download',
    windowMs: 60_000,
    maxRequests: 40,
    riskPointsOnHit: 15,
  });
  const adminApiLimiter = createRateLimiter({
    name: 'admin-api',
    windowMs: 60_000,
    maxRequests: 120,
    riskPointsOnHit: 20,
  });
  const previewLimiter = createRateLimiter({
    name: 'preview-serve',
    windowMs: 60_000,
    maxRequests: 300,
    riskPointsOnHit: 10,
  });

  app.use('/api', generalApiLimiter);

  const activeWorkers = new Map<string, ChildProcess>();

  // ---------- Durable Hydration Helpers ----------

  async function getBuildWithHydration(buildId: string): Promise<BuildRecord | null> {
    if (!isValidId(buildId)) return null;
    if (isDurableStorageConfigured()) {
      const remote = await fetchBuildDb(buildId);
      if (remote) {
        try { saveBuild(remote); } catch { /* ignore local cache failure */ }
        return remote;
      }
    }
    return getBuild(buildId);
  }

  async function listBuildsWithHydration(projectId?: string): Promise<BuildRecord[]> {
    if (isDurableStorageConfigured()) {
      const remote = await listBuildsDb(projectId);
      if (remote) {
        return remote;
      }
    }
    return listBuilds(projectId);
  }

  async function getSharedProjectWithHydration(projectId: string): Promise<SharedProjectSnapshot | null> {
    if (!isValidId(projectId)) return null;
    if (isDurableStorageConfigured()) {
      const remote = await fetchSharedProjectDb(projectId);
      if (remote) {
        try { upsertSharedProject(remote); } catch { /* ignore local cache failure */ }
        return remote;
      }
    }
    return getSharedProject(projectId);
  }

  async function listSharedProjectsWithHydration(): Promise<SharedProjectSnapshot[]> {
    if (isDurableStorageConfigured()) {
      const remote = await listSharedProjectsDb();
      if (remote) {
        return remote;
      }
    }
    return listSharedProjects();
  }

  async function listQueueJobsWithHydration(): Promise<BuildQueueJob[]> {
    if (isDurableStorageConfigured()) {
      const remote = await listQueueJobsDb();
      if (remote) {
        return remote;
      }
    }
    return listQueueJobs();
  }

  async function getQueueJobWithHydration(buildId: string): Promise<BuildQueueJob | null> {
    if (!isValidId(buildId)) return null;
    if (isDurableStorageConfigured()) {
      const remote = await fetchQueueJobDb(buildId);
      if (remote) {
        try { saveQueueJob(remote); } catch { /* ignore */ }
        return remote;
      }
    }
    return getQueueJob(buildId);
  }

  async function persistBuild(record: BuildRecord): Promise<BuildRecord> {
    try { saveBuild(record); } catch { /* ignore local cache failure */ }
    if (isDurableStorageConfigured()) {
      await upsertBuildDb(record);
    }
    return record;
  }

  async function persistBuildUpdate(
    buildId: string,
    patch: Partial<BuildRecord>,
  ): Promise<BuildRecord | null> {
    const existing = await getBuildWithHydration(buildId);
    if (!existing) return null;
    const updated: BuildRecord = { ...existing, ...patch, id: existing.id };
    return persistBuild(updated);
  }

  async function persistQueueJob(job: BuildQueueJob): Promise<BuildQueueJob> {
    try { saveQueueJob(job); } catch { /* ignore */ }
    if (isDurableStorageConfigured()) {
      await upsertQueueJobDb(job, queuedArchiveStorageKey(job.buildId));
    }
    return job;
  }

  async function persistQueueJobUpdate(
    buildId: string,
    patch: Partial<BuildQueueJob>,
  ): Promise<BuildQueueJob | null> {
    const existing = await getQueueJobWithHydration(buildId);
    if (!existing) return null;
    const updated: BuildQueueJob = {
      ...existing,
      ...patch,
      buildId: existing.buildId,
      updatedAt: new Date().toISOString(),
    };
    return persistQueueJob(updated);
  }

  async function persistSharedProject(snapshot: SharedProjectSnapshot): Promise<SharedProjectSnapshot> {
    try { upsertSharedProject(snapshot); } catch { /* ignore */ }
    if (isDurableStorageConfigured()) {
      await upsertSharedProjectDb(snapshot);
    }
    return snapshot;
  }

  async function removeSharedProject(projectId: string): Promise<void> {
    try { deleteSharedProject(projectId); } catch { /* ignore */ }
    if (isDurableStorageConfigured()) {
      await deleteSharedProjectDb(projectId);
    }
  }

  async function getNextVersionDurable(projectId: string): Promise<number> {
    if (isDurableStorageConfigured()) {
      const builds = await listBuildsWithHydration(projectId);
      if (builds.length === 0) return 1;
      return Math.max(...builds.map((b) => b.version || 0)) + 1;
    }
    return getNextVersionForProject(projectId);
  }

  async function ensureBuildOutputLocal(
    build: BuildRecord,
  ): Promise<{ ok: boolean; outDir: string | null }> {
    const localReady = isBuildOutputReady(build);
    if (localReady.ok) return localReady;
    if (build.buildStatus !== 'succeeded' || !isDurableStorageConfigured()) {
      return { ok: false, outDir: null };
    }
    const outDir = getBuildOutputDir(build.projectId, build.version);
    if (!outDir) return { ok: false, outDir: null };
    const entryFile = build.entryFile || 'index.html';
    const entryPath = path.join(outDir, entryFile);
    const entryOk = await ensureRemoteObjectLocal(
      getBuildsBucket(),
      `${buildOutputStoragePrefix(build.projectId, build.version)}/${entryFile}`,
      entryPath,
    );
    if (!entryOk) return { ok: false, outDir: null };
    return { ok: true, outDir };
  }

  async function syncCompletedBuildArtifactsToStorage(build: BuildRecord): Promise<void> {
    if (!isDurableStorageConfigured()) return;
    const outDir = getBuildOutputDir(build.projectId, build.version);
    if (outDir && fs.existsSync(outDir)) {
      await uploadDirectoryToStorage(
        getBuildsBucket(),
        buildOutputStoragePrefix(build.projectId, build.version),
        outDir,
        getMimeType,
      );
    }
    const manifestPath = getBuildSourceManifestPath(build.projectId, build.version);
    if (manifestPath && fs.existsSync(manifestPath)) {
      try {
        await uploadStorageObject(
          getBuildsBucket(),
          buildSourceManifestStorageKey(build.projectId, build.version),
          fs.readFileSync(manifestPath),
          'application/json',
        );
      } catch {
        // ignore
      }
    }
    const srcArchivePath = getBuildSourceArchivePath(build.projectId, build.version);
    if (srcArchivePath && fs.existsSync(srcArchivePath)) {
      try {
        await uploadStorageObject(
          getArchivesBucket(),
          buildSourceArchiveStorageKey(build.projectId, build.version),
          fs.readFileSync(srcArchivePath),
          'application/zip',
        );
      } catch {
        // ignore
      }
    }
    const srcFilesDir = getBuildSourceFilesDir(build.projectId, build.version);
    if (srcFilesDir && fs.existsSync(srcFilesDir)) {
      await uploadDirectoryToStorage(
        getBuildsBucket(),
        buildSourceFilesStoragePrefix(build.projectId, build.version),
        srcFilesDir,
        getMimeType,
        300,
      );
    }
  }

  function canAccessBuildPreview(
    build: BuildRecord,
    req: Request,
  ): { allowed: boolean; status?: number; reason?: string } {
    if (req.authCtx?.role === 'admin') {
      return { allowed: true };
    }
    const snap = getSharedProject(build.projectId);
    if (!snap || snap.buildId !== build.id) {
      return {
        allowed: false,
        status: req.authCtx ? 403 : 401,
        reason: 'Cette preview n’est pas publiée publiquement.',
      };
    }
    return canAccessProjectByAuth(snap, req);
  }

  async function canAccessBuildPreviewAsync(
    build: BuildRecord,
    req: Request,
  ): Promise<{ allowed: boolean; status?: number; reason?: string }> {
    if (req.authCtx?.role === 'admin') {
      return { allowed: true };
    }
    const snap = await getSharedProjectWithHydration(build.projectId);
    if (!snap || snap.buildId !== build.id) {
      return {
        allowed: false,
        status: req.authCtx ? 403 : 401,
        reason: 'Cette preview n’est pas publiée publiquement.',
      };
    }
    return canAccessProjectByAuth(snap, req);
  }

  async function resolveProjectSourceTarget(
    projectId: string,
    req: Request,
  ): Promise<
    | { ok: true; build: BuildRecord; snap: SharedProjectSnapshot | null }
    | { ok: false; status: number; error: string }
  > {
    if (!isValidId(projectId)) {
      return { ok: false, status: 400, error: 'Identifiant de projet invalide.' };
    }
    const snap = await getSharedProjectWithHydration(projectId);
    const access = canAccessProjectByAuth(snap, req);
    if (!access.allowed) {
      logPrivateAccessDenied(req, access.reason || 'Accès au code source refusé', projectId);
      return { ok: false, status: access.status || 403, error: access.reason || 'Accès refusé.' };
    }
    const requestedBuildId =
      typeof req.query.buildId === 'string' && isValidId(req.query.buildId)
        ? req.query.buildId
        : undefined;
    let build: BuildRecord | null = null;
    if (requestedBuildId) {
      const candidate = await getBuildWithHydration(requestedBuildId);
      if (candidate && candidate.projectId === projectId) {
        build = candidate;
      }
    } else if (snap?.buildId) {
      build = await getBuildWithHydration(snap.buildId);
    } else {
      const builds = await listBuildsWithHydration(projectId);
      build = builds[0] ?? null;
    }
    if (!build) {
      return { ok: false, status: 404, error: 'Aucune archive source trouvée pour ce projet.' };
    }
    return { ok: true, build, snap };
  }

  // ---------- Upload Session Helpers (Durable DB + Storage Root Fallback) ----------

  function getUploadSessionDir(uploadId: string): string | null {
    if (!isValidId(uploadId)) return null;
    return resolveConfinedPath(UPLOAD_SESSIONS_ROOT, uploadId);
  }

  async function saveUploadSession(session: DurableUploadSession): Promise<boolean> {
    if (isDurableStorageConfigured()) {
      const dbOk = await upsertUploadSessionDb(session, UPLOAD_SESSION_TTL_MS);
      if (!dbOk) return false;
    }
    const dir = getUploadSessionDir(session.uploadId);
    if (dir) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(session), 'utf8');
      } catch {
        // Non-fatal if durable DB succeeded
        return isDurableStorageConfigured();
      }
    }
    return true;
  }

  async function loadUploadSession(uploadId: string): Promise<DurableUploadSession | null> {
    if (!isValidId(uploadId)) return null;
    if (isDurableStorageConfigured()) {
      return fetchUploadSessionDb(uploadId);
    }
    const dir = getUploadSessionDir(uploadId);
    if (!dir) return null;
    const metaPath = path.join(dir, 'session.json');
    if (!fs.existsSync(metaPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as DurableUploadSession;
      if (!parsed || parsed.uploadId !== uploadId) return null;
      if (Date.now() - parsed.updatedAtMs > UPLOAD_SESSION_TTL_MS) {
        await cleanupUploadSession(uploadId);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function cleanupUploadSession(uploadId: string): Promise<void> {
    if (isDurableStorageConfigured()) {
      await Promise.all([
        deleteUploadSessionDb(uploadId),
        deleteStoragePrefix(getArchivesBucket(), chunkSessionPrefix(uploadId)),
      ]);
    }
    const dir = getUploadSessionDir(uploadId);
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }

  function pruneExpiredLocalUploadSessions(): void {
    const now = Date.now();
    try {
      if (fs.existsSync(UPLOAD_SESSIONS_ROOT)) {
        for (const entry of fs.readdirSync(UPLOAD_SESSIONS_ROOT, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const full = path.join(UPLOAD_SESSIONS_ROOT, entry.name);
          try {
            const st = fs.statSync(full);
            if (now - st.mtimeMs > UPLOAD_SESSION_TTL_MS) {
              fs.rmSync(full, { recursive: true, force: true });
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // ---------- Worker Execution (Local Isolated Process OR External Build Worker) ----------

  async function dispatchExternalWorker(
    job: BuildQueueJob,
    build: BuildRecord,
    callbackUrl: string | null,
  ): Promise<{ dispatched: boolean; error?: string }> {
    const urlCheck = validateExternalWorkerUrl(process.env.EXTERNAL_BUILD_WORKER_URL || '');
    const token = getWorkerBearerToken();
    if (!urlCheck.ok || !urlCheck.normalized) {
      return {
        dispatched: false,
        error: 'URL du worker de compilation externe absente ou non conforme (HTTPS requis en production).',
      };
    }
    if (token.length < 16) {
      return {
        dispatched: false,
        error: 'Jeton BUILD_WORKER_TOKEN absent ou trop court (minimum 16 caractères requis).',
      };
    }

    const storageKey = queuedArchiveStorageKey(build.id);
    const archiveSignedUrl = isDurableStorageConfigured()
      ? await createSignedStorageUrl(getArchivesBucket(), storageKey, 1800)
      : null;

    const now = new Date().toISOString();
    const nextAttempt = (job.attempts || 0) + 1;
    await persistQueueJobUpdate(job.buildId, {
      status: 'running',
      attempts: nextAttempt,
      lastError: undefined,
    });
    await persistBuildUpdate(job.buildId, {
      buildStatus: 'queued',
      attempts: nextAttempt,
      maxAttempts: job.maxAttempts,
      errorCode: undefined,
      errorOrigin: undefined,
      errorMessage: undefined,
      logs: [
        ...build.logs,
        {
          ts: now,
          stage: 'worker',
          level: 'info',
          message: 'Tâche transmise au worker de compilation externe sécurisé.',
        },
      ],
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const resp = await fetch(urlCheck.normalized, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          buildId: build.id,
          projectId: build.projectId,
          projectTitle: build.projectTitle,
          version: build.version,
          fileName: build.fileName,
          archiveSize: build.archiveSize,
          allowStaticWithoutPackageJson: job.allowStaticWithoutPackageJson,
          archiveStorageKey: storageKey,
          archiveSignedUrl,
          archivesBucket: getArchivesBucket(),
          buildsBucket: getBuildsBucket(),
          callbackUrl,
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const msg = `Le worker externe a refusé la tâche (HTTP ${resp.status}).`;
        await persistQueueJobUpdate(job.buildId, { status: 'failed', lastError: msg });
        await persistBuildUpdate(job.buildId, {
          buildStatus: 'failed',
          errorCode: 'server_error',
          errorOrigin: 'worker',
          errorMessage: msg,
          canRetry: true,
          finishedAt: new Date().toISOString(),
        });
        return { dispatched: false, error: msg };
      }
      return { dispatched: true };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Délai dépassé lors de la communication avec le worker externe.'
          : 'Impossible de joindre le worker de compilation externe.';
      await persistQueueJobUpdate(job.buildId, { status: 'failed', lastError: msg });
      await persistBuildUpdate(job.buildId, {
        buildStatus: 'failed',
        errorCode: 'server_error',
        errorOrigin: 'worker',
        errorMessage: msg,
        canRetry: true,
        finishedAt: new Date().toISOString(),
      });
      return { dispatched: false, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  function spawnWorkerForJob(job: BuildQueueJob): void {
    const build = getBuild(job.buildId);
    if (!build) {
      updateQueueJob(job.buildId, { status: 'failed', lastError: 'Build introuvable.' });
      return;
    }

    const nextAttempt = (job.attempts || 0) + 1;
    updateQueueJob(job.buildId, {
      status: 'running',
      attempts: nextAttempt,
      lastError: undefined,
    });
    updateBuild(job.buildId, {
      buildStatus: 'queued',
      attempts: nextAttempt,
      maxAttempts: job.maxAttempts,
      errorCode: undefined,
      errorOrigin: undefined,
      errorMessage: undefined,
    });

    try {
      fs.mkdirSync(path.join(os.tmpdir(), 'king-worker-home'), { recursive: true });
    } catch {
      // ignore
    }

    const child = spawn(process.execPath, [WORKER_SCRIPT, job.buildId], {
      cwd: process.cwd(),
      env: buildSafeWorkerEnv(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    activeWorkers.set(job.buildId, child);
    updateQueueJob(job.buildId, { workerPid: child.pid });

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 2000) {
        stderrBuf += chunk.toString('utf8').slice(0, 2000 - stderrBuf.length);
      }
    });

    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, WORKER_HARD_TIMEOUT_MS);

    const finalize = (code: number | null, signal: NodeJS.Signals | null, spawnErr?: string) => {
      clearTimeout(killTimer);
      activeWorkers.delete(job.buildId);

      const currentJob = getQueueJob(job.buildId);
      const currentBuild = getBuild(job.buildId);

      if (
        spawnErr ||
        timedOut ||
        (code !== 0 &&
          currentBuild &&
          currentBuild.buildStatus !== 'failed' &&
          currentBuild.buildStatus !== 'succeeded')
      ) {
        const reason = spawnErr
          ? `Impossible de démarrer le worker isolé : ${spawnErr}`
          : timedOut
            ? 'Délai maximal du worker de compilation dépassé (6 min).'
            : `Le worker de compilation s’est arrêté de façon inattendue (code ${code ?? 'inconnu'}${signal ? `, signal ${signal}` : ''})${stderrBuf.trim() ? ` : ${stderrBuf.trim().slice(0, 400)}` : ''}.`;
        recordServerError(`worker:${job.buildId}`, reason);
        if (currentJob && currentJob.status !== 'completed') {
          updateQueueJob(job.buildId, {
            status: 'failed',
            workerPid: undefined,
            lastError: reason,
          });
        }
        if (currentBuild) {
          updateBuild(job.buildId, {
            buildStatus: 'failed',
            errorCode: 'server_error',
            errorOrigin: 'worker',
            errorMessage: reason,
            canRetry: fs.existsSync(job.archivePath) || isDurableStorageConfigured(),
            finishedAt: new Date().toISOString(),
            logs: [
              ...currentBuild.logs,
              { ts: new Date().toISOString(), stage: 'worker', level: 'error', message: reason },
            ],
          });
        }
      }

      // Mirror completed local build artifacts & status to Supabase durable storage when configured
      if (isDurableStorageConfigured()) {
        void (async () => {
          const finalBuild = getBuild(job.buildId);
          const finalJob = getQueueJob(job.buildId);
          if (finalBuild?.buildStatus === 'succeeded') {
            await syncCompletedBuildArtifactsToStorage(finalBuild);
          }
          if (finalBuild) await upsertBuildDb(finalBuild);
          if (finalJob) await upsertQueueJobDb(finalJob, queuedArchiveStorageKey(finalJob.buildId));
        })();
      }

      setImmediate(() => dispatchQueue());
    };

    child.on('error', (err) => finalize(1, null, err.message));
    child.on('close', (code, signal) => finalize(code, signal));
  }

  function dispatchQueue(): void {
    if (!enableLocalWorker || isExternalWorkerConfigured()) return;
    if (activeWorkers.size >= MAX_CONCURRENT_BUILDS) return;
    const jobs = listQueueJobs();
    const queued = jobs.filter((j) => j.status === 'queued' && !activeWorkers.has(j.buildId));

    for (const job of queued) {
      if (activeWorkers.size >= MAX_CONCURRENT_BUILDS) break;
      spawnWorkerForJob(job);
    }
  }

  async function triggerBuildExecution(
    req: Request,
    job: BuildQueueJob,
    build: BuildRecord,
  ): Promise<BuildRecord> {
    if (isExternalWorkerConfigured()) {
      const callbackUrl = resolvePublicCallbackUrl(req, build.id);
      await dispatchExternalWorker(job, build, callbackUrl);
      return (await getBuildWithHydration(build.id)) ?? build;
    }
    if (enableLocalWorker && !isVercelServerless) {
      dispatchQueue();
      return (await getBuildWithHydration(build.id)) ?? build;
    }
    const durableArchiveMsg = isDurableStorageConfigured()
      ? 'L’archive est sauvegardée de façon durable dans Supabase Storage.'
      : 'Configurez Supabase Storage pour conserver l’archive durablement.';
    const msg = `La compilation automatique ne peut pas s’exécuter directement dans une fonction Vercel serverless. ${durableArchiveMsg} Configurez EXTERNAL_BUILD_WORKER_URL et BUILD_WORKER_TOKEN dans Vercel pour déclencher le worker de compilation externe.`;
    await persistQueueJobUpdate(job.buildId, {
      status: 'failed',
      lastError: msg,
    });
    const updated = await persistBuildUpdate(build.id, {
      buildStatus: 'failed',
      errorCode: 'server_error',
      errorOrigin: 'worker',
      errorMessage: msg,
      canRetry: isDurableStorageConfigured() || fs.existsSync(job.archivePath),
      finishedAt: new Date().toISOString(),
      logs: [
        ...build.logs,
        { ts: new Date().toISOString(), stage: 'worker', level: 'error', message: msg },
      ],
    });
    return updated ?? build;
  }

  function sanitizeUploadMeta(input: {
    fileName?: string;
    projectId?: string;
    projectTitle?: string;
    allowStatic?: boolean;
  }) {
    const rawFileName = String(input.fileName || 'project.zip');
    let decodedName = rawFileName;
    try {
      decodedName = decodeURIComponent(rawFileName);
    } catch {
      decodedName = rawFileName;
    }
    const safeFileName =
      path.basename(decodedName).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'project.zip';
    const reqProjectId = String(input.projectId || '').trim();
    const projectId = isValidId(reqProjectId) ? reqProjectId : generateProjectSlugId();
    const rawTitle = String(input.projectTitle || '');
    let projectTitle = safeFileName.replace(/\.zip$/i, '');
    try {
      const decoded = decodeURIComponent(rawTitle).trim();
      if (decoded) projectTitle = decoded.slice(0, 100);
    } catch {
      // keep fallback
    }
    return {
      safeFileName,
      projectId,
      projectTitle,
      allowStatic: Boolean(input.allowStatic),
    };
  }

  async function enqueueArchiveBuildRecord(
    req: Request,
    params: {
      buildId: string;
      projectId: string;
      projectTitle: string;
      version: number;
      safeFileName: string;
      archiveSize: number;
      archivePath: string;
      allowStatic: boolean;
    },
  ): Promise<BuildRecord> {
    const now = new Date().toISOString();
    const storageBackendLabel = isDurableStorageConfigured() ? 'stockage durable Supabase' : 'file locale';
    const record: BuildRecord = {
      id: params.buildId,
      projectId: params.projectId,
      projectTitle: params.projectTitle,
      version: params.version,
      fileName: params.safeFileName,
      archiveSize: params.archiveSize,
      mode: params.allowStatic ? 'static' : 'compiled',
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
      canRetry: true,
      attempts: 0,
      maxAttempts: MAX_BUILD_ATTEMPTS,
      logs: [
        {
          ts: now,
          stage: 'queue',
          level: 'info',
          message: `Archive « ${params.safeFileName} » (${(params.archiveSize / 1024).toFixed(1)} Ko) enregistrée dans la ${storageBackendLabel} (v${params.version}).`,
        },
      ],
      createdAt: now,
    };

    const job: BuildQueueJob = {
      buildId: params.buildId,
      projectId: params.projectId,
      version: params.version,
      archivePath: params.archivePath,
      allowStaticWithoutPackageJson: params.allowStatic,
      status: 'queued',
      attempts: 0,
      maxAttempts: MAX_BUILD_ATTEMPTS,
      createdAt: now,
      updatedAt: now,
    };

    await persistBuild(record);
    await persistQueueJob(job);

    recordSecurityEvent({
      eventType: 'admin_action',
      userId: req.authCtx?.userId,
      userEmail: req.authCtx?.email,
      ip: getClientIp(req),
      endpoint: req.path,
      method: req.method,
      riskScore: 10,
      decision: 'allowed',
      reason: `Upload ZIP accepté pour compilation (${params.safeFileName}, v${params.version}).`,
    });

    return triggerBuildExecution(req, job, record);
  }

  // ---------- Health, Client Info, Diagnostics, Queue ----------

  app.get('/api/health', (_req, res) => {
    const storageCheck = checkStorageWritable();
    const durableConfigured = isDurableStorageConfigured();
    res.json({
      ok: storageCheck.writable || durableConfigured,
      service: 'king-build-engine',
      mode: isProd ? 'production' : 'development',
      runtime: isVercelServerless ? 'vercel-serverless' : 'node-server',
      storageWritable: storageCheck.writable,
      durableStorageConfigured: durableConfigured,
      externalWorkerConfigured: isExternalWorkerConfigured(),
      activeWorkers: activeWorkers.size,
      time: new Date().toISOString(),
    });
  });

  app.get('/api/client-info', (req: Request, res: Response) => {
    res.setHeader(
      'Accept-CH',
      'Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version',
    );
    res.setHeader('Cache-Control', 'no-store');
    const detectedIp = getClientIp(req);
    const ip = detectedIp && detectedIp !== 'unknown' ? detectedIp : undefined;
    const cleanHeader = (val: string | string[] | undefined): string | undefined => {
      const s = Array.isArray(val) ? val[0] : val;
      if (!s) return undefined;
      const trimmed = s.replace(/^"|"$/g, '').trim();
      return trimmed || undefined;
    };
    const model = cleanHeader(req.headers['sec-ch-ua-model']);
    const platform = cleanHeader(req.headers['sec-ch-ua-platform']);
    const userAgent = cleanHeader(req.headers['user-agent']);
    res.json({ ip, model, platform, userAgent });
  });

  app.get('/api/diagnostics', adminApiLimiter, requireAdmin, async (_req: Request, res: Response) => {
    try {
      const [tools, storageCheck, builds, jobs, projects] = await Promise.all([
        probeBuildToolchain(),
        Promise.resolve(checkStorageWritable()),
        listBuildsWithHydration(),
        listQueueJobsWithHydration(),
        listSharedProjectsWithHydration(),
      ]);
      const cloudStorageConfigured = Boolean(
        process.env.GCS_BUCKET || process.env.S3_BUCKET || getSupabaseStatus().configured,
      );
      const supabaseAuthConfigured = isSupabaseAuthVerifierConfigured();
      const externalWorkerConfigured = isExternalWorkerConfigured();
      const durable = cloudStorageConfigured;
      const latest = builds[0] ?? null;
      const latestStage = latest?.logs?.[latest.logs.length - 1]?.stage ?? null;
      const mem = process.memoryUsage();
      const proxyConfigured = Boolean(
        process.env.HTTPS_PROXY ||
          process.env.HTTP_PROXY ||
          process.env.https_proxy ||
          process.env.http_proxy,
      );
      const caCertConfigured = Boolean(process.env.NODE_EXTRA_CA_CERTS || process.env.SSL_CERT_FILE);
      const isCloudRun = Boolean(process.env.K_SERVICE || process.env.K_REVISION);

      const warningParts: string[] = [];
      if (!storageCheck.writable && !durable) {
        warningParts.push(`Disque non accessible en écriture : ${storageCheck.error || 'erreur inconnue'}`);
      } else if (!durable) {
        warningParts.push(
          'Stockage local éphémère (disque conteneur). Configurez Supabase Storage (URL + Service Role Key) pour une persistance durable.',
        );
      }
      if (isVercelServerless && !externalWorkerConfigured) {
        warningParts.push(
          'Environnement Vercel serverless détecté sans worker externe : configurez EXTERNAL_BUILD_WORKER_URL et BUILD_WORKER_TOKEN pour la compilation complète.',
        );
      }

      const payload: ServerDiagnostics = {
        server: {
          status: 'ok',
          mode: isProd ? 'production' : 'development',
          uptimeSeconds: Math.round(process.uptime()),
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
          memoryUsedMb: Math.round(mem.rss / (1024 * 1024)),
          memoryTotalMb: Math.round(os.totalmem() / (1024 * 1024)),
          maxArchiveMb: Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024)),
          isCloudRun,
          proxyConfigured,
          caCertConfigured,
        },
        engine: {
          architecture: 'isolated-worker-process',
          status: externalWorkerConfigured
            ? 'external'
            : activeWorkers.size > 0
              ? 'busy'
              : 'idle',
          activeWorkers: activeWorkers.size,
          maxConcurrentWorkers: MAX_CONCURRENT_BUILDS,
          queuedJobs: jobs.filter((j) => j.status === 'queued').length,
          runningJobs: jobs.filter((j) => j.status === 'running').length,
          externalWorkerConfigured,
        },
        tools,
        storage: {
          backend: cloudStorageConfigured ? 'cloud' : 'local-disk',
          writable: storageCheck.writable,
          durable,
          cloudStorageConfigured,
          supabaseAuthConfigured,
          totalBuilds: builds.length,
          publishedProjects: projects.filter((p) => p.isPublished).length,
          totalBytes: getStorageTotalBytes(),
          warning: warningParts.length > 0 ? warningParts.join(' ') : null,
        },
        lastServerError: getLastServerError(),
        latestBuild: latest
          ? {
              id: latest.id,
              projectTitle: latest.projectTitle,
              version: latest.version,
              fileName: latest.fileName,
              buildStatus: latest.buildStatus,
              publishStatus: latest.publishStatus,
              framework: latest.framework,
              packageManager: latest.packageManager,
              errorCode: latest.errorCode,
              errorMessage: latest.errorMessage,
              errorOrigin: latest.errorOrigin,
              currentStage: latestStage,
              lastBuiltAt: latest.lastBuiltAt,
              logs: latest.logs,
            }
          : null,
      };
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la collecte du diagnostic.';
      recordServerError('diagnostics', msg);
      res.status(500).json({
        errorCode: 'server_error',
        errorOrigin: 'server',
        error: isProd ? 'Erreur serveur lors du diagnostic.' : msg,
      });
    }
  });

  app.get('/api/queue', adminApiLimiter, requireAdmin, async (_req: Request, res: Response) => {
    const jobs = await listQueueJobsWithHydration();
    res.json(jobs);
  });

  // ---------- External Worker Callback (strict Bearer token check, BEFORE express.json limit override) ----------

  app.post(
    '/api/internal/builds/:buildId/callback',
    express.json({ limit: '4mb' }),
    async (req: Request, res: Response) => {
      if (getWorkerBearerToken().length < 16) {
        res.status(503).json({ error: 'Worker externe non configuré (BUILD_WORKER_TOKEN absent).' });
        return;
      }
      if (!verifyWorkerBearerToken(req.headers.authorization)) {
        res.status(401).json({ error: 'Jeton worker invalide.' });
        return;
      }
      const buildId = req.params.buildId;
      if (!isValidId(buildId)) {
        res.status(400).json({ error: 'Identifiant de build invalide.' });
        return;
      }
      const existing = await getBuildWithHydration(buildId);
      if (!existing) {
        res.status(404).json({ error: 'Build introuvable.' });
        return;
      }

      const body = (req.body || {}) as Partial<BuildRecord> & {
        sourceManifest?: SourceTreeManifest;
      };
      const allowedStatuses = new Set(['queued', 'installing', 'building', 'verifying', 'succeeded', 'failed']);
      if (!body.buildStatus || !allowedStatuses.has(body.buildStatus)) {
        res.status(400).json({ error: 'Statut de build invalide.' });
        return;
      }

      const sanitizedLogs: BuildLogEntry[] = Array.isArray(body.logs)
        ? body.logs.slice(-400).map((entry) => ({
            ts: typeof entry?.ts === 'string' ? entry.ts : new Date().toISOString(),
            stage: entry?.stage || 'worker',
            level: entry?.level === 'warn' || entry?.level === 'error' ? entry.level : 'info',
            message: String(entry?.message || '').slice(0, 1000),
          }))
        : existing.logs;

      const allowedFrameworks = new Set<string>([
        'vite-react',
        'vite-vue',
        'vite-svelte',
        'vite',
        'nextjs',
        'cra',
        'astro',
        'angular',
        'static',
        'unknown',
      ]);
      const patch: Partial<BuildRecord> = {
        buildStatus: body.buildStatus,
        logs: sanitizedLogs,
        errorCode: body.errorCode,
        errorOrigin: body.errorOrigin,
        errorMessage: typeof body.errorMessage === 'string' ? body.errorMessage.slice(0, 2000) : undefined,
        framework:
          typeof body.framework === 'string' && allowedFrameworks.has(body.framework)
            ? (body.framework as BuildRecord['framework'])
            : existing.framework,
        packageManager:
          body.packageManager === 'pnpm' ||
          body.packageManager === 'yarn' ||
          body.packageManager === 'bun' ||
          body.packageManager === 'npm'
            ? body.packageManager
            : existing.packageManager,
        detectedTitle:
          typeof body.detectedTitle === 'string' ? body.detectedTitle.slice(0, 120) : existing.detectedTitle,
        detectedDescription:
          typeof body.detectedDescription === 'string'
            ? body.detectedDescription.slice(0, 2000)
            : existing.detectedDescription,
        detectedTechStack: Array.isArray(body.detectedTechStack)
          ? body.detectedTechStack.map(String).slice(0, 20)
          : existing.detectedTechStack,
        detectedVersions:
          body.detectedVersions && typeof body.detectedVersions === 'object'
            ? body.detectedVersions
            : existing.detectedVersions,
        entryFile:
          typeof body.entryFile === 'string' && !body.entryFile.includes('..')
            ? body.entryFile.slice(0, 120)
            : existing.entryFile,
        outputStats: body.outputStats ?? existing.outputStats,
        sourceStats: body.sourceStats ?? existing.sourceStats,
        hasSourceArchive:
          typeof body.hasSourceArchive === 'boolean'
            ? body.hasSourceArchive
            : existing.hasSourceArchive,
        previewUrl:
          body.buildStatus === 'succeeded' ? `/previews/${buildId}/` : existing.previewUrl,
        lastBuiltAt:
          body.buildStatus === 'succeeded' ? new Date().toISOString() : existing.lastBuiltAt,
        finishedAt:
          body.buildStatus === 'succeeded' || body.buildStatus === 'failed'
            ? new Date().toISOString()
            : existing.finishedAt,
        canRetry: body.buildStatus === 'failed',
      };

      const updated = await persistBuildUpdate(buildId, patch);
      if (body.buildStatus === 'succeeded') {
        await persistQueueJobUpdate(buildId, { status: 'completed', lastError: undefined });
      } else if (body.buildStatus === 'failed') {
        await persistQueueJobUpdate(buildId, {
          status: 'failed',
          lastError: patch.errorMessage || 'Compilation échouée (worker externe).',
        });
      }

      if (body.sourceManifest && isDurableStorageConfigured()) {
        await uploadStorageObject(
          getBuildsBucket(),
          buildSourceManifestStorageKey(existing.projectId, existing.version),
          Buffer.from(JSON.stringify(body.sourceManifest), 'utf8'),
          'application/json',
        );
      }

      res.json({ ok: true, buildStatus: updated?.buildStatus });
    },
  );

  // ---------- Raw Binary / Chunked Upload Routes (BEFORE global express.json) ----------

  app.post(
    '/api/builds/upload/init',
    requireSafeOriginHeader,
    uploadLimiter,
    requireAdmin,
    express.json({ limit: '16kb' }),
    async (req: Request, res: Response) => {
      pruneExpiredLocalUploadSessions();
      const body = (req.body || {}) as {
        fileName?: string;
        totalSize?: number;
        totalChunks?: number;
        projectId?: string;
        projectTitle?: string;
        allowStaticWithoutPackageJson?: boolean;
      };
      const totalSize = Number(body.totalSize);
      const totalChunks = Number(body.totalChunks);
      if (!Number.isFinite(totalSize) || totalSize <= 0 || !Number.isInteger(totalSize)) {
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'client',
          error: 'Taille totale de l’archive invalide.',
        });
        return;
      }
      if (totalSize > MAX_ARCHIVE_BYTES) {
        const maxMb = Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024));
        res.status(413).json({
          errorCode: 'archive_too_large',
          errorOrigin: 'archive',
          error: `Archive trop volumineuse (${(totalSize / (1024 * 1024)).toFixed(1)} Mo, limite serveur : ${maxMb} Mo).`,
        });
        return;
      }
      const expectedMinChunks = Math.ceil(totalSize / CHUNK_UPLOAD_BYTES);
      if (
        !Number.isInteger(totalChunks) ||
        totalChunks < expectedMinChunks ||
        totalChunks > MAX_CHUNK_COUNT
      ) {
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'client',
          error: 'Nombre de segments d’upload invalide.',
        });
        return;
      }

      const meta = sanitizeUploadMeta({
        fileName: body.fileName,
        projectId: body.projectId,
        projectTitle: body.projectTitle,
        allowStatic: body.allowStaticWithoutPackageJson,
      });
      const uploadId = `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;

      if (!isDurableStorageConfigured()) {
        const sessionDir = getUploadSessionDir(uploadId);
        if (!sessionDir) {
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: 'Impossible de créer la session de téléversement.',
          });
          return;
        }
        try {
          ensureStorageDirs();
          fs.mkdirSync(sessionDir, { recursive: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erreur disque';
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: `Impossible de réserver l’espace temporaire : ${msg}`,
          });
          return;
        }
      }

      const now = Date.now();
      const saved = await saveUploadSession({
        uploadId,
        userId: req.authCtx!.userId,
        fileName: meta.safeFileName,
        projectId: meta.projectId,
        projectTitle: meta.projectTitle,
        allowStatic: meta.allowStatic,
        totalSize,
        totalChunks,
        receivedChunks: {},
        createdAtMs: now,
        updatedAtMs: now,
      });
      if (!saved) {
        res.status(503).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: 'Impossible d’enregistrer la session d’upload dans le stockage durable (vérifiez la migration 007 dans Supabase).',
        });
        return;
      }

      res.status(201).json({
        uploadId,
        chunkSize: CHUNK_UPLOAD_BYTES,
        totalChunks,
        durable: isDurableStorageConfigured(),
      });
    },
  );

  app.put(
    '/api/builds/upload/:uploadId/chunk/:index',
    requireSafeOriginHeader,
    chunkLimiter,
    requireAdmin,
    express.raw({
      type: () => true,
      limit: '6mb',
    }),
    async (req: Request, res: Response) => {
      const uploadId = req.params.uploadId;
      const idx = Number(req.params.index);
      const session = await loadUploadSession(uploadId);
      if (!session || session.userId !== req.authCtx?.userId) {
        res.status(404).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'server',
          error: 'Session d’upload introuvable ou expirée.',
        });
        return;
      }
      if (!Number.isInteger(idx) || idx < 0 || idx >= session.totalChunks) {
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'client',
          error: 'Index de segment invalide.',
        });
        return;
      }
      const chunkBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunkBuf.length === 0 || chunkBuf.length > CHUNK_UPLOAD_BYTES) {
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'client',
          error: 'Taille de segment invalide.',
        });
        return;
      }
      if (idx === 0 && !isZipMagicBytes(chunkBuf)) {
        await cleanupUploadSession(uploadId);
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'archive',
          error: 'Le fichier envoyé n’est pas une archive ZIP valide (signature binaire incorrecte).',
        });
        return;
      }
      let currentSum = 0;
      for (const [k, sz] of Object.entries(session.receivedChunks)) {
        if (Number(k) !== idx) currentSum += sz;
      }
      if (
        currentSum + chunkBuf.length > session.totalSize ||
        currentSum + chunkBuf.length > MAX_ARCHIVE_BYTES
      ) {
        await cleanupUploadSession(uploadId);
        res.status(413).json({
          errorCode: 'archive_too_large',
          errorOrigin: 'archive',
          error: 'La taille cumulée des segments dépasse la taille annoncée de l’archive.',
        });
        return;
      }

      if (isDurableStorageConfigured()) {
        const uploaded = await uploadStorageObject(
          getArchivesBucket(),
          chunkStorageKey(uploadId, idx),
          chunkBuf,
          'application/octet-stream',
        );
        if (!uploaded) {
          res.status(502).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: `Échec de l’envoi durable du segment ${idx + 1} vers Supabase Storage.`,
          });
          return;
        }
      } else {
        const sessionDir = getUploadSessionDir(uploadId);
        const partPath = sessionDir ? resolveConfinedPath(sessionDir, `chunk_${idx}.part`) : null;
        if (!partPath) {
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: 'Chemin de segment invalide.',
          });
          return;
        }
        try {
          fs.mkdirSync(sessionDir!, { recursive: true });
          fs.writeFileSync(partPath, chunkBuf);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erreur d’écriture disque';
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: `Échec d’enregistrement du segment ${idx + 1} : ${msg}`,
          });
          return;
        }
      }

      session.receivedChunks[idx] = chunkBuf.length;
      session.updatedAtMs = Date.now();
      const saved = await saveUploadSession(session);
      if (!saved) {
        res.status(503).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: `Échec de mise à jour de la session pour le segment ${idx + 1}.`,
        });
        return;
      }
      const receivedBytes = currentSum + chunkBuf.length;
      res.status(200).json({
        ok: true,
        index: idx,
        receivedChunks: Object.keys(session.receivedChunks).length,
        receivedBytes,
      });
    },
  );

  app.post(
    '/api/builds/upload/:uploadId/complete',
    requireSafeOriginHeader,
    uploadLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const uploadId = req.params.uploadId;
      const session = await loadUploadSession(uploadId);
      if (!session || session.userId !== req.authCtx?.userId) {
        res.status(404).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'server',
          error: 'Session d’upload introuvable ou expirée.',
        });
        return;
      }
      for (let i = 0; i < session.totalChunks; i += 1) {
        if (!(i in session.receivedChunks)) {
          res.status(400).json({
            errorCode: 'invalid_archive',
            errorOrigin: 'client',
            error: `Segment manquant (${i + 1}/${session.totalChunks}). Veuillez réessayer l’envoi.`,
          });
          return;
        }
      }

      const buildId = generateBuildId();
      const version = await getNextVersionDurable(session.projectId);
      const archivePath = getQueuedArchivePath(buildId);
      if (!archivePath) {
        await cleanupUploadSession(uploadId);
        res.status(500).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: 'Impossible de réserver un emplacement sécurisé pour l’archive.',
        });
        return;
      }

      const sessionDir = getUploadSessionDir(uploadId);
      let totalWritten = 0;
      let firstFour: Buffer = Buffer.alloc(0);
      let outFd: number | null = null;
      try {
        ensureStorageDirs();
        outFd = fs.openSync(archivePath, 'w');
        for (let i = 0; i < session.totalChunks; i += 1) {
          let partBuf: Buffer | null = null;
          if (isDurableStorageConfigured()) {
            partBuf = await downloadStorageObject(getArchivesBucket(), chunkStorageKey(uploadId, i));
          } else if (sessionDir) {
            const partPath = resolveConfinedPath(sessionDir, `chunk_${i}.part`);
            if (partPath && fs.existsSync(partPath)) {
              partBuf = fs.readFileSync(partPath);
            }
          }
          if (!partBuf) {
            throw new Error(`Segment ${i + 1} introuvable dans le stockage.`);
          }
          if (i === 0) {
            firstFour = Buffer.from(partBuf.subarray(0, 4));
          }
          totalWritten += partBuf.length;
          if (totalWritten > MAX_ARCHIVE_BYTES) {
            throw new Error('Archive assemblée dépassant la limite autorisée.');
          }
          fs.writeSync(outFd, partBuf);
        }
        fs.closeSync(outFd);
        outFd = null;
      } catch (err) {
        if (outFd !== null) {
          try { fs.closeSync(outFd); } catch { /* ignore */ }
        }
        try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch { /* ignore */ }
        await cleanupUploadSession(uploadId);
        const msg = err instanceof Error ? err.message : 'Erreur d’assemblage';
        recordServerError('upload-assemble', msg);
        res.status(500).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: `Échec de l’assemblage de l’archive : ${msg}`,
        });
        return;
      }

      if (totalWritten !== session.totalSize || !isZipMagicBytes(firstFour)) {
        try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch { /* ignore */ }
        await cleanupUploadSession(uploadId);
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'archive',
          error: !isZipMagicBytes(firstFour)
            ? 'Le fichier envoyé n’est pas une archive ZIP valide (signature binaire incorrecte).'
            : 'Archive incomplète après assemblage. Veuillez relancer l’importation.',
        });
        return;
      }

      if (isDurableStorageConfigured()) {
        try {
          const assembledBuf = fs.readFileSync(archivePath);
          const uploadedArchive = await uploadStorageObject(
            getArchivesBucket(),
            queuedArchiveStorageKey(buildId),
            assembledBuf,
            'application/zip',
            60_000,
          );
          if (!uploadedArchive) {
            try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch { /* ignore */ }
            await cleanupUploadSession(uploadId);
            res.status(502).json({
              errorCode: 'storage_error',
              errorOrigin: 'storage',
              error: 'Échec de sauvegarde durable de l’archive assemblée dans Supabase Storage.',
            });
            return;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erreur de lecture';
          await cleanupUploadSession(uploadId);
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: `Impossible de téléverser l’archive assemblée : ${msg}`,
          });
          return;
        }
      }

      const record = await enqueueArchiveBuildRecord(req, {
        buildId,
        projectId: session.projectId,
        projectTitle: session.projectTitle,
        version,
        safeFileName: session.fileName,
        archiveSize: totalWritten,
        archivePath,
        allowStatic: session.allowStatic,
      });
      await cleanupUploadSession(uploadId);
      res.status(202).json(record);
    },
  );

  app.delete(
    '/api/builds/upload/:uploadId',
    requireSafeOriginHeader,
    requireAdmin,
    async (req: Request, res: Response) => {
      const uploadId = req.params.uploadId;
      const session = await loadUploadSession(uploadId);
      if (session && session.userId === req.authCtx?.userId) {
        await cleanupUploadSession(uploadId);
      }
      res.status(204).end();
    },
  );

  app.post(
    '/api/builds/upload',
    requireSafeOriginHeader,
    uploadLimiter,
    requireAdmin,
    express.raw({
      type: () => true,
      limit: `${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024)) + 2}mb`,
    }),
    async (req: Request, res: Response) => {
      const rawBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (rawBuffer.length === 0) {
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'archive',
          error: 'Aucune donnée reçue pour l’archive ZIP (corps de requête vide).',
        });
        return;
      }

      if (rawBuffer.length > MAX_ARCHIVE_BYTES) {
        const maxMb = Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024));
        recordSecurityEvent({
          eventType: 'zip_rejected',
          userId: req.authCtx?.userId,
          userEmail: req.authCtx?.email,
          ip: getClientIp(req),
          endpoint: req.path,
          method: req.method,
          riskScore: 30,
          decision: 'denied',
          reason: `Archive rejetée : taille excessive (${rawBuffer.length} octets).`,
        });
        res.status(413).json({
          errorCode: 'archive_too_large',
          errorOrigin: 'archive',
          error: `Archive trop volumineuse (${(rawBuffer.length / (1024 * 1024)).toFixed(1)} Mo, limite serveur : ${maxMb} Mo).`,
        });
        return;
      }

      if (!isZipMagicBytes(rawBuffer)) {
        recordSecurityEvent({
          eventType: 'zip_rejected',
          userId: req.authCtx?.userId,
          userEmail: req.authCtx?.email,
          ip: getClientIp(req),
          endpoint: req.path,
          method: req.method,
          riskScore: 40,
          decision: 'denied',
          reason: 'Archive rejetée : signature binaire ZIP invalide.',
        });
        res.status(400).json({
          errorCode: 'invalid_archive',
          errorOrigin: 'archive',
          error: 'Le fichier envoyé n’est pas une archive ZIP valide (signature binaire incorrecte).',
        });
        return;
      }

      const meta = sanitizeUploadMeta({
        fileName: String(req.headers['x-file-name'] || 'project.zip'),
        projectId: String(req.headers['x-project-id'] || '').trim(),
        projectTitle: String(req.headers['x-project-title'] || ''),
        allowStatic: String(req.headers['x-allow-static'] || '') === '1',
      });

      const buildId = generateBuildId();
      const version = await getNextVersionDurable(meta.projectId);
      const archivePath = getQueuedArchivePath(buildId);

      if (!archivePath) {
        recordServerError('upload', 'Chemin de stockage de file invalide.');
        res.status(500).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: 'Impossible de réserver un emplacement sécurisé pour l’archive.',
        });
        return;
      }

      if (isDurableStorageConfigured()) {
        const uploaded = await uploadStorageObject(
          getArchivesBucket(),
          queuedArchiveStorageKey(buildId),
          rawBuffer,
          'application/zip',
          60_000,
        );
        if (!uploaded) {
          res.status(502).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: 'Échec de sauvegarde durable de l’archive dans Supabase Storage.',
          });
          return;
        }
      }

      try {
        ensureStorageDirs();
        fs.writeFileSync(archivePath, rawBuffer);
      } catch (err) {
        if (!isDurableStorageConfigured()) {
          const msg = err instanceof Error ? err.message : 'Erreur d’écriture disque';
          recordServerError('upload-storage', msg);
          res.status(500).json({
            errorCode: 'storage_error',
            errorOrigin: 'storage',
            error: `Échec de l’écriture de l’archive sur le disque serveur : ${msg}`,
          });
          return;
        }
      }

      const record = await enqueueArchiveBuildRecord(req, {
        buildId,
        projectId: meta.projectId,
        projectTitle: meta.projectTitle,
        version,
        safeFileName: meta.safeFileName,
        archiveSize: rawBuffer.length,
        archivePath,
        allowStatic: meta.allowStatic,
      });
      res.status(202).json(record);
    },
  );

  app.post(
    '/api/builds/:buildId/retry',
    requireSafeOriginHeader,
    uploadLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const buildId = req.params.buildId;
      if (!isValidId(buildId)) {
        res.status(400).json({ errorCode: 'server_error', errorOrigin: 'client', error: 'Identifiant de build invalide.' });
        return;
      }
      const build = await getBuildWithHydration(buildId);
      if (!build) {
        res.status(404).json({ errorCode: 'server_error', errorOrigin: 'server', error: 'Build introuvable.' });
        return;
      }
      if (build.buildStatus !== 'failed') {
        res.status(409).json({
          errorCode: 'server_error',
          errorOrigin: 'server',
          error: 'Seule une compilation en échec peut être relancée.',
        });
        return;
      }
      const archivePath = getQueuedArchivePath(buildId);
      const localExists = Boolean(archivePath && fs.existsSync(archivePath));
      let archiveAvailable = localExists;
      if (!localExists && archivePath && isDurableStorageConfigured()) {
        archiveAvailable = await ensureRemoteObjectLocal(
          getArchivesBucket(),
          queuedArchiveStorageKey(buildId),
          archivePath,
        );
      }
      if (!archivePath || !archiveAvailable) {
        res.status(410).json({
          errorCode: 'storage_error',
          errorOrigin: 'storage',
          error: 'Archive source expirée ou introuvable. Réimportez le fichier ZIP.',
        });
        return;
      }

      const now = new Date().toISOString();
      const allowStatic = req.headers['x-allow-static'] === '1' || build.mode === 'static';
      const existingJob = await getQueueJobWithHydration(buildId);
      const job: BuildQueueJob = {
        buildId,
        projectId: build.projectId,
        version: build.version,
        archivePath,
        allowStaticWithoutPackageJson: allowStatic,
        status: 'queued',
        attempts: 0,
        maxAttempts: existingJob?.maxAttempts ?? MAX_BUILD_ATTEMPTS,
        createdAt: existingJob?.createdAt ?? now,
        updatedAt: now,
      };
      await persistQueueJob(job);
      const updated = (await persistBuildUpdate(buildId, {
        buildStatus: 'queued',
        errorCode: undefined,
        errorOrigin: undefined,
        errorMessage: undefined,
        canRetry: true,
        logs: [
          ...build.logs,
          {
            ts: now,
            stage: 'queue',
            level: 'info',
            message: 'Nouvelle tentative demandée manuellement : tâche replacée en file d’attente.',
          },
        ],
      }))!;

      const finalRecord = await triggerBuildExecution(req, job, updated);
      res.status(202).json(finalRecord);
    },
  );

  // ---------- JSON Parser & Auth/Security Routes ----------

  app.use('/api', express.json({ limit: '2mb' }));
  app.use('/api', rejectDangerousJsonKeys);

  registerAuthAndSecurityRoutes(app);

  // ---------- Builds CRUD & Publishing ----------

  app.get('/api/builds', adminApiLimiter, requireAdmin, async (req: Request, res: Response) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    if (projectId && !isValidId(projectId)) {
      res.status(400).json({ error: 'Identifiant de projet invalide.' });
      return;
    }
    const builds = await listBuildsWithHydration(projectId);
    res.json(builds);
  });

  app.get('/api/builds/:buildId', adminApiLimiter, requireAdmin, async (req: Request, res: Response) => {
    const buildId = req.params.buildId;
    if (!isValidId(buildId)) {
      res.status(400).json({ error: 'Identifiant de build invalide.' });
      return;
    }
    const build = await getBuildWithHydration(buildId);
    if (!build) {
      res.status(404).json({ error: 'Build introuvable.' });
      return;
    }
    res.json(build);
  });

  app.post(
    '/api/builds/:buildId/publish',
    requireSafeOriginHeader,
    adminApiLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const buildId = req.params.buildId;
      if (!isValidId(buildId)) {
        res.status(400).json({ errorCode: 'publish_error', error: 'Identifiant de build invalide.' });
        return;
      }
      const build = await getBuildWithHydration(buildId);
      if (!build) {
        res.status(404).json({ errorCode: 'publish_error', error: 'Build introuvable.' });
        return;
      }
      const ready = await ensureBuildOutputLocal(build);
      if (!ready.ok) {
        res.status(409).json({
          errorCode: 'publish_error',
          error:
            build.buildStatus === 'failed'
              ? 'Impossible de publier ce projet : la compilation a échoué.'
              : 'Impossible de publier ce projet : la compilation n’est pas terminée ou le fichier d’entrée est absent.',
        });
        return;
      }

      const now = new Date().toISOString();
      const projectBuilds = await listBuildsWithHydration(build.projectId);
      for (const prev of projectBuilds) {
        if (prev.id !== build.id && prev.publishStatus === 'published') {
          await persistBuildUpdate(prev.id, { publishStatus: 'unpublished' });
        }
      }

      const updated = (await persistBuildUpdate(build.id, {
        publishStatus: 'published',
        publishedAt: now,
        logs: [
          ...build.logs,
          {
            ts: now,
            stage: 'publish',
            level: 'info',
            message: `Build v${build.version} publié et accessible via ${build.previewUrl}`,
          },
        ],
      }))!;

      const body = (req.body ?? {}) as Partial<SharedProjectSnapshot>;
      const existingSnap = await getSharedProjectWithHydration(build.projectId);
      const snapshot: SharedProjectSnapshot = {
        id: build.projectId,
        title: String(body.title || existingSnap?.title || build.detectedTitle || build.projectTitle).slice(0, 120),
        subtitle: String(
          body.subtitle ||
            existingSnap?.subtitle ||
            `${build.framework === 'vite-react' ? 'React · Vite' : build.framework}`,
        ).slice(0, 120),
        category: String(body.category || existingSnap?.category || 'Productivité'),
        type: body.type === 'website' ? 'website' : existingSnap?.type ?? 'application',
        artworkKey: String(body.artworkKey || existingSnap?.artworkKey || 'gestionPwa'),
        description: String(
          body.description ||
            existingSnap?.description ||
            build.detectedDescription ||
            `Projet compilé avec succès (${build.detectedTechStack.join(', ') || build.framework}).`,
        ).slice(0, 4000),
        objectives: String(
          body.objectives || existingSnap?.objectives || 'Application réelle compilée et hébergée par KING.',
        ).slice(0, 2000),
        features:
          Array.isArray(body.features) && body.features.length > 0
            ? body.features.map((f) => String(f)).slice(0, 20)
            : existingSnap?.features ?? ['Build réel isolé', 'Ressources préservées', 'Preview multi-appareils'],
        techStack:
          Array.isArray(body.techStack) && body.techStack.length > 0
            ? body.techStack.map((t) => String(t)).slice(0, 10)
            : build.detectedTechStack.length > 0
              ? build.detectedTechStack
              : ['React', 'TypeScript', 'Vite'],
        promptText: String(body.promptText || existingSnap?.promptText || ''),
        codeSnippet: String(body.codeSnippet || existingSnap?.codeSnippet || ''),
        hasDemo: true,
        demoType: String(body.demoType || existingSnap?.demoType || 'gestionPwa'),
        demoUrl: updated.previewUrl ?? undefined,
        demoAccessMode: body.demoAccessMode || existingSnap?.demoAccessMode || 'everyone',
        allowedDemoUserIds: Array.isArray(body.allowedDemoUserIds)
          ? body.allowedDemoUserIds.map(String)
          : existingSnap?.allowedDemoUserIds ?? [],
        allowDownload:
          typeof body.allowDownload === 'boolean'
            ? body.allowDownload
            : existingSnap?.allowDownload ?? true,
        isPublished: true,
        status: body.status || existingSnap?.status || 'completed',
        linkedClientId: body.linkedClientId ?? existingSnap?.linkedClientId,
        linkedClientName: body.linkedClientName ?? existingSnap?.linkedClientName,
        linkedRequestId: body.linkedRequestId ?? existingSnap?.linkedRequestId,
        createdAt: existingSnap?.createdAt || updated.createdAt,
        updatedAt: now,
        archived: false,
        baseLikes: existingSnap?.baseLikes ?? 0,
        buildId: updated.id,
        buildVersion: updated.version,
        buildStatus: updated.buildStatus,
        publishStatus: 'published',
        previewUrl: updated.previewUrl!,
        lastBuiltAt: updated.lastBuiltAt,
        framework: updated.framework,
        packageManager: updated.packageManager,
        hasSourceArchive: Boolean(updated.hasSourceArchive),
        sourceFileCount: updated.sourceStats?.totalFiles ?? 0,
      };
      await persistSharedProject(snapshot);

      recordSecurityEvent({
        eventType: 'admin_action',
        userId: req.authCtx?.userId,
        userEmail: req.authCtx?.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 5,
        decision: 'allowed',
        reason: `Publication du projet ${snapshot.id} (build ${updated.id}, v${updated.version}).`,
      });
      res.json({ build: updated, project: snapshot });
    },
  );

  app.post(
    '/api/builds/:buildId/unpublish',
    requireSafeOriginHeader,
    adminApiLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const buildId = req.params.buildId;
      if (!isValidId(buildId)) {
        res.status(400).json({ errorCode: 'publish_error', error: 'Identifiant de build invalide.' });
        return;
      }
      const build = await getBuildWithHydration(buildId);
      if (!build) {
        res.status(404).json({ errorCode: 'publish_error', error: 'Build introuvable.' });
        return;
      }
      const updated = (await persistBuildUpdate(build.id, { publishStatus: 'unpublished' }))!;
      const existingSnap = await getSharedProjectWithHydration(build.projectId);
      if (existingSnap && existingSnap.buildId === build.id) {
        await persistSharedProject({
          ...existingSnap,
          isPublished: false,
          publishStatus: 'unpublished',
          updatedAt: new Date().toISOString(),
        });
      }
      recordSecurityEvent({
        eventType: 'admin_action',
        userId: req.authCtx?.userId,
        userEmail: req.authCtx?.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 5,
        decision: 'allowed',
        reason: `Dépublication du build ${build.id}.`,
      });
      res.json({ build: updated });
    },
  );

  app.delete(
    '/api/builds/:buildId',
    requireSafeOriginHeader,
    adminApiLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const buildId = req.params.buildId;
      if (!isValidId(buildId)) {
        res.status(400).json({ error: 'Identifiant de build invalide.' });
        return;
      }
      const build = await getBuildWithHydration(buildId);
      if (!build) {
        res.status(404).json({ error: 'Build introuvable.' });
        return;
      }
      deleteBuildFilesAndRecord(buildId);
      if (isDurableStorageConfigured()) {
        await Promise.all([
          deleteBuildDb(buildId),
          deleteQueueJobDb(buildId),
          deleteStorageObjects(getArchivesBucket(), [
            queuedArchiveStorageKey(buildId),
            buildSourceArchiveStorageKey(build.projectId, build.version),
          ]),
          deleteStoragePrefix(getBuildsBucket(), buildOutputStoragePrefix(build.projectId, build.version)),
          deleteStoragePrefix(getBuildsBucket(), `sources/${build.projectId}/v${build.version}`),
        ]);
      }
      const snap = await getSharedProjectWithHydration(build.projectId);
      if (snap && snap.buildId === buildId) {
        await removeSharedProject(build.projectId);
      }
      recordSecurityEvent({
        eventType: 'admin_action',
        userId: req.authCtx?.userId,
        userEmail: req.authCtx?.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'allowed',
        reason: `Suppression du build ${buildId} (projet ${build.projectId}).`,
      });
      res.json({ ok: true });
    },
  );

  // ---------- Shared Projects CRUD ----------

  app.get('/api/projects', async (req: Request, res: Response) => {
    const all = await listSharedProjectsWithHydration();
    if (req.authCtx?.role === 'admin') {
      res.json(all);
      return;
    }
    const filtered = all.filter((snap) => canAccessProjectByAuth(snap, req).allowed);
    res.json(filtered);
  });

  app.put(
    '/api/projects/:projectId',
    requireSafeOriginHeader,
    adminApiLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const projectId = req.params.projectId;
      if (!isValidId(projectId)) {
        res.status(400).json({ error: 'Identifiant de projet invalide.' });
        return;
      }
      const body = (req.body ?? {}) as Partial<SharedProjectSnapshot>;
      const existing = await getSharedProjectWithHydration(projectId);
      const buildId = body.buildId || existing?.buildId;
      if (!buildId || !isValidId(buildId)) {
        res.status(400).json({ error: 'Aucun build valide associé à ce projet.' });
        return;
      }
      const build = await getBuildWithHydration(buildId);
      if (!build) {
        res.status(404).json({ error: 'Build associé introuvable.' });
        return;
      }
      const wantPublished = body.isPublished ?? existing?.isPublished ?? false;
      if (wantPublished && !(await ensureBuildOutputLocal(build)).ok) {
        res.status(409).json({
          errorCode: 'publish_error',
          error: 'Impossible de publier ce projet tant que sa compilation n’a pas réussi.',
        });
        return;
      }

      const now = new Date().toISOString();
      const updated: SharedProjectSnapshot = {
        id: projectId,
        title: String(body.title ?? existing?.title ?? build.projectTitle).slice(0, 120),
        subtitle: String(body.subtitle ?? existing?.subtitle ?? 'Application web').slice(0, 120),
        category: String(body.category ?? existing?.category ?? 'Productivité'),
        type: body.type === 'website' ? 'website' : existing?.type ?? 'application',
        artworkKey: String(body.artworkKey ?? existing?.artworkKey ?? 'gestionPwa'),
        description: String(body.description ?? existing?.description ?? '').slice(0, 4000),
        objectives: String(body.objectives ?? existing?.objectives ?? '').slice(0, 2000),
        features: Array.isArray(body.features) ? body.features.map(String) : existing?.features ?? [],
        techStack: Array.isArray(body.techStack) ? body.techStack.map(String) : existing?.techStack ?? [],
        promptText: String(body.promptText ?? existing?.promptText ?? ''),
        codeSnippet: String(body.codeSnippet ?? existing?.codeSnippet ?? ''),
        hasDemo: true,
        demoType: String(body.demoType ?? existing?.demoType ?? 'gestionPwa'),
        demoUrl: build.previewUrl ?? existing?.previewUrl ?? '',
        demoAccessMode: body.demoAccessMode ?? existing?.demoAccessMode ?? 'everyone',
        allowedDemoUserIds: Array.isArray(body.allowedDemoUserIds)
          ? body.allowedDemoUserIds.map(String)
          : existing?.allowedDemoUserIds ?? [],
        allowDownload:
          typeof body.allowDownload === 'boolean'
            ? body.allowDownload
            : existing?.allowDownload ?? true,
        isPublished: wantPublished,
        status: body.status ?? existing?.status ?? 'completed',
        linkedClientId: body.linkedClientId ?? existing?.linkedClientId,
        linkedClientName: body.linkedClientName ?? existing?.linkedClientName,
        linkedRequestId: body.linkedRequestId ?? existing?.linkedRequestId,
        createdAt: existing?.createdAt ?? build.createdAt,
        updatedAt: now,
        archived: Boolean(body.archived ?? existing?.archived ?? false),
        baseLikes: existing?.baseLikes ?? 0,
        buildId: build.id,
        buildVersion: build.version,
        buildStatus: build.buildStatus,
        publishStatus: wantPublished ? 'published' : 'unpublished',
        previewUrl: build.previewUrl ?? existing?.previewUrl ?? '',
        lastBuiltAt: build.lastBuiltAt,
        framework: build.framework,
        packageManager: build.packageManager,
        hasSourceArchive: Boolean(build.hasSourceArchive ?? existing?.hasSourceArchive),
        sourceFileCount: build.sourceStats?.totalFiles ?? existing?.sourceFileCount ?? 0,
      };
      await persistSharedProject(updated);
      res.json(updated);
    },
  );

  app.delete(
    '/api/projects/:projectId',
    requireSafeOriginHeader,
    adminApiLimiter,
    requireAdmin,
    async (req: Request, res: Response) => {
      const projectId = req.params.projectId;
      if (!isValidId(projectId)) {
        res.status(400).json({ error: 'Identifiant invalide.' });
        return;
      }
      await removeSharedProject(projectId);
      recordSecurityEvent({
        eventType: 'admin_action',
        userId: req.authCtx?.userId,
        userEmail: req.authCtx?.email,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'allowed',
        reason: `Suppression du projet partagé ${projectId}.`,
      });
      res.json({ ok: true });
    },
  );

  // ---------- Source Explorer & Download ----------

  app.get('/api/projects/:projectId/source/tree', downloadLimiter, async (req: Request, res: Response) => {
    const resolved = await resolveProjectSourceTarget(req.params.projectId, req);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    let manifest = readSourceManifest(resolved.build.projectId, resolved.build.version);
    if (!manifest && isDurableStorageConfigured()) {
      const buf = await downloadStorageObject(
        getBuildsBucket(),
        buildSourceManifestStorageKey(resolved.build.projectId, resolved.build.version),
      );
      if (buf) {
        try {
          manifest = JSON.parse(buf.toString('utf8')) as SourceTreeManifest;
          const manifestPath = getBuildSourceManifestPath(resolved.build.projectId, resolved.build.version);
          if (manifestPath) {
            fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
            fs.writeFileSync(manifestPath, buf);
          }
        } catch {
          manifest = null;
        }
      }
    }
    if (!manifest) {
      res.status(404).json({
        error: 'Arborescence source non disponible pour cette version (importez le projet au format ZIP pour activer l’explorateur complet).',
      });
      return;
    }
    res.json({
      ...manifest,
      allowDownload: resolved.snap?.allowDownload ?? true,
      files: manifest.files.filter((f) => !isSensitiveSourcePath(f.path)),
    });
  });

  app.get('/api/projects/:projectId/source/file', async (req: Request, res: Response) => {
    const resolved = await resolveProjectSourceTarget(req.params.projectId, req);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    const relRaw = typeof req.query.path === 'string' ? req.query.path : '';
    const relPath = relRaw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPath || isSensitiveSourcePath(relPath)) {
      res.status(403).json({ error: 'Fichier bloqué ou chemin non autorisé.' });
      return;
    }
    const filesDir = getBuildSourceFilesDir(resolved.build.projectId, resolved.build.version);
    if (!filesDir) {
      res.status(404).json({ error: 'Dossier source introuvable.' });
      return;
    }
    const target = resolveConfinedPath(filesDir, relPath);
    if (!target) {
      res.status(403).json({ error: 'Chemin non autorisé.' });
      return;
    }
    if (!fs.existsSync(target) && isDurableStorageConfigured()) {
      await ensureRemoteObjectLocal(
        getBuildsBucket(),
        `${buildSourceFilesStoragePrefix(resolved.build.projectId, resolved.build.version)}/${relPath}`,
        target,
      );
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'Fichier source introuvable.' });
      return;
    }

    const stat = fs.statSync(target);
    const ext = path.extname(relPath).slice(1).toLowerCase();
    const rawBuf = fs.readFileSync(target);
    const sample = rawBuf.subarray(0, Math.min(rawBuf.length, 4096));
    let isBinary = false;
    for (let i = 0; i < sample.length; i += 1) {
      if (sample[i] === 0) {
        isBinary = true;
        break;
      }
    }

    if (isBinary) {
      const payload: SourceFileContent = {
        path: relPath,
        name: path.basename(relPath),
        ext,
        size: stat.size,
        isBinary: true,
        truncated: false,
        lineCount: 0,
        content: null,
      };
      res.json(payload);
      return;
    }

    const truncated = rawBuf.length > MAX_SOURCE_TEXT_BYTES;
    const textBuf = truncated ? rawBuf.subarray(0, MAX_SOURCE_TEXT_BYTES) : rawBuf;
    const content = textBuf.toString('utf8');
    const lineCount = content.length === 0 ? 0 : content.split('\n').length;

    const payload: SourceFileContent = {
      path: relPath,
      name: path.basename(relPath),
      ext,
      size: stat.size,
      isBinary: false,
      truncated,
      lineCount,
      content,
    };
    res.json(payload);
  });

  app.get('/api/projects/:projectId/source/raw', async (req: Request, res: Response) => {
    const resolved = await resolveProjectSourceTarget(req.params.projectId, req);
    if (!resolved.ok) {
      res.status(resolved.status).type('text/plain').send(resolved.error);
      return;
    }
    const relRaw = typeof req.query.path === 'string' ? req.query.path : '';
    const relPath = relRaw.replace(/\\/g, '/').replace(/^\/+/, '');
    const ext = path.extname(relPath).toLowerCase();
    if (!relPath || isSensitiveSourcePath(relPath) || !SAFE_PREVIEW_IMAGE_EXTS.has(ext)) {
      res.status(403).type('text/plain').send('Format non autorisé en aperçu brut.');
      return;
    }
    const filesDir = getBuildSourceFilesDir(resolved.build.projectId, resolved.build.version);
    if (!filesDir) {
      res.status(404).type('text/plain').send('Introuvable.');
      return;
    }
    const target = resolveConfinedPath(filesDir, relPath);
    if (!target) {
      res.status(403).type('text/plain').send('Chemin non autorisé.');
      return;
    }
    if (!fs.existsSync(target) && isDurableStorageConfigured()) {
      await ensureRemoteObjectLocal(
        getBuildsBucket(),
        `${buildSourceFilesStoragePrefix(resolved.build.projectId, resolved.build.version)}/${relPath}`,
        target,
      );
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).type('text/plain').send('Fichier introuvable.');
      return;
    }
    res.setHeader('Content-Type', getMimeType(target));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(target);
  });

  app.get('/api/projects/:projectId/download', downloadLimiter, async (req: Request, res: Response) => {
    const resolved = await resolveProjectSourceTarget(req.params.projectId, req);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    if (req.authCtx?.role !== 'admin' && resolved.snap?.allowDownload === false) {
      logPrivateAccessDenied(req, 'Téléchargement ZIP désactivé par l’administrateur.', req.params.projectId);
      res.status(403).json({
        error: 'Le téléchargement de ce projet a été désactivé par l’administrateur.',
      });
      return;
    }
    const archivePath = getBuildSourceArchivePath(resolved.build.projectId, resolved.build.version);
    if (archivePath && !fs.existsSync(archivePath) && isDurableStorageConfigured()) {
      await ensureRemoteObjectLocal(
        getArchivesBucket(),
        buildSourceArchiveStorageKey(resolved.build.projectId, resolved.build.version),
        archivePath,
      );
    }
    if (!archivePath || !fs.existsSync(archivePath)) {
      res.status(404).json({
        error: 'Archive ZIP source introuvable pour cette version.',
      });
      return;
    }
    const baseName =
      (resolved.snap?.title || resolved.build.projectTitle || 'project')
        .replace(/[^\w\- ]+/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 64) || 'project';
    const dlName = `${baseName}-v${resolved.build.version}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${dlName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(archivePath);
  });

  // ---------- Preview Endpoints (Inline & Static Hosted) ----------

  app.get('/api/previews/:buildId/inline', previewLimiter, async (req: Request, res: Response) => {
    const buildId = req.params.buildId;
    if (!isValidId(buildId)) {
      res.status(400).json({ error: 'Identifiant de preview invalide.' });
      return;
    }
    const build = await getBuildWithHydration(buildId);
    if (!build) {
      res.status(404).json({ error: 'Preview introuvable.' });
      return;
    }
    const access = await canAccessBuildPreviewAsync(build, req);
    if (!access.allowed) {
      logPrivateAccessDenied(req, access.reason || 'Accès preview inline refusé', buildId);
      res.status(access.status || 403).json({ error: access.reason || 'Accès refusé.' });
      return;
    }
    const ready = await ensureBuildOutputLocal(build);
    if (!ready.ok || !ready.outDir) {
      res.status(409).json({
        error: build.errorMessage || 'Cette preview n’est pas disponible (compilation non réussie).',
      });
      return;
    }
    if (isDurableStorageConfigured()) {
      await downloadDirectoryFromStorage(
        getBuildsBucket(),
        buildOutputStoragePrefix(build.projectId, build.version),
        ready.outDir,
      );
    }
    try {
      const bundle = buildInlinePreviewHtml(build, ready.outDir);
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json({
        buildId: build.id,
        projectTitle: build.projectTitle,
        version: build.version,
        ...bundle,
      });
    } catch (err) {
      recordServerError(`inline-preview:${buildId}`, err instanceof Error ? err.message : 'erreur interne');
      res.status(500).json({
        error: 'Impossible de préparer l’aperçu pour le moment.',
      });
    }
  });

  app.use('/previews/:buildId', previewLimiter, async (req: Request, res: Response) => {
    const buildId = req.params.buildId;
    if (!isValidId(buildId)) {
      res.status(400).type('text/plain').send('Identifiant de preview invalide.');
      return;
    }
    const build = await getBuildWithHydration(buildId);
    if (!build) {
      res.status(404).type('text/plain').send('Preview introuvable.');
      return;
    }
    const access = await canAccessBuildPreviewAsync(build, req);
    if (!access.allowed) {
      logPrivateAccessDenied(req, access.reason || 'Accès preview statique refusé', buildId);
      res.status(access.status || 403).type('text/plain').send(access.reason || 'Accès refusé.');
      return;
    }
    const ready = await ensureBuildOutputLocal(build);
    if (!ready.ok || !ready.outDir) {
      res
        .status(409)
        .type('text/plain')
        .send(build.errorMessage || 'Cette preview n’est pas disponible (compilation non réussie).');
      return;
    }

    if (req.originalUrl.split('?')[0] === `/previews/${buildId}`) {
      res.redirect(302, `/previews/${buildId}/`);
      return;
    }

    const reqRel = req.path === '/' ? '' : req.path;
    const cleanRel = (() => {
      try { return decodeURIComponent(reqRel).replace(/^\/+/, ''); } catch { return ''; }
    })();
    if (cleanRel && !cleanRel.includes('\0') && !cleanRel.split('/').includes('..')) {
      const target = resolveConfinedPath(ready.outDir, cleanRel);
      if (target && !fs.existsSync(target) && isDurableStorageConfigured()) {
        await ensureRemoteObjectLocal(
          getBuildsBucket(),
          `${buildOutputStoragePrefix(build.projectId, build.version)}/${cleanRel}`,
          target,
        );
      }
    }

    if (serveStaticBuildFile(res, build, ready.outDir, reqRel)) {
      return;
    }

    const hasExtension = path.extname(reqRel).length > 0;
    if (!hasExtension) {
      const indexHtml = path.join(ready.outDir, build.entryFile || 'index.html');
      if (fs.existsSync(indexHtml)) {
        serveInjectedHtml(res, indexHtml, build, ready.outDir);
        return;
      }
    }

    res.status(404).type('text/plain').send('Ressource introuvable dans cette preview.');
  });

  return {
    dispatchQueue,
    getBuildWithHydration,
    canAccessBuildPreview,
    isBuildOutputReady,
    ensureBuildOutputLocal,
    serveStaticBuildFile,
  };
}

export function registerPlatformApiFallbacks(app: Express): void {
  // Never let unknown /api/* requests fall back to index.html
  app.use('/api', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  // Safe JSON error handler (never exposes stack traces, file paths, or secrets)
  app.use(
    (
      err: { type?: string; status?: number; message?: string },
      req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      if (res.headersSent) return;
      if (err?.type === 'entity.parse.failed') {
        res.status(400).json({ error: 'Requête JSON invalide.' });
        return;
      }
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        const maxMb = Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024));
        res.status(413).json({
          errorCode: 'archive_too_large',
          errorOrigin: 'archive',
          error: `Archive trop volumineuse (limite serveur : ${maxMb} Mo).`,
        });
        return;
      }
      recordServerError('express-middleware', err?.message || 'Erreur serveur inattendue.');
      recordSecurityEvent({
        eventType: 'server_error',
        userId: req.authCtx?.userId,
        ip: getClientIp(req),
        endpoint: req.path,
        method: req.method,
        riskScore: 15,
        decision: 'denied',
        reason: 'Erreur interne interceptée par le middleware Express.',
      });
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      res.status(status).json({
        errorCode: 'server_error',
        errorOrigin: 'server',
        error: status === 400 ? 'Requête invalide.' : 'Une erreur serveur est survenue.',
      });
    },
  );
}
