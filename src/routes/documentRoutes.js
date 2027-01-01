const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/documentController");
const { authenticate } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");

// Access is checked per document inside the controller: a customer sees their
// own, staff see everything. That's why these aren't wrapped in authorize().

router.get(
  "/bookings/:bookingId",
  authenticate,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.listDocuments
);

router.get(
  "/bookings/:bookingId/invoice",
  authenticate,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.downloadInvoice
);

router.post(
  "/bookings/:bookingId/invoice/email",
  authenticate,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.emailInvoice
);

router.get(
  "/receipts/:transactionId",
  authenticate,
  [rules.uuidParam("transactionId")],
  validate,
  ctrl.downloadReceipt
);

module.exports = router;
