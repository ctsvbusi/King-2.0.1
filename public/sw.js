/* KING YVAN — Conservative, Security-First Service Worker */
/* Only caches public static shell assets and fonts. NEVER caches API, auth, Supabase, previews, or admin data. */

const CACHE_VERSION = 'ky-static-v2';
const OFFLINE_URL = '/offline.html';

const PRECACHE_ASSETS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

const STATIC_EXTENSIONS = /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i;

const FORBIDDEN_PATH_PREFIXES = [
  '/api/',
  '/api',
  '/previews/',
  '/previews',
  '/admin',
  '/auth/',
  '/auth',
  '/@vite',
  '/@fs',
  '/@react-refresh',
  '/node_modules/',
  '/src/',
];

function isSensitiveOrDynamicRequest(request, url) {
  // Never cache non-GET requests (POST, PUT, PATCH, DELETE, etc.)
  if (request.method !== 'GET') return true;

  // Never cache requests carrying authentication headers or explicit cross-site credentials
  if (
    request.headers.has('authorization') ||
    request.headers.has('cookie') ||
    request.credentials === 'include'
  ) {
    return true;
  }

  // Only allow http/https
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }

  // Strictly exclude Supabase, Google Auth, and backend endpoints
  const host = url.hostname.toLowerCase();
  if (
    host.endsWith('.supabase.co') ||
    host.endsWith('.supabase.in') ||
    host.includes('supabase') ||
    host === 'accounts.google.com' ||
    host === 'oauth2.googleapis.com' ||
    host === 'www.googleapis.com' ||
    host === 'apis.google.com'
  ) {
    return true;
  }

  // Check path exclusions on same-origin requests
  if (url.origin === self.location.origin) {
    const pathname = url.pathname;
    if (pathname === '/sw.js') return true;
    for (const prefix of FORBIDDEN_PATH_PREFIXES) {
      if (prefix.endsWith('/')) {
        if (pathname.startsWith(prefix)) return true;
      } else if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
        return true;
      }
    }
    // Never cache auth callback URLs containing tokens or PKCE codes
    if (
      url.searchParams.has('code') ||
      url.searchParams.has('access_token') ||
      url.searchParams.has('refresh_token') ||
      url.searchParams.has('token_hash')
    ) {
      return true;
    }
  }

  return false;
}

function isCacheableStaticResponse(response) {
  if (!response || response.status !== 200) return false;
  // Never cache opaque or error responses
  if (response.type !== 'basic' && response.type !== 'cors') return false;
  // Refuse responses marked private or no-store
  const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      await Promise.all(
        PRECACHE_ASSETS.map((asset) =>
          cache.add(new Request(asset, { cache: 'reload' })).catch(() => {
            // Skip individual optional precache failure without breaking SW install
          }),
        ),
      );
    }),
  );
  // Do NOT call self.skipWaiting() automatically so active work is never interrupted.
  // Activation happens only when the user clicks "Mettre à jour" (SKIP_WAITING message).
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly bypass dynamic, authenticated, API, Supabase, preview, and admin requests
  if (isSensitiveOrDynamicRequest(request, url)) {
    return;
  }

  // HTML page navigations: Network-first, never cache authenticated/admin HTML, fallback to offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedOffline = await caches.match(OFFLINE_URL);
        if (cachedOffline) return cachedOffline;
        return new Response('Hors ligne', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }),
    );
    return;
  }

  // Same-origin static assets (JS, CSS, icons, images, fonts): Stale-While-Revalidate
  const isSameOriginStatic =
    url.origin === self.location.origin &&
    (STATIC_EXTENSIONS.test(url.pathname) || url.pathname === '/manifest.webmanifest');

  // External Google Fonts stylesheets/woff2 only (public, immutable)
  const isGoogleFonts =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  if (!isSameOriginStatic && !isGoogleFonts) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((response) => {
          if (isCacheableStaticResponse(response)) {
            cache.put(request, response.clone()).catch(() => {});
          }
          return response;
        })
        .catch(() => undefined);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;
      return new Response('', { status: 504, statusText: 'Offline' });
    }),
  );
});
