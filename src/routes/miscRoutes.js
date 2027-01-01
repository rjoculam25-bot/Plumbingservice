const express = require("express");
const router = express.Router();
const prisma = require("../config/db");
const { authenticate, authorize } = require("../middleware/auth");

// Notifications - each user sees their own
router.get("/notifications", authenticate, async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  res.json(notifications);
});

router.patch("/notifications/:id/read", authenticate, async (req, res) => {
  const n = await prisma.notification.update({
    where: { id: req.params.id },
    data: { isRead: true },
  });
  res.json(n);
});

// Audit logs - Super Admin only
router.get("/audit-logs", authenticate, authorize("SUPER_ADMIN"), async (req, res) => {
  const logs = await prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    include: { user: { select: { fullName: true, role: true } } },
    take: 200,
  });
  res.json(logs);
});

module.exports = router;
