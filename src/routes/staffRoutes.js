const express = require("express");
const { body } = require("express-validator");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/staffController");
const { validate, rules } = require("../middleware/validate");

router.get("/", authenticate, authorize("SUPER_ADMIN"), ctrl.listStaff);
router.patch(
  "/:id/active",
  authenticate,
  authorize("SUPER_ADMIN"),
  [
    rules.uuidParam("id"),
    body("isActive").isBoolean().withMessage("Choose whether to enable or disable this account."),
  ],
  validate,
  ctrl.setStaffActive
);
router.patch("/plumber-profile/:userId", authenticate, authorize("SUPER_ADMIN", "PLUMBER"), ctrl.updatePlumberProfile);

module.exports = router;
