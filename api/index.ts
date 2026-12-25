import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  apiCorsAndOriginMiddleware,
  attachAuthContext,
  createRateLimiter,
  parseTrustProxySetting,
  rejectDangerousJsonKeys,
  securityHeadersMiddleware,
} from '../server/securityMiddleware.ts';
import { registerAuthAndSecurityRoutes } from '../server/authRoutes.ts';
import { ensureStorageDirs } from '../server/buildStore.ts';

// Ensure writable temp storage dir exists on Vercel serverless runtime
try {
  ensureStorageDirs();
} catch {
  // Non-fatal: Supabase persists profiles and sessions across serverless invocations
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', parseTrustProxySetting());

// Global security headers (CSP, HSTS on HTTPS, nosniff, Referrer-Policy, Permissions-Policy)
app.use(securityHeadersMiddleware);

// Explicit CORS allowlist on /api/* (NO wildcard)
app.use('/api', apiCorsAndOriginMiddleware);

// Attach verified server-side authentication context (opaque session token or Supabase Auth token)
app.use(attachAuthContext);

// Endpoint-level sliding window rate limiter
const generalApiLimiter = createRateLimiter({
  name: 'api-general',
  windowMs: 60_000,
  maxRequests: 360,
  riskPointsOnHit: 10,
});
app.use('/api', generalApiLimiter);

// Safe JSON body parsing & prototype-pollution protection
app.use('/api', express.json({ limit: '2mb' }));
app.use('/api', rejectDangerousJsonKeys);

// Mount existing authentication & security routes (zero parallel auth system)
registerAuthAndSecurityRoutes(app);

// Never let unknown /api/* requests fall back to index.html
app.use('/api', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json({ error: 'Route API introuvable.' });
});

// Safe JSON error handler (never exposes stack traces or secrets)
app.use(
  (
    err: { type?: string; status?: number; message?: string },
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    if (res.headersSent) return;
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Corps de requête JSON invalide.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Corps de requête trop volumineux.' });
      return;
    }
    res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
      error: 'Erreur interne du serveur d’authentification.',
    });
  },
);

export default app;
