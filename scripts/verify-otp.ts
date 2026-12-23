/**
 * Automated verification suite for KING 2.0 persistent OTP guards, rate limits,
 * anti-enumeration metadata redaction, purpose isolation, and Turnstile fail-closed behavior.
 *
 * Uses isolated temporary store path / test emails so production state stays untouched.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

delete process.env.TURNSTILE_SECRET_KEY;

import {
  OTP_POLICY,
  SECURITY_STORE_PATH,
  checkAndReserveOtpSend,
  checkOtpVerifyAllowed,
  getOtpCooldownStatus,
  listSecurityEvents,
  recordOtpVerifyOutcome,
  recordSecurityEvent,
  resetSecurityStoreCacheForTests,
} from '../server/securityStore';
import { verifyTurnstileToken } from '../server/turnstile';

const hadOriginalStore = fs.existsSync(SECURITY_STORE_PATH);
const originalStoreContent = hadOriginalStore ? fs.readFileSync(SECURITY_STORE_PATH, 'utf8') : null;

let passed = 0;
function pass(name: string) {
  passed += 1;
  console.log(`PASS: ${name}`);
}

async function run() {
  const t0 = 1_760_000_000_000;
  const runId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const ipOctet = (Date.now() % 200) + 10;
  const email = `alice.otp.${runId}@example.test`;
  const ip = `198.51.100.${ipOctet}`;

  // 1. Initial send allowed with 60s cooldown & 300s expiry
  const s1 = checkAndReserveOtpSend({ purpose: 'recovery', email, ip, now: t0 });
  assert.equal(s1.allowed, true);
  if (s1.allowed) {
    assert.equal(s1.cooldownSeconds, 60);
    assert.equal(s1.expiresInSeconds, 300);
    assert.equal(s1.remainingSends, OTP_POLICY.maxEmailSends - 1);
  }
  pass('OTP01 initial send reserves 60s cooldown and 300s TTL');

  // 2. Immediate resend blocked by 60s cooldown (even after simulated server restart)
  resetSecurityStoreCacheForTests();
  const s1Cooldown = checkAndReserveOtpSend({ purpose: 'recovery', email, ip, now: t0 + 15_000 });
  assert.equal(s1Cooldown.allowed, false);
  if (!s1Cooldown.allowed) {
    assert.equal(s1Cooldown.code, 'COOLDOWN');
    assert.equal(s1Cooldown.retryAfterSeconds, 45);
  }
  const statusAfterReload = getOtpCooldownStatus('recovery', email, t0 + 15_000);
  assert.equal(statusAfterReload.cooldownSeconds, 45);
  pass('OTP02 60s resend cooldown survives server restart');

  // 3. Purpose isolation: signup OTP is strictly separate from recovery OTP
  const signupSend = checkAndReserveOtpSend({ purpose: 'signup', email, ip, now: t0 + 15_000 });
  assert.equal(signupSend.allowed, true);
  pass('OTP03 signup and recovery purposes are strictly isolated');

  // 4. Max 3 sends / 15 min per email
  const s2 = checkAndReserveOtpSend({ purpose: 'recovery', email, ip, now: t0 + 61_000 });
  assert.equal(s2.allowed, true);
  const s3 = checkAndReserveOtpSend({ purpose: 'recovery', email, ip, now: t0 + 122_000 });
  assert.equal(s3.allowed, true);
  const s4 = checkAndReserveOtpSend({ purpose: 'recovery', email, ip, now: t0 + 183_000 });
  assert.equal(s4.allowed, false);
  if (!s4.allowed) {
    assert.equal(s4.code, 'EMAIL_RATE_LIMIT');
  }
  pass('OTP04 enforces max 3 sends per 15 min per email');

  // 5. Max 5 sends / 15 min per IP across different emails
  const sharedIp = `203.0.113.${ipOctet}`;
  for (let i = 1; i <= 5; i++) {
    const r = checkAndReserveOtpSend({
      purpose: 'recovery',
      email: `user${i}.${runId}@example.test`,
      ip: sharedIp,
      now: t0 + i * 1000,
    });
    assert.equal(r.allowed, true, `send ${i} for shared IP should pass`);
  }
  const ipBlocked = checkAndReserveOtpSend({
    purpose: 'recovery',
    email: `user6.${runId}@example.test`,
    ip: sharedIp,
    now: t0 + 6000,
  });
  assert.equal(ipBlocked.allowed, false);
  if (!ipBlocked.allowed) {
    assert.equal(ipBlocked.code, 'IP_RATE_LIMIT');
  }
  pass('OTP05 enforces max 5 sends per 15 min per IP');

  // 6. Expiry after 5 minutes (300 s)
  const expEmail = `expiry.${runId}@example.test`;
  const expIp = `192.0.2.${ipOctet}`;
  checkAndReserveOtpSend({ purpose: 'signup', email: expEmail, ip: expIp, now: t0 });
  const beforeExpiry = checkOtpVerifyAllowed({ purpose: 'signup', email: expEmail, ip: expIp, now: t0 + 299_000 });
  assert.equal(beforeExpiry.allowed, true);
  const afterExpiry = checkOtpVerifyAllowed({ purpose: 'signup', email: expEmail, ip: expIp, now: t0 + 301_000 });
  assert.equal(afterExpiry.allowed, false);
  if (!afterExpiry.allowed) {
    assert.equal(afterExpiry.code, 'OTP_EXPIRED');
    assert.equal(afterExpiry.error, 'Ce code a expiré. Demandez-en un nouveau.');
  }
  pass('OTP06 rejects expired code after 5 minutes');

  // 7. Lockout after 5 wrong attempts & invalidation of active challenge
  const lockEmail = `lock.${runId}@example.test`;
  const lockIp = `198.51.100.${(ipOctet + 1) % 250}`;
  checkAndReserveOtpSend({ purpose: 'recovery', email: lockEmail, ip: lockIp, now: t0 });
  for (let attempt = 1; attempt <= 4; attempt++) {
    const out = recordOtpVerifyOutcome({
      purpose: 'recovery',
      email: lockEmail,
      ip: lockIp,
      success: false,
      now: t0 + attempt * 1000,
    });
    assert.equal(out.locked, false);
    assert.equal(out.attempts, attempt);
  }
  const fifth = recordOtpVerifyOutcome({
    purpose: 'recovery',
    email: lockEmail,
    ip: lockIp,
    success: false,
    now: t0 + 5000,
  });
  assert.equal(fifth.locked, true);
  assert.equal(fifth.attempts, 5);
  const afterLock = checkOtpVerifyAllowed({
    purpose: 'recovery',
    email: lockEmail,
    ip: lockIp,
    now: t0 + 6000,
  });
  assert.equal(afterLock.allowed, false);
  if (!afterLock.allowed) {
    assert.equal(afterLock.code, 'OTP_LOCKED');
    assert.equal(afterLock.error, 'Trop de tentatives. Veuillez recommencer.');
  }
  // New send after cooldown resets attempt counter / invalidates old challenge
  const renewed = checkAndReserveOtpSend({
    purpose: 'recovery',
    email: lockEmail,
    ip: lockIp,
    now: t0 + 61_000,
  });
  assert.equal(renewed.allowed, true);
  const afterRenew = checkOtpVerifyAllowed({
    purpose: 'recovery',
    email: lockEmail,
    ip: lockIp,
    now: t0 + 62_000,
  });
  assert.equal(afterRenew.allowed, true);
  if (afterRenew.allowed) assert.equal(afterRenew.attemptsUsed, 0);
  pass('OTP07 locks after 5 wrong attempts and resets cleanly on new send');

  // 8. Single-use consumption prevents replay
  const useEmail = `once.${runId}@example.test`;
  const useIp = `198.51.100.${(ipOctet + 2) % 250}`;
  checkAndReserveOtpSend({ purpose: 'recovery', email: useEmail, ip: useIp, now: t0 });
  const okOut = recordOtpVerifyOutcome({
    purpose: 'recovery',
    email: useEmail,
    ip: useIp,
    success: true,
    now: t0 + 2000,
  });
  assert.equal(okOut.consumed, true);
  const replay = checkOtpVerifyAllowed({
    purpose: 'recovery',
    email: useEmail,
    ip: useIp,
    now: t0 + 3000,
  });
  assert.equal(replay.allowed, false);
  if (!replay.allowed) {
    assert.equal(replay.code, 'OTP_ALREADY_USED');
  }
  pass('OTP08 enforces single-use replay protection');

  // 9. Zero plaintext OTP / email / token persisted on disk or in security events
  recordSecurityEvent({
    eventType: 'otp_failed',
    userEmail: email,
    ip,
    endpoint: '/api/auth/otp/verify',
    method: 'POST',
    riskScore: 15,
    decision: 'denied',
    reason: 'Tentative échouée test',
    meta: {
      otp: '123456',
      code: '654321',
      recoveryToken: 'secret-rec-tok',
      safeFlag: 'kept',
    },
  });
  const events = listSecurityEvents(5);
  const latest = events[0];
  assert.equal(latest.meta?.otp, undefined);
  assert.equal(latest.meta?.code, undefined);
  assert.equal(latest.meta?.recoveryToken, undefined);
  assert.equal(latest.meta?.safeFlag, 'kept');
  const rawDisk = fs.readFileSync(SECURITY_STORE_PATH, 'utf8');
  assert.equal(rawDisk.includes('123456'), false);
  assert.equal(rawDisk.includes('654321'), false);
  assert.equal(rawDisk.includes('secret-rec-tok'), false);
  assert.equal(rawDisk.includes(email), false);
  assert.equal(rawDisk.includes(ip), false);
  pass('OTP09 redacts OTP codes, emails, IPs, and tokens from events & disk');

  // 10. Turnstile fails closed when secret is configured and token is missing
  process.env.TURNSTILE_SECRET_KEY = '0x4AAAAAA_test_secret_key_for_unit_test';
  const missingTok = await verifyTurnstileToken('', '198.51.100.55');
  assert.equal(missingTok.ok, false);
  assert.equal(missingTok.code, 'CAPTCHA_REQUIRED');
  delete process.env.TURNSTILE_SECRET_KEY;
  pass('OTP10 Turnstile fails closed when configured and token is missing');

  console.log(`\nALL OTP VERIFICATION CHECKS PASSED: ${passed}/10`);
}

run()
  .catch((err) => {
    console.error('OTP VERIFICATION FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    if (hadOriginalStore && originalStoreContent !== null) {
      fs.writeFileSync(SECURITY_STORE_PATH, originalStoreContent, { mode: 0o600 });
    } else if (fs.existsSync(SECURITY_STORE_PATH)) {
      fs.unlinkSync(SECURITY_STORE_PATH);
    }
    resetSecurityStoreCacheForTests();
  });
