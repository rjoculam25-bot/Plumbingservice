const jwt = require("jsonwebtoken");

/**
 * Verifies the JWT access token and attaches the decoded user to req.user
 */
function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  const token = header.split(" ")[1];
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const prisma = require("../config/db");
  return prisma.user.findUnique({
    where: { id: decoded.id },
    select: { id: true, email: true, role: true, isActive: true },
  }).then((user) => {
    if (!user || !user.isActive) {
      return res.status(401).json({ error: "This account is no longer active. Please contact Safe Hands." });
    }
    req.user = { ...decoded, id: user.id, email: user.email, role: user.role };
    return next();
  }).catch((err) => {
    console.error("authenticate failed:", err.message);
    return res.status(503).json({ error: "Could not verify your account. Please try again shortly." });
  });
}

/**
 * Restricts a route to one or more roles.
 * Usage: authorize("SUPER_ADMIN", "ADMIN")
 */
function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "You do not have permission to perform this action" });
    }
    next();
  };
}

/**
 * Gate for actions that shouldn't be available to an unconfirmed address —
 * chiefly paying a deposit, which is what puts a booking into the operator queue.
 * Requires a database read, so it's applied only to the handful of routes that
 * genuinely need it rather than globally.
 */
async function requireVerifiedEmail(req, res, next) {
  try {
    // Staff accounts are provisioned by a Super Admin who already controls the
    // mailbox, so they're exempt.
    if (req.user?.role && req.user.role !== "CUSTOMER") return next();

    const prisma = require("../config/db");
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { emailVerified: true },
    });

    if (!user?.emailVerified) {
      return res.status(403).json({
        error: "Your email must be confirmed before you can book a service. Check your inbox or resend the confirmation link from Account Settings.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }
    return next();
  } catch (err) {
    console.error("requireVerifiedEmail failed:", err.message);
    return res.status(500).json({ error: "Could not verify your account status" });
  }
}

module.exports = { authenticate, authorize, requireVerifiedEmail };
