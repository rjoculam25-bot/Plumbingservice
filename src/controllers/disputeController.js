const crypto = require("crypto");
const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");
const { notifyUser, notifyRole } = require("../utils/notify");
const { sendDisputeAckEmail } = require("../utils/email");

/**
 * Dispute / complaint handling.
 *
 * A review is a one-shot public rating. A dispute is a case: it has an owner, a
 * status, a threaded conversation, an SLA clock and a resolution that can carry
 * a refund. This is the escalation path for "the leak came back", "I was charged
 * for work I didn't approve", or "the plumber damaged my tiles".
 *
 * Visibility rule: DisputeMessage.isInternal messages are staff-only and are
 * stripped from every customer-facing response.
 */

// How long staff have to post a first reply, by category. Property damage and
// billing complaints get the tightest clock because they escalate fastest.
const SLA_HOURS = {
  DAMAGE_TO_PROPERTY: 4,
  BILLING: 12,
  NO_SHOW: 8,
  WORKMANSHIP: 24,
  PLUMBER_CONDUCT: 24,
  OTHER: 48,
};

const OPEN_STATUSES = ["OPEN", "UNDER_REVIEW", "AWAITING_CUSTOMER"];
const CLOSED_STATUSES = ["RESOLVED", "REJECTED", "WITHDRAWN"];

const STAFF_ROLES = ["OPERATOR", "ADMIN", "SUPER_ADMIN"];

function isStaff(role) {
  return STAFF_ROLES.includes(role);
}

function makeReference() {
  return `DSP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

/** Strips internal staff notes unless the viewer is staff. */
function shapeForViewer(dispute, viewerRole) {
  if (!dispute) return dispute;
  if (isStaff(viewerRole)) return dispute;

  return {
    ...dispute,
    messages: (dispute.messages || []).filter((m) => !m.isInternal),
  };
}

// ---------------------------------------------------------------------------
// Customer: raise a dispute
// ---------------------------------------------------------------------------

async function createDispute(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId, category, subject, description, photoUrls } = req.body;

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { serviceCategory: true, customer: true },
    });

    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only raise a complaint about your own booking" });
    }

    // Disputes make sense once work has actually happened (or conspicuously
    // hasn't). Complaining about a booking still awaiting review is a
    // cancellation, not a dispute.
    const disputableStatuses = ["COMPLETED", "CANCELLED", "IN_PROGRESS", "ARRIVED", "EN_ROUTE"];
    if (!disputableStatuses.includes(booking.status)) {
      return res.status(400).json({
        error: "You can raise a complaint once a plumber has been dispatched. For earlier changes, cancel or reschedule instead.",
      });
    }

    // A time bar keeps the workmanship guarantee window honest and stops
    // year-old jobs being reopened.
    const windowDays = Number(process.env.DISPUTE_WINDOW_DAYS || 90);
    const reference_date = booking.completedAt || booking.cancelledAt || booking.updatedAt;
    const daysSince = (Date.now() - new Date(reference_date).getTime()) / 86400000;
    if (daysSince > windowDays) {
      return res.status(400).json({
        error: `Complaints can be raised within ${windowDays} days of the job. Please call us to discuss this one.`,
      });
    }

    const existingOpen = await prisma.dispute.findFirst({
      where: { bookingId, status: { in: OPEN_STATUSES } },
    });
    if (existingOpen) {
      return res.status(409).json({
        error: `There's already an open complaint for this booking (${existingOpen.reference}).`,
        disputeId: existingOpen.id,
      });
    }

    const slaHours = SLA_HOURS[category] ?? SLA_HOURS.OTHER;

    // Reference collisions are astronomically unlikely but cheap to guard against.
    let dispute = null;
    for (let attempt = 0; attempt < 5 && !dispute; attempt++) {
      try {
        // eslint-disable-next-line no-await-in-loop
        dispute = await prisma.dispute.create({
          data: {
            reference: makeReference(),
            bookingId,
            raisedById: req.user.id,
            category,
            subject,
            description,
            photoUrls: photoUrls || [],
            dueBy: new Date(Date.now() + slaHours * 3600 * 1000),
            messages: {
              create: { authorId: req.user.id, body: description, attachmentUrls: photoUrls || [] },
            },
          },
          include: { messages: true },
        });
      } catch (err) {
        if (err.code !== "P2002") throw err; // only retry on unique-constraint clash
      }
    }
    if (!dispute) return res.status(500).json({ error: "Could not create the complaint, please retry" });

    await notifyRole(
      io,
      "OPERATOR",
      "DISPUTE_UPDATE",
      `New complaint ${dispute.reference}`,
      `${booking.customer.fullName} raised a ${category.replace(/_/g, " ").toLowerCase()} complaint on ${booking.serviceCategory.name}. Respond by ${dispute.dueBy.toLocaleString()}.`
    );
    await notifyRole(io, "ADMIN", "DISPUTE_UPDATE", `New complaint ${dispute.reference}`, subject);

    sendDisputeAckEmail({
      to: booking.customer.email,
      fullName: booking.customer.fullName,
      reference: dispute.reference,
      subject,
      dueBy: dispute.dueBy,
    }).catch((err) => console.error("Dispute ack email failed:", err.message));

    await logAction(req.user.id, "DISPUTE_CREATED", { disputeId: dispute.id, bookingId, category });

    return res.status(201).json(dispute);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not submit your complaint" });
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function getMyDisputes(req, res) {
  try {
    const disputes = await prisma.dispute.findMany({
      where: { raisedById: req.user.id },
      orderBy: { createdAt: "desc" },
      include: {
        booking: { select: { id: true, serviceAddress: true, serviceCategory: { select: { name: true } } } },
        messages: { orderBy: { createdAt: "asc" }, include: { author: { select: { fullName: true, role: true } } } },
        assignedTo: { select: { fullName: true } },
      },
    });

    return res.json(disputes.map((d) => shapeForViewer(d, req.user.role)));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load your complaints" });
  }
}

/** Staff queue, filterable by status and assignee. */
async function listDisputes(req, res) {
  try {
    const { status, assignedToMe, overdue } = req.query;

    const where = {};
    if (status === "open") where.status = { in: OPEN_STATUSES };
    else if (status === "closed") where.status = { in: CLOSED_STATUSES };
    else if (status) where.status = status;

    if (assignedToMe === "true") where.assignedToId = req.user.id;
    if (overdue === "true") {
      where.status = { in: OPEN_STATUSES };
      where.dueBy = { lt: new Date() };
      where.firstResponseAt = null;
    }

    const disputes = await prisma.dispute.findMany({
      where,
      // Oldest-first within the queue: the case closest to breaching its SLA
      // should be the one an operator picks up next.
      orderBy: [{ status: "asc" }, { dueBy: "asc" }],
      take: 200,
      include: {
        booking: {
          select: {
            id: true,
            serviceAddress: true,
            scheduledDate: true,
            serviceCategory: { select: { name: true } },
            plumberProfile: { select: { user: { select: { fullName: true } } } },
          },
        },
        raisedBy: { select: { id: true, fullName: true, email: true, phone: true } },
        assignedTo: { select: { id: true, fullName: true } },
        _count: { select: { messages: true } },
      },
    });

    return res.json(
      disputes.map((d) => ({
        ...d,
        isOverdue: OPEN_STATUSES.includes(d.status) && !d.firstResponseAt && d.dueBy < new Date(),
      }))
    );
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load the complaints queue" });
  }
}

async function getDispute(req, res) {
  try {
    const dispute = await prisma.dispute.findUnique({
      where: { id: req.params.disputeId },
      include: {
        booking: {
          include: {
            serviceCategory: true,
            plumberProfile: { include: { user: { select: { fullName: true } } } },
            transactions: true,
          },
        },
        raisedBy: { select: { id: true, fullName: true, email: true, phone: true } },
        assignedTo: { select: { id: true, fullName: true } },
        messages: {
          orderBy: { createdAt: "asc" },
          include: { author: { select: { id: true, fullName: true, role: true } } },
        },
      },
    });

    if (!dispute) return res.status(404).json({ error: "Complaint not found" });

    const canView = isStaff(req.user.role) || dispute.raisedById === req.user.id;
    if (!canView) return res.status(403).json({ error: "You don't have access to this complaint" });

    return res.json(shapeForViewer(dispute, req.user.role));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load the complaint" });
  }
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

async function addMessage(req, res) {
  try {
    const io = req.app.get("io");
    const { body, isInternal, attachmentUrls } = req.body;
    const { disputeId } = req.params;

    const dispute = await prisma.dispute.findUnique({ where: { id: disputeId } });
    if (!dispute) return res.status(404).json({ error: "Complaint not found" });

    const staff = isStaff(req.user.role);
    const isOwner = dispute.raisedById === req.user.id;
    if (!staff && !isOwner) {
      return res.status(403).json({ error: "You don't have access to this complaint" });
    }
    if (CLOSED_STATUSES.includes(dispute.status)) {
      return res.status(400).json({ error: "This complaint is closed. Please open a new one if the issue persists." });
    }

    // Only staff can write internal notes; a customer flag is ignored, not honoured.
    const internal = staff && isInternal === true;

    const message = await prisma.disputeMessage.create({
      data: {
        disputeId,
        authorId: req.user.id,
        body,
        attachmentUrls: attachmentUrls || [],
        isInternal: internal,
      },
      include: { author: { select: { id: true, fullName: true, role: true } } },
    });

    // Status transitions follow who spoke last: a staff reply puts the ball in
    // the customer's court, and a customer reply pulls it back into review.
    const updates = {};
    if (staff && !internal) {
      if (!dispute.firstResponseAt) updates.firstResponseAt = new Date();
      if (dispute.status === "OPEN") updates.status = "UNDER_REVIEW";
      else if (dispute.status === "UNDER_REVIEW") updates.status = "AWAITING_CUSTOMER";
    } else if (isOwner && dispute.status === "AWAITING_CUSTOMER") {
      updates.status = "UNDER_REVIEW";
    }

    if (Object.keys(updates).length) {
      await prisma.dispute.update({ where: { id: disputeId }, data: updates });
    }

    // Notify the other side only — nobody needs an alert about their own message.
    if (staff && !internal) {
      await notifyUser(
        io,
        dispute.raisedById,
        "DISPUTE_UPDATE",
        `Update on complaint ${dispute.reference}`,
        body.slice(0, 200),
        { ctaUrl: `${process.env.CLIENT_URL || ""}/customer/support`, ctaLabel: "View Complaint" }
      );
    } else if (isOwner) {
      await notifyRole(
        io,
        "OPERATOR",
        "DISPUTE_UPDATE",
        `Customer replied on ${dispute.reference}`,
        body.slice(0, 200)
      );
      if (dispute.assignedToId) {
        await notifyUser(
          io,
          dispute.assignedToId,
          "DISPUTE_UPDATE",
          `Customer replied on ${dispute.reference}`,
          body.slice(0, 200),
          { sms: false }
        );
      }
    }

    return res.status(201).json(message);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not post your message" });
  }
}

// ---------------------------------------------------------------------------
// Staff actions
// ---------------------------------------------------------------------------

async function assignDispute(req, res) {
  try {
    const io = req.app.get("io");
    const { disputeId } = req.params;
    // Omitting assigneeId claims the case for the caller.
    const assigneeId = req.body.assigneeId || req.user.id;

    const assignee = await prisma.user.findUnique({ where: { id: assigneeId } });
    if (!assignee || !isStaff(assignee.role)) {
      return res.status(400).json({ error: "Complaints can only be assigned to operators or admins" });
    }

    const dispute = await prisma.dispute.update({
      where: { id: disputeId },
      data: {
        assignedToId: assigneeId,
        status: { set: "UNDER_REVIEW" },
      },
      include: { assignedTo: { select: { fullName: true } } },
    });

    if (assigneeId !== req.user.id) {
      await notifyUser(
        io,
        assigneeId,
        "DISPUTE_UPDATE",
        `Complaint ${dispute.reference} assigned to you`,
        dispute.subject,
        { sms: false }
      );
    }

    await logAction(req.user.id, "DISPUTE_ASSIGNED", { disputeId, assigneeId });
    return res.json(dispute);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not assign the complaint" });
  }
}

async function updateStatus(req, res) {
  try {
    const { disputeId } = req.params;
    const { status } = req.body;

    const dispute = await prisma.dispute.findUnique({ where: { id: disputeId } });
    if (!dispute) return res.status(404).json({ error: "Complaint not found" });

    // Closing goes through resolveDispute so a resolution type is always recorded.
    if (CLOSED_STATUSES.includes(status)) {
      return res.status(400).json({ error: "Use the resolve endpoint to close a complaint" });
    }

    const updated = await prisma.dispute.update({
      where: { id: disputeId },
      data: { status },
    });

    await logAction(req.user.id, "DISPUTE_STATUS_CHANGED", { disputeId, from: dispute.status, to: status });
    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not update the complaint" });
  }
}

/**
 * Closes a dispute with an outcome. A refund resolution records the intended
 * amount here; the money itself is moved by the payments refund endpoint, which
 * keeps one audit trail for cash rather than two.
 */
async function resolveDispute(req, res) {
  try {
    const io = req.app.get("io");
    const { disputeId } = req.params;
    const { resolutionType, resolutionNotes, refundAmount, reject } = req.body;

    const dispute = await prisma.dispute.findUnique({
      where: { id: disputeId },
      include: { booking: true },
    });
    if (!dispute) return res.status(404).json({ error: "Complaint not found" });
    if (CLOSED_STATUSES.includes(dispute.status)) {
      return res.status(400).json({ error: "This complaint is already closed" });
    }

    const wantsRefund = ["FULL_REFUND", "PARTIAL_REFUND"].includes(resolutionType);
    if (wantsRefund && !(Number(refundAmount) > 0)) {
      return res.status(400).json({ error: "A refund resolution needs a refund amount" });
    }

    const updated = await prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: reject ? "REJECTED" : "RESOLVED",
        resolutionType: resolutionType || "NONE",
        resolutionNotes,
        refundAmount: wantsRefund ? Number(refundAmount) : null,
        resolvedAt: new Date(),
        resolvedById: req.user.id,
        firstResponseAt: dispute.firstResponseAt || new Date(),
        messages: {
          create: {
            authorId: req.user.id,
            body: resolutionNotes || (reject ? "Complaint closed." : "Complaint resolved."),
          },
        },
      },
    });

    const outcomeText = reject
      ? "After review we weren't able to uphold this complaint."
      : "Your complaint has been resolved.";
    const refundText = wantsRefund
      ? ` A refund of PHP ${Number(refundAmount).toLocaleString()} has been approved and will be processed shortly.`
      : "";

    await notifyUser(
      io,
      dispute.raisedById,
      "DISPUTE_UPDATE",
      `Complaint ${dispute.reference} closed`,
      `${outcomeText}${refundText} ${resolutionNotes || ""}`.trim()
    );

    await logAction(req.user.id, "DISPUTE_RESOLVED", {
      disputeId,
      resolutionType,
      refundAmount: wantsRefund ? Number(refundAmount) : null,
      rejected: !!reject,
    });

    return res.json({
      ...updated,
      // The frontend uses this to offer the "issue the refund now" shortcut.
      refundPending: wantsRefund,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not resolve the complaint" });
  }
}

/** The customer can withdraw their own complaint while it's still open. */
async function withdrawDispute(req, res) {
  try {
    const { disputeId } = req.params;
    const dispute = await prisma.dispute.findUnique({ where: { id: disputeId } });

    if (!dispute) return res.status(404).json({ error: "Complaint not found" });
    if (dispute.raisedById !== req.user.id) {
      return res.status(403).json({ error: "You can only withdraw your own complaint" });
    }
    if (CLOSED_STATUSES.includes(dispute.status)) {
      return res.status(400).json({ error: "This complaint is already closed" });
    }

    const updated = await prisma.dispute.update({
      where: { id: disputeId },
      data: {
        status: "WITHDRAWN",
        resolvedAt: new Date(),
        messages: {
          create: { authorId: req.user.id, body: "Customer withdrew this complaint." },
        },
      },
    });

    await logAction(req.user.id, "DISPUTE_WITHDRAWN", { disputeId });
    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not withdraw the complaint" });
  }
}

/** Dashboard counters for the operator/admin overview. */
async function getDisputeStats(req, res) {
  try {
    const [open, overdue, resolvedThisMonth, byCategory] = await Promise.all([
      prisma.dispute.count({ where: { status: { in: OPEN_STATUSES } } }),
      prisma.dispute.count({
        where: { status: { in: OPEN_STATUSES }, firstResponseAt: null, dueBy: { lt: new Date() } },
      }),
      prisma.dispute.count({
        where: {
          status: "RESOLVED",
          resolvedAt: { gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1) },
        },
      }),
      prisma.dispute.groupBy({ by: ["category"], _count: true }),
    ]);

    return res.json({ open, overdue, resolvedThisMonth, byCategory });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load complaint statistics" });
  }
}

module.exports = {
  createDispute,
  getMyDisputes,
  listDisputes,
  getDispute,
  addMessage,
  assignDispute,
  updateStatus,
  resolveDispute,
  withdrawDispute,
  getDisputeStats,
};
