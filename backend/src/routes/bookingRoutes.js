const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/bookingController");

// Customer
router.post("/", authenticate, authorize("CUSTOMER"), ctrl.createBooking);
router.patch("/:bookingId/approve-estimate", authenticate, authorize("CUSTOMER"), ctrl.approveEstimate);
router.patch("/:bookingId/finalize", authenticate, authorize("CUSTOMER"), ctrl.finalizeBooking);
router.get("/mine", authenticate, authorize("CUSTOMER"), ctrl.getMyBookings);
router.get("/plumbers/available", authenticate, ctrl.listAvailablePlumbers);

// Operator
router.get("/pending", authenticate, authorize("OPERATOR", "SUPER_ADMIN"), ctrl.getPendingBookings);
router.get("/active", authenticate, authorize("OPERATOR", "SUPER_ADMIN"), ctrl.getActiveBookings);
router.patch("/:bookingId/review", authenticate, authorize("OPERATOR", "SUPER_ADMIN"), ctrl.reviewBooking);
router.post("/:bookingId/call-log", authenticate, authorize("OPERATOR"), ctrl.logCallText);

// Plumber + Operator can push status updates
router.patch("/:bookingId/status", authenticate, authorize("PLUMBER", "OPERATOR", "SUPER_ADMIN"), ctrl.updateBookingStatus);
router.get("/plumber/jobs", authenticate, authorize("PLUMBER"), ctrl.getPlumberJobs);

module.exports = router;
