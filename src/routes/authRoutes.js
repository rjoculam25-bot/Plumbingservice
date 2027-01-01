const express = require("express");
const rateLimit = require("express-rate-limit");
const { body } = require("express-validator");

const router = express.Router();
const ctrl = require("../controllers/authController");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");

/**
 * Rate limits are tiered by how expensive abuse of each endpoint is.
 * `keyGenerator` falls back to IP, which is the default, but login also folds in
 * the submitted email so one noisy office IP can't lock out everyone behind it.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || "").toLowerCase()}`,
  message: { error: "Too many sign-in attempts. Please wait a few minutes and try again." },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many accounts created from this network. Please try again later." },
});

// Password reset and verification emails cost money and can be used to harass a
// third party's inbox, so they're limited harder than ordinary requests.
const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please wait an hour before trying again." },
});

const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Please wait a few minutes." },
});

// --- Public ----------------------------------------------------------------

router.post(
  "/register",
  registerLimiter,
  [rules.email(), rules.password(), rules.fullName(), rules.phPhone("phone", true)],
  validate,
  ctrl.register
);

router.post(
  "/login",
  loginLimiter,
  [
    rules.email(),
    body("password").isString().notEmpty().withMessage("Password is required"),
    body("twoFactorCode")
      .optional({ values: "falsy" })
      .isString()
      .trim()
      .isLength({ min: 6, max: 14 })
      .withMessage("Enter the 6-digit code or a recovery code"),
  ],
  validate,
  ctrl.login
);

router.post(
  "/refresh",
  [body("refreshToken").isString().notEmpty().withMessage("Refresh token is required")],
  validate,
  ctrl.refresh
);

router.post(
  "/logout",
  [body("refreshToken").optional().isString()],
  validate,
  ctrl.logout
);

router.post(
  "/verify-email",
  sensitiveLimiter,
  [body("token").isString().isLength({ min: 20, max: 200 }).withMessage("Invalid verification link")],
  validate,
  ctrl.verifyEmail
);

router.post(
  "/forgot-password",
  emailLimiter,
  [rules.email()],
  validate,
  ctrl.forgotPassword
);

router.post(
  "/reset-password",
  sensitiveLimiter,
  [
    body("token").isString().isLength({ min: 20, max: 200 }).withMessage("Invalid reset link"),
    rules.password(),
  ],
  validate,
  ctrl.resetPassword
);

// --- Authenticated ---------------------------------------------------------

router.get("/me", authenticate, ctrl.me);

router.patch(
  "/me",
  authenticate,
  [
    body("fullName").optional().trim().isLength({ min: 2, max: 120 }).withMessage("Enter your full name"),
    rules.phPhone("phone", true),
  ],
  validate,
  ctrl.updateProfile
);

router.patch(
  "/me/notification-preferences",
  authenticate,
  [
    body("notifyByEmail").optional().isBoolean().toBoolean(),
    body("notifyBySms").optional().isBoolean().toBoolean(),
    body("marketingEmailsOptIn").optional().isBoolean().toBoolean(),
    body("marketingSmsOptIn").optional().isBoolean().toBoolean(),
  ],
  validate,
  ctrl.updateNotificationPreferences
);

router.post("/resend-verification", authenticate, emailLimiter, ctrl.resendVerification);

router.post(
  "/change-password",
  authenticate,
  sensitiveLimiter,
  [
    body("currentPassword").isString().notEmpty().withMessage("Current password is required"),
    rules.password(),
  ],
  validate,
  ctrl.changePassword
);

router.get("/sessions", authenticate, ctrl.listSessions);
router.post("/logout-all", authenticate, ctrl.logoutAll);

// --- Two-factor ------------------------------------------------------------

router.post("/2fa/setup", authenticate, sensitiveLimiter, ctrl.setupTwoFactor);

router.post(
  "/2fa/confirm",
  authenticate,
  sensitiveLimiter,
  [body("code").isString().trim().isLength({ min: 6, max: 6 }).withMessage("Enter the 6-digit code")],
  validate,
  ctrl.confirmTwoFactor
);

router.post(
  "/2fa/disable",
  authenticate,
  sensitiveLimiter,
  [body("password").isString().notEmpty().withMessage("Password is required")],
  validate,
  ctrl.disableTwoFactor
);

router.post(
  "/2fa/recovery-codes",
  authenticate,
  sensitiveLimiter,
  [body("password").isString().notEmpty().withMessage("Password is required")],
  validate,
  ctrl.regenerateRecoveryCodes
);

// --- Staff provisioning (Super Admin only) ---------------------------------

router.post(
  "/staff",
  authenticate,
  authorize("SUPER_ADMIN"),
  [
    rules.email(),
    rules.password(),
    rules.fullName(),
    rules.phPhone("phone", true),
    rules.enumField("role", ["ADMIN", "OPERATOR", "PLUMBER", "CASHIER", "STOCK_CLERK", "SUPER_ADMIN"]),
  ],
  validate,
  ctrl.createStaffAccount
);

module.exports = router;
