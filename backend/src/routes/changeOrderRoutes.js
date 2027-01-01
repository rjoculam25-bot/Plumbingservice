const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/changeOrderController");

router.post("/", authenticate, authorize("PLUMBER", "OPERATOR", "SUPER_ADMIN"), ctrl.createChangeOrder);
router.patch("/:id/respond", authenticate, authorize("CUSTOMER"), ctrl.respondToChangeOrder);
router.get("/booking/:bookingId", authenticate, ctrl.listChangeOrdersForBooking);

module.exports = router;
