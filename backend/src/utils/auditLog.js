const prisma = require("../config/db");

/**
 * Records a critical action to the audit log.
 * Only Super Admin can view these later.
 */
async function logAction(userId, action, details = {}) {
  try {
    await prisma.auditLog.create({
      data: { userId, action, details },
    });
  } catch (err) {
    console.error("Failed to write audit log:", err.message);
  }
}

module.exports = { logAction };
