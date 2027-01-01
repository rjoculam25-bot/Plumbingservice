const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/paymentController");

// NOTE: the webhook route (POST /api/payments/webhook) is intentionally NOT mounted here.
// It needs the raw request body for signature verification, so it's registered directly
// in server.js with express.raw() *before* the global express.json() middleware runs.

router.post("/bookings/:bookingId/deposit-checkout", authenticate, authorize("CUSTOMER"), ctrl.createDepositCheckout);
router.post("/bookings/:bookingId/balance-checkout", authenticate, authorize("CUSTOMER"), ctrl.createBalanceCheckout);
router.post("/bookings/:bookingId/mark-cash", authenticate, authorize("OPERATOR", "PLUMBER", "SUPER_ADMIN"), ctrl.markCashPayment);
router.get("/bookings/:bookingId", authenticate, authorize("CUSTOMER", "OPERATOR", "PLUMBER", "ADMIN", "SUPER_ADMIN"), ctrl.getPaymentStatus);

module.exports = router;
