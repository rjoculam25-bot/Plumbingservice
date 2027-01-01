const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const asyncHandler = require("../middleware/asyncHandler");
const ctrl = require("../controllers/protectionController");

router.get("/payment-options", ctrl.getPaymentOptions);
router.get("/receipt/:token", asyncHandler(ctrl.getReceiptCheck));
router.post("/receipt/:token", asyncHandler(ctrl.submitReceiptCheck));

router.get("/addons", authenticate, authorize("PLUMBER", "SUPER_ADMIN"), asyncHandler(ctrl.listAddons));
router.patch("/admin/addons/:id", authenticate, authorize("SUPER_ADMIN"), asyncHandler(ctrl.updateAddon));

router.post(
  "/bookings/:bookingId/payment",
  authenticate,
  authorize("CUSTOMER", "PLUMBER"),
  asyncHandler(ctrl.submitPayment)
);
router.get(
  "/bookings/:bookingId/payment-summary",
  authenticate,
  authorize("CUSTOMER", "PLUMBER", "SUPER_ADMIN"),
  asyncHandler(ctrl.getPaymentSummary)
);

router.get("/plumber/earnings", authenticate, authorize("PLUMBER"), asyncHandler(ctrl.getPlumberEarnings));
router.get("/admin/earnings", authenticate, authorize("SUPER_ADMIN"), asyncHandler(ctrl.getAdminEarnings));
router.post("/admin/payouts", authenticate, authorize("SUPER_ADMIN"), asyncHandler(ctrl.payAvailableEarnings));

router.get(
  "/admin/payment-submissions",
  authenticate,
  authorize("CASHIER", "ADMIN", "SUPER_ADMIN"),
  asyncHandler(ctrl.listPaymentSubmissions)
);
router.post(
  "/admin/payment-submissions/:submissionId",
  authenticate,
  authorize("CASHIER", "SUPER_ADMIN"),
  asyncHandler(ctrl.verifyPaymentSubmission)
);

router.get(
  "/admin/audit-flags",
  authenticate,
  authorize("ADMIN", "SUPER_ADMIN"),
  asyncHandler(ctrl.listAuditFlags)
);
router.patch(
  "/admin/audit-flags/:flagId/resolve",
  authenticate,
  authorize("SUPER_ADMIN"),
  asyncHandler(ctrl.resolveAuditFlag)
);

module.exports = router;
