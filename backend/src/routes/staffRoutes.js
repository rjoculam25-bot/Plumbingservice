const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/staffController");

router.get("/", authenticate, authorize("SUPER_ADMIN"), ctrl.listStaff);
router.patch("/:id/active", authenticate, authorize("SUPER_ADMIN"), ctrl.setStaffActive);
router.patch("/plumber-profile/:userId", authenticate, authorize("SUPER_ADMIN", "PLUMBER"), ctrl.updatePlumberProfile);

module.exports = router;
