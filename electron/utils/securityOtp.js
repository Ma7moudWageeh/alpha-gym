const crypto = require('crypto');

const OTP_TTL_MS = 5 * 60 * 1000;       // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000;   // 60 seconds
const MAX_WRONG_ATTEMPTS = 5;

const PURPOSES = Object.freeze({
  CHANGE_PASSWORD: 'CHANGE_PASSWORD',
  RESET_PASSWORD: 'RESET_PASSWORD',
  DISCONNECT_TELEGRAM: 'DISCONNECT_TELEGRAM',
});

// Active OTP challenges stored strictly in main-process memory (never exposed to renderer)
const challenges = new Map();
const failedPasswordCounters = new Map();

function checkCooldown(purpose) {
  const existing = challenges.get(purpose);
  if (!existing) {
    return { allowed: true, cooldownRemaining: 0 };
  }

  const now = Date.now();
  if (now >= existing.expiresAt) {
    challenges.delete(purpose);
    return { allowed: true, cooldownRemaining: 0 };
  }

  if (now < existing.cooldownUntil) {
    const cooldownRemaining = Math.max(1, Math.ceil((existing.cooldownUntil - now) / 1000));
    return {
      allowed: false,
      cooldownRemaining,
      error: `Please wait ${cooldownRemaining}s before requesting a new code.`,
    };
  }

  return { allowed: true, cooldownRemaining: 0 };
}

function issueCode(purpose) {
  if (!Object.values(PURPOSES).includes(purpose)) {
    throw new Error(`Unsupported OTP purpose: ${purpose}`);
  }

  const now = Date.now();
  const code = crypto.randomInt(100000, 1000000).toString();

  challenges.set(purpose, {
    code,
    createdAt: now,
    expiresAt: now + OTP_TTL_MS,
    cooldownUntil: now + RESEND_COOLDOWN_MS,
    attempts: 0,
  });

  return {
    code,
    ttlSeconds: OTP_TTL_MS / 1000,
    cooldownSeconds: RESEND_COOLDOWN_MS / 1000,
  };
}

function revoke(purpose) {
  challenges.delete(purpose);
}

function constantTimeMatch(expected, actual) {
  const a = Buffer.from(String(expected), 'utf8');
  const b = Buffer.from(String(actual), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verify(purpose, inputCode) {
  const entry = challenges.get(purpose);
  if (!entry) {
    return {
      valid: false,
      lockedOut: false,
      error: 'No active verification code found. Please request a new code.',
    };
  }

  if (Date.now() >= entry.expiresAt) {
    challenges.delete(purpose);
    return {
      valid: false,
      lockedOut: false,
      error: 'Verification code has expired. Please request a new code.',
    };
  }

  const cleanCode = String(inputCode || '').trim();
  if (!cleanCode) {
    return {
      valid: false,
      lockedOut: false,
      error: 'Please enter the 6-digit verification code.',
    };
  }

  if (constantTimeMatch(entry.code, cleanCode)) {
    // Single-use: clear immediately upon successful verification
    challenges.delete(purpose);
    return { valid: true };
  }

  entry.attempts += 1;
  if (entry.attempts >= MAX_WRONG_ATTEMPTS) {
    challenges.delete(purpose);
    return {
      valid: false,
      lockedOut: true,
      attemptsRemaining: 0,
      error: 'Too many invalid attempts (5/5). Security code invalidated. Please request a new code.',
    };
  }

  const attemptsRemaining = MAX_WRONG_ATTEMPTS - entry.attempts;
  return {
    valid: false,
    lockedOut: false,
    attemptsRemaining,
    error: `Invalid verification code. ${attemptsRemaining} attempt(s) remaining.`,
  };
}

function recordFailedPasswordAttempt(key) {
  const next = (failedPasswordCounters.get(key) || 0) + 1;
  failedPasswordCounters.set(key, next);
  return { count: next, shouldAlert: next >= 3 };
}

function resetFailedPasswordAttempt(key) {
  failedPasswordCounters.delete(key);
}

module.exports = {
  PURPOSES,
  OTP_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_WRONG_ATTEMPTS,
  checkCooldown,
  issueCode,
  revoke,
  verify,
  recordFailedPasswordAttempt,
  resetFailedPasswordAttempt,
};
