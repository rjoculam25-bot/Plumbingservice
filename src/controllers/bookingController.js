const crypto = require("crypto");
const prisma = require("../config/db");
const { logAction } = require("../utils/auditLog");
const { notifyUser } = require("../utils/notify");
const { distanceKm } = require("../utils/geo");
const { findPlumberConflict, isLateCancellation, CANCELLATION_CUTOFF_HOURS } = require("../utils/scheduling");
const { getCreditedAmount, getOverpaymentAmount } = require("../utils/paymentPolicy");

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
      recurrenceInterval, // optional - "MONTHLY" | "QUARTERLY" | "YEARLY" for maintenance plans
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
        arrivalPin: String(crypto.randomInt(1000, 10000)),
        plumberProfileId: plumberProfileId || null,
        recurrenceInterval: ["MONTHLY", "QUARTERLY", "YEARLY"].includes(recurrenceInterval) ? recurrenceInterval : "NONE",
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
    const {
      scheduledDate,
      scheduledTimeWindow,
      serviceAddress,
      latitude,
      longitude,
      plumberProfileId,
      // The maintenance-plan choice is made on the scheduling screen, which runs
      // after the booking row already exists, so it's accepted here rather than
      // only at creation time.
      recurrenceInterval,
    } = req.body;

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

    const chosenPlumberId = plumberProfileId || existing.plumberProfileId;
    if (chosenPlumberId) {
      const conflict = await findPlumberConflict(chosenPlumberId, scheduledDate, scheduledTimeWindow, bookingId);
      if (conflict) {
        return res.status(409).json({
          error: "That plumber is already booked for this date and time window. Please pick a different slot or plumber.",
        });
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
        ...(["NONE", "MONTHLY", "QUARTERLY", "YEARLY"].includes(recurrenceInterval)
          ? { recurrenceInterval }
          : {}),
      },
    });

    await logAction(req.user.id, "BOOKING_FINALIZED", { bookingId, recurrenceInterval });
    return res.json(booking);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to finalize booking" });
  }
}

// Customer or Operator cancels a booking. Cancelling inside the cutoff window
// (CANCELLATION_CUTOFF_HOURS, default 4h) is still allowed but flagged as late
// so staff can decide whether to apply a cancellation fee.
async function cancelBooking(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId } = req.params;
    const { reason } = req.body;

    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return res.status(404).json({ error: "Booking not found" });

    const isOwner = req.user.role === "CUSTOMER" && booking.customerId === req.user.id;
    const isStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN"].includes(req.user.role);
    if (!isOwner && !isStaff) {
      return res.status(403).json({ error: "You cannot cancel this booking" });
    }
    if (["COMPLETED", "CANCELLED", "REJECTED"].includes(booking.status)) {
      return res.status(400).json({ error: `Booking is already ${booking.status.toLowerCase()} and cannot be cancelled` });
    }

    const late = isLateCancellation(booking.scheduledDate);

    const updated = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledByUserId: req.user.id,
        cancellationReason: reason || null,
        isLateCancellation: late,
      },
    });

    await notifyUser(io, booking.customerId, "GENERAL", "Booking Cancelled",
      late
        ? `Your booking was cancelled within ${CANCELLATION_CUTOFF_HOURS} hours of the appointment. A cancellation fee may apply — our team will follow up.`
        : "Your booking has been cancelled. No fee applies since it was cancelled ahead of the cutoff window.");

    await logAction(req.user.id, "BOOKING_CANCELLED", { bookingId, late, reason });
    return res.json({ booking: updated, isLateCancellation: late });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to cancel booking" });
  }
}

// Customer reschedules to a new date/time window. Subject to the same cutoff policy
// as cancellation, and re-runs the plumber conflict check against the new slot.
async function rescheduleBooking(req, res) {
  try {
    const { bookingId } = req.params;
    const { scheduledDate, scheduledTimeWindow } = req.body;

    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only reschedule your own booking" });
    }
    if (["COMPLETED", "CANCELLED", "REJECTED"].includes(booking.status)) {
      return res.status(400).json({ error: `Booking is ${booking.status.toLowerCase()} and cannot be rescheduled` });
    }
    if (!scheduledDate || !scheduledTimeWindow) {
      return res.status(400).json({ error: "scheduledDate and scheduledTimeWindow are required" });
    }

    const late = isLateCancellation(booking.scheduledDate);
    if (late) {
      return res.status(409).json({
        error: `This appointment is less than ${CANCELLATION_CUTOFF_HOURS} hours away. Please call us directly to reschedule.`,
      });
    }

    if (booking.plumberProfileId) {
      const conflict = await findPlumberConflict(booking.plumberProfileId, scheduledDate, scheduledTimeWindow, bookingId);
      if (conflict) {
        return res.status(409).json({ error: "Your preferred plumber is already booked for that new slot. Try a different time." });
      }
    }

    const updated = await prisma.booking.update({
      where: { id: bookingId },
      data: { scheduledDate: new Date(scheduledDate), scheduledTimeWindow, status: "PENDING_REVIEW" },
    });

    await logAction(req.user.id, "BOOKING_RESCHEDULED", { bookingId, scheduledDate, scheduledTimeWindow });
    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to reschedule booking" });
  }
}

// Customer confirms the estimate to proceed
async function approveEstimate(req, res) {
  try {
    const { bookingId } = req.params;
    const own = await prisma.booking.findFirst({ where: { id: bookingId, customerId: req.user.id } });
    if (!own) return res.status(403).json({ error: "You can only approve your own estimate" });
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

// Plumber shares their current GPS position (pinged periodically by the plumber app).
// Powers "nearest available plumber" matching below.
async function updateMyLocation(req, res) {
  try {
    const { latitude, longitude } = req.body;
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return res.status(400).json({ error: "latitude and longitude are required numbers" });
    }
    const profile = await prisma.plumberProfile.update({
      where: { userId: req.user.id },
      data: { currentLatitude: latitude, currentLongitude: longitude, locationUpdatedAt: new Date() },
    });
    return res.json(profile);
  } catch (err) {
    return res.status(500).json({ error: "Failed to update location" });
  }
}

// Operator tool: rank AVAILABLE plumbers by distance from a booking's service address,
// so the operator isn't guessing who's actually close by. Falls back to rating when a
// plumber hasn't shared a location yet.
async function suggestPlumbersForBooking(req, res) {
  try {
    const { bookingId } = req.params;
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return res.status(404).json({ error: "Booking not found" });

    const plumbers = await prisma.plumberProfile.findMany({
      where: { availability: "AVAILABLE" },
      include: { user: { select: { fullName: true, phone: true } } },
    });

    // Exclude anyone already double-booked for this exact slot
    const conflictChecks = await Promise.all(
      plumbers.map((p) => findPlumberConflict(p.id, booking.scheduledDate, booking.scheduledTimeWindow, bookingId))
    );
    const freePlumbers = plumbers.filter((_, i) => !conflictChecks[i]);

    const ranked = freePlumbers
      .map((p) => {
        const hasLocation = p.currentLatitude != null && p.currentLongitude != null && booking.latitude != null && booking.longitude != null;
        const distanceKmValue = hasLocation
          ? distanceKm(p.currentLatitude, p.currentLongitude, booking.latitude, booking.longitude)
          : null;
        return { ...p, distanceKm: distanceKmValue };
      })
      .sort((a, b) => {
        // Known distance beats unknown distance; among known distances, closer wins;
        // rating breaks ties (and is the only signal we have for unknown-distance plumbers).
        if (a.distanceKm != null && b.distanceKm != null) return a.distanceKm - b.distanceKm;
        if (a.distanceKm != null) return -1;
        if (b.distanceKm != null) return 1;
        return (b.ratingAverage || 0) - (a.ratingAverage || 0);
      });

    return res.json(ranked);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to suggest plumbers" });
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
    const assignedPlumberId = plumberProfileId || undefined;
    if (assignedPlumberId) {
      const target = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: { scheduledDate: true, scheduledTimeWindow: true },
      });
      const conflict = await findPlumberConflict(assignedPlumberId, target.scheduledDate, target.scheduledTimeWindow, bookingId);
      if (conflict) {
        return res.status(409).json({
          error: "That plumber is already booked for this date and time window. Choose another plumber or ask the customer to reschedule.",
        });
      }
    }

    const booking = await prisma.booking.update({
      where: { id: bookingId },
      data: {
        status: "ASSIGNED",
        operatorId,
        plumberProfileId: assignedPlumberId,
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

    const current = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        plumberProfile: true,
        assessmentForm: true,
        costEstimate: true,
        serviceCategory: true,
        changeOrders: { include: { serviceAddon: true } },
      },
    });
    if (!current) return res.status(404).json({ error: "Booking not found" });
    if (req.user.role === "PLUMBER" && current.plumberProfile?.userId !== req.user.id) {
      return res.status(403).json({ error: "This job is not assigned to you" });
    }
    const before = { EN_ROUTE: "ASSIGNED", ARRIVED: "EN_ROUTE", IN_PROGRESS: "ARRIVED", COMPLETED: "IN_PROGRESS" }[status];
    if (current.status !== before) return res.status(409).json({ error: "Please follow the job steps in order" });

    const now = new Date();
    if (status === "IN_PROGRESS") {
      if (current.arrivalPinLockedUntil && current.arrivalPinLockedUntil > now) {
        return res.status(429).json({ error: "Too many incorrect PIN attempts. Wait 15 minutes before trying again." });
      }
      if (!current.arrivalPin || String(req.body.arrivalPin || "") !== current.arrivalPin) {
        const attempts = current.arrivalPinLockedUntil ? 1 : current.arrivalPinAttempts + 1;
        const locked = attempts >= 5;
        const attemptUpdate = await prisma.booking.updateMany({
          where: {
            id: bookingId,
            status: "ARRIVED",
            arrivalPinAttempts: current.arrivalPinAttempts,
          },
          data: {
            arrivalPinAttempts: locked ? 0 : attempts,
            arrivalPinLockedUntil: locked ? new Date(now.getTime() + 15 * 60 * 1000) : null,
          },
        });
        if (!attemptUpdate.count) {
          return res.status(409).json({ error: "This job changed while checking the PIN. Refresh and try again." });
        }
        if (locked) {
          return res.status(429).json({ error: "Too many incorrect PIN attempts. Wait 15 minutes before trying again." });
        }
        return res.status(400).json({ error: "Enter the 4-digit arrival PIN shown in the customer's booking." });
      }
    }

    let receiptToken = null;
    if (status === "COMPLETED") {
      if (!current.beforePhotoUrl || !current.duringPhotoUrl || !current.finishedPhotoUrl) {
        return res.status(400).json({ error: "Upload all 3 job photos before completing this job." });
      }

      const pendingOrders = current.changeOrders.filter((order) => order.status === "PENDING_APPROVAL");
      if (pendingOrders.length) {
        return res.status(409).json({ error: "Wait for the customer to approve or decline every extra-work request." });
      }

      const [transactions, submissions] = await Promise.all([
        prisma.transaction.findMany({
          where: {
            bookingId,
            type: { in: ["BOOKING_PAYMENT", "REFUND"] },
            OR: [
              { type: "REFUND" },
              { paymentStatus: { in: ["PAID", "PARTIAL", "REFUNDED"] } },
            ],
          },
          select: { type: true, amount: true, paymentStatus: true, providerRefType: true, provider: true, metadata: true },
        }),
        prisma.paymentSubmission.findMany({
          where: { bookingId, status: { in: ["PENDING", "VERIFIED"] } },
          select: { amount: true, status: true },
        }),
      ]);
      if (submissions.some((item) => item.status === "PENDING")) {
        return res.status(409).json({ error: "Wait for the company to verify the customer’s transfer before finishing this job." });
      }
      const creditedAmount = getCreditedAmount(transactions, submissions);
      const approvedAddons = current.changeOrders
        .filter((order) => order.status === "APPROVED")
        .reduce((sum, order) => sum + Number(order.additionalCost), 0);
      const basePrice = current.inspectionOnly
        ? Number(process.env.INSPECTION_DIAGNOSTIC_FEE || 300)
        : Number(current.costEstimate?.estimateMin || 0);
      const totalDue = Math.round((basePrice + approvedAddons) * 100) / 100;

      if (getOverpaymentAmount(totalDue, transactions, submissions) > 0.009) {
        return res.status(409).json({ error: "The customer has paid more than the official total. Record the refund before completing this job." });
      }
      if (creditedAmount + 0.009 < totalDue) {
        return res.status(409).json({ error: "Record payment for the full official total before completing this job." });
      }
      receiptToken = crypto.randomBytes(32).toString("hex");
    }

    const data = {
      status,
      [STATUS_TIMESTAMP_FIELD[status]]: now,
      ...(status === "IN_PROGRESS"
        ? { checkinAt: now, arrivalPinAttempts: 0, arrivalPinLockedUntil: null }
        : {}),
      ...(status === "COMPLETED"
        ? {
            checkoutAt: now,
            receiptCheckTokenHash: crypto.createHash("sha256").update(receiptToken).digest("hex"),
            receiptCheckExpiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          }
        : {}),
    };
    const moved = await prisma.booking.updateMany({
      where: { id: bookingId, status: before },
      data,
    });
    if (!moved.count) return res.status(409).json({ error: "This job has already moved to another step. Refresh and continue from its current status." });
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return res.status(404).json({ error: "Booking not found" });

    await notifyUser(io, booking.customerId, "STATUS_UPDATE", "Job Status Update", `Your job is now: ${status}`);
    await logAction(req.user.id, "BOOKING_STATUS_UPDATED", { bookingId, status });

    // Update plumber performance stats on completion
    if (status === "COMPLETED" && booking.plumberProfileId) {
      await prisma.plumberProfile.update({
        where: { id: booking.plumberProfileId },
        data: { totalJobsDone: { increment: 1 } },
      });
    }

    // Ensure the base balance is registered without duplicating approved add-on charges
    // or any payment already submitted through the direct-to-company flow.
    if (status === "COMPLETED") {
      const alreadyCreated = await prisma.transaction.findFirst({
        where: { bookingId, providerRefType: "BALANCE_BASE" },
      });
      if (!alreadyCreated) {
        const [transactionRows, unpaidRows] = await Promise.all([
          prisma.transaction.findMany({
          where: {
            bookingId,
            type: { in: ["BOOKING_PAYMENT", "REFUND"] },
            OR: [
              { type: "REFUND" },
              { paymentStatus: { in: ["PAID", "PARTIAL", "REFUNDED"] } },
            ],
          },
          select: { id: true, type: true, amount: true, providerRefType: true, provider: true, paymentStatus: true, metadata: true },
          }),
          prisma.transaction.findMany({
            where: { bookingId, type: "BOOKING_PAYMENT", paymentStatus: "UNPAID" },
            select: { amount: true, providerRefType: true, description: true },
          }),
        ]);
        const submissionRows = await prisma.paymentSubmission.findMany({
          where: { bookingId, status: { in: ["PENDING", "VERIFIED"] } },
          select: { amount: true, status: true },
        });
        const paidTotal = getCreditedAmount(transactionRows, submissionRows);
        const unpaidAddons = unpaidRows
          .filter((item) => item.providerRefType === "CHANGE_ORDER" || item.description?.startsWith("Approved change order:"))
          .reduce((sum, item) => sum + Number(item.amount), 0);
        const approvedAddons = current.changeOrders
          .filter((order) => order.status === "APPROVED")
          .reduce((sum, order) => sum + Number(order.additionalCost), 0);
        const baseCost = current.inspectionOnly
          ? Number(process.env.INSPECTION_DIAGNOSTIC_FEE || 300)
          : Number(current.costEstimate?.estimateMin || 0);
        const totalCost = baseCost + approvedAddons;
        const balanceDue = Math.max(
          0,
          Math.round((totalCost - paidTotal - unpaidAddons) * 100) / 100
        );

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
          const allPaymentsSettled = paidTotal >= totalCost;
          await prisma.booking.update({
            where: { id: bookingId },
            data: {
              balancePaid: allPaymentsSettled,
              balancePaidAt: allPaymentsSettled ? now : null,
              balanceAmount: 0,
            },
          });
        }
      }

      const hasLongUnbilledPipeWork =
        current.startedAt
        && (now.getTime() - current.startedAt.getTime()) > 150 * 60 * 1000
        && /pipe|leak|plumb/i.test(`${current.serviceCategory?.name || ""} ${current.assessmentForm?.issueType || ""}`)
        && !current.changeOrders.some((order) =>
          order.status === "APPROVED" && (order.serviceAddon?.isHeavy || /concrete|masonry|tile|trench|dig/i.test(order.reason))
        );
      if (hasLongUnbilledPipeWork) {
        await prisma.jobAuditFlag.upsert({
          where: { bookingId_code: { bookingId, code: "LONG_JOB_NO_HEAVY_WORK" } },
          create: {
            bookingId,
            code: "LONG_JOB_NO_HEAVY_WORK",
            details: "Pipe or leak repair lasted more than 2.5 hours without an approved heavy-work add-on.",
          },
          update: {},
        });
      }

      const hold = await prisma.jobAuditFlag.count({ where: { bookingId, isResolved: false } });
      const eligibleAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const baseEarning = current.inspectionOnly
        ? Number(process.env.INSPECTION_DIAGNOSTIC_FEE || 300)
        : Number(current.costEstimate?.laborEstimate || 0);
      if (baseEarning > 0 && booking.plumberProfileId) {
        await prisma.plumberEarning.upsert({
          where: { sourceKey: `booking:${bookingId}` },
          create: {
            plumberProfileId: booking.plumberProfileId,
            bookingId,
            sourceKey: `booking:${bookingId}`,
            grossAmount: baseEarning,
            amount: baseEarning,
            status: hold ? "ON_HOLD" : "PENDING_VERIFICATION",
            eligibleAt,
          },
          update: {},
        });
      }
      for (const order of current.changeOrders.filter((item) =>
        booking.plumberProfileId && item.status === "APPROVED" && item.commissionAmount
      )) {
        await prisma.plumberEarning.upsert({
          where: { sourceKey: `change-order:${order.id}` },
          create: {
            plumberProfileId: booking.plumberProfileId,
            bookingId,
            changeOrderId: order.id,
            sourceKey: `change-order:${order.id}`,
            grossAmount: order.additionalCost,
            amount: order.commissionAmount,
            status: hold ? "ON_HOLD" : "PENDING_VERIFICATION",
            eligibleAt,
          },
          update: {},
        });
      }
      if (receiptToken) {
        const receiptUrl = `${(process.env.CLIENT_URL || "http://localhost:5173").replace(/\/$/, "")}/verify/${receiptToken}`;
        await notifyUser(
          io,
          booking.customerId,
          "REVIEW_REQUEST",
          "Check your repair receipt",
          "Please answer two quick questions about today's work and payment.",
          { sms: true, ctaUrl: receiptUrl, ctaLabel: "Check receipt", smsText: `Check your repair receipt: ${receiptUrl}` }
        );
      }

      // Recurring maintenance plan — queue up the next visit in the chain.
      if (booking.recurrenceInterval && booking.recurrenceInterval !== "NONE") {
        try {
          await spawnNextRecurringBooking(booking);
        } catch (spawnErr) {
          console.error("Failed to spawn next recurring booking:", spawnErr);
        }
      }
    }

    return res.json(booking);
  } catch (err) {
    return res.status(500).json({ error: "Failed to update status" });
  }
}

const RECURRENCE_MONTHS = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

// When a recurring maintenance booking completes, auto-create the next visit in the
// chain (same cadence, same address/plumber preference), left in PENDING_REVIEW with
// a fresh estimate so the customer re-approves pricing before it's confirmed.
async function spawnNextRecurringBooking(completedBooking) {
  const monthsToAdd = RECURRENCE_MONTHS[completedBooking.recurrenceInterval];
  if (!monthsToAdd) return null;

  const [category, assessment] = await Promise.all([
    prisma.serviceCategory.findUnique({ where: { id: completedBooking.serviceCategoryId } }),
    prisma.assessmentForm.findUnique({ where: { bookingId: completedBooking.id } }),
  ]);
  if (!category) return null;

  const nextDate = new Date(completedBooking.scheduledDate);
  nextDate.setMonth(nextDate.getMonth() + monthsToAdd);

  const laborEstimate = 600;
  const materialsEstimate = 300;
  const estimateMin = Number(category.basePriceMin) + laborEstimate * 0.8 + materialsEstimate * 0.8;
  const estimateMax = Number(category.basePriceMax) + laborEstimate * 1.2 + materialsEstimate * 1.2;

  const nextBooking = await prisma.booking.create({
    data: {
      customerId: completedBooking.customerId,
      serviceCategoryId: completedBooking.serviceCategoryId,
      scheduledDate: nextDate,
      scheduledTimeWindow: completedBooking.scheduledTimeWindow,
      serviceAddress: completedBooking.serviceAddress,
      latitude: completedBooking.latitude,
      longitude: completedBooking.longitude,
      plumberProfileId: completedBooking.plumberProfileId, // carry forward the same plumber as a preference
      recurrenceInterval: completedBooking.recurrenceInterval,
      arrivalPin: String(crypto.randomInt(1000, 10000)),
      recurrenceParentId: completedBooking.id,
      assessmentForm: assessment
        ? {
            create: {
              issueType: assessment.issueType,
              issueLocation: assessment.issueLocation,
              severity: assessment.severity,
              propertyType: assessment.propertyType,
              description: "Scheduled recurring maintenance visit (auto-created).",
            },
          }
        : undefined,
      costEstimate: {
        create: { laborEstimate, materialsEstimate, estimateMin, estimateMax, breakdown: { recurring: true } },
      },
    },
  });

  await notifyUser(null, completedBooking.customerId, "GENERAL", "Next Maintenance Visit Scheduled",
    `Your next ${completedBooking.recurrenceInterval.toLowerCase()} maintenance visit is proposed for ${nextDate.toDateString()}. Please review and approve the estimate to confirm.`);

  return nextBooking;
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
  updateMyLocation,
  suggestPlumbersForBooking,
  cancelBooking,
  rescheduleBooking,
  getPendingBookings,
  getActiveBookings,
  reviewBooking,
  updateBookingStatus,
  logCallText,
  getMyBookings,
  getPlumberJobs,
};
