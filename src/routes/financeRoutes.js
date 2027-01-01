const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const { validate, rules } = require("../middleware/validate");
const ctrl = require("../controllers/financeController");
const refundCtrl = require("../controllers/refundController");

const dateRange = [rules.dateQuery("from"), rules.dateQuery("to")];

// Admin: view only. Super Admin: view + record.
router.get("/summary", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, ctrl.getSummary);
router.get("/transactions", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, ctrl.listTransactions);

router.post(
  "/transactions",
  authenticate,
  authorize("CASHIER", "SUPER_ADMIN"),
  [
    rules.enumField("type", ["MATERIAL_COST", "PLUMBER_PAYOUT", "OPERATIONAL_EXPENSE"]),
    rules.money("amount", { min: 0.01 }),
    rules.shortText("description", { min: 3, max: 300 }),
  ],
  validate,
  ctrl.recordTransaction
);

// --- Bookkeeping exports ---------------------------------------------------
// Both Admin and Super Admin can export; every export is written to the audit log.
router.get("/export/transactions.csv", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, ctrl.exportTransactionsCsv);
router.get("/export/bookings.csv", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, ctrl.exportBookingsCsv);
router.get("/export/summary.pdf", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, ctrl.exportSummaryPdf);

// --- Refund register -------------------------------------------------------
router.get("/refunds", authenticate, authorize("CASHIER", "ADMIN", "SUPER_ADMIN"), dateRange, validate, refundCtrl.listRefunds);

module.exports = router;
