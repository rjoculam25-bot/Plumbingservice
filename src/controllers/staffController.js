const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");
const session = require("../services/sessionService");

const STAFF_ROLES = ["ADMIN", "OPERATOR", "PLUMBER", "CASHIER", "STOCK_CLERK", "SUPER_ADMIN"];

// List all non-customer staff accounts
async function listStaff(req, res) {
  const staff = await prisma.user.findMany({
    where: { role: { in: ["ADMIN", "OPERATOR", "PLUMBER", "CASHIER", "STOCK_CLERK", "SUPER_ADMIN"] } },
    select: { id: true, email: true, fullName: true, role: true, isActive: true, phone: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  return res.json(staff);
}

// Activate/deactivate a staff account (soft-disable instead of delete, preserves history)
async function setStaffActive(req, res) {
  const { id } = req.params;
  const { isActive } = req.body;

  if (typeof isActive !== "boolean") {
    return res.status(400).json({ error: "Choose whether to enable or disable this account." });
  }
  if (id === req.user.id && !isActive) {
    return res.status(400).json({ error: "You cannot deactivate your own account" });
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id },
        select: { id: true, role: true, isActive: true },
      });
      if (!target || !STAFF_ROLES.includes(target.role)) return { missing: true };
      if (target.isActive === isActive) return { user: target, changed: false };

      if (target.role === "SUPER_ADMIN" && !isActive) {
        const otherOwners = await tx.user.count({
          where: { role: "SUPER_ADMIN", isActive: true, id: { not: id } },
        });
        if (!otherOwners) return { lastOwner: true };
      }

      const updated = await tx.user.updateMany({
        where: { id, role: { in: STAFF_ROLES }, isActive: target.isActive },
        data: { isActive },
      });
      if (!updated.count) return { conflict: true };
      return { user: { ...target, isActive }, changed: true };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error.code === "P2034") {
      return res.status(409).json({ error: "The staff account changed while you were updating it. Refresh and try again." });
    }
    throw error;
  }

  if (result.missing) return res.status(404).json({ error: "Staff account not found." });
  if (result.lastOwner) {
    return res.status(409).json({ error: "At least one active Owner account must remain." });
  }
  if (result.conflict) return res.status(409).json({ error: "The staff account changed. Refresh and try again." });

  let sessionWarning = null;
  let auditWarning = null;
  if (result.changed && !isActive) {
    try {
      await session.revokeAllForUser(id, "staff_deactivated");
    } catch (error) {
      console.error("Could not revoke staff refresh tokens:", error.message);
      sessionWarning = "The account is disabled. Existing sessions will be blocked; refresh-token cleanup needs review.";
    }
  }
  if (result.changed) {
    try {
      await logAction(req.user.id, isActive ? "STAFF_ACTIVATED" : "STAFF_DEACTIVATED", { targetUserId: id });
    } catch (error) {
      console.error("Could not record staff account audit event:", error.message);
      auditWarning = "The account status changed, but its audit event could not be saved.";
    }
  }
  const user = result.user;
  return res.json({ id: user.id, isActive: user.isActive, sessionWarning, auditWarning });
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
