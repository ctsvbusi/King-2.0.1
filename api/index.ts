import 'dotenv/config';
import express from 'express';
import {
  registerPlatformApiFallbacks,
  registerPlatformApp,
} from '../server/platformRoutes.ts';

const app = express();

// Mount the exact same full Express platform pipeline as server.ts
// (security headers, CORS, auth context, rate limiters, chunked/raw ZIP uploads,
//  external build worker dispatch & callback, auth/security routes, builds,
//  projects, source explorer, ZIP download, and inline/static previews).
registerPlatformApp(app, { enableLocalWorker: false });

// Safe JSON 404 for unknown /api/* requests and sanitized error handler
registerPlatformApiFallbacks(app);

export default app;
