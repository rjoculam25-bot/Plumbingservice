const jwt = require("jsonwebtoken");
const prisma = require("../config/db");
const { generateToken, hashToken, parseDuration } = require("../utils/tokens");

/**
 * Session management.
 *
 * Access tokens stay stateless JWTs (short-lived, ~15m) so ordinary API calls
 * need no database round-trip. Refresh tokens are the opposite: opaque random
 * strings recorded in the refresh_tokens table, which is what makes "log out"
 * and "log out everywhere" actually mean something. Before this existed, a
 * refresh token remained valid for its full 7 days no matter what the user did.
 *
 * Rotation + reuse detection
 * --------------------------
 * Every refresh consumes the presented token and issues a new one. If a token
 * that was *already* rotated out gets presented again, that means two parties
 * hold the same token — almost always theft. We then revoke every live token
 * for that user (the "token family") and force a fresh login.
 */

const REFRESH_TTL_MS = parseDuration(process.env.JWT_REFRESH_EXPIRES, 7 * 24 * 60 * 60 * 1000);

function signAccessToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: process.env.JWT_ACCESS_EXPIRES || "15m" }
  );
}

/**
 * Creates and stores a new refresh token row.
 * @returns {Promise<{token: string, record: object}>} the raw token (shown once) + row
 */
async function issueRefreshToken(user, { userAgent, ipAddress, replacesTokenId } = {}) {
  const token = generateToken(48);
  const tokenHash = hashToken(token);

  const record = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
      ipAddress: ipAddress ? String(ipAddress).slice(0, 64) : null,
    },
  });

  if (replacesTokenId) {
    await prisma.refreshToken.update({
      where: { id: replacesTokenId },
      data: { replacedByTokenId: record.id },
    });
  }

  return { token, record };
}

/**
 * Issues a fresh access+refresh pair for a successful login.
 */
async function startSession(user, context = {}) {
  const accessToken = signAccessToken(user);
  const { token: refreshToken } = await issueRefreshToken(user, context);
  return { accessToken, refreshToken };
}

/**
 * Revokes every non-revoked, unexpired token belonging to a user.
 * Used on password change, 2FA changes, deactivation, and reuse detection.
 */
async function revokeAllForUser(userId, reason = "revoked") {
  return prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/**
 * Revokes a single token by its raw value. Idempotent — logging out twice, or
 * logging out with an already-expired token, is not an error.
 */
async function revokeToken(rawToken, reason = "logout") {
  if (!rawToken) return { count: 0 };
  return prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/**
 * Validates and rotates a refresh token.
 *
 * @returns {Promise<{ok: true, accessToken, refreshToken, user}
 *                 | {ok: false, reason: string, status: number}>}
 */
async function rotateRefreshToken(rawToken, context = {}) {
  if (!rawToken) {
    return { ok: false, status: 401, reason: "Refresh token required" };
  }

  const tokenHash = hashToken(rawToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!existing) {
    return { ok: false, status: 401, reason: "Invalid refresh token" };
  }

  // Reuse detection: this token was already exchanged for a newer one.
  if (existing.replacedByTokenId) {
    await revokeAllForUser(existing.userId, "token_reuse_detected");
    return {
      ok: false,
      status: 401,
      reason: "This session has been ended for security reasons. Please log in again.",
      reuseDetected: true,
      userId: existing.userId,
    };
  }

  if (existing.revokedAt) {
    return { ok: false, status: 401, reason: "This session has been logged out" };
  }

  if (existing.expiresAt.getTime() < Date.now()) {
    return { ok: false, status: 401, reason: "Session expired, please log in again" };
  }

  const user = existing.user;
  if (!user || !user.isActive) {
    await revokeAllForUser(existing.userId, "account_inactive");
    return { ok: false, status: 401, reason: "Account is no longer active" };
  }

  // Rotate: mark the old one revoked and issue a replacement.
  const { token: newRefresh, record } = await issueRefreshToken(user, context);

  await prisma.refreshToken.update({
    where: { id: existing.id },
    data: {
      revokedAt: new Date(),
      revokedReason: "rotated",
      replacedByTokenId: record.id,
    },
  });

  return {
    ok: true,
    accessToken: signAccessToken(user),
    refreshToken: newRefresh,
    user,
  };
}

/**
 * Lists a user's live sessions so they can see and drop unknown devices.
 */
async function listActiveSessions(userId) {
  return prisma.refreshToken.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      userAgent: true,
      ipAddress: true,
      createdAt: true,
      expiresAt: true,
    },
  });
}

/**
 * Housekeeping — drop rows that are long dead so the table doesn't grow forever.
 * Safe to call from a nightly cron.
 */
async function pruneExpiredTokens(olderThanDays = 30) {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const [refreshResult, verificationResult] = await Promise.all([
    prisma.refreshToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
    }),
    prisma.verificationToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }] },
    }),
  ]);
  return {
    refreshTokensDeleted: refreshResult.count,
    verificationTokensDeleted: verificationResult.count,
  };
}

/**
 * Best-effort client IP, honouring a trusted proxy header when the app runs
 * behind a load balancer. Remember to set `app.set("trust proxy", 1)`.
 */
function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || null;
}

function requestContext(req) {
  return {
    userAgent: req.headers["user-agent"] || null,
    ipAddress: clientIp(req),
  };
}

module.exports = {
  signAccessToken,
  startSession,
  issueRefreshToken,
  rotateRefreshToken,
  revokeToken,
  revokeAllForUser,
  listActiveSessions,
  pruneExpiredTokens,
  requestContext,
  clientIp,
};
