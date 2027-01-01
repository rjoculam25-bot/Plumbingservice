const prisma = require("../config/db");
const { notifyUser, notifyRole } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");
const paymongo = require("../services/paymongoClient");

/**
 * Installment / financing plans for large jobs.
 *
 * Repiping a house or replacing a water heater can run PHP 20,000+, which is a
 * lot to ask for on the day. A plan splits it into a down payment plus N monthly
 * instalments, each of which becomes its own PayMongo checkout when it falls due.
 *
 * This is *in-house* financing — Safe Hands carries the receivable. That is a
 * deliberate design choice with real consequences: see the lending-regulation
 * note in LAUNCH_CHECKLIST.md before switching this on in production. Offering
 * credit in the Philippines can bring you under SEC lending-company rules and
 * the Truth in Lending Act (RA 3765) disclosure requirements.
 *
 * Money is held in whole centavos throughout; the final instalment absorbs any
 * rounding remainder so the schedule always sums exactly to the financed amount.
 */

const MIN_FINANCEABLE = Number(process.env.INSTALLMENT_MIN_AMOUNT || 10000);
const MIN_DOWN_PAYMENT_PCT = Number(process.env.INSTALLMENT_MIN_DOWN_PCT || 0.2);
const ALLOWED_TERMS = (process.env.INSTALLMENT_TERMS || "3,6,12")
  .split(",")
  .map((t) => Number(t.trim()))
  .filter(Boolean);
// Flat service fee on the financed portion, per term. Not compounding interest —
// a single flat charge is far easier to disclose clearly.
const SERVICE_FEE_PCT = {
  3: Number(process.env.INSTALLMENT_FEE_3 || 0),
  6: Number(process.env.INSTALLMENT_FEE_6 || 3),
  12: Number(process.env.INSTALLMENT_FEE_12 || 6),
};

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function pesosToCentavos(pesos) {
  return Math.round(Number(pesos) * 100);
}

function clientUrl() {
  return process.env.CLIENT_URL || "http://localhost:5173";
}

/**
 * Builds the numbers for a plan without persisting anything.
 * Used both by the customer-facing quote endpoint and by plan creation, so the
 * quote a customer sees is guaranteed to match what they get.
 */
function computePlan(totalAmount, downPaymentAmount, termMonths) {
  const feePct = SERVICE_FEE_PCT[termMonths] ?? 0;
  const financedBase = round2(totalAmount - downPaymentAmount);
  const serviceFee = round2(financedBase * (feePct / 100));
  const financedAmount = round2(financedBase + serviceFee);

  // Work in centavos so the schedule sums exactly.
  const financedCentavos = pesosToCentavos(financedAmount);
  const perMonthCentavos = Math.floor(financedCentavos / termMonths);
  const remainder = financedCentavos - perMonthCentavos * termMonths;

  const schedule = [];
  for (let i = 1; i <= termMonths; i++) {
    // Last instalment soaks up the rounding remainder.
    const centavos = i === termMonths ? perMonthCentavos + remainder : perMonthCentavos;
    const dueDate = new Date();
    dueDate.setMonth(dueDate.getMonth() + i);
    schedule.push({ sequence: i, amount: centavos / 100, dueDate });
  }

  return {
    totalAmount: round2(totalAmount),
    downPaymentAmount: round2(downPaymentAmount),
    interestRatePct: feePct,
    serviceFee,
    financedAmount,
    termMonths,
    monthlyAmount: round2(perMonthCentavos / 100),
    finalMonthAmount: round2((perMonthCentavos + remainder) / 100),
    totalRepayable: round2(downPaymentAmount + financedAmount),
    schedule,
  };
}

/**
 * What a booking would owe in total — the basis for any financing quote.
 */
async function bookingTotal(booking) {
  const charged = booking.transactions
    .filter((t) => t.type === "BOOKING_PAYMENT" && t.providerRefType !== "BALANCE_SESSION")
    .reduce((sum, t) => sum + Number(t.amount), 0);

  if (charged > 0) return charged;
  return booking.costEstimate ? Number(booking.costEstimate.estimateMax) : 0;
}

// ---------------------------------------------------------------------------
// Quote — no commitment, shows the customer the options
// ---------------------------------------------------------------------------

async function getQuote(req, res) {
  try {
    const { bookingId } = req.params;

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { costEstimate: true, transactions: true, installmentPlan: true },
    });

    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (booking.customerId !== req.user.id && req.user.role === "CUSTOMER") {
      return res.status(403).json({ error: "Not your booking" });
    }
    if (booking.installmentPlan) {
      return res.status(409).json({ error: "This booking already has a payment plan" });
    }

    const total = await bookingTotal(booking);

    if (total < MIN_FINANCEABLE) {
      return res.json({
        eligible: false,
        total,
        minimumAmount: MIN_FINANCEABLE,
        reason: `Payment plans are available on jobs of PHP ${MIN_FINANCEABLE.toLocaleString()} or more.`,
      });
    }

    const minDown = round2(total * MIN_DOWN_PAYMENT_PCT);
    const options = ALLOWED_TERMS.map((term) => {
      const plan = computePlan(total, minDown, term);
      return {
        termMonths: term,
        serviceFeePct: plan.interestRatePct,
        serviceFee: plan.serviceFee,
        monthlyAmount: plan.monthlyAmount,
        finalMonthAmount: plan.finalMonthAmount,
        totalRepayable: plan.totalRepayable,
      };
    });

    return res.json({
      eligible: true,
      total,
      minimumDownPayment: minDown,
      minimumDownPaymentPct: MIN_DOWN_PAYMENT_PCT * 100,
      options,
      disclosure:
        "The service fee shown is a one-time flat charge on the financed amount, not compounding interest. " +
        "Missing an instalment may pause future bookings until the balance is settled.",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not build a financing quote" });
  }
}

// ---------------------------------------------------------------------------
// Apply / approve
// ---------------------------------------------------------------------------

async function applyForPlan(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId } = req.params;
    const { termMonths, downPaymentAmount } = req.body;

    if (!ALLOWED_TERMS.includes(Number(termMonths))) {
      return res.status(400).json({ error: `Term must be one of: ${ALLOWED_TERMS.join(", ")} months` });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { costEstimate: true, transactions: true, installmentPlan: true, customer: true },
    });

    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only apply on your own booking" });
    }
    if (booking.installmentPlan) {
      return res.status(409).json({ error: "This booking already has a payment plan" });
    }

    const total = await bookingTotal(booking);
    if (total < MIN_FINANCEABLE) {
      return res.status(400).json({
        error: `Payment plans need a job total of at least PHP ${MIN_FINANCEABLE.toLocaleString()}`,
      });
    }

    const minDown = round2(total * MIN_DOWN_PAYMENT_PCT);
    const down = round2(downPaymentAmount ?? minDown);

    if (down < minDown) {
      return res.status(400).json({
        error: `Down payment must be at least PHP ${minDown.toLocaleString()} (${MIN_DOWN_PAYMENT_PCT * 100}%)`,
      });
    }
    if (down >= total) {
      return res.status(400).json({ error: "Down payment can't cover the whole job — just pay in full instead" });
    }

    const computed = computePlan(total, down, Number(termMonths));

    const plan = await prisma.installmentPlan.create({
      data: {
        bookingId,
        totalAmount: computed.totalAmount,
        downPaymentAmount: computed.downPaymentAmount,
        interestRatePct: computed.interestRatePct,
        financedAmount: computed.financedAmount,
        termMonths: computed.termMonths,
        monthlyAmount: computed.monthlyAmount,
        status: "PENDING_ACTIVATION",
        installments: {
          create: computed.schedule.map((s) => ({
            sequence: s.sequence,
            amount: s.amount,
            dueDate: s.dueDate,
          })),
        },
      },
      include: { installments: { orderBy: { sequence: "asc" } } },
    });

    await notifyRole(
      io,
      "ADMIN",
      "GENERAL",
      "Payment plan awaiting approval",
      `${booking.customer.fullName} applied for a ${termMonths}-month plan on a PHP ${total.toLocaleString()} job.`
    );

    await logAction(req.user.id, "INSTALLMENT_PLAN_REQUESTED", {
      bookingId,
      planId: plan.id,
      termMonths,
      total,
    });

    return res.status(201).json({
      plan,
      message: "Your payment plan request is with our team. We'll confirm within one business day.",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not submit the payment plan request" });
  }
}

async function approvePlan(req, res) {
  try {
    const io = req.app.get("io");
    const { planId } = req.params;
    const { approve, reason } = req.body;

    const plan = await prisma.installmentPlan.findUnique({
      where: { id: planId },
      include: { booking: { include: { customer: true } }, installments: true },
    });

    if (!plan) return res.status(404).json({ error: "Payment plan not found" });
    if (plan.status !== "PENDING_ACTIVATION") {
      return res.status(400).json({ error: `This plan is already ${plan.status.toLowerCase()}` });
    }

    if (approve === false) {
      const rejected = await prisma.installmentPlan.update({
        where: { id: planId },
        data: { status: "CANCELLED" },
      });

      await notifyUser(
        io,
        plan.booking.customerId,
        "GENERAL",
        "Payment plan not approved",
        reason || "We weren't able to approve a payment plan for this booking. The balance is payable as usual."
      );
      await logAction(req.user.id, "INSTALLMENT_PLAN_REJECTED", { planId, reason });
      return res.json(rejected);
    }

    // Approving creates the first instalment's due row as DUE so it's immediately payable.
    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.installmentPlan.update({
        where: { id: planId },
        data: {
          status: "ACTIVE",
          approvedById: req.user.id,
          approvedAt: new Date(),
        },
      });

      const first = plan.installments.sort((a, b) => a.sequence - b.sequence)[0];
      if (first) {
        await tx.installment.update({ where: { id: first.id }, data: { status: "DUE" } });
      }
      return p;
    });

    await notifyUser(
      io,
      plan.booking.customerId,
      "GENERAL",
      "Payment plan approved",
      `Your ${plan.termMonths}-month payment plan is active. The first instalment of PHP ${Number(
        plan.monthlyAmount
      ).toLocaleString()} is now payable from your dashboard.`,
      { ctaUrl: `${clientUrl()}/customer/bookings`, ctaLabel: "View Plan" }
    );

    await logAction(req.user.id, "INSTALLMENT_PLAN_APPROVED", { planId });
    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not approve the payment plan" });
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function getPlanForBooking(req, res) {
  try {
    const { bookingId } = req.params;
    const plan = await prisma.installmentPlan.findUnique({
      where: { bookingId },
      include: {
        installments: { orderBy: { sequence: "asc" }, include: { transaction: true } },
        booking: { select: { customerId: true } },
      },
    });

    if (!plan) return res.status(404).json({ error: "No payment plan on this booking" });

    const isStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN"].includes(req.user.role);
    if (!isStaff && plan.booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "Not your payment plan" });
    }

    const paid = plan.installments.filter((i) => i.status === "PAID");
    const remaining = plan.installments.filter((i) => i.status !== "PAID" && i.status !== "WAIVED");

    return res.json({
      ...plan,
      progress: {
        paidCount: paid.length,
        totalCount: plan.installments.length,
        paidAmount: paid.reduce((s, i) => s + Number(i.amount), 0),
        remainingAmount: remaining.reduce((s, i) => s + Number(i.amount), 0),
        nextDue: remaining.sort((a, b) => a.dueDate - b.dueDate)[0] || null,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load the payment plan" });
  }
}

async function listPlans(req, res) {
  try {
    const { status } = req.query;
    const where = status ? { status } : {};

    const plans = await prisma.installmentPlan.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        booking: {
          select: {
            id: true,
            serviceAddress: true,
            customer: { select: { fullName: true, email: true, phone: true } },
            serviceCategory: { select: { name: true } },
          },
        },
        installments: { orderBy: { sequence: "asc" } },
      },
    });

    return res.json(
      plans.map((p) => {
        const overdue = p.installments.filter((i) => i.status === "OVERDUE");
        return {
          ...p,
          overdueCount: overdue.length,
          overdueAmount: overdue.reduce((s, i) => s + Number(i.amount), 0),
        };
      })
    );
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load payment plans" });
  }
}

// ---------------------------------------------------------------------------
// Paying an instalment
// ---------------------------------------------------------------------------

async function createInstallmentCheckout(req, res) {
  try {
    const { installmentId } = req.params;

    const installment = await prisma.installment.findUnique({
      where: { id: installmentId },
      include: {
        plan: {
          include: {
            booking: { include: { customer: true, serviceCategory: true } },
          },
        },
        transaction: true,
      },
    });

    if (!installment) return res.status(404).json({ error: "Instalment not found" });

    const booking = installment.plan.booking;
    if (booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "Not your instalment" });
    }
    if (installment.plan.status !== "ACTIVE") {
      return res.status(400).json({ error: "This payment plan isn't active" });
    }
    if (installment.status === "PAID") {
      return res.status(400).json({ error: "This instalment is already paid" });
    }
    if (installment.status === "WAIVED") {
      return res.status(400).json({ error: "This instalment has been waived" });
    }

    // Reuse a live checkout session rather than spawning duplicates on retry.
    if (installment.transaction?.providerRef && installment.transaction.paymentStatus === "UNPAID") {
      try {
        const existing = await paymongo.retrieveCheckoutSession(installment.transaction.providerRef);
        if (existing.attributes.status === "active" && existing.attributes.checkout_url) {
          return res.json({
            checkoutUrl: existing.attributes.checkout_url,
            amount: Number(installment.amount),
          });
        }
      } catch {
        // fall through and create a fresh session
      }
    }

    const amount = Number(installment.amount);
    const session = await paymongo.createCheckoutSession({
      amountCentavos: pesosToCentavos(amount),
      description: `Instalment ${installment.sequence} of ${installment.plan.termMonths} — ${booking.serviceCategory.name}`,
      referenceNumber: `INSTALLMENT-${installment.id}`,
      successUrl: `${clientUrl()}/customer/bookings?payment=success&type=installment&bookingId=${booking.id}`,
      cancelUrl: `${clientUrl()}/customer/bookings?payment=cancelled&type=installment&bookingId=${booking.id}`,
      customerEmail: booking.customer.email,
      customerName: booking.customer.fullName,
      metadata: {
        bookingId: booking.id,
        installmentId: installment.id,
        refType: "INSTALLMENT",
      },
    });

    // One transaction row per instalment, linked 1:1 so the webhook can find it.
    if (installment.transaction) {
      await prisma.transaction.update({
        where: { id: installment.transaction.id },
        data: { providerRef: session.id, metadata: { checkoutSessionId: session.id } },
      });
    } else {
      await prisma.transaction.create({
        data: {
          bookingId: booking.id,
          installmentId: installment.id,
          type: "BOOKING_PAYMENT",
          amount,
          method: "ONLINE",
          paymentStatus: "UNPAID",
          description: `Instalment ${installment.sequence}/${installment.plan.termMonths} for booking ${booking.id}`,
          provider: "paymongo",
          providerRefType: "INSTALLMENT",
          providerRef: session.id,
          metadata: { checkoutSessionId: session.id },
        },
      });
    }

    await logAction(req.user.id, "INSTALLMENT_CHECKOUT_CREATED", {
      installmentId,
      planId: installment.planId,
      amount,
    });

    return res.json({ checkoutUrl: session.attributes.checkout_url, amount });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "Could not start the instalment payment" });
  }
}

/**
 * Called by the PayMongo webhook once an instalment checkout is paid.
 * Exported rather than routed — there's no HTTP endpoint for this.
 */
async function markInstallmentPaid(io, installmentId, paidAt, paymentIntentId) {
  const installment = await prisma.installment.findUnique({
    where: { id: installmentId },
    include: {
      plan: { include: { booking: { include: { customer: true } }, installments: true } },
      transaction: true,
    },
  });

  if (!installment || installment.status === "PAID") return null;

  const siblings = installment.plan.installments;
  const next = siblings
    .filter((i) => i.sequence > installment.sequence && i.status === "SCHEDULED")
    .sort((a, b) => a.sequence - b.sequence)[0];

  const allOthersSettled = siblings
    .filter((i) => i.id !== installment.id)
    .every((i) => ["PAID", "WAIVED"].includes(i.status));

  await prisma.$transaction(async (tx) => {
    await tx.installment.update({
      where: { id: installment.id },
      data: { status: "PAID", paidAt },
    });

    if (installment.transaction) {
      await tx.transaction.update({
        where: { id: installment.transaction.id },
        data: { paymentStatus: "PAID", paidAt, paymentIntentId },
      });
    }

    // Open up the next instalment so it's immediately payable.
    if (next) {
      await tx.installment.update({ where: { id: next.id }, data: { status: "DUE" } });
    }

    if (allOthersSettled) {
      await tx.installmentPlan.update({
        where: { id: installment.planId },
        data: { status: "COMPLETED", completedAt: paidAt },
      });
      await tx.booking.update({
        where: { id: installment.plan.bookingId },
        data: { balancePaid: true, balancePaidAt: paidAt },
      });
    }
  });

  const customerId = installment.plan.booking.customerId;
  await notifyUser(
    io,
    customerId,
    "PAYMENT_CONFIRMATION",
    allOthersSettled ? "Payment plan complete" : "Instalment received",
    allOthersSettled
      ? "That was your final instalment — your payment plan is fully settled. Thank you!"
      : `We've received instalment ${installment.sequence} of ${installment.plan.termMonths}. ${
          next ? `The next one is due ${new Date(next.dueDate).toLocaleDateString()}.` : ""
        }`
  );

  return installment;
}

/**
 * Nightly job: flips overdue instalments and nudges the customer.
 * Wire this to a cron (see scripts/runScheduledJobs.js).
 */
async function processOverdueInstallments(io) {
  const now = new Date();

  const overdue = await prisma.installment.findMany({
    where: {
      status: { in: ["DUE", "SCHEDULED"] },
      dueDate: { lt: now },
      plan: { status: "ACTIVE" },
    },
    include: { plan: { include: { booking: { select: { customerId: true, id: true } } } } },
  });

  for (const inst of overdue) {
    // eslint-disable-next-line no-await-in-loop
    await prisma.installment.update({ where: { id: inst.id }, data: { status: "OVERDUE" } });

    // eslint-disable-next-line no-await-in-loop
    await notifyUser(
      io,
      inst.plan.booking.customerId,
      "INSTALLMENT_DUE",
      "Instalment overdue",
      `Instalment ${inst.sequence} of PHP ${Number(inst.amount).toLocaleString()} was due on ${new Date(
        inst.dueDate
      ).toLocaleDateString()}. You can settle it from your dashboard.`,
      { smsText: `Instalment ${inst.sequence} (PHP ${Number(inst.amount).toLocaleString()}) is overdue.` }
    );
  }

  // Reminder three days ahead of the due date, once per instalment.
  const soon = new Date(now.getTime() + 3 * 86400000);
  const upcoming = await prisma.installment.findMany({
    where: {
      status: "DUE",
      dueDate: { gte: now, lte: soon },
      remindedAt: null,
      plan: { status: "ACTIVE" },
    },
    include: { plan: { include: { booking: { select: { customerId: true } } } } },
  });

  for (const inst of upcoming) {
    // eslint-disable-next-line no-await-in-loop
    await notifyUser(
      io,
      inst.plan.booking.customerId,
      "INSTALLMENT_DUE",
      "Instalment due soon",
      `Instalment ${inst.sequence} of PHP ${Number(inst.amount).toLocaleString()} is due on ${new Date(
        inst.dueDate
      ).toLocaleDateString()}.`
    );
    // eslint-disable-next-line no-await-in-loop
    await prisma.installment.update({ where: { id: inst.id }, data: { remindedAt: now } });
  }

  return { markedOverdue: overdue.length, remindersSent: upcoming.length };
}

/** Staff can waive an instalment (goodwill, or as a dispute resolution). */
async function waiveInstallment(req, res) {
  try {
    const { installmentId } = req.params;
    const { reason } = req.body;

    const installment = await prisma.installment.findUnique({
      where: { id: installmentId },
      include: { plan: { include: { booking: true } } },
    });
    if (!installment) return res.status(404).json({ error: "Instalment not found" });
    if (installment.status === "PAID") {
      return res.status(400).json({ error: "This instalment has already been paid" });
    }

    const updated = await prisma.installment.update({
      where: { id: installmentId },
      data: { status: "WAIVED" },
    });

    await logAction(req.user.id, "INSTALLMENT_WAIVED", { installmentId, reason });
    await notifyUser(
      req.app.get("io"),
      installment.plan.booking.customerId,
      "GENERAL",
      "Instalment waived",
      `Instalment ${installment.sequence} of PHP ${Number(installment.amount).toLocaleString()} has been waived. ${reason || ""}`.trim()
    );

    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not waive the instalment" });
  }
}

module.exports = {
  getQuote,
  applyForPlan,
  approvePlan,
  getPlanForBooking,
  listPlans,
  createInstallmentCheckout,
  waiveInstallment,
  markInstallmentPaid,
  processOverdueInstallments,
  computePlan,
};
