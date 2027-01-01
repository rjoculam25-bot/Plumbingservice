const express = require("express");
const router = express.Router();
const { authenticate, authorize, requireVerifiedEmail } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");
const ctrl = require("../controllers/paymentController");

// NOTE: the webhook route (POST /api/payments/webhook) is intentionally NOT mounted here.
// It needs the raw request body for signature verification, so it's registered directly
// in server.js with express.raw() *before* the global express.json() middleware runs.

// Paying the deposit is what pushes a booking into the operator queue, so it's
// the natural place to require a confirmed email address — it keeps throwaway
// signups from consuming dispatcher time.
router.post(
  "/bookings/:bookingId/deposit-checkout",
  authenticate,
  authorize("CUSTOMER"),
  requireVerifiedEmail,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.createDepositCheckout
);
router.post("/bookings/:bookingId/balance-checkout", authenticate, authorize("CUSTOMER"), [rules.uuidParam("bookingId")], validate, ctrl.createBalanceCheckout);
router.post("/bookings/:bookingId/mark-cash", authenticate, authorize("CASHIER", "OPERATOR", "SUPER_ADMIN"), ctrl.markCashPayment);
router.get("/bookings/:bookingId", authenticate, authorize("CASHIER", "CUSTOMER", "OPERATOR", "PLUMBER", "ADMIN", "SUPER_ADMIN"), ctrl.getPaymentStatus);

module.exports = router;
