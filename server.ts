import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { isValidId, recordServerError } from './server/buildStore.ts';
import {
  registerPlatformApiFallbacks,
  registerPlatformApp,
} from './server/platformRoutes.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();

  const platform = registerPlatformApp(app, { enableLocalWorker: true });

  // Safe JSON 404 & error handler for /api/* before static/Vite fallbacks
  registerPlatformApiFallbacks(app);

  // Referer-based fallback for hardcoded root-relative assets (e.g. /assets/crops/car.jpg)
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const p = req.path;
    if (
      p.startsWith('/api/') ||
      p.startsWith('/previews/') ||
      p.startsWith('/@') ||
      p.startsWith('/src/') ||
      p.startsWith('/node_modules/')
    ) {
      next();
      return;
    }
    const referer = req.headers.referer;
    if (typeof referer === 'string') {
      const m = referer.match(/\/previews\/([a-zA-Z0-9_-]{3,80})(?:\/|$)/);
      if (m && isValidId(m[1])) {
        const build = await platform.getBuildWithHydration(m[1]);
        if (build && platform.canAccessBuildPreview(build, req).allowed) {
          const ready = platform.isBuildOutputReady(build);
          if (ready.ok && ready.outDir) {
            if (platform.serveStaticBuildFile(res, build, ready.outDir, p)) {
              return;
            }
          }
        }
      }
    }
    next();
  });

  // Explicit PWA headers for manifest.webmanifest and Service Worker (both dev & prod)
  const pwaAssetDir = isProd
    ? path.resolve(process.cwd(), 'dist')
    : path.resolve(process.cwd(), 'public');

  app.get('/manifest.webmanifest', (_req: Request, res: Response, next: NextFunction) => {
    const manifestPath = path.join(pwaAssetDir, 'manifest.webmanifest');
    if (!fs.existsSync(manifestPath)) {
      next();
      return;
    }
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(manifestPath);
  });

  app.get('/sw.js', (_req: Request, res: Response, next: NextFunction) => {
    const swPath = path.join(pwaAssetDir, 'sw.js');
    if (!fs.existsSync(swPath)) {
      next();
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(swPath);
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `KING server listening on http://0.0.0.0:${PORT} (mode=${isProd ? 'production' : 'development'})`,
    );
    platform.dispatchQueue();
  });
}

startServer().catch((err) => {
  const msg = err instanceof Error ? err.message : 'Failed to start KING server';
  recordServerError('server-boot', msg);
  console.error('Failed to start KING server:', err);
  process.exit(1);
});
