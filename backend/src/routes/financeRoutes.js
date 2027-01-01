const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/financeController");

// Admin: view only. Super Admin: view + record.
router.get("/summary", authenticate, authorize("ADMIN", "SUPER_ADMIN"), ctrl.getSummary);
router.get("/transactions", authenticate, authorize("ADMIN", "SUPER_ADMIN"), ctrl.listTransactions);
router.post("/transactions", authenticate, authorize("SUPER_ADMIN"), ctrl.recordTransaction);

module.exports = router;
