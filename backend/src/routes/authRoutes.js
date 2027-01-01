const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const { register, login, refresh, createStaffAccount } = require("../controllers/authController");
const { authenticate, authorize } = require("../middleware/auth");

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: "Too many attempts, please try again later." },
});

router.post("/register", authLimiter, register);
router.post("/login", authLimiter, login);
router.post("/refresh", refresh);

// Only Super Admin can create Admin/Operator/Plumber/SuperAdmin accounts
router.post("/staff", authenticate, authorize("SUPER_ADMIN"), createStaffAccount);

module.exports = router;
