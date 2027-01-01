const bcrypt = require("bcrypt");
const { authenticator } = require("otplib");
const qrcode = require("qrcode");

const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");
const {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendSecurityAlertEmail,
} = require("../utils/email");
const {
  generateToken,
  hashToken,
  minutesFromNow,
  generateRecoveryCodes,
} = require("../utils/tokens");
const session = require("../services/sessionService");

const BCRYPT_ROUNDS = 12;

// --- Login throttling ------------------------------------------------------
// After MAX_FAILED_ATTEMPTS bad passwords the account locks for LOCKOUT_MINUTES.
// The counter itself decays: attempts older than ATTEMPT_WINDOW_MINUTES don't
// count, so a user who mistypes once a month never accumulates a lockout.
const MAX_FAILED_ATTEMPTS = Number(process.env.MAX_FAILED_LOGIN_ATTEMPTS || 5);
const LOCKOUT_MINUTES = Number(process.env.LOGIN_LOCKOUT_MINUTES || 15);
const ATTEMPT_WINDOW_MINUTES = Number(process.env.LOGIN_ATTEMPT_WINDOW_MINUTES || 60);

const EMAIL_VERIFICATION_TTL_HOURS = 24;
const PASSWORD_RESET_TTL_MINUTES = 60;

function clientUrl() {
  return process.env.CLIENT_URL || "http://localhost:5173";
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    fullName: user.fullName,
    role: user.role,
    emailVerified: user.emailVerified,
    twoFactorEnabled: user.twoFactorEnabled,
    notifyByEmail: user.notifyByEmail,
    notifyBySms: user.notifyBySms,
    marketingEmailsOptIn: user.marketingEmailsOptIn,
    marketingSmsOptIn: user.marketingSmsOptIn,
  };
}

/**
 * Creates a single-use verification/reset token, invalidating any outstanding
 * ones of the same type so an older email in the inbox can't be replayed.
 */
async function issueVerificationToken(userId, type, expiresAt) {
  await prisma.verificationToken.updateMany({
    where: { userId, type, usedAt: null },
    data: { usedAt: new Date() },
  });

  const token = generateToken(32);
  await prisma.verificationToken.create({
    data: { userId, type, tokenHash: hashToken(token), expiresAt },
  });
  return token;
}

async function consumeVerificationToken(rawToken, type) {
  if (!rawToken) return { ok: false, reason: "Token is required" };

  const record = await prisma.verificationToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });

  if (!record || record.type !== type) {
    return { ok: false, reason: "This link is invalid" };
  }
  if (record.usedAt) {
    return { ok: false, reason: "This link has already been used" };
  }
  if (record.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: "This link has expired. Please request a new one." };
  }

  await prisma.verificationToken.update({
    where: { id: record.id },
    data: { usedAt: new Date() },
  });

  return { ok: true, user: record.user };
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

// Public self-registration is only allowed for CUSTOMER accounts.
// Admin / Plumber / Operator / Super Admin accounts are created by Super Admin only.
async function register(req, res) {
  try {
    const { email, phone, password, fullName } = req.body;

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, ...(phone ? [{ phone }] : [])] },
    });
    if (existing) {
      return res.status(409).json({
        error:
          existing.email === email
            ? "An account with this email already exists"
            : "An account with this mobile number already exists",
      });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await prisma.user.create({
      data: { email, phone: phone || null, passwordHash, fullName, role: "CUSTOMER" },
    });

    const verificationToken = await issueVerificationToken(
      user.id,
      "EMAIL_VERIFICATION",
      minutesFromNow(EMAIL_VERIFICATION_TTL_HOURS * 60)
    );
    const emailDelivery = await sendVerificationEmail({
      to: user.email,
      fullName: user.fullName,
      verifyUrl: `${clientUrl()}/verify-email?token=${verificationToken}`,
    });

    const { accessToken, refreshToken } = await session.startSession(
      user,
      session.requestContext(req)
    );
    await logAction(user.id, "CUSTOMER_REGISTERED");

    return res.status(201).json({
      user: publicUser(user),
      accessToken,
      refreshToken,
      verificationEmailSent: emailDelivery.sent,
      message: emailDelivery.sent
        ? "Account created. Check your email to verify your address."
        : "Account created, but we couldn't send your confirmation email. Open account settings to try again.",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Registration failed" });
  }
}

async function verifyEmail(req, res) {
  try {
    const { token } = req.body;
    const result = await consumeVerificationToken(token, "EMAIL_VERIFICATION");
    if (!result.ok) return res.status(400).json({ error: result.reason });

    if (result.user.emailVerified) {
      return res.json({ success: true, message: "Your email is already verified." });
    }

    await prisma.user.update({
      where: { id: result.user.id },
      data: { emailVerified: true, emailVerifiedAt: new Date() },
    });

    await logAction(result.user.id, "EMAIL_VERIFIED");
    return res.json({ success: true, message: "Email verified. Thanks!" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Verification failed" });
  }
}

async function resendVerification(req, res) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: "Account not found" });
    if (user.emailVerified) {
      return res.status(400).json({ error: "Your email is already verified" });
    }

    const token = await issueVerificationToken(
      user.id,
      "EMAIL_VERIFICATION",
      minutesFromNow(EMAIL_VERIFICATION_TTL_HOURS * 60)
    );
    const emailDelivery = await sendVerificationEmail({
      to: user.email,
      fullName: user.fullName,
      verifyUrl: `${clientUrl()}/verify-email?token=${token}`,
    });
    if (!emailDelivery.sent) {
      return res.status(503).json({
        error: emailDelivery.reason === "not_configured"
          ? "Email delivery is not set up yet. Please contact support."
          : "We couldn't send your confirmation email. Please try again later or contact support.",
        code: "EMAIL_DELIVERY_FAILED",
      });
    }

    return res.json({ success: true, message: "Verification email sent." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not resend the verification email" });
  }
}

// ---------------------------------------------------------------------------
// Login (with lockout + optional 2FA challenge)
// ---------------------------------------------------------------------------

async function registerFailedAttempt(user) {
  const withinWindow =
    user.lastFailedLoginAt &&
    Date.now() - user.lastFailedLoginAt.getTime() < ATTEMPT_WINDOW_MINUTES * 60 * 1000;

  const attempts = (withinWindow ? user.failedLoginAttempts : 0) + 1;
  const shouldLock = attempts >= MAX_FAILED_ATTEMPTS;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: attempts,
      lastFailedLoginAt: new Date(),
      lockedUntil: shouldLock ? minutesFromNow(LOCKOUT_MINUTES) : user.lockedUntil,
    },
  });

  if (shouldLock) {
    await logAction(user.id, "ACCOUNT_LOCKED", { attempts });
    sendSecurityAlertEmail({
      to: user.email,
      fullName: user.fullName,
      event: `Your account was temporarily locked after ${attempts} failed sign-in attempts. It unlocks automatically in ${LOCKOUT_MINUTES} minutes.`,
      occurredAt: new Date(),
    }).catch(() => {});
  }

  return { attempts, locked: shouldLock, remaining: Math.max(0, MAX_FAILED_ATTEMPTS - attempts) };
}

async function clearFailedAttempts(user) {
  if (user.failedLoginAttempts === 0 && !user.lockedUntil) return;
  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastFailedLoginAt: null },
  });
}

async function login(req, res) {
  try {
    const { email, password, twoFactorCode } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });

    // Uniform response for unknown email / wrong password / deactivated account,
    // so this endpoint can't be used to enumerate which emails have accounts.
    const genericFailure = { error: "Invalid email or password" };

    if (!user || !user.isActive) {
      // Constant-ish timing: still run a hash so a missing user isn't noticeably faster.
      await bcrypt.compare(password || "", "$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin");
      return res.status(401).json(genericFailure);
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        error: `Too many failed attempts. Try again in ${minutesLeft} minute${minutesLeft === 1 ? "" : "s"}, or reset your password.`,
        lockedUntil: user.lockedUntil,
      });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      const { locked, remaining } = await registerFailedAttempt(user);
      await logAction(user.id, "LOGIN_FAILED", { remaining });

      if (locked) {
        return res.status(423).json({
          error: `Too many failed attempts. Your account is locked for ${LOCKOUT_MINUTES} minutes.`,
        });
      }
      // Warn only once it's getting close, so we don't hand an attacker a counter.
      return res.status(401).json(
        remaining <= 2
          ? { ...genericFailure, warning: `${remaining} attempt${remaining === 1 ? "" : "s"} remaining before your account is locked.` }
          : genericFailure
      );
    }

    // --- Second factor ---
    if (user.twoFactorEnabled) {
      if (!twoFactorCode) {
        return res.status(200).json({
          twoFactorRequired: true,
          message: "Enter the 6-digit code from your authenticator app.",
        });
      }

      const accepted = await verifySecondFactor(user, twoFactorCode);
      if (!accepted.ok) {
        await registerFailedAttempt(user);
        await logAction(user.id, "LOGIN_2FA_FAILED");
        return res.status(401).json({ twoFactorRequired: true, error: accepted.reason });
      }
      if (accepted.usedRecoveryCode) {
        sendSecurityAlertEmail({
          to: user.email,
          fullName: user.fullName,
          event: "A two-factor recovery code was used to sign in to your account. That code is now spent.",
          occurredAt: new Date(),
          ipAddress: session.clientIp(req),
        }).catch(() => {});
      }
    }

    await clearFailedAttempts(user);

    const { accessToken, refreshToken } = await session.startSession(
      user,
      session.requestContext(req)
    );
    await logAction(user.id, "LOGIN");

    return res.json({ user: publicUser(user), accessToken, refreshToken });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Login failed" });
  }
}

/**
 * Checks a TOTP code, falling back to the single-use recovery codes.
 */
async function verifySecondFactor(user, code) {
  const cleaned = String(code).replace(/\s/g, "").toUpperCase();

  // TOTP path (6 digits)
  if (/^\d{6}$/.test(cleaned) && user.twoFactorSecret) {
    const ok = authenticator.verify({ token: cleaned, secret: user.twoFactorSecret });
    if (ok) return { ok: true };
  }

  // Recovery code path — compare against each stored bcrypt hash, then burn it.
  for (const hash of user.twoFactorRecoveryCodes || []) {
    // eslint-disable-next-line no-await-in-loop
    if (await bcrypt.compare(cleaned, hash)) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorRecoveryCodes: user.twoFactorRecoveryCodes.filter((h) => h !== hash),
        },
      });
      return { ok: true, usedRecoveryCode: true };
    }
  }

  return { ok: false, reason: "That code wasn't right. Try again, or use a recovery code." };
}

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

async function refresh(req, res) {
  const result = await session.rotateRefreshToken(
    req.body.refreshToken,
    session.requestContext(req)
  );

  if (!result.ok) {
    if (result.reuseDetected) {
      await logAction(result.userId, "REFRESH_TOKEN_REUSE_DETECTED");
    }
    return res.status(result.status).json({ error: result.reason });
  }

  return res.json({
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    user: publicUser(result.user),
  });
}

/** Real logout — the presented refresh token stops working immediately. */
async function logout(req, res) {
  try {
    await session.revokeToken(req.body.refreshToken, "logout");
    if (req.user?.id) await logAction(req.user.id, "LOGOUT");
    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Logout failed" });
  }
}

/** Log out of every device. */
async function logoutAll(req, res) {
  try {
    const result = await session.revokeAllForUser(req.user.id, "logout_all");
    await logAction(req.user.id, "LOGOUT_ALL_SESSIONS", { revoked: result.count });
    return res.json({ success: true, sessionsEnded: result.count });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not end your sessions" });
  }
}

async function listSessions(req, res) {
  const sessions = await session.listActiveSessions(req.user.id);
  return res.json(sessions);
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

async function forgotPassword(req, res) {
  // Always answer identically whether or not the account exists — otherwise this
  // endpoint tells an attacker which email addresses are registered.
  const genericResponse = {
    success: true,
    message: "If an account exists for that email, we've sent a reset link.",
  };

  try {
    const { email } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });

    if (!user || !user.isActive) return res.json(genericResponse);

    const token = await issueVerificationToken(
      user.id,
      "PASSWORD_RESET",
      minutesFromNow(PASSWORD_RESET_TTL_MINUTES)
    );

    await sendPasswordResetEmail({
      to: user.email,
      fullName: user.fullName,
      resetUrl: `${clientUrl()}/reset-password?token=${token}`,
      expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
    });

    await logAction(user.id, "PASSWORD_RESET_REQUESTED");
    return res.json(genericResponse);
  } catch (err) {
    console.error(err);
    return res.json(genericResponse);
  }
}

async function resetPassword(req, res) {
  try {
    const { token, password } = req.body;
    const result = await consumeVerificationToken(token, "PASSWORD_RESET");
    if (!result.ok) return res.status(400).json({ error: result.reason });

    const user = result.user;
    const sameAsOld = await bcrypt.compare(password, user.passwordHash);
    if (sameAsOld) {
      return res.status(400).json({ error: "Choose a password you haven't used before" });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        failedLoginAttempts: 0,
        lockedUntil: null,
        // A reset also proves control of the mailbox.
        emailVerified: true,
        emailVerifiedAt: user.emailVerifiedAt || new Date(),
      },
    });

    // Anyone already holding a session on this account loses it.
    await session.revokeAllForUser(user.id, "password_reset");
    await logAction(user.id, "PASSWORD_RESET_COMPLETED");

    sendSecurityAlertEmail({
      to: user.email,
      fullName: user.fullName,
      event: "Your password was just reset, and every device signed in to your account has been logged out.",
      occurredAt: new Date(),
      ipAddress: session.clientIp(req),
    }).catch(() => {});

    return res.json({ success: true, message: "Password updated. Please log in." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not reset your password" });
  }
}

/** Change password while logged in (requires the current one). */
async function changePassword(req, res) {
  try {
    const { currentPassword, password } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: "Account not found" });

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) return res.status(401).json({ error: "Your current password is incorrect" });

    if (await bcrypt.compare(password, user.passwordHash)) {
      return res.status(400).json({ error: "New password must be different from the current one" });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS) },
    });

    await session.revokeAllForUser(user.id, "password_changed");
    await logAction(user.id, "PASSWORD_CHANGED");

    sendSecurityAlertEmail({
      to: user.email,
      fullName: user.fullName,
      event: "Your password was changed. All other devices have been signed out.",
      occurredAt: new Date(),
      ipAddress: session.clientIp(req),
    }).catch(() => {});

    // Give this device a working session back so the user isn't kicked out.
    const tokens = await session.startSession(user, session.requestContext(req));
    return res.json({ success: true, ...tokens });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not change your password" });
  }
}

// ---------------------------------------------------------------------------
// Two-factor authentication (TOTP, RFC 6238)
// ---------------------------------------------------------------------------

/**
 * Step 1: generate a secret and return a QR code for the authenticator app.
 * The secret is stored as *pending* until the user proves they can produce a
 * valid code, so a half-finished setup can never lock them out.
 */
async function setupTwoFactor(req, res) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: "Account not found" });
    if (user.twoFactorEnabled) {
      return res.status(400).json({ error: "Two-factor authentication is already on" });
    }

    const secret = authenticator.generateSecret();
    const issuer = process.env.TOTP_ISSUER || "Safe Hands Plumbing";
    const otpauthUrl = authenticator.keyuri(user.email, issuer, secret);
    const qrDataUrl = await qrcode.toDataURL(otpauthUrl);

    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorPendingSecret: secret },
    });

    return res.json({
      qrDataUrl,
      // Shown so the user can type it in manually if they can't scan.
      manualEntryKey: secret,
      otpauthUrl,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not start two-factor setup" });
  }
}

/**
 * Step 2: confirm the pending secret with a live code, switch 2FA on, and hand
 * back one-time recovery codes. These are the only copy the user will ever see.
 */
async function confirmTwoFactor(req, res) {
  try {
    const { code } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: "Account not found" });
    if (!user.twoFactorPendingSecret) {
      return res.status(400).json({ error: "Start two-factor setup first" });
    }

    const ok = authenticator.verify({
      token: String(code).replace(/\s/g, ""),
      secret: user.twoFactorPendingSecret,
    });
    if (!ok) {
      return res.status(400).json({ error: "That code wasn't right. Check your app's clock and try again." });
    }

    const recoveryCodes = generateRecoveryCodes(10);
    const hashed = await Promise.all(recoveryCodes.map((c) => bcrypt.hash(c, 10)));

    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: user.twoFactorPendingSecret,
        twoFactorPendingSecret: null,
        twoFactorEnabledAt: new Date(),
        twoFactorRecoveryCodes: hashed,
      },
    });

    await logAction(user.id, "TWO_FACTOR_ENABLED");
    sendSecurityAlertEmail({
      to: user.email,
      fullName: user.fullName,
      event: "Two-factor authentication was turned on for your account.",
      occurredAt: new Date(),
      ipAddress: session.clientIp(req),
    }).catch(() => {});

    return res.json({
      success: true,
      recoveryCodes,
      message: "Two-factor authentication is on. Save these recovery codes somewhere safe — they won't be shown again.",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not enable two-factor authentication" });
  }
}

/** Turning 2FA off requires the password — a hijacked session shouldn't be able to. */
async function disableTwoFactor(req, res) {
  try {
    const { password } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: "Account not found" });
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ error: "Two-factor authentication isn't on" });
    }

    if (!(await bcrypt.compare(password || "", user.passwordHash))) {
      return res.status(401).json({ error: "Password is incorrect" });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorEnabledAt: null,
        twoFactorRecoveryCodes: [],
      },
    });

    await logAction(user.id, "TWO_FACTOR_DISABLED");
    sendSecurityAlertEmail({
      to: user.email,
      fullName: user.fullName,
      event: "Two-factor authentication was turned OFF for your account.",
      occurredAt: new Date(),
      ipAddress: session.clientIp(req),
    }).catch(() => {});

    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not disable two-factor authentication" });
  }
}

async function regenerateRecoveryCodes(req, res) {
  try {
    const { password } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user?.twoFactorEnabled) {
      return res.status(400).json({ error: "Two-factor authentication isn't on" });
    }
    if (!(await bcrypt.compare(password || "", user.passwordHash))) {
      return res.status(401).json({ error: "Password is incorrect" });
    }

    const recoveryCodes = generateRecoveryCodes(10);
    const hashed = await Promise.all(recoveryCodes.map((c) => bcrypt.hash(c, 10)));

    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorRecoveryCodes: hashed },
    });

    await logAction(user.id, "TWO_FACTOR_RECOVERY_CODES_REGENERATED");
    return res.json({ recoveryCodes, message: "Your previous recovery codes no longer work." });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not regenerate recovery codes" });
  }
}

// ---------------------------------------------------------------------------
// Profile & preferences
// ---------------------------------------------------------------------------

async function me(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) return res.status(404).json({ error: "Account not found" });
  return res.json(publicUser(user));
}

async function updateProfile(req, res) {
  try {
    const { fullName, phone } = req.body;
    const data = {};
    if (fullName !== undefined) data.fullName = fullName;
    if (phone !== undefined) data.phone = phone || null;

    if (data.phone) {
      const clash = await prisma.user.findFirst({
        where: { phone: data.phone, NOT: { id: req.user.id } },
      });
      if (clash) return res.status(409).json({ error: "That mobile number is already in use" });
    }

    const user = await prisma.user.update({ where: { id: req.user.id }, data });
    return res.json(publicUser(user));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update your profile" });
  }
}

/**
 * Notification preferences. Transactional email/SMS can be switched off too,
 * but the UI warns that doing so means missing arrival and payment updates.
 */
async function updateNotificationPreferences(req, res) {
  try {
    const fields = ["notifyByEmail", "notifyBySms", "marketingEmailsOptIn", "marketingSmsOptIn"];
    const data = {};
    for (const f of fields) {
      if (typeof req.body[f] === "boolean") data[f] = req.body[f];
    }
    if (!Object.keys(data).length) {
      return res.status(400).json({ error: "No preference fields supplied" });
    }

    const user = await prisma.user.update({ where: { id: req.user.id }, data });
    await logAction(req.user.id, "NOTIFICATION_PREFERENCES_UPDATED", data);
    return res.json(publicUser(user));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update your preferences" });
  }
}

// ---------------------------------------------------------------------------
// Staff provisioning (Super Admin only)
// ---------------------------------------------------------------------------

async function createStaffAccount(req, res) {
  try {
    const { email, phone, password, fullName, role } = req.body;
    const allowedRoles = ["ADMIN", "OPERATOR", "PLUMBER", "CASHIER", "STOCK_CLERK", "SUPER_ADMIN"];

    if (!password || password.length < 8 || !email || !fullName) {
      return res.status(400).json({ error: "Name, email and a password of 8+ characters are required" });
    }
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: "Invalid role specified" });
    }

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, ...(phone ? [{ phone }] : [])] },
      select: { email: true, phone: true },
    });
    if (existing) {
      return res.status(409).json({
        error: existing.email === email
          ? "An account with this email already exists"
          : "An account with this mobile number already exists",
      });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          phone: phone || null,
          passwordHash,
          fullName,
          role,
          // Staff addresses are provisioned by an admin who already controls them.
          emailVerified: true,
          emailVerifiedAt: new Date(),
        },
      });

      if (role === "PLUMBER") {
        await tx.plumberProfile.create({ data: { userId: created.id } });
      }
      return created;
    });

    await logAction(req.user.id, "STAFF_ACCOUNT_CREATED", { createdUserId: user.id, role });

    return res.status(201).json({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    });
  } catch (err) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: "That email or mobile number is already in use." });
    }
    console.error(err);
    return res.status(500).json({ error: "Failed to create staff account" });
  }
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  logoutAll,
  listSessions,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  changePassword,
  setupTwoFactor,
  confirmTwoFactor,
  disableTwoFactor,
  regenerateRecoveryCodes,
  me,
  updateProfile,
  updateNotificationPreferences,
  createStaffAccount,
};
