const express = require("express");
const { body } = require("express-validator");

const router = express.Router();
const ctrl = require("../controllers/installmentController");
const { authenticate, authorize } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");

// --- Customer --------------------------------------------------------------

router.get(
  "/bookings/:bookingId/quote",
  authenticate,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.getQuote
);

router.post(
  "/bookings/:bookingId/apply",
  authenticate,
  authorize("CUSTOMER"),
  [
    rules.uuidParam("bookingId"),
    body("termMonths").isInt({ min: 1, max: 24 }).toInt(),
    body("downPaymentAmount").optional({ values: "falsy" }).isFloat({ min: 0 }).toFloat(),
  ],
  validate,
  ctrl.applyForPlan
);

router.get(
  "/bookings/:bookingId",
  authenticate,
  [rules.uuidParam("bookingId")],
  validate,
  ctrl.getPlanForBooking
);

router.post(
  "/:installmentId/checkout",
  authenticate,
  authorize("CUSTOMER"),
  [rules.uuidParam("installmentId")],
  validate,
  ctrl.createInstallmentCheckout
);

// --- Staff -----------------------------------------------------------------

router.get("/", authenticate, authorize("ADMIN", "SUPER_ADMIN", "OPERATOR"), ctrl.listPlans);

router.patch(
  "/plans/:planId/approve",
  authenticate,
  authorize("ADMIN", "SUPER_ADMIN"),
  [
    rules.uuidParam("planId"),
    body("approve").optional().isBoolean().toBoolean(),
    rules.shortText("reason", { min: 3, max: 300, optional: true }),
  ],
  validate,
  ctrl.approvePlan
);

router.patch(
  "/:installmentId/waive",
  authenticate,
  authorize("ADMIN", "SUPER_ADMIN"),
  [rules.uuidParam("installmentId"), rules.shortText("reason", { min: 3, max: 300, optional: true })],
  validate,
  ctrl.waiveInstallment
);

module.exports = router;
