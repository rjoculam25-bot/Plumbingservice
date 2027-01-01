const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const asyncHandler = require("../middleware/asyncHandler");
const ctrl = require("../controllers/changeOrderController");

router.get("/approval/:token/photo", asyncHandler(ctrl.getApprovalPhoto));
router.get("/approval/:token", asyncHandler(ctrl.getApprovalByToken));
router.post("/approval/:token/respond", asyncHandler(ctrl.respondByToken));
router.post("/", authenticate, authorize("PLUMBER"), asyncHandler(ctrl.createChangeOrder));
router.patch("/:id/respond", authenticate, authorize("CUSTOMER"), asyncHandler(ctrl.respondToChangeOrder));
router.get("/booking/:bookingId", authenticate, asyncHandler(ctrl.listChangeOrdersForBooking));

module.exports = router;
