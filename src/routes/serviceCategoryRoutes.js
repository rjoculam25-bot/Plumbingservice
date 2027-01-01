const express = require("express");
const router = express.Router();
const prisma = require("../config/db");
const { authenticate, authorize } = require("../middleware/auth");

router.get("/", async (req, res) => {
  const categories = await prisma.serviceCategory.findMany({ where: { isActive: true } });
  res.json(categories);
});

router.post("/", authenticate, authorize("SUPER_ADMIN"), async (req, res) => {
  const category = await prisma.serviceCategory.create({ data: req.body });
  res.status(201).json(category);
});

router.patch("/:id", authenticate, authorize("SUPER_ADMIN"), async (req, res) => {
  const category = await prisma.serviceCategory.update({ where: { id: req.params.id }, data: req.body });
  res.json(category);
});

module.exports = router;
