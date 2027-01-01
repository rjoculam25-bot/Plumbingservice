const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");
const { notifyUser } = require("../utils/notify");

// STEP 1: Customer creates a booking + assessment form, system auto-generates a cost estimate.
// Scheduling details (date/time/address/plumber) are collected later via finalizeBooking,
// since in the UI flow the customer sees the estimate BEFORE picking a date and plumber.
async function createBooking(req, res) {
  try {
    const customerId = req.user.id;
    const {
      serviceCategoryId,
      scheduledDate,
      scheduledTimeWindow,
      serviceAddress,
      latitude,
      longitude,
      isEmergency,
      plumberProfileId, // optional - customer's preferred plumber, can also be set later via finalize
      assessment, // { issueType, issueLocation, severity, propertyType, needsMasonry, needsPipeReplacement, needsFittingReplacement, description, photoUrls, videoUrls }
    } = req.body;

    const category = await prisma.serviceCategory.findUnique({ where: { id: serviceCategoryId } });
    if (!category) return res.status(404).json({ error: "Service category not found" });

    // Placeholder scheduling values — finalized by the customer in a later step via finalizeBooking.
    // A booking cannot enter the operator queue until it has been finalized (see getPendingBookings).
    const booking = await prisma.booking.create({
      data: {
        customerId,
        serviceCategoryId,
        scheduledDate: scheduledDate ? new Date(scheduledDate) : new Date("1970-01-01"),
        scheduledTimeWindow: scheduledTimeWindow || "",
        serviceAddress: serviceAddress || "",
        latitude,
        longitude,
        isEmergency: !!isEmergency,
        plumberProfileId: plumberProfileId || null,
        assessmentForm: { create: assessment },
      },
      include: { assessmentForm: true },
    });

    // Rule-based estimate engine (simplified — extend with real pricing rules / inventory lookups)
    let laborEstimate = 800;
    let materialsEstimate = 500;

    if (assessment?.needsMasonry) materialsEstimate += 2500;
    if (assessment?.needsPipeReplacement) materialsEstimate += 1200;
    if (assessment?.needsFittingReplacement) materialsEstimate += 400;
    if (assessment?.severity === "major") laborEstimate += 1000;
    if (isEmergency) laborEstimate *= 1.3;

    const estimateMin = Number(category.basePriceMin) + laborEstimate * 0.8 + materialsEstimate * 0.8;
    const estimateMax = Number(category.basePriceMax) + laborEstimate * 1.2 + materialsEstimate * 1.2;

    const costEstimate = await prisma.costEstimate.create({
      data: {
        bookingId: booking.id,
        laborEstimate,
        materialsEstimate,
        estimateMin,
        estimateMax,
        breakdown: { laborEstimate, materialsEstimate, isEmergency: !!isEmergency },
      },
    });

    await logAction(customerId, "BOOKING_CREATED", { bookingId: booking.id });

    return res.status(201).json({ booking, costEstimate });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to create booking" });
  }
}

// STEP: Customer finalizes schedule, address, and (optionally) preferred plumber.
// A booking only enters the operator queue once it has a real address + time window set.
async function finalizeBooking(req, res) {
  try {
    const { bookingId } = req.params;
    const { scheduledDate, scheduledTimeWindow, serviceAddress, latitude, longitude, plumberProfileId } = req.body;

    const existing = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!existing || existing.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only finalize your own booking" });
    }
    if (!existing.costEstimate) {
      const estimate = await prisma.costEstimate.findUnique({ where: { bookingId } });
      if (!estimate?.customerApproved) {
        return res.status(400).json({ error: "You must approve the cost estimate before finalizing" });
      }
    }

    const booking = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        scheduledDate: new Date(scheduledDate),
        scheduledTimeWindow,
        serviceAddress,
        latitude,
        longitude,
        plumberProfileId: plumberProfileId || existing.plumberProfileId,
      },
    });

    await logAction(req.user.id, "BOOKING_FINALIZED", { bookingId });
    return res.json(booking);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to finalize booking" });
  }
}

// Customer confirms the estimate to proceed
async function approveEstimate(req, res) {
  try {
    const { bookingId } = req.params;
    const estimate = await prisma.costEstimate.update({
      where: { bookingId },
      data: { customerApproved: true },
    });
    return res.json(estimate);
  } catch (err) {
    return res.status(500).json({ error: "Failed to approve estimate" });
  }
}

// List available plumbers with profile insights for customer selection
async function listAvailablePlumbers(req, res) {
  try {
    const plumbers = await prisma.plumberProfile.findMany({
      where: { availability: { in: ["AVAILABLE", "BUSY"] } },
      include: {
        user: { select: { fullName: true } },
        certifications: true,
      },
      orderBy: { ratingAverage: "desc" },
    });
    return res.json(plumbers);
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch plumbers" });
  }
}

// STEP 2: Operator views pending bookings queue
async function getPendingBookings(req, res) {
  try {
    const bookings = await prisma.booking.findMany({
      // Only show bookings the customer has finalized (real address + time window set)
      // AND paid their deposit — see paymentController.createDepositCheckout.
      where: { status: "PENDING_REVIEW", serviceAddress: { not: "" }, scheduledTimeWindow: { not: "" }, depositPaid: true },
      include: {
        customer: { select: { fullName: true, email: true, phone: true } },
        assessmentForm: true,
        costEstimate: true,
        serviceCategory: true,
        plumberProfile: { include: { user: { select: { fullName: true } } } },
      },
      orderBy: [{ isEmergency: "desc" }, { createdAt: "asc" }],
    });
    return res.json(bookings);
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch bookings" });
  }
}

// STEP 3: Operator approves or rejects a booking
async function reviewBooking(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId } = req.params;
    const { decision, rejectionReason, plumberProfileId } = req.body; // decision: "APPROVE" | "REJECT"
    const operatorId = req.user.id;

    if (decision === "REJECT") {
      const booking = await prisma.booking.update({
        where: { id: bookingId },
        data: { status: "REJECTED", operatorId, rejectionReason },
      });
      await notifyUser(io, booking.customerId, "BOOKING_REJECTED", "Booking Declined",
        `Your booking was declined: ${rejectionReason || "No reason provided."}`);
      await logAction(operatorId, "BOOKING_REJECTED", { bookingId });
      return res.json(booking);
    }

    // Approve + assign plumber (either customer's preferred choice or operator-selected)
    const booking = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: "ASSIGNED",
        operatorId,
        plumberProfileId: plumberProfileId || undefined,
        notifiedAt: new Date(),
      },
      include: { plumberProfile: true },
    });

    if (booking.plumberProfile) {
      await notifyUser(io, booking.plumberProfile.userId, "PLUMBER_ASSIGNED", "New Job Assigned",
        `You have been assigned a new job at ${booking.serviceAddress}.`);
    }
    await notifyUser(io, booking.customerId, "BOOKING_APPROVED", "Booking Approved",
      "Your booking has been approved and a plumber has been assigned.");

    await logAction(operatorId, "BOOKING_APPROVED", { bookingId, plumberProfileId });
    return res.json(booking);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to review booking" });
  }
}

// STEP 4: Plumber / Operator update job status as work progresses
const STATUS_TIMESTAMP_FIELD = {
  EN_ROUTE: "enRouteAt",
  ARRIVED: "arrivedAt",
  IN_PROGRESS: "startedAt",
  COMPLETED: "completedAt",
};

async function updateBookingStatus(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId } = req.params;
    const { status } = req.body;

    if (!Object.keys(STATUS_TIMESTAMP_FIELD).includes(status)) {
      return res.status(400).json({ error: "Invalid status transition" });
    }

    const data = { status, [STATUS_TIMESTAMP_FIELD[status]]: new Date() };
    const booking = await prisma.booking.update({ where: { id: bookingId }, data });

    await notifyUser(io, booking.customerId, "STATUS_UPDATE", "Job Status Update", `Your job is now: ${status}`);
    await logAction(req.user.id, "BOOKING_STATUS_UPDATED", { bookingId, status });

    // Update plumber performance stats on completion
    if (status === "COMPLETED" && booking.plumberProfileId) {
      await prisma.plumberProfile.update({
        where: { id: booking.plumberProfileId },
        data: { totalJobsDone: { increment: 1 } },
      });
    }

    // Generate the remaining-balance transaction (base estimate minus deposit already paid).
    // Approved change orders already have their own UNPAID transactions from changeOrderController,
    // so this only needs to cover the base job cost. Guarded so re-triggering COMPLETED doesn't duplicate it.
    if (status === "COMPLETED") {
      const alreadyCreated = await prisma.transaction.findFirst({
        where: { bookingId, providerRefType: "BALANCE_BASE" },
      });
      if (!alreadyCreated) {
        const estimate = await prisma.costEstimate.findUnique({ where: { bookingId } });
        const baseCost = Number(estimate?.estimateMin || 0);
        const deposit = Number(booking.depositAmount || 0);
        const balanceDue = Math.max(0, Math.round((baseCost - deposit) * 100) / 100);

        if (balanceDue > 0) {
          await prisma.transaction.create({
            data: {
              bookingId,
              type: "BOOKING_PAYMENT",
              amount: balanceDue,
              paymentStatus: "UNPAID",
              description: `Remaining balance for booking ${bookingId}`,
              providerRefType: "BALANCE_BASE",
            },
          });
          await prisma.booking.update({ where: { id: bookingId }, data: { balanceAmount: balanceDue } });
        } else {
          // Deposit already covers the estimated cost — nothing further owed.
          await prisma.booking.update({ where: { id: bookingId }, data: { balancePaid: true, balancePaidAt: new Date(), balanceAmount: 0 } });
        }
      }
    }

    return res.json(booking);
  } catch (err) {
    return res.status(500).json({ error: "Failed to update status" });
  }
}

// Operator logs a manual call/text made to plumber or customer
async function logCallText(req, res) {
  try {
    const { bookingId } = req.params;
    const { channel, notes } = req.body;
    const log = await prisma.callTextLog.create({
      data: { bookingId, operatorId: req.user.id, channel, notes },
    });
    return res.status(201).json(log);
  } catch (err) {
    return res.status(500).json({ error: "Failed to log communication" });
  }
}

async function getMyBookings(req, res) {
  try {
    const bookings = await prisma.booking.findMany({
      where: { customerId: req.user.id },
      include: { assessmentForm: true, costEstimate: true, serviceCategory: true, review: true,
        plumberProfile: { include: { user: { select: { fullName: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    return res.json(bookings);
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch your bookings" });
  }
}

// Operator: bookings currently in progress (approved through completion) for follow-up/monitoring
async function getActiveBookings(req, res) {
  try {
    const bookings = await prisma.booking.findMany({
      where: {
        OR: [
          { status: { in: ["ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"] } },
          // Keep completed-but-unsettled jobs visible so operators can follow up on payment
          { status: "COMPLETED", balancePaid: false },
        ],
      },
      include: {
        customer: { select: { fullName: true, phone: true } },
        plumberProfile: { include: { user: { select: { fullName: true, phone: true } } } },
        serviceCategory: true,
      },
      orderBy: { scheduledDate: "asc" },
    });
    return res.json(bookings);
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch active bookings" });
  }
}

async function getPlumberJobs(req, res) {
  try {
    const plumberProfile = await prisma.plumberProfile.findUnique({ where: { userId: req.user.id } });
    if (!plumberProfile) return res.status(404).json({ error: "Plumber profile not found" });

    const bookings = await prisma.booking.findMany({
      where: { plumberProfileId: plumberProfile.id, status: { notIn: ["REJECTED", "CANCELLED"] } },
      include: { assessmentForm: true, costEstimate: true, customer: { select: { fullName: true, phone: true } } },
      orderBy: { scheduledDate: "asc" },
    });
    return res.json(bookings);
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch job list" });
  }
}

module.exports = {
  createBooking,
  finalizeBooking,
  approveEstimate,
  listAvailablePlumbers,
  getPendingBookings,
  getActiveBookings,
  reviewBooking,
  updateBookingStatus,
  logCallText,
  getMyBookings,
  getPlumberJobs,
};
