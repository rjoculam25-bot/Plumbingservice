const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/addressController");

// Any logged-in customer can manage their own saved addresses
router.get("/", authenticate, authorize("CUSTOMER"), ctrl.listMyAddresses);
router.post("/", authenticate, authorize("CUSTOMER"), ctrl.createAddress);
router.delete("/:addressId", authenticate, authorize("CUSTOMER"), ctrl.deleteAddress);

module.exports = router;
