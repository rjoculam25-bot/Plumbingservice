const express = require("express");
const router = express.Router();
const { authenticate, authorize } = require("../middleware/auth");
const ctrl = require("../controllers/inventoryController");

router.get("/", authenticate, ctrl.listItems);
router.post("/", authenticate, authorize("SUPER_ADMIN"), ctrl.createItem);
router.patch("/:id", authenticate, authorize("SUPER_ADMIN"), ctrl.updateItem);
router.post("/use", authenticate, authorize("PLUMBER"), ctrl.useMaterial);

module.exports = router;
