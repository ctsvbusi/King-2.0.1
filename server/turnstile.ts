/**
 * Optional Cloudflare Turnstile server-side verifier.
 *
 * SECURITY MODEL:
 * - TURNSTILE_SECRET_KEY stays strictly in server-side `process.env`.
 *   Never expose it to React, Vite, or API responses.
 * - When TURNSTILE_SECRET_KEY is configured, required requests MUST include a valid,
 *   unexpired Turnstile token verified directly against Cloudflare's `siteverify` API.
 * - Fails closed on missing, invalid, expired tokens or network errors when required.
 */

export interface TurnstileStatus {
  configured: boolean;
  siteKeyConfigured: boolean;
}

export function getTurnstileStatus(): TurnstileStatus {
  const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  const siteKey = (process.env.VITE_TURNSTILE_SITE_KEY || '').trim();
  return {
    configured: secret.length >= 10,
    siteKeyConfigured: siteKey.length >= 10,
  };
}

export function isTurnstileConfigured(): boolean {
  return getTurnstileStatus().configured;
}

export async function verifyTurnstileToken(
  token: unknown,
  remoteIp?: string,
): Promise<{ ok: boolean; skipped?: boolean; error?: string; code?: string }> {
  const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secret || secret.length < 10) {
    return { ok: true, skipped: true };
  }

  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanToken || cleanToken.length < 10 || cleanToken.length > 4096) {
    return {
      ok: false,
      code: 'CAPTCHA_REQUIRED',
      error: 'Veuillez compléter la vérification anti-robot avant de continuer.',
    };
  }

  try {
    const body = new URLSearchParams();
    body.set('secret', secret);
    body.set('response', cleanToken);
    if (remoteIp && remoteIp !== 'unknown') {
      body.set('remoteip', remoteIp);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let res: Response;
    try {
      res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      return {
        ok: false,
        code: 'CAPTCHA_UNAVAILABLE',
        error: 'La vérification anti-robot est temporairement indisponible. Réessayez.',
      };
    }

    const data = (await res.json()) as {
      success?: boolean;
      'error-codes'?: string[];
    };
    if (!data.success) {
      const codes = Array.isArray(data['error-codes']) ? data['error-codes'] : [];
      const expired = codes.includes('timeout-or-duplicate');
      return {
        ok: false,
        code: expired ? 'CAPTCHA_EXPIRED' : 'CAPTCHA_INVALID',
        error: expired
          ? 'La vérification anti-robot a expiré. Veuillez la renouveler.'
          : 'Vérification anti-robot échouée. Veuillez réessayer.',
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      code: 'CAPTCHA_UNAVAILABLE',
      error: 'Impossible de valider la vérification anti-robot. Réessayez.',
    };
  }
}
