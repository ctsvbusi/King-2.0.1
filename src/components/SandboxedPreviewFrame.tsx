import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ExternalLink, Loader2, RotateCw } from 'lucide-react';
import { getAbsolutePreviewUrl, getApiAuthHeaders } from '../utils/buildApi';

interface SandboxedPreviewFrameProps {
  previewUrl: string;
  title: string;
  reloadKey?: number;
  className?: string;
  onRuntimeError?: (message: string, line?: number) => void;
  onLoadError?: (info: { status?: number; message: string }) => void;
}

const MAX_BRIDGED_ASSET_BYTES = 50 * 1024 * 1024;
const MAX_CACHED_INLINE_BUNDLES = 12;
const assetDataUrlCache = new Map<string, string>();
const inlineHtmlCache = new Map<string, string>();

function extractBuildIdFromPreviewUrl(url: string): string | null {
  const m = url.match(/\/previews\/([a-zA-Z0-9_-]{3,80})(?:\/|$|\?)/);
  return m ? m[1] : null;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function sanitizeAssetPath(rawPath: string, buildId: string): string | null {
  if (typeof rawPath !== 'string') return null;
  let clean = rawPath.trim().split('#')[0].split('?')[0];
  if (!clean) return null;
  const prefix = `/previews/${buildId}`;
  if (clean.startsWith(`${prefix}/`)) {
    clean = clean.slice(prefix.length);
  }
  if (!clean.startsWith('/')) clean = `/${clean}`;
  if (clean.startsWith('//') || clean.startsWith('/api/') || clean.includes('\\') || clean.includes('\0')) {
    return null;
  }
  const parts = clean.split('/');
  if (parts.includes('..')) return null;
  return clean;
}

export function SandboxedPreviewFrame({
  previewUrl,
  title,
  reloadKey = 0,
  className = 'w-full h-full border-0 bg-white',
  onRuntimeError,
  onLoadError,
}: SandboxedPreviewFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [srcDoc, setSrcDoc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<number | null>(null);
  const [localReload, setLocalReload] = useState(0);

  const buildId = extractBuildIdFromPreviewUrl(previewUrl);
  const absoluteUrl = getAbsolutePreviewUrl(previewUrl) || previewUrl;

  useEffect(() => {
    if (!buildId) {
      setLoading(false);
      setSrcDoc(null);
      setLoadError('URL de preview invalide.');
      return;
    }

    const forceFresh = reloadKey > 0 || localReload > 0;
    if (forceFresh) {
      inlineHtmlCache.delete(buildId);
      for (const k of Array.from(assetDataUrlCache.keys())) {
        if (k.startsWith(`${buildId}:`)) assetDataUrlCache.delete(k);
      }
    }
    const cachedHtml = !forceFresh ? inlineHtmlCache.get(buildId) : undefined;
    if (cachedHtml) {
      setSrcDoc(cachedHtml);
      setLoadError(null);
      setLoadStatus(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLoadStatus(null);
    setSrcDoc(null);

    fetch(`/api/previews/${encodeURIComponent(buildId)}/inline`, {
      credentials: 'same-origin',
      headers: getApiAuthHeaders(),
    })
      .then(async (res) => {
        const text = await res.text();
        let json: { html?: string; error?: string } | null = null;
        try {
          json = JSON.parse(text) as { html?: string; error?: string };
        } catch {
          json = null;
        }
        if (!res.ok || !json?.html) {
          const errMsg = json?.error || `Impossible de charger l’aperçu (HTTP ${res.status}).`;
          const err = new Error(errMsg) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        if (inlineHtmlCache.size >= MAX_CACHED_INLINE_BUNDLES) {
          const oldestKey = inlineHtmlCache.keys().next().value;
          if (oldestKey) inlineHtmlCache.delete(oldestKey);
        }
        inlineHtmlCache.set(buildId, json.html);
        if (!cancelled) {
          setSrcDoc(json.html);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const status =
            err && typeof err === 'object' && 'status' in err
              ? Number((err as { status?: number }).status)
              : undefined;
          const message =
            err instanceof Error ? err.message : 'Erreur lors du chargement de la preview.';
          setLoadStatus(Number.isFinite(status) ? status! : null);
          setLoadError(message);
          onLoadError?.({ status: Number.isFinite(status) ? status : undefined, message });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [buildId, reloadKey, localReload]);

  // Parent-brokered asset bridge so strict sandboxed iframes (no allow-same-origin)
  // can load images, fonts, and JSON from authenticated proxies safely.
  useEffect(() => {
    if (!buildId) return;

    const handleMessage = async (e: MessageEvent) => {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const d = e.data as
        | {
            type?: string;
            buildId?: string;
            reqId?: string;
            path?: string;
            as?: 'dataUrl' | 'fetch';
            message?: string;
            line?: number;
          }
        | null;
      if (!d || d.buildId !== buildId) return;

      if (d.type === 'ky-preview-error' && typeof d.message === 'string') {
        onRuntimeError?.(d.message, d.line);
        return;
      }

      if (d.type !== 'ky-preview-asset' || !d.reqId || !d.path) return;

      const reply = (payload: Record<string, unknown>) => {
        try {
          iframeRef.current?.contentWindow?.postMessage(
            {
              type: 'ky-preview-asset-resp',
              buildId,
              reqId: d.reqId,
              path: d.path,
              ...payload,
            },
            '*',
          );
        } catch {
          // ignore closed iframe
        }
      };

      const safePath = sanitizeAssetPath(d.path, buildId);
      if (!safePath) {
        reply({ ok: false, status: 403, error: 'Chemin de ressource non autorisé.' });
        return;
      }

      const cacheKey = `${buildId}:${safePath}`;
      if (d.as !== 'fetch' && assetDataUrlCache.has(cacheKey)) {
        reply({ ok: true, dataUrl: assetDataUrlCache.get(cacheKey) });
        return;
      }

      try {
        const res = await fetch(`/previews/${encodeURIComponent(buildId)}${safePath}`, {
          credentials: 'same-origin',
          headers: getApiAuthHeaders(),
        });
        if (!res.ok) {
          reply({ ok: false, status: res.status, error: 'Ressource introuvable.' });
          return;
        }
        const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
        if (d.as !== 'fetch' && contentType.toLowerCase().includes('text/html')) {
          reply({ ok: false, status: 404, error: 'Type de média invalide.' });
          return;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength > MAX_BRIDGED_ASSET_BYTES) {
          reply({ ok: false, status: 413, error: 'Ressource trop volumineuse.' });
          return;
        }

        if (d.as === 'fetch') {
          const isText =
            contentType.startsWith('text/') ||
            contentType.includes('json') ||
            contentType.includes('xml') ||
            contentType.includes('svg') ||
            contentType.includes('javascript');
          if (isText) {
            const text = new TextDecoder('utf-8').decode(buf);
            reply({ ok: true, status: res.status, contentType, text });
          } else {
            reply({
              ok: true,
              status: res.status,
              contentType,
              base64: arrayBufferToBase64(buf),
            });
          }
          return;
        }

        const dataUrl = `data:${contentType.split(';')[0]};base64,${arrayBufferToBase64(buf)}`;
        assetDataUrlCache.set(cacheKey, dataUrl);
        reply({ ok: true, dataUrl });
      } catch {
        reply({ ok: false, status: 500, error: 'Erreur réseau lors du chargement de la ressource.' });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [buildId, onRuntimeError]);

  if (loading) {
    return (
      <div className="w-full h-full min-h-[260px] flex flex-col items-center justify-center gap-2.5 bg-[#090D0B] text-[#9BA59F]">
        <Loader2 className="w-6 h-6 animate-spin text-[#20D65A]" />
        <p className="text-xs font-medium">Chargement de la preview compilée…</p>
      </div>
    );
  }

  if (loadError || !srcDoc) {
    return (
      <div className="w-full h-full min-h-[260px] flex flex-col items-center justify-center gap-3 bg-[#120D0D] p-6 text-center">
        <AlertCircle className="w-7 h-7 text-[#F87171]" />
        <div className="space-y-1 max-w-md">
          <p className="text-sm font-semibold text-white">Aperçu intégré indisponible</p>
          <p className="text-xs text-[#FCA5A5]">{loadError || 'Impossible d’afficher cette preview.'}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setLocalReload((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A201D] border border-[#2E3A33] hover:border-[#20D65A] text-xs font-medium text-white"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Réessayer
          </button>
          {loadStatus !== 404 && (
            <a
              href={absoluteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#20D65A] hover:bg-[#27E564] text-[#080A09] text-xs font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Ouvrir dans un onglet
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      key={`${buildId}_${reloadKey}_${localReload}`}
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"
      allow="fullscreen; xr-spatial-tracking; autoplay; gyroscope; accelerometer"
      className={className}
    />
  );
}
