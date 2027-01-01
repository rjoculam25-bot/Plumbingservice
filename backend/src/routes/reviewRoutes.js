const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/reviewController");

router.post("/", authenticate, authorize("CUSTOMER"), ctrl.createReview);
router.get("/plumber/:plumberProfileId", ctrl.listReviewsForPlumber);

module.exports = router;
