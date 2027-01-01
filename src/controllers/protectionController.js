const crypto = require("crypto");
const prisma = require("../config/db");
const { notifyUser, notifyRole } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");
const { assignDocumentNo } = require("../services/documentNumber");
const {
  getCreditedBaseAmount,
  getDirectPaymentOptions,
  getOutstandingAmount,
  getOverpaymentAmount,
  isDirectPaymentEnabled,
  paymentMatchesOutstanding,
} = require("../utils/paymentPolicy");

const INSPECTION_FEE = () => Number(process.env.INSPECTION_DIAGNOSTIC_FEE || 300);
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

function getPaymentOptions(req, res) {
  return res.json({
    inspectionFee: INSPECTION_FEE(),
    ...getDirectPaymentOptions(),
  });
}

async function listAddons(req, res) {
  const addons = await prisma.serviceAddon.findMany({
    where: req.user.role === "SUPER_ADMIN" ? {} : { isActive: true },
    orderBy: { name: "asc" },
  });
  return res.json(addons);
}

async function updateAddon(req, res) {
  const { name, description, unit, unitPrice, commissionRate, isActive } = req.body;
  const price = Number(unitPrice);
  const rate = Number(commissionRate);
  if (typeof name !== "string" || typeof description !== "string" || typeof unit !== "string"
      || !name.trim() || !description.trim() || !unit.trim()
      || !Number.isFinite(price) || price < 0
      || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    return res.status(400).json({ error: "Enter the add-on name, description, unit, price, and commission from 0% to 100%." });
  }
  if (isActive && price <= 0) {
    return res.status(400).json({ error: "Set a price above ₱0 before making this task available." });
  }
  try {
    const addon = await prisma.serviceAddon.update({
      where: { id: req.params.id },
      data: {
        name: name.trim(),
        description: description.trim(),
        unit: unit.trim(),
        unitPrice: price,
        commissionRate: rate,
        isActive: !!isActive,
      },
    });
    await logAction(req.user.id, "SERVICE_ADDON_UPDATED", { serviceAddonId: addon.id, unitPrice: price, commissionRate: rate, isActive: !!isActive });
    return res.json(addon);
  } catch (err) {
    if (err.code === "P2025") return res.status(404).json({ error: "Extra-work item not found." });
    if (err.code === "P2002") return res.status(409).json({ error: "An extra-work item already uses that name." });
    throw err;
  }
}

async function submitPayment(req, res) {
  const { bookingId } = req.params;
  const { method, referenceNo } = req.body;
  if (!["CASH", "GCASH", "MAYA", "BANK_TRANSFER"].includes(method)) {
    return res.status(400).json({ error: "Choose GCash, Maya, bank transfer, or cash." });
  }
  if (method !== "CASH" && !isDirectPaymentEnabled(method)) {
    return res.status(409).json({ error: "That company transfer option is not set up yet. Choose another payment method." });
  }

  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      plumberProfile: true,
      costEstimate: true,
      changeOrders: { where: { status: "APPROVED" }, select: { additionalCost: true } },
      paymentSubmissions: { where: { status: "VERIFIED" }, select: { amount: true, status: true } },
    },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found." });

  const isCash = method === "CASH";
  if (isCash) {
    if (req.user.role !== "PLUMBER" || booking.plumberProfile?.userId !== req.user.id) {
      return res.status(403).json({ error: "Only the assigned plumber can record an on-site cash payment." });
    }
    if (!booking.cashSignatureUrl) {
      return res.status(400).json({ error: "Ask the customer to sign on the phone before recording cash." });
    }
  } else if (req.user.role !== "CUSTOMER" || booking.customerId !== req.user.id) {
    return res.status(403).json({ error: "Only the customer can submit a transfer reference." });
  }
  if (!["ARRIVED", "IN_PROGRESS", "COMPLETED"].includes(booking.status)) {
    return res.status(409).json({ error: "Payment can be recorded only while the plumber is on site or after the job." });
  }

  const existing = await prisma.paymentSubmission.findFirst({
    where: { bookingId, status: "PENDING" },
  });
  if (existing) return res.status(409).json({ error: "A payment reference is already awaiting company verification." });
  const pendingCheckout = await prisma.transaction.findFirst({
    where: { bookingId, providerRefType: "BALANCE_SESSION", paymentStatus: "UNPAID" },
    select: { id: true },
  });
  if (pendingCheckout) {
    return res.status(409).json({ error: "A company payment link is still open. Complete or cancel it before submitting another payment." });
  }

  const basePrice = booking.inspectionOnly ? INSPECTION_FEE() : Number(booking.costEstimate?.estimateMin || 0);
  const approvedAddonTotal = booking.changeOrders.reduce((sum, item) => sum + Number(item.additionalCost), 0);
  const expectedTotal = basePrice + approvedAddonTotal;

  const transactions = await prisma.transaction.findMany({
    where: { bookingId, type: { in: ["BOOKING_PAYMENT", "REFUND"] } },
  });
  const paidBase = getCreditedBaseAmount(transactions, booking.paymentSubmissions);
  const baseBalance = Math.max(0, Math.round((basePrice - paidBase) * 100) / 100);
  const baseTransaction = transactions.find((item) => item.providerRefType === "BALANCE_BASE");
  if (baseBalance > 0 && !baseTransaction) {
    await prisma.transaction.create({
      data: {
        bookingId,
        type: "BOOKING_PAYMENT",
        amount: baseBalance,
        paymentStatus: "UNPAID",
        description: `Remaining balance for booking ${bookingId}`,
        providerRefType: "BALANCE_BASE",
      },
    });
  }

  const updatedTransactions = await prisma.transaction.findMany({
    where: {
      bookingId,
      type: "BOOKING_PAYMENT",
      paymentStatus: "UNPAID",
      NOT: { providerRefType: { in: ["BALANCE_SESSION", "DEPOSIT"] } },
    },
  });
  const amount = Math.round(updatedTransactions.reduce((sum, item) => sum + Number(item.amount), 0) * 100) / 100;
  if (amount <= 0) return res.status(409).json({ error: "There is no outstanding payment for this booking." });
  if (!isCash && (typeof referenceNo !== "string" || referenceNo.trim().length < 4 || referenceNo.trim().length > 100)) {
    return res.status(400).json({ error: "Enter the transfer reference number so the company can verify it." });
  }

  let submission;
  try {
    submission = await prisma.$transaction(async (tx) => {
      const [pending, pendingCheckout, currentBooking, currentTransactions, verifiedSubmissions] = await Promise.all([
        tx.paymentSubmission.findFirst({ where: { bookingId, status: "PENDING" }, select: { id: true } }),
        tx.transaction.findFirst({
          where: { bookingId, providerRefType: "BALANCE_SESSION", paymentStatus: "UNPAID" },
          select: { id: true },
        }),
        tx.booking.findUnique({
          where: { id: bookingId },
          include: {
            costEstimate: true,
            changeOrders: { where: { status: "APPROVED" }, select: { additionalCost: true } },
          },
        }),
        tx.transaction.findMany({ where: { bookingId, type: { in: ["BOOKING_PAYMENT", "REFUND"] } } }),
        tx.paymentSubmission.findMany({
          where: { bookingId, status: "VERIFIED" },
          select: { amount: true, status: true },
        }),
      ]);
      if (pending || pendingCheckout) return null;
      if (!currentBooking || !["ARRIVED", "IN_PROGRESS", "COMPLETED"].includes(currentBooking.status)) return null;
      if (isCash && (currentBooking.balancePaid || !currentBooking.cashSignatureUrl)) return null;
      const currentTotal = (currentBooking.inspectionOnly ? INSPECTION_FEE() : Number(currentBooking.costEstimate?.estimateMin || 0))
        + currentBooking.changeOrders.reduce((sum, item) => sum + Number(item.additionalCost), 0);
      if (!paymentMatchesOutstanding(amount, getOutstandingAmount(currentTotal, currentTransactions, verifiedSubmissions))) return null;

      const record = await tx.paymentSubmission.create({
        data: {
          bookingId,
          method,
          amount,
          referenceNo: isCash ? null : referenceNo.trim(),
          signatureUrl: isCash ? currentBooking.cashSignatureUrl : null,
          status: isCash ? "VERIFIED" : "PENDING",
          verifiedAt: isCash ? new Date() : null,
          verifiedById: isCash ? req.user.id : null,
        },
      });
      if (isCash) {
        const updated = await tx.transaction.updateMany({
          where: {
            id: { in: updatedTransactions.map((item) => item.id) },
            paymentStatus: "UNPAID",
          },
          data: { paymentStatus: "PAID", method: "CASH", paidAt: new Date(), provider: "direct" },
        });
        if (updated.count !== updatedTransactions.length) {
          throw new Error("The outstanding cash balance changed; reload and try again.");
        }
        const paid = await tx.booking.updateMany({
          where: { id: bookingId, balancePaid: false },
          data: { balancePaid: true, balancePaidAt: new Date() },
        });
        if (!paid.count) throw new Error("This balance was already settled.");
      }
      return record;
    }, { isolationLevel: "Serializable" });
  } catch (transactionError) {
    if (transactionError.code === "P2034") {
      return res.status(409).json({ error: "The payment changed while it was being recorded. Refresh and try again." });
    }
    throw transactionError;
  }
  if (!submission) {
    return res.status(409).json({ error: "A payment is already recorded or the job changed. Refresh and try again." });
  }

  if (isCash) {
    for (const item of updatedTransactions) {
      await assignDocumentNo(item.id, "RECEIPT");
    }
  } else {
    await notifyRole(req.app.get("io"), "SUPER_ADMIN", "GENERAL", "Payment reference submitted",
      `A customer submitted a ${method.replace("_", " ")} reference for booking ${bookingId}. Please verify it.`);
  }
  await logAction(req.user.id, "PAYMENT_SUBMITTED", { bookingId, method, amount });
  return res.status(201).json({ submission, amount, expectedTotal });
}

async function getPaymentSummary(req, res) {
  const booking = await prisma.booking.findUnique({
    where: { id: req.params.bookingId },
    include: {
      plumberProfile: true,
      costEstimate: true,
      changeOrders: { where: { status: "APPROVED" }, select: { additionalCost: true } },
    },
  });
  if (!booking) return res.status(404).json({ error: "Booking not found." });
  const isCustomer = req.user.role === "CUSTOMER" && booking.customerId === req.user.id;
  const isPlumber = req.user.role === "PLUMBER" && booking.plumberProfile?.userId === req.user.id;
  if (!isCustomer && !isPlumber && req.user.role !== "SUPER_ADMIN") return res.sendStatus(404);

  const [transactions, submissions] = await Promise.all([
    prisma.transaction.findMany({
      where: { bookingId: booking.id, type: { in: ["BOOKING_PAYMENT", "REFUND"] } },
      select: { type: true, amount: true, paymentStatus: true, providerRefType: true, provider: true, metadata: true },
    }),
    prisma.paymentSubmission.findMany({
      where: { bookingId: booking.id, status: { in: ["PENDING", "VERIFIED"] } },
      orderBy: { submittedAt: "desc" },
    }),
  ]);
  const total = (booking.inspectionOnly ? INSPECTION_FEE() : Number(booking.costEstimate?.estimateMin || 0))
    + booking.changeOrders.reduce((sum, item) => sum + Number(item.additionalCost), 0);
  const outstanding = getOutstandingAmount(total, transactions, submissions);
  const pendingSubmission = submissions.find((item) => item.status === "PENDING") || null;
  return res.json({
    total: Math.round(total * 100) / 100,
    outstanding,
    overpayment: getOverpaymentAmount(total, transactions, submissions),
    pendingSubmission,
    balancePaid: booking.balancePaid,
  });
}

async function listPaymentSubmissions(req, res) {
  const rows = await prisma.paymentSubmission.findMany({
    where: { status: "PENDING" },
    include: { booking: { include: { customer: { select: { fullName: true } } } } },
    orderBy: { submittedAt: "asc" },
  });
  return res.json(rows);
}

async function verifyPaymentSubmission(req, res) {
  const { submissionId } = req.params;
  const submission = await prisma.paymentSubmission.findUnique({ where: { id: submissionId } });
  if (!submission || submission.status !== "PENDING") {
    return res.status(404).json({ error: "Pending payment reference not found." });
  }
  if (req.body.decision !== "VERIFY" && req.body.decision !== "REJECT") {
    return res.status(400).json({ error: "Choose verify or reject." });
  }
  const now = new Date();
  let outcome;
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const currentSubmission = await tx.paymentSubmission.findUnique({ where: { id: submissionId } });
      if (!currentSubmission || currentSubmission.status !== "PENDING") return { conflict: true };

      let unpaid = [];
      if (req.body.decision === "VERIFY") {
        const booking = await tx.booking.findUnique({
          where: { id: currentSubmission.bookingId },
          include: {
            costEstimate: true,
            changeOrders: { where: { status: "APPROVED" }, select: { additionalCost: true } },
          },
        });
        if (!booking) return { conflict: true };
        const [transactions, verifiedSubmissions] = await Promise.all([
          tx.transaction.findMany({ where: { bookingId: booking.id, type: { in: ["BOOKING_PAYMENT", "REFUND"] } } }),
          tx.paymentSubmission.findMany({
            where: { bookingId: booking.id, status: "VERIFIED", NOT: { id: submissionId } },
            select: { amount: true, status: true },
          }),
        ]);
        const total = (booking.inspectionOnly ? INSPECTION_FEE() : Number(booking.costEstimate?.estimateMin || 0))
          + booking.changeOrders.reduce((sum, item) => sum + Number(item.additionalCost), 0);
        const outstanding = getOutstandingAmount(total, transactions, verifiedSubmissions);
        if (!paymentMatchesOutstanding(currentSubmission.amount, outstanding)) {
          return { amountMismatch: true, outstanding };
        }
        unpaid = transactions.filter((item) =>
          item.paymentStatus === "UNPAID"
          && item.providerRefType !== "BALANCE_SESSION"
          && item.providerRefType !== "DEPOSIT"
        );
        if (!unpaid.length) return { amountMismatch: true, outstanding };
      }

      const claimed = await tx.paymentSubmission.updateMany({
        where: { id: submissionId, status: "PENDING" },
        data: {
          status: req.body.decision === "VERIFY" ? "VERIFIED" : "REJECTED",
          verifiedAt: req.body.decision === "VERIFY" ? now : null,
          verifiedById: req.user.id,
        },
      });
      if (!claimed.count) return { conflict: true };

      if (req.body.decision === "VERIFY") {
        const paid = await tx.transaction.updateMany({
          where: {
            id: { in: unpaid.map((item) => item.id) },
            paymentStatus: "UNPAID",
          },
          data: {
            paymentStatus: "PAID",
            method: currentSubmission.method,
            paidAt: now,
            provider: "direct",
          },
        });
        if (paid.count !== unpaid.length) throw new Error("The outstanding balance changed during payment verification.");
        const bookingPaid = await tx.booking.updateMany({
          where: { id: currentSubmission.bookingId, balancePaid: false },
          data: { balancePaid: true, balancePaidAt: now },
        });
        if (!bookingPaid.count) throw new Error("This booking balance was already settled.");
      }
      return { transactionIds: unpaid.map((item) => item.id) };
    }, { isolationLevel: "Serializable" });
  } catch (transactionError) {
    if (transactionError.code === "P2034") {
      return res.status(409).json({ error: "The payment changed while it was being reviewed. Refresh and try again." });
    }
    throw transactionError;
  }
  if (outcome.conflict) return res.status(409).json({ error: "This payment reference was already reviewed." });
  if (outcome.amountMismatch) {
    return res.status(409).json({
      error: "The submitted amount no longer matches the job balance. Keep this reference pending and contact the customer before verifying it.",
      outstanding: outcome.outstanding,
    });
  }
  const transactionIds = outcome.transactionIds || [];
  for (const transactionId of transactionIds) {
    await assignDocumentNo(transactionId, "RECEIPT");
  }
  const booking = await prisma.booking.findUnique({ where: { id: submission.bookingId }, select: { customerId: true } });
  await notifyUser(
    req.app.get("io"),
    booking.customerId,
    req.body.decision === "VERIFY" ? "PAYMENT_CONFIRMATION" : "GENERAL",
    req.body.decision === "VERIFY" ? "Payment verified" : "Payment reference needs attention",
    req.body.decision === "VERIFY"
      ? `Your ${submission.method.replace("_", " ")} payment reference has been verified by Safe Hands.`
      : "We could not verify your payment reference. Please check the reference number and contact Safe Hands before paying again."
  );
  await logAction(req.user.id, "PAYMENT_REFERENCE_REVIEWED", { submissionId, decision: req.body.decision });
  return res.json({ success: true, status: req.body.decision === "VERIFY" ? "VERIFIED" : "REJECTED" });
}

async function getReceiptCheck(req, res) {
  const token = req.params.token;
  if (!/^[a-f0-9]{64}$/i.test(token || "")) return res.sendStatus(404);
  const booking = await prisma.booking.findUnique({
    where: { receiptCheckTokenHash: hashToken(token) },
    include: {
      costEstimate: true,
      changeOrders: { where: { status: "APPROVED" }, include: { serviceAddon: true } },
    },
  });
  if (!booking || booking.receiptCheckExpiresAt < new Date()) return res.status(404).json({ error: "This receipt check link has expired." });
  const addonTotal = booking.changeOrders.reduce((sum, item) => sum + Number(item.additionalCost), 0);
  const total = (booking.inspectionOnly ? INSPECTION_FEE() : Number(booking.costEstimate?.estimateMin || 0)) + addonTotal;
  return res.json({ total, completedAt: booking.completedAt, alreadyAnswered: !!booking.receiptCheckedAt });
}

async function submitReceiptCheck(req, res) {
  const token = req.params.token;
  const concreteBroken = req.body.concreteBroken;
  const paidExact = req.body.paidExact;
  if (!/^[a-f0-9]{64}$/i.test(token || "") || typeof concreteBroken !== "boolean" || typeof paidExact !== "boolean") {
    return res.status(400).json({ error: "Answer both questions to submit the receipt check." });
  }
  const tokenHash = hashToken(token);
  const booking = await prisma.booking.findUnique({
    where: { receiptCheckTokenHash: tokenHash },
    include: { changeOrders: { where: { status: "APPROVED" }, include: { serviceAddon: true } } },
  });
  if (!booking || booking.receiptCheckExpiresAt < new Date()) return res.status(404).json({ error: "This receipt check link has expired." });
  const billedHeavyWork = booking.changeOrders.some((item) =>
    item.serviceAddon?.isHeavy || /concrete|masonry|tile|trench|dig/i.test(item.reason)
  );
  const mismatch = (concreteBroken && !billedHeavyWork) || !paidExact;
  const updated = await prisma.booking.updateMany({
    where: { id: booking.id, receiptCheckTokenHash: tokenHash, receiptCheckedAt: null },
    data: {
      receiptConcreteBroken: concreteBroken,
      receiptPaidExact: paidExact,
      receiptCheckedAt: new Date(),
      receiptCheckTokenHash: null,
    },
  });
  if (!updated.count) return res.status(409).json({ error: "This receipt check has already been submitted." });

  if (mismatch) {
    await prisma.jobAuditFlag.upsert({
      where: { bookingId_code: { bookingId: booking.id, code: "CUSTOMER_REPORT_MISMATCH" } },
      create: {
        bookingId: booking.id,
        code: "CUSTOMER_REPORT_MISMATCH",
        details: `Customer receipt check: concrete/tile/wall broken=${concreteBroken}; exact official total paid=${paidExact}.`,
      },
      update: { isResolved: false, resolvedAt: null, resolutionNote: null },
    });
    await prisma.plumberEarning.updateMany({
      where: { bookingId: booking.id, status: { in: ["PENDING_VERIFICATION", "AVAILABLE"] } },
      data: { status: "ON_HOLD" },
    });
    await notifyRole(req.app.get("io"), "SUPER_ADMIN", "GENERAL", "Job needs a safety review",
      `A customer receipt check flagged booking ${booking.id}. The plumber's earnings are on hold.`);
  }
  return res.json({ success: true, flagged: mismatch });
}

async function refreshEarnings(profileId) {
  const now = new Date();
  const pending = await prisma.plumberEarning.findMany({
    where: { plumberProfileId: profileId, status: { in: ["PENDING_VERIFICATION", "ON_HOLD"] } },
    include: {
      booking: {
        include: {
          auditFlags: { where: { isResolved: false }, select: { id: true } },
          paymentSubmissions: { where: { status: "PENDING" }, select: { id: true } },
          transactions: { where: { type: "BOOKING_PAYMENT", paymentStatus: "UNPAID" }, select: { id: true, providerRefType: true } },
        },
      },
    },
  });
  for (const earning of pending) {
    if (earning.booking.auditFlags.length) {
      if (earning.status !== "ON_HOLD") await prisma.plumberEarning.update({ where: { id: earning.id }, data: { status: "ON_HOLD" } });
      continue;
    }
    if (earning.status === "ON_HOLD") {
      await prisma.plumberEarning.update({ where: { id: earning.id }, data: { status: "PENDING_VERIFICATION" } });
    }
    const unpaid = earning.booking.transactions.some((item) => item.providerRefType !== "DIRECT_MANUAL");
    if (earning.eligibleAt && earning.eligibleAt <= now && !unpaid && !earning.booking.paymentSubmissions.length) {
      await prisma.plumberEarning.update({ where: { id: earning.id }, data: { status: "AVAILABLE" } });
    }
  }
}

async function getPlumberEarnings(req, res) {
  const profile = await prisma.plumberProfile.findUnique({ where: { userId: req.user.id } });
  if (!profile) return res.status(404).json({ error: "Plumber profile not found." });
  await refreshEarnings(profile.id);
  const [earnings, batches] = await Promise.all([
    prisma.plumberEarning.findMany({
      where: { plumberProfileId: profile.id },
      include: { booking: { select: { id: true, completedAt: true } }, changeOrder: { select: { reason: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.payoutBatch.findMany({ where: { plumberProfileId: profile.id }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  const totals = { available: 0, pendingVerification: 0, onHold: 0, paid: 0 };
  for (const item of earnings) {
    if (item.status === "AVAILABLE") totals.available += Number(item.amount);
    if (item.status === "PENDING_VERIFICATION") totals.pendingVerification += Number(item.amount);
    if (item.status === "ON_HOLD") totals.onHold += Number(item.amount);
    if (item.status === "PAID") totals.paid += Number(item.amount);
  }
  return res.json({ totals, earnings, batches });
}

async function getAdminEarnings(req, res) {
  const profileIds = await prisma.plumberProfile.findMany({ select: { id: true } });
  for (const profile of profileIds) {
    await refreshEarnings(profile.id);
  }
  const profiles = await prisma.plumberProfile.findMany({
    include: { user: { select: { fullName: true } }, earnings: true },
  });
  return res.json(profiles.map((profile) => ({
    plumberProfileId: profile.id,
    plumberName: profile.user.fullName,
    available: profile.earnings.filter((item) => item.status === "AVAILABLE").reduce((sum, item) => sum + Number(item.amount), 0),
    pending: profile.earnings.filter((item) => item.status === "PENDING_VERIFICATION").reduce((sum, item) => sum + Number(item.amount), 0),
    onHold: profile.earnings.filter((item) => item.status === "ON_HOLD").reduce((sum, item) => sum + Number(item.amount), 0),
  })));
}

async function payAvailableEarnings(req, res) {
  const { plumberProfileId, method, referenceNo } = req.body;
  if (!["CASH", "GCASH", "MAYA", "BANK_TRANSFER"].includes(method)) {
    return res.status(400).json({ error: "Choose cash, GCash, Maya, or bank transfer." });
  }
  if (method !== "CASH" && (typeof referenceNo !== "string" || referenceNo.trim().length < 4)) {
    return res.status(400).json({ error: "Enter the payout reference number." });
  }
  const profile = await prisma.plumberProfile.findUnique({ where: { id: plumberProfileId } });
  if (!profile) return res.status(404).json({ error: "Plumber profile not found." });
  await refreshEarnings(plumberProfileId);
  const batch = await prisma.$transaction(async (tx) => {
    const earnings = await tx.plumberEarning.findMany({
      where: { plumberProfileId, status: "AVAILABLE", payoutBatchId: null },
    });
    if (!earnings.length) return null;
    const amount = earnings.reduce((sum, item) => sum + Number(item.amount), 0);
    const created = await tx.payoutBatch.create({
      data: {
        plumberProfileId,
        amount,
        method,
        referenceNo: referenceNo?.trim() || null,
        status: "PAID",
        approvedById: req.user.id,
        approvedAt: new Date(),
        paidAt: new Date(),
      },
    });
    const changed = await tx.plumberEarning.updateMany({
      where: { id: { in: earnings.map((item) => item.id) }, status: "AVAILABLE", payoutBatchId: null },
      data: { status: "PAID", payoutBatchId: created.id },
    });
    if (changed.count !== earnings.length) throw new Error("Payout eligibility changed; reload and try again.");
    return created;
  }, { isolationLevel: "Serializable" });
  if (!batch) return res.status(409).json({ error: "This plumber has no available earnings to pay." });
  await logAction(req.user.id, "PLUMBER_PAYOUT_APPROVED", {
    payoutBatchId: batch.id,
    plumberProfileId,
    amount: batch.amount,
    method,
    referenceNo: batch.referenceNo,
  });
  return res.status(201).json(batch);
}

async function listAuditFlags(req, res) {
  const flags = await prisma.jobAuditFlag.findMany({
    where: req.user.role === "SUPER_ADMIN" ? {} : { isResolved: false },
    include: {
      booking: {
        select: {
          id: true,
          status: true,
          completedAt: true,
          customer: { select: { fullName: true } },
          plumberProfile: { include: { user: { select: { fullName: true } } } },
        },
      },
    },
    orderBy: [{ isResolved: "asc" }, { createdAt: "desc" }],
  });
  return res.json(flags);
}

async function resolveAuditFlag(req, res) {
  const note = typeof req.body.note === "string" ? req.body.note.trim() : "";
  if (note.length < 4) return res.status(400).json({ error: "Add a short review note before clearing this alert." });
  const flag = await prisma.jobAuditFlag.findUnique({ where: { id: req.params.flagId } });
  if (!flag) return res.status(404).json({ error: "Safety alert not found." });
  const resolved = await prisma.$transaction(async (tx) => {
    const updated = await tx.jobAuditFlag.updateMany({
      where: { id: flag.id, isResolved: false },
      data: { isResolved: true, resolvedAt: new Date(), resolvedById: req.user.id, resolutionNote: note },
    });
    if (!updated.count) return false;

    const unresolvedCount = await tx.jobAuditFlag.count({
      where: { bookingId: flag.bookingId, isResolved: false },
    });
    if (!unresolvedCount) {
      await tx.plumberEarning.updateMany({
        where: { bookingId: flag.bookingId, status: "ON_HOLD" },
        data: { status: "PENDING_VERIFICATION" },
      });
    }
    return true;
  });
  if (!resolved) return res.status(409).json({ error: "This safety alert has already been resolved." });
  await logAction(req.user.id, "JOB_AUDIT_FLAG_RESOLVED", { flagId: flag.id, bookingId: flag.bookingId, note });
  return res.json({ success: true });
}

module.exports = {
  getPaymentOptions,
  listAddons,
  updateAddon,
  submitPayment,
  getPaymentSummary,
  listPaymentSubmissions,
  verifyPaymentSubmission,
  getReceiptCheck,
  submitReceiptCheck,
  getPlumberEarnings,
  getAdminEarnings,
  payAvailableEarnings,
  listAuditFlags,
  resolveAuditFlag,
  refreshEarnings,
};
