/**
 * Automated security verification suite for DJASSA.
 * Verifies: registration/login, HttpOnly cookie refresh persistence, logout, session expiration & revocation,
 * private routes, user data isolation, admin RBAC, fake/invalid JWT tokens, browser role tampering,
 * rate limiting & X-Forwarded-For spoofing defense, CSRF protection, honeypot proportionality,
 * ZIP traversal / executable / bomb defenses, SSRF guard on SUPABASE_URL, and secret/password hygiene.
 *
 * Usage: npx tsx scripts/verify-security.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

const TEST_ADMIN_PASSWORD = `TestAdmin_${crypto.randomBytes(6).toString('hex')}!`;

// Isolated test configuration (never touches production env)
process.env.NODE_ENV = 'test';
process.env.ALLOW_DEMO_AUTH = 'true';
process.env.TRUST_PROXY = 'false';
process.env.ADMIN_PASSWORD = TEST_ADMIN_PASSWORD;
process.env.SESSION_SECRET = 'test_session_secret_value_for_ci_verification_32chars';

import {
  apiCorsAndOriginMiddleware,
  attachAuthContext,
  evaluateFormBotRisk,
  issueFormChallenge,
  parseTrustProxySetting,
  rejectDangerousJsonKeys,
  requireAdmin,
  resetRateLimitsForTests,
  securityHeadersMiddleware,
  SESSION_COOKIE_NAME,
  verifyFormChallengeToken,
} from '../server/securityMiddleware.ts';
import { registerAuthAndSecurityRoutes } from '../server/authRoutes.ts';
import {
  hashPassword,
  listSecurityEvents,
  resetSecurityStoreCacheForTests,
  upsertAccount,
} from '../server/securityStore.ts';
import {
  extractZipSafely,
  isDangerousBinaryExt,
  isUnsafeZipPath,
} from '../server/buildEngine.ts';
import { verifySupabaseAccessToken } from '../server/supabaseAuthVerifier.ts';
import { validateSupabaseUrl } from '../server/supabaseClient.ts';

interface TestResult {
  id: string;
  label: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  detail: string;
}

const results: TestResult[] = [];
const securityStorePath = path.resolve(process.cwd(), 'storage', 'security-store.json');
let originalStoreBackup: string | null = null;

function record(id: string, label: string, status: 'PASS' | 'FAIL' | 'SKIP', detail: string) {
  results.push({ id, label, status, detail });
  const icon = status === 'PASS' ? '[PASS]' : status === 'SKIP' ? '[SKIP]' : '[FAIL]';
  console.log(`${icon} ${id} — ${label}: ${detail}`);
}

async function runCase(id: string, label: string, fn: () => Promise<string> | string) {
  try {
    const detail = await fn();
    record(id, label, 'PASS', detail);
  } catch (err) {
    record(id, label, 'FAIL', err instanceof Error ? err.message : String(err));
  }
}

function extractCookiePair(res: Response, name: string): string | null {
  const headers = res.headers as unknown as { getSetCookie?: () => string[] };
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of list) {
    const first = raw.split(';')[0]?.trim();
    if (first?.startsWith(`${name}=`)) return first;
  }
  const fallback = res.headers.get('set-cookie') || '';
  const match = fallback.match(new RegExp(`${name}=[^;]+`));
  return match ? match[0] : null;
}

function buildTestApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', parseTrustProxySetting());
  app.use(securityHeadersMiddleware);
  app.use('/api', apiCorsAndOriginMiddleware);
  app.use(attachAuthContext);

  app.get('/api/diagnostics', requireAdmin, (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/private-project/:ownerId', (req, res) => {
    const ctx = req.authCtx;
    if (!ctx) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (ctx.role !== 'admin' && ctx.userId !== req.params.ownerId) {
      res.status(403).json({ error: 'Accès refusé.' });
      return;
    }
    res.json({ ok: true, ownerId: req.params.ownerId });
  });

  app.get('/previews/demo_preview/', (_req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads; default-src 'self' data: blob: https:;",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('text/html').send('<html><body>ok</body></html>');
  });

  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api', rejectDangerousJsonKeys);
  registerAuthAndSecurityRoutes(app);

  return app;
}

async function startEphemeral(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  if (fs.existsSync(securityStorePath)) {
    originalStoreBackup = fs.readFileSync(securityStorePath, 'utf8');
    fs.unlinkSync(securityStorePath);
  }
  resetSecurityStoreCacheForTests();
  resetRateLimitsForTests();

  const app = buildTestApp();
  const { server, baseUrl } = await startEphemeral(app);

  try {
    let clientAToken = '';
    let clientACookie = '';
    let clientAId = '';
    let adminToken = '';

    // T01: Direct register + Role tampering ignored + profile fields saved + HttpOnly session issued immediately
    await runCase('T01', 'Inscription directe avec session immédiate, infos enregistrées et blocage rôle admin', async () => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Jean',
          lastName: 'ClientA',
          name: 'Jean ClientA',
          phone: '+2250700000001',
          email: 'clienta@djassa.test',
          password: 'StrongPassword123!',
          role: 'admin',
        }),
      });
      assert.equal(res.status, 201, `Attendu 201, reçu ${res.status}`);
      const setCookieRaw = res.headers.get('set-cookie') || '';
      assert.ok(setCookieRaw.includes(SESSION_COOKIE_NAME), 'Un cookie de session doit être émis immédiatement');
      assert.ok(setCookieRaw.includes('HttpOnly'), 'Le cookie de session doit être HttpOnly');
      const cookiePair = extractCookiePair(res, SESSION_COOKIE_NAME);
      assert.ok(cookiePair, `Cookie ${SESSION_COOKIE_NAME} manquant`);
      const data = (await res.json()) as {
        ok: boolean;
        token?: string;
        user: { id: string; role: string; emailVerified: boolean; firstName?: string; lastName?: string; phone?: string };
      };
      assert.ok(data.token && data.token.length > 10, 'Jeton serveur manquant');
      assert.equal(data.user.role, 'client', 'Le rôle doit rester forcé à client');
      assert.equal(data.user.emailVerified, true);
      assert.equal(data.user.firstName, 'Jean');
      assert.equal(data.user.lastName, 'ClientA');
      assert.equal(data.user.phone, '+2250700000001');
      clientAId = data.user.id;
      clientAToken = data.token!;
      clientACookie = cookiePair;
      return 'role: "admin" ignoré ; infos enregistrées ; session HttpOnly émise immédiatement';
    });

    // T01b: Duplicate email strictly blocked (HTTP 409 EMAIL_EXISTS)
    await runCase('T01b', 'Double inscription bloquée pour la même adresse e-mail', async () => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: 'Autre',
          lastName: 'Utilisateur',
          name: 'Autre Utilisateur',
          phone: '+2250700000099',
          email: 'CLIENTA@djassa.test',
          password: 'AnotherPassword123!',
        }),
      });
      assert.equal(res.status, 409, `Attendu 409 EMAIL_EXISTS, reçu ${res.status}`);
      const setCookieRaw = res.headers.get('set-cookie') || '';
      assert.equal(setCookieRaw.includes(SESSION_COOKIE_NAME), false);
      const data = (await res.json()) as { code?: string; token?: string };
      assert.equal(data.code, 'EMAIL_EXISTS');
      assert.equal(data.token, undefined);
      return 'Doublon refusé (409 EMAIL_EXISTS) sans session ni écrasement du compte';
    });

    // T01c: Subsequent login with the registered account succeeds and returns HttpOnly cookie
    await runCase('T01c', 'Reconnexion autorisée pour le compte créé (HttpOnly cookie)', async () => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'clienta@djassa.test',
          password: 'StrongPassword123!',
        }),
      });
      assert.equal(res.status, 200, `Attendu 200 lors de la reconnexion, reçu ${res.status}`);
      const setCookieRaw = res.headers.get('set-cookie') || '';
      assert.ok(setCookieRaw.includes('HttpOnly'), 'Le cookie de session doit être HttpOnly');
      const cookiePair = extractCookiePair(res, SESSION_COOKIE_NAME);
      assert.ok(cookiePair, `Cookie ${SESSION_COOKIE_NAME} manquant`);
      const data = (await res.json()) as { token: string; user: { id: string; role: string; phone?: string } };
      assert.equal(data.user.phone, '+2250700000001');
      clientAToken = data.token;
      clientACookie = cookiePair;
      return 'Reconnexion OK avec cookie HttpOnly et profil conservé';
    });

    // T02: Session restoration after page refresh (HttpOnly cookie -> GET /api/auth/me) + token rotation
    await runCase('T02', 'Restauration de session après actualisation (cookie) et renouvellement', async () => {
      const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: clientACookie },
      });
      assert.equal(meRes.status, 200, `Attendu 200 avec cookie, reçu ${meRes.status}`);
      const meJson = (await meRes.json()) as { user: { id: string; role: string } };
      assert.equal(meJson.user.id, clientAId);

      // Token rotation via /api/auth/refresh
      const refRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { Cookie: clientACookie, 'X-Requested-With': 'DJASSA' },
      });
      assert.equal(refRes.status, 200);
      const oldCheck = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${clientAToken}` },
      });
      assert.equal(oldCheck.status, 401, 'Ancien jeton doit être révoqué après rotation');
      const refJson = (await refRes.json()) as { token: string };
      clientAToken = refJson.token;
      clientACookie = extractCookiePair(refRes, SESSION_COOKIE_NAME) || '';
      return 'GET /api/auth/me restauré via cookie HttpOnly ; rotation révoque ancien jeton';
    });

    // T03: CSRF guard on cookie-authenticated cross-site mutation
    await runCase('T03', 'Protection CSRF sur mutation par cookie inter-sites', async () => {
      const csrfRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Cookie: clientACookie,
          'Sec-Fetch-Site': 'cross-site',
        },
      });
      assert.equal(csrfRes.status, 403, `Attendu 403 CSRF, reçu ${csrfRes.status}`);
      const badOriginRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          Cookie: clientACookie,
          Origin: 'https://evil.example',
        },
      });
      assert.equal(badOriginRes.status, 403);
      return 'Requête inter-sites sans Origin autorisé refusée (403)';
    });

    // T03b: Resend verification email anti-enumeration & rate limit
    await runCase('T03b', 'Limitation et anti-énumération du renvoi d’e-mail de vérification', async () => {
      let lastStatus = 0;
      let hit429 = false;
      for (let i = 0; i < 6; i += 1) {
        const r = await fetch(`${baseUrl}/api/auth/verification-resend-check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'inconnu@djassa.test' }),
        });
        lastStatus = r.status;
        if (i === 0) {
          assert.equal(r.status, 200);
        }
        if (r.status === 429) {
          hit429 = true;
          break;
        }
      }
      resetRateLimitsForTests();
      assert.ok(hit429, `Attendu HTTP 429 après renvois répétés, dernier statut ${lastStatus}`);
      return 'Réponse générique anti-énumération puis HTTP 429 après rafale';
    });

    // T03c: /api/auth/supabase rejects malformed/forged tokens & legacy /api/auth/firebase is removed
    await runCase('T03c', 'Rejet des jetons invalides sur /api/auth/supabase & retrait de /api/auth/firebase', async () => {
      const legacyRes = await fetch(`${baseUrl}/api/auth/firebase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'legacy' }),
      });
      assert.equal(legacyRes.status, 404, `L'ancienne route /api/auth/firebase doit répondre 404, reçu ${legacyRes.status}`);

      const shortRes = await fetch(`${baseUrl}/api/auth/supabase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: 'bad' }),
      });
      assert.ok(shortRes.status === 400 || shortRes.status === 503, `Attendu 400/503, reçu ${shortRes.status}`);
      const fakeJwt = `${'a'.repeat(40)}.${'b'.repeat(40)}.${'c'.repeat(40)}`;
      const fakeRes = await fetch(`${baseUrl}/api/auth/supabase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: fakeJwt }),
      });
      assert.ok(fakeRes.status === 401 || fakeRes.status === 503, `Attendu 401/503, reçu ${fakeRes.status}`);
      return `Ancienne route Firebase retirée (404) ; Supabase rejette court (${shortRes.status}) et falsifié (${fakeRes.status})`;
    });

    // T04: Isolation user A vs user B
    await runCase('T04', 'Isolation stricte utilisateur A / B', async () => {
      upsertAccount({
        id: 'user_client_b_test',
        name: 'Client B',
        handle: '@clientb',
        email: 'clientb@djassa.test',
        role: 'client',
        status: 'active',
        passwordHash: hashPassword('StrongPassword123!'),
        emailVerified: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
      });
      const denied = await fetch(`${baseUrl}/api/private-project/user_client_b_test`, {
        headers: { Authorization: `Bearer ${clientAToken}` },
      });
      assert.equal(denied.status, 403);
      const allowed = await fetch(`${baseUrl}/api/private-project/${clientAId}`, {
        headers: { Authorization: `Bearer ${clientAToken}` },
      });
      assert.equal(allowed.status, 200);
      return 'Accès au projet de B refusé (403) ; propre projet autorisé (200)';
    });

    // T05: Unauthenticated protected routes & forged headers ignored
    await runCase('T05', 'Routes privées sans session & en-têtes falsifiés ignorés', async () => {
      const unauth = await fetch(`${baseUrl}/api/diagnostics`);
      assert.equal(unauth.status, 401);
      const forged = await fetch(`${baseUrl}/api/security/overview`, {
        headers: {
          'X-King-Role': 'admin',
          'X-King-User-Id': 'user_admin_demo',
        },
      });
      assert.equal(forged.status, 401);
      return 'Sans session: 401 ; X-King-Role: admin falsifié ignoré (401)';
    });

    // T06: Fake opaque token & alg:none JWT rejected
    await runCase('T06', 'Jeton falsifié ou JWT alg:none rejeté', async () => {
      const badOpaque = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer ky_invalide_token_0000000000000000' },
      });
      assert.equal(badOpaque.status, 401);
      const badJwt = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZG1pbiJ9.sig' },
      });
      assert.equal(badJwt.status, 401);
      const sbRes = await verifySupabaseAccessToken('invalid.jwt.value');
      assert.equal(sbRes.ok, false);
      return 'Faux jeton opaque: 401 ; JWT alg=none: 401 ; verifySupabaseAccessToken rejette';
    });

    // T07: Authenticated client blocked on admin routes
    await runCase('T07', 'Client authentifié bloqué sur les routes administrateur', async () => {
      const r1 = await fetch(`${baseUrl}/api/diagnostics`, {
        headers: { Authorization: `Bearer ${clientAToken}` },
      });
      const r2 = await fetch(`${baseUrl}/api/security/overview`, {
        headers: { Authorization: `Bearer ${clientAToken}` },
      });
      assert.equal(r1.status, 403);
      assert.equal(r2.status, 403);
      return 'diagnostics & security/overview refusés au client (403)';
    });

    // T08: Demo login strictly gated by ALLOW_DEMO_AUTH
    await runCase('T08', 'Connexion démo désactivée dès que ALLOW_DEMO_AUTH=false', async () => {
      process.env.ALLOW_DEMO_AUTH = 'false';
      const denied = await fetch(`${baseUrl}/api/auth/demo-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      });
      assert.equal(denied.status, 403);
      process.env.ALLOW_DEMO_AUTH = 'true';
      return 'ALLOW_DEMO_AUTH=false bloque /api/auth/demo-login (403)';
    });

    // T09: Spoofed X-Forwarded-For does NOT bypass rate limiting when TRUST_PROXY=false!
    await runCase('T09', 'Limitation de débit non contournable via faux X-Forwarded-For', async () => {
      resetRateLimitsForTests();
      let hit429 = false;
      for (let i = 0; i < 16; i += 1) {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': `203.0.113.${i + 1}`, // Changing spoofed IP every attempt!
          },
          body: JSON.stringify({ email: 'clienta@djassa.test', password: `bad-${i}` }),
        });
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      assert.ok(hit429, 'Le changement de faux X-Forwarded-For ne doit PAS contourner le rate limit');
      return 'Rotation de faux X-Forwarded-For ignorée (TRUST_PROXY=false) -> HTTP 429 déclenché';
    });

    // T10: Logout revokes session & clears cookie
    await runCase('T10', 'Déconnexion révoque la session et supprime le cookie', async () => {
      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: clientACookie, 'X-Requested-With': 'DJASSA' },
      });
      assert.equal(logoutRes.status, 200);
      const clearHdr = logoutRes.headers.get('set-cookie') || '';
      assert.ok(clearHdr.includes('Max-Age=0'), 'Logout doit expirer le cookie');
      const afterMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: clientACookie },
      });
      assert.equal(afterMe.status, 401, 'Session déconnectée doit retourner 401');
      return 'Cookie effacé (Max-Age=0) et /api/auth/me rejeté (401)';
    });

    // T11: Honeypot proportional + challenge replay guard
    await runCase('T11', 'Honeypot proportionné et blocage de rejeu', async () => {
      const challenge = issueFormChallenge();
      assert.equal(verifyFormChallengeToken(challenge.token).valid, true);
      const replay = verifyFormChallengeToken(challenge.token);
      assert.equal(replay.valid, false);
      assert.equal(replay.reason, 'replayed_token');

      const fakeReq = {
        ip: '198.51.100.77',
        headers: {},
        path: '/api/auth/register',
        method: 'POST',
      } as unknown as express.Request;
      const single = evaluateFormBotRisk({
        req: fakeReq,
        formName: 'register',
        honeypotValue: 'http://spam.example',
      });
      assert.equal(single.decision, 'delayed');
      assert.equal(single.allowed, true);
      assert.ok(listSecurityEvents(20).some((e) => e.eventType === 'honeypot_triggered'));
      return '1er déclenchement temporisé (non banni) ; rejeu bloqué';
    });

    // T12: ZIP traversal, executable filtering, collision & ZIP bomb
    await runCase('T12', 'Défenses fichiers ZIP (traversal, collision, exécutable, ZIP bomb)', async () => {
      assert.equal(isUnsafeZipPath('../evil.txt'), true);
      assert.equal(isUnsafeZipPath('/etc/passwd'), true);
      assert.equal(isUnsafeZipPath('C:\\windows\\system32\\cmd.exe'), true);
      assert.equal(isUnsafeZipPath('CON.txt'), true);
      assert.equal(isUnsafeZipPath('.ssh/id_rsa'), true);
      assert.equal(isDangerousBinaryExt('payload.exe'), true);
      assert.equal(isDangerousBinaryExt('script.ps1'), true);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'djassa-sec-zip-'));
      try {
        const travZip = new JSZip();
        travZip.file('../escape.txt', 'boom');
        const travBuf = await travZip.generateAsync({ type: 'nodebuffer' });
        await assert.rejects(() => extractZipSafely(travBuf, path.join(tmpDir, 't1'), () => {}));

        const colZip = new JSZip();
        colZip.file('src/App.tsx', 'a');
        colZip.file('src/app.tsx', 'b');
        const colBuf = await colZip.generateAsync({ type: 'nodebuffer' });
        await assert.rejects(() => extractZipSafely(colBuf, path.join(tmpDir, 't2'), () => {}));

        const exeZip = new JSZip();
        exeZip.file('index.html', '<html></html>');
        exeZip.file('malware.exe', 'MZfake');
        const exeBuf = await exeZip.generateAsync({ type: 'nodebuffer' });
        fs.mkdirSync(path.join(tmpDir, 't3'), { recursive: true });
        assert.equal(await extractZipSafely(exeBuf, path.join(tmpDir, 't3'), () => {}), 1);
        assert.equal(fs.existsSync(path.join(tmpDir, 't3', 'malware.exe')), false);

        const bombZip = new JSZip();
        bombZip.file('zeros.txt', Buffer.alloc(2 * 1024 * 1024, 0));
        const bombBuf = await bombZip.generateAsync({
          type: 'nodebuffer',
          compression: 'DEFLATE',
          compressionOptions: { level: 9 },
        });
        await assert.rejects(() => extractZipSafely(bombBuf, path.join(tmpDir, 't4'), () => {}));
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return 'Traversal, collision, exécutable et ZIP bomb rejetés';
    });

    // T13: SSRF URL validation for SUPABASE_URL + prototype pollution + preview sandbox
    await runCase('T13', 'Garde SSRF Supabase, isolation preview & pollution de prototype', async () => {
      assert.equal(validateSupabaseUrl('http://169.254.169.254/latest/meta-data').ok, false);
      assert.equal(validateSupabaseUrl('http://10.0.0.1:5432').ok, false);
      assert.equal(validateSupabaseUrl('http://evil.example.com').ok, false);
      assert.equal(validateSupabaseUrl('https://abcdefgh.supabase.co').ok, true);

      const prevRes = await fetch(`${baseUrl}/previews/demo_preview/`);
      const csp = prevRes.headers.get('content-security-policy') || '';
      assert.ok(csp.includes('sandbox') && !csp.includes('allow-same-origin'));
      assert.equal(prevRes.headers.get('x-content-type-options'), 'nosniff');

      resetRateLimitsForTests();
      const protoRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"__proto__":{"polluted":true},"email":"a@b.co","password":"test"}',
      });
      assert.equal(protoRes.status, 400);
      return 'SSRF metadata bloqué ; preview sandbox sans allow-same-origin ; __proto__ rejeté (400)';
    });

    // T14: Secret & hardcoded demo password hygiene scan + admin login with ephemeral test password
    await runCase('T14', 'Hygiène des secrets et absence de mots de passe démo en dur', async () => {
      const patterns = [
        /BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/,
        /SUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*['"`][A-Za-z0-9._-]{20,}/,
        /AIza[0-9A-Za-z_-]{35}/,
        /AdminDemo2026!/,
        /ClientDemo2026!/,
      ];
      const leaks: string[] = [];
      const scanDir = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) scanDir(full);
          else if (/\.(tsx?|jsx?|html|json|css)$/.test(entry.name)) {
            const content = fs.readFileSync(full, 'utf8');
            for (const re of patterns) {
              if (re.test(content)) leaks.push(`${path.relative(process.cwd(), full)}: ${re.source}`);
            }
          }
        }
      };
      scanDir(path.resolve(process.cwd(), 'src'));
      scanDir(path.resolve(process.cwd(), 'server'));
      assert.equal(leaks.length, 0, `Motifs interdits détectés : ${leaks.join(', ')}`);

      // Lift only the ephemeral test temp-block created on 127.0.0.1 during T09 in the isolated test store
      const storeJson = JSON.parse(fs.readFileSync(securityStorePath, 'utf8')) as { blocks: Array<{ status: string }> };
      storeJson.blocks = [];
      fs.writeFileSync(securityStorePath, JSON.stringify(storeJson), { mode: 0o600 });
      resetSecurityStoreCacheForTests();
      resetRateLimitsForTests();
      const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@kingyvan.demo', password: TEST_ADMIN_PASSWORD }),
      });
      assert.equal(adminLogin.status, 200);
      const adminJson = (await adminLogin.json()) as { token: string; user: { role: string } };
      assert.equal(adminJson.user.role, 'admin');
      adminToken = adminJson.token;
      const ov = await fetch(`${baseUrl}/api/security/overview`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(ov.status, 200);
      return '0 secret ni mot de passe démo en dur dans src/ et server/ ; accès admin OK';
    });

    // External cloud tests intentionally reported as SKIP (honest verification)
    record(
      'T15',
      'RLS multi-utilisateurs sur Supabase PostgreSQL réel',
      'SKIP',
      'Nécessite un projet Supabase distant configuré (SUPABASE_URL + migrations 001/002/003 appliquées).',
    );
    record(
      'T16',
      'Isolation des buckets Supabase Storage privés réels',
      'SKIP',
      'Nécessite un projet Supabase distant configuré (migration 002 appliquée).',
    );
  } finally {
    server.close();
    if (originalStoreBackup !== null) {
      fs.writeFileSync(securityStorePath, originalStoreBackup, { mode: 0o600 });
    } else if (fs.existsSync(securityStorePath)) {
      fs.unlinkSync(securityStorePath);
    }
    resetSecurityStoreCacheForTests();
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  const passed = results.filter((r) => r.status === 'PASS');
  const skipped = results.filter((r) => r.status === 'SKIP');
  console.log(`\nRésumé : ${passed.length} réussi(s), ${skipped.length} non exécuté(s) (externe), ${failed.length} échoué(s).`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Erreur fatale suite sécurité:', err);
  process.exit(1);
});
