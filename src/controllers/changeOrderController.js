const crypto = require("crypto");
const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const approvalUrl = (token) =>
  `${(process.env.CLIENT_URL || "http://localhost:5173").replace(/\/$/, "")}/approve-work/${token}`;

async function createChangeOrder(req, res) {
  try {
    const { bookingId, serviceAddonId, quantity, photoUrl } = req.body;
    const count = Number(quantity);
    if (!bookingId || !serviceAddonId || !Number.isFinite(count) || count <= 0 || count > 100) {
      return res.status(400).json({ error: "Choose an extra task and enter a quantity greater than zero." });
    }
    if (typeof photoUrl !== "string" || !/^\/uploads\/repair-photos\/[a-f0-9]{32}\.(?:jpe?g|png|webp)$/i.test(photoUrl)) {
      return res.status(400).json({ error: "Add one clear photo showing why the extra work is needed." });
    }

    const [booking, addon] = await Promise.all([
      prisma.booking.findUnique({
        where: { id: bookingId },
        include: { plumberProfile: true, customer: { select: { id: true } } },
      }),
      prisma.serviceAddon.findUnique({ where: { id: serviceAddonId } }),
    ]);
    if (!booking) return res.status(404).json({ error: "Booking not found." });
    if (!booking.plumberProfile || booking.plumberProfile.userId !== req.user.id) {
      return res.status(403).json({ error: "This job is not assigned to you." });
    }
    if (!booking.workPhotoUrls.includes(photoUrl)) {
      return res.status(400).json({ error: "Upload the extra-work photo to this job before sending the request." });
    }
    if (!["ARRIVED", "IN_PROGRESS"].includes(booking.status)) {
      return res.status(409).json({ error: "Extra work can only be requested while you are on site." });
    }
    if (!addon?.isActive || Number(addon.unitPrice) <= 0) {
      return res.status(409).json({ error: "This extra-work item is not ready to quote. Ask your manager to set its price." });
    }

    const total = Math.round(Number(addon.unitPrice) * count * 100) / 100;
    const token = crypto.randomBytes(32).toString("hex");
    const order = await prisma.changeOrder.create({
      data: {
        bookingId,
        serviceAddonId: addon.id,
        reason: addon.name,
        quantity: count,
        unitPrice: addon.unitPrice,
        additionalCost: total,
        commissionAmount: Math.round(total * Number(addon.commissionRate) * 100) / 100,
        photoUrl,
        approvalTokenHash: hashToken(token),
        approvalTokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
      include: { serviceAddon: true },
    });

    const link = approvalUrl(token);
    let notificationWarning = null;
    try {
      await notifyUser(
        req.app.get("io"),
        booking.customerId,
        "CHANGE_ORDER",
        "Please approve extra work",
        `${addon.name} (${count} ${addon.unit}) costs ₱${total.toLocaleString()}. Review the photo and choose approve or decline.`,
        { sms: true, ctaUrl: link, ctaLabel: "Review extra work", smsText: `Please review extra work (₱${total.toLocaleString()}): ${link}` }
      );
    } catch (notificationError) {
      console.error("Could not create the customer change-order notification:", notificationError.message);
      notificationWarning = "The request was saved, but the automatic alert failed. Share the approval link with the customer.";
    }
    await logAction(req.user.id, "CHANGE_ORDER_CREATED", { bookingId, changeOrderId: order.id, additionalCost: total });
    return res.status(201).json({ changeOrder: order, approvalUrl: link, notificationWarning });
  } catch (err) {
    console.error("createChangeOrder failed:", err);
    return res.status(500).json({ error: "Failed to send the extra-work request." });
  }
}

async function findPendingOrder(token) {
  if (!/^[a-f0-9]{64}$/i.test(token || "")) return null;
  const order = await prisma.changeOrder.findUnique({
    where: { approvalTokenHash: hashToken(token) },
    include: {
      serviceAddon: true,
      booking: {
        include: {
          costEstimate: true,
          plumberProfile: true,
          changeOrders: { select: { id: true, status: true, additionalCost: true } },
        },
      },
    },
  });
  if (!order || order.status !== "PENDING_APPROVAL" || order.approvalTokenExpiresAt < new Date()) return null;
  return order;
}

async function getApprovalByToken(req, res) {
  try {
    const order = await findPendingOrder(req.params.token);
    if (!order) return res.status(404).json({ error: "This approval link is no longer active." });
    const approvedAmount = order.booking.changeOrders
      .filter((item) => item.status === "APPROVED")
      .reduce((sum, item) => sum + Number(item.additionalCost), 0);
    const base = Number(order.booking.costEstimate?.estimateMin || 0);
    return res.json({
      id: order.id,
      name: order.serviceAddon?.name || order.reason,
      description: order.serviceAddon?.description || order.reason,
      unit: order.serviceAddon?.unit || "item",
      quantity: Number(order.quantity || 1),
      additionalCost: Number(order.additionalCost),
      newTotal: base + approvedAmount + Number(order.additionalCost),
      photoUrl: `/api/change-orders/approval/${req.params.token}/photo`,
      inspectionFee: Number(process.env.INSPECTION_DIAGNOSTIC_FEE || 300),
      inspectionOnlyAllowed: !order.booking.changeOrders.some((item) =>
        item.id !== order.id && ["PENDING_APPROVAL", "APPROVED"].includes(item.status)
      ),
    });
  } catch (err) {
    console.error("getApprovalByToken failed:", err);
    return res.status(500).json({ error: "Could not load this approval request." });
  }
}

async function getApprovalPhoto(req, res) {
  try {
    const order = await findPendingOrder(req.params.token);
    if (!order || !order.photoUrl) return res.sendStatus(404);
    const path = require("path");
    const filename = order.photoUrl.split("/").pop();
    return res.sendFile(path.join(__dirname, "..", "..", "uploads", "repair-photos", filename), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error("getApprovalPhoto failed:", err);
    return res.sendStatus(500);
  }
}

async function resolveOrder(order, decision, inspectionOnly, io) {
  if (!["APPROVE", "DECLINE"].includes(decision)) {
    return { status: 400, body: { error: "Choose approve or decline." } };
  }
  if (inspectionOnly && decision !== "DECLINE") {
    return { status: 400, body: { error: "Inspection-only is available only when declining the repair." } };
  }
  if (inspectionOnly && order.booking.changeOrders?.some((item) =>
    item.id !== order.id && ["PENDING_APPROVAL", "APPROVED"].includes(item.status)
  )) {
    return { status: 409, body: { error: "Inspection-only cannot be selected after another extra task was approved." } };
  }

  let wasWaitingForPayment = false;
  let resolved;
  try {
    resolved = await prisma.$transaction(async (tx) => {
      const [pendingSubmission, pendingCheckout] = await Promise.all([
        tx.paymentSubmission.findFirst({
          where: { bookingId: order.bookingId, status: "PENDING" },
          select: { id: true },
        }),
        tx.transaction.findFirst({
          where: { bookingId: order.bookingId, providerRefType: "BALANCE_SESSION", paymentStatus: "UNPAID" },
          select: { id: true },
        }),
      ]);
      if (pendingSubmission || pendingCheckout) {
        wasWaitingForPayment = true;
        return null;
      }

      const updated = await tx.changeOrder.updateMany({
        where: {
          id: order.id,
          status: "PENDING_APPROVAL",
          approvalTokenHash: order.approvalTokenHash,
        },
        data: {
          status: decision === "APPROVE" ? "APPROVED" : "DECLINED",
          inspectionOnlyRequested: !!inspectionOnly,
          resolvedAt: new Date(),
          approvalTokenHash: null,
        },
      });
      if (!updated.count) return null;

      if (decision === "APPROVE") {
        await tx.transaction.create({
          data: {
            bookingId: order.bookingId,
            type: "BOOKING_PAYMENT",
            amount: order.additionalCost,
            description: `Approved change order: ${order.reason}`,
            providerRefType: "CHANGE_ORDER",
            paymentStatus: "UNPAID",
          },
        });
        await tx.booking.update({
          where: { id: order.bookingId },
          data: { balancePaid: false, balancePaidAt: null },
        });
      } else if (inspectionOnly) {
        await tx.booking.update({
          where: { id: order.bookingId },
          data: { inspectionOnly: true, balancePaid: false, balancePaidAt: null },
        });
      }
      return tx.changeOrder.findUnique({ where: { id: order.id } });
    }, { isolationLevel: "Serializable" });
  } catch (transactionError) {
    if (transactionError.code === "P2034") {
      return { status: 409, body: { error: "The job changed while you were responding. Refresh and try again." } };
    }
    throw transactionError;
  }
  if (wasWaitingForPayment) {
    return { status: 409, body: { error: "Please finish or cancel the current payment before changing the approved work." } };
  }
  if (!resolved) return { status: 409, body: { error: "This request has already been answered." } };

  let notificationWarning = null;
  if (order.booking.plumberProfile?.userId) {
    const message = decision === "APPROVE"
      ? "The customer approved the extra work. You may proceed."
      : inspectionOnly
        ? "The customer declined the repair and chose the inspection fee only. Do not start the extra work."
        : "The customer declined the extra work.";
    try {
      await notifyUser(io, order.booking.plumberProfile.userId, "CHANGE_ORDER", "Customer response received", message);
    } catch (notificationError) {
      console.error("Could not notify the plumber about the customer response:", notificationError.message);
      notificationWarning = "Your answer was saved, but the plumber could not be notified automatically. Please contact the office.";
    }
  }
  return {
    status: 200,
    body: { success: true, status: resolved.status, inspectionOnly: !!inspectionOnly, notificationWarning },
  };
}

async function respondByToken(req, res) {
  try {
    const order = await findPendingOrder(req.params.token);
    if (!order) return res.status(404).json({ error: "This approval link is no longer active." });
    const result = await resolveOrder(order, req.body.decision, req.body.inspectionOnly === true, req.app.get("io"));
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("respondByToken failed:", err);
    return res.status(500).json({ error: "Could not save your response." });
  }
}

async function respondToChangeOrder(req, res) {
  try {
    const order = await prisma.changeOrder.findUnique({
      where: { id: req.params.id },
      include: { booking: { include: { plumberProfile: true, changeOrders: { select: { id: true, status: true } } } } },
    });
    if (!order || order.booking.customerId !== req.user.id) {
      return res.status(404).json({ error: "Change order not found." });
    }
    const result = await resolveOrder(order, req.body.decision, req.body.inspectionOnly === true, req.app.get("io"));
    if (result.status === 200) {
      await logAction(req.user.id, "CHANGE_ORDER_RESOLVED", { changeOrderId: order.id, decision: req.body.decision });
    }
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error("respondToChangeOrder failed:", err);
    return res.status(500).json({ error: "Failed to respond to change order." });
  }
}

async function listChangeOrdersForBooking(req, res) {
  const { bookingId } = req.params;
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    select: { customerId: true, plumberProfile: { select: { userId: true } } },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found." });
  const isStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN", "CASHIER"].includes(req.user.role);
  const isCustomer = req.user.role === "CUSTOMER" && booking.customerId === req.user.id;
  const isAssignedPlumber = req.user.role === "PLUMBER" && booking.plumberProfile?.userId === req.user.id;
  if (!isStaff && !isCustomer && !isAssignedPlumber) return res.sendStatus(404);

  const orders = await prisma.changeOrder.findMany({
    where: { bookingId },
    include: { serviceAddon: true },
    orderBy: { createdAt: "desc" },
  });
  return res.json(orders);
}

module.exports = {
  createChangeOrder,
  getApprovalByToken,
  getApprovalPhoto,
  respondByToken,
  respondToChangeOrder,
  listChangeOrdersForBooking,
};
