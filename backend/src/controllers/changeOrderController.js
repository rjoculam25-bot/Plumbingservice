const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");

// Plumber or Operator raises a change order when on-site work reveals extra cost
// (e.g. more masonry than expected, additional pipe damage found mid-job).
async function createChangeOrder(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId, reason, additionalCost } = req.body;

    const changeOrder = await prisma.changeOrder.create({
      data: { bookingId, reason, additionalCost },
    });

    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    await notifyUser(io, booking.customerId, "CHANGE_ORDER", "Additional Work Needed",
      `Your plumber found additional work: ${reason}. Extra cost: ₱${additionalCost}. Please review and approve.`);

    await logAction(req.user.id, "CHANGE_ORDER_CREATED", { bookingId, additionalCost });
    return res.status(201).json(changeOrder);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to create change order" });
  }
}

// Customer approves or declines the change order
async function respondToChangeOrder(req, res) {
  try {
    const io = req.app.get("io");
    const { id } = req.params;
    const { decision } = req.body; // "APPROVE" | "DECLINE"

    const changeOrder = await prisma.changeOrder.findUnique({ where: { id }, include: { booking: true } });
    if (!changeOrder || changeOrder.booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only respond to change orders on your own bookings" });
    }

    const updated = await prisma.changeOrder.update({
      where: { id },
      data: {
        status: decision === "APPROVE" ? "APPROVED" : "DECLINED",
        resolvedAt: new Date(),
      },
    });

    if (decision === "APPROVE") {
      await prisma.transaction.create({
        data: {
          bookingId: changeOrder.bookingId,
          type: "BOOKING_PAYMENT",
          amount: changeOrder.additionalCost,
          description: `Approved change order: ${changeOrder.reason}`,
          paymentStatus: "UNPAID",
        },
      });
    }

    await logAction(req.user.id, "CHANGE_ORDER_RESOLVED", { changeOrderId: id, decision });
    return res.json(updated);
  } catch (err) {
    return res.status(500).json({ error: "Failed to respond to change order" });
  }
}

async function listChangeOrdersForBooking(req, res) {
  const { bookingId } = req.params;
  const orders = await prisma.changeOrder.findMany({ where: { bookingId }, orderBy: { createdAt: "desc" } });
  return res.json(orders);
}

module.exports = { createChangeOrder, respondToChangeOrder, listChangeOrdersForBooking };
