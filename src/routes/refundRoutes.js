const express = require("express");
const { body } = require("express-validator");

const router = express.Router();
const ctrl = require("../controllers/refundController");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");

// Refunds move real money, so they're restricted to ADMIN and SUPER_ADMIN.
// Operators can resolve a dispute with a refund *decision*, but an admin still
// has to execute it — that separation is deliberate.
const refundAuth = [authenticate, authorize("ADMIN", "SUPER_ADMIN")];

router.get(
  "/bookings/:bookingId/refundable",
  ...refundAuth,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.getRefundableTransactions
);

router.post(
  "/",
  ...refundAuth,
  [
    body("transactionId").isUUID().withMessage("A valid payment must be selected"),
    body("amount").optional({ values: "null" }).isFloat({ min: 0.01, max: 1000000 }).toFloat(),
    rules.shortText("reason", { min: 5, max: 300 }),
    body("disputeId").optional({ values: "falsy" }).isUUID(),
  ],
  validate,
  ctrl.issueRefund
);

router.patch(
  "/:refundId/settled",
  ...refundAuth,
  [rules.uuidParam("refundId")],
  validate,
  ctrl.markRefundSettled
);

module.exports = router;
