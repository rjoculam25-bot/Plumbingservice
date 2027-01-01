const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");

function generateTokens(user) {
  const payload = { id: user.id, role: user.role, email: user.email };
  const accessToken = jwt.sign(payload, process.env.JWT_ACCESS_SECRET, {
    expiresIn: process.env.JWT_ACCESS_EXPIRES || "15m",
  });
  const refreshToken = jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES || "7d",
  });
  return { accessToken, refreshToken };
}

// Public self-registration is only allowed for CUSTOMER accounts.
// Admin / Plumber / Operator / Super Admin accounts are created by Super Admin only.
async function register(req, res) {
  try {
    const { email, phone, password, fullName } = req.body;

    if (!email || !password || !fullName) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists" });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: { email, phone, passwordHash, fullName, role: "CUSTOMER" },
    });

    const { accessToken, refreshToken } = generateTokens(user);
    await logAction(user.id, "CUSTOMER_REGISTERED");

    return res.status(201).json({
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
      accessToken,
      refreshToken,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Registration failed" });
  }
}

async function login(req, res) {
  try {
    const { email, password } = req.body;
    const user = await prisma.user.findUnique({ where: { email } });

    if (!user || !user.isActive) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const { accessToken, refreshToken } = generateTokens(user);
    await logAction(user.id, "LOGIN");

    return res.json({
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
      accessToken,
      refreshToken,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Login failed" });
  }
}

async function refresh(req, res) {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(401).json({ error: "Refresh token required" });

    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    const user = await prisma.user.findUnique({ where: { id: decoded.id } });
    if (!user || !user.isActive) return res.status(401).json({ error: "Invalid refresh token" });

    const tokens = generateTokens(user);
    return res.json(tokens);
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired refresh token" });
  }
}

// Super Admin only: create Admin, Operator, Plumber, or another Super Admin account
async function createStaffAccount(req, res) {
  try {
    const { email, phone, password, fullName, role } = req.body;
    const allowedRoles = ["ADMIN", "OPERATOR", "PLUMBER", "SUPER_ADMIN"];

    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: "Invalid role specified" });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: { email, phone, passwordHash, fullName, role },
    });

    if (role === "PLUMBER") {
      await prisma.plumberProfile.create({ data: { userId: user.id } });
    }

    await logAction(req.user.id, "STAFF_ACCOUNT_CREATED", { createdUserId: user.id, role });

    return res.status(201).json({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to create staff account" });
  }
}

module.exports = { register, login, refresh, createStaffAccount };
