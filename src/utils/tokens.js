const crypto = require("crypto");

/**
 * Token handling for refresh tokens, email verification and password resets.
 *
 * Rule: the raw token is shown to the user exactly once (in a link or a response
 * body) and only its SHA-256 hash is stored. A database leak therefore doesn't
 * hand an attacker a set of usable tokens.
 *
 * SHA-256 (not bcrypt) is deliberate here: these tokens are 256 bits of CSPRNG
 * output, not user-chosen passwords, so there is nothing to brute-force and we
 * want lookups to stay a fast indexed equality check.
 */

function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Constant-time string compare that won't throw on length mismatch.
 */
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function minutesFromNow(mins) {
  return new Date(Date.now() + mins * 60 * 1000);
}

function daysFromNow(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

/**
 * Parses a duration string like "15m", "7d", "24h" into milliseconds.
 * Falls back to the supplied default when the value is missing or malformed,
 * so a typo in .env degrades to a sane value instead of NaN.
 */
function parseDuration(value, fallbackMs) {
  if (!value) return fallbackMs;
  const match = String(value).trim().match(/^(\d+)\s*([smhd])$/i);
  if (!match) return fallbackMs;
  const n = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return n * multipliers[unit];
}

/**
 * Generates a set of one-time recovery codes for 2FA, formatted in readable
 * groups (e.g. "A1B2-C3D4-E5F6"). Returns the plaintext codes — the caller is
 * responsible for hashing them before they touch the database.
 */
function generateRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(6).toString("hex").toUpperCase(); // 12 chars
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
  }
  return codes;
}

module.exports = {
  generateToken,
  hashToken,
  safeEqual,
  minutesFromNow,
  daysFromNow,
  parseDuration,
  generateRecoveryCodes,
};
