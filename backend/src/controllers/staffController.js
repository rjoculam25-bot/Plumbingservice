const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");

// List all non-customer staff accounts
async function listStaff(req, res) {
  const staff = await prisma.user.findMany({
    where: { role: { in: ["ADMIN", "OPERATOR", "PLUMBER", "SUPER_ADMIN"] } },
    select: { id: true, email: true, fullName: true, role: true, isActive: true, phone: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  return res.json(staff);
}

// Activate/deactivate a staff account (soft-disable instead of delete, preserves history)
async function setStaffActive(req, res) {
  const { id } = req.params;
  const { isActive } = req.body;

  if (id === req.user.id && !isActive) {
    return res.status(400).json({ error: "You cannot deactivate your own account" });
  }

  const user = await prisma.user.update({ where: { id }, data: { isActive } });
  await logAction(req.user.id, isActive ? "STAFF_ACTIVATED" : "STAFF_DEACTIVATED", { targetUserId: id });
  return res.json({ id: user.id, isActive: user.isActive });
}

// Update a plumber's public profile (bio, photo, specialties) — Super Admin or the plumber themself
async function updatePlumberProfile(req, res) {
  const { userId } = req.params;
  if (req.user.role !== "SUPER_ADMIN" && req.user.id !== userId) {
    return res.status(403).json({ error: "Not authorized to edit this profile" });
  }
  const { bio, photoUrl, specialties, availability } = req.body;
  const profile = await prisma.plumberProfile.update({
    where: { userId },
    data: { bio, photoUrl, specialties, availability },
  });
  return res.json(profile);
}

module.exports = { listStaff, setStaffActive, updatePlumberProfile };
