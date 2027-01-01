const express = require("express");
const { body } = require("express-validator");

const router = express.Router();
const ctrl = require("../controllers/disputeController");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");

const CATEGORIES = [
  "WORKMANSHIP",
  "BILLING",
  "PLUMBER_CONDUCT",
  "DAMAGE_TO_PROPERTY",
  "NO_SHOW",
  "OTHER",
];

const RESOLUTIONS = [
  "NONE",
  "FULL_REFUND",
  "PARTIAL_REFUND",
  "REDO_JOB",
  "GOODWILL_CREDIT",
  "NO_FAULT_FOUND",
];

// --- Customer --------------------------------------------------------------

router.post(
  "/",
  authenticate,
  authorize("CUSTOMER"),
  [
    body("bookingId").isUUID().withMessage("A valid booking is required"),
    rules.enumField("category", CATEGORIES),
    rules.shortText("subject", { min: 5, max: 140 }),
    rules.shortText("description", { min: 20, max: 4000 }),
    rules.urlArray("photoUrls", 8),
  ],
  validate,
  ctrl.createDispute
);

router.get("/mine", authenticate, authorize("CUSTOMER"), ctrl.getMyDisputes);

router.patch(
  "/:disputeId/withdraw",
  authenticate,
  authorize("CUSTOMER"),
  [rules.uuidParam("disputeId")],
  validate,
  ctrl.withdrawDispute
);

// --- Staff queue -----------------------------------------------------------

router.get("/", authenticate, authorize("OPERATOR", "ADMIN", "SUPER_ADMIN"), ctrl.listDisputes);

router.get(
  "/stats",
  authenticate,
  authorize("OPERATOR", "ADMIN", "SUPER_ADMIN"),
  ctrl.getDisputeStats
);

// --- Shared (access checked inside the controller) --------------------------

router.get(
  "/:disputeId",
  authenticate,
  [rules.uuidParam("disputeId")],
  validate,
  ctrl.getDispute
);

router.post(
  "/:disputeId/messages",
  authenticate,
  [
    rules.uuidParam("disputeId"),
    rules.shortText("body", { min: 1, max: 4000 }),
    body("isInternal").optional().isBoolean().toBoolean(),
    rules.urlArray("attachmentUrls", 8),
  ],
  validate,
  ctrl.addMessage
);

// --- Staff actions ---------------------------------------------------------

router.patch(
  "/:disputeId/assign",
  authenticate,
  authorize("OPERATOR", "ADMIN", "SUPER_ADMIN"),
  [rules.uuidParam("disputeId"), body("assigneeId").optional().isUUID()],
  validate,
  ctrl.assignDispute
);

router.patch(
  "/:disputeId/status",
  authenticate,
  authorize("OPERATOR", "ADMIN", "SUPER_ADMIN"),
  [
    rules.uuidParam("disputeId"),
    rules.enumField("status", ["OPEN", "UNDER_REVIEW", "AWAITING_CUSTOMER"]),
  ],
  validate,
  ctrl.updateStatus
);

router.patch(
  "/:disputeId/resolve",
  authenticate,
  authorize("OPERATOR", "ADMIN", "SUPER_ADMIN"),
  [
    rules.uuidParam("disputeId"),
    rules.enumField("resolutionType", RESOLUTIONS, { optional: true }),
    rules.shortText("resolutionNotes", { min: 5, max: 2000, optional: true }),
    body("refundAmount").optional({ values: "falsy" }).isFloat({ min: 0, max: 1000000 }).toFloat(),
    body("reject").optional().isBoolean().toBoolean(),
  ],
  validate,
  ctrl.resolveDispute
);

module.exports = router;
