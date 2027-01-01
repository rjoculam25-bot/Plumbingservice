const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");
const { sendRefundEmail } = require("../utils/email");
const paymongo = require("../services/paymongoClient");
const { nextDocumentNo } = require("../services/documentNumber");

/**
 * Refunds.
 *
 * A refund never edits the original payment row's amount — that would destroy the
 * audit trail. Instead it:
 *   1. creates a new Transaction of type REFUND (negative movement of cash), and
 *   2. annotates the original row with refundedAmount / refundedAt / reason.
 *
 * So "what did this customer actually pay us, net" is `sum(BOOKING_PAYMENT) -
 * sum(REFUND)`, and "was this specific payment refunded" is a single-row lookup.
 *
 * Online payments are pushed to PayMongo. Cash payments have no gateway to call,
 * so they're recorded as an obligation for the team to settle by hand — the
 * response says which of the two happened.
 */

function pesosToCentavos(pesos) {
  return Math.round(Number(pesos) * 100);
}

/**
 * How much of a given transaction is still refundable.
 */
function refundableRemaining(txn) {
  return Number(txn.amount) - Number(txn.refundedAmount || 0);
}

/**
 * Lists every settled payment on a booking with its refund headroom, so the
 * admin UI can show what's actually refundable before anyone clicks a button.
 */
async function getRefundableTransactions(req, res) {
  try {
    const { bookingId } = req.params;

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { customer: { select: { fullName: true, email: true } } },
    });
    if (!booking) return res.status(404).json({ error: "Booking not found" });

    const transactions = await prisma.transaction.findMany({
      where: {
        bookingId,
        type: "BOOKING_PAYMENT",
        paymentStatus: { in: ["PAID", "PARTIAL"] },
        // The zero-amount bookkeeping row that holds a balance checkout session
        // isn't a real payment and can't be refunded.
        NOT: { providerRefType: "BALANCE_SESSION" },
      },
      orderBy: { createdAt: "asc" },
    });

    const rows = transactions
      .map((t) => ({
        id: t.id,
        documentNo: t.documentNo,
        description: t.description,
        amount: Number(t.amount),
        method: t.method,
        paidAt: t.paidAt,
        refundedAmount: Number(t.refundedAmount || 0),
        refundable: refundableRemaining(t),
        isOnline: t.method === "ONLINE",
      }))
      .filter((r) => r.amount > 0);

    const refunds = await prisma.transaction.findMany({
      where: { bookingId, type: "REFUND" },
      orderBy: { createdAt: "desc" },
    });

    return res.json({
      booking: {
        id: booking.id,
        customerName: booking.customer.fullName,
        depositPaid: booking.depositPaid,
        balancePaid: booking.balancePaid,
      },
      transactions: rows,
      totalRefundable: rows.reduce((s, r) => s + r.refundable, 0),
      refunds,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load refundable payments" });
  }
}

/**
 * Issues a refund against one settled payment.
 *
 * Body: { transactionId, amount?, reason, disputeId? }
 * Omitting `amount` refunds the full remaining balance of that payment.
 */
async function issueRefund(req, res) {
  const io = req.app.get("io");

  try {
    const { transactionId, amount, reason, disputeId } = req.body;

    const original = await prisma.transaction.findUnique({
      where: { id: transactionId },
      include: {
        booking: { include: { customer: true, serviceCategory: true } },
      },
    });

    if (!original) return res.status(404).json({ error: "Payment not found" });
    if (original.type !== "BOOKING_PAYMENT") {
      return res.status(400).json({ error: "Only customer payments can be refunded" });
    }
    if (original.paymentStatus !== "PAID" && original.paymentStatus !== "PARTIAL") {
      return res.status(400).json({ error: "This payment hasn't settled, so there's nothing to refund" });
    }

    const remaining = refundableRemaining(original);
    if (remaining <= 0) {
      return res.status(400).json({ error: "This payment has already been fully refunded" });
    }

    const refundAmount = amount != null ? Number(amount) : remaining;
    if (refundAmount <= 0) {
      return res.status(400).json({ error: "Refund amount must be greater than zero" });
    }
    if (refundAmount > remaining + 0.001) {
      return res.status(400).json({
        error: `You can refund at most PHP ${remaining.toLocaleString()} on this payment`,
      });
    }

    // --- Move the money (online only) ---
    let providerRefundId = null;
    let gatewayStatus = null;

    if (original.method === "ONLINE") {
      const paymentId = await paymongo.resolvePaymentId({
        paymentIntentId: original.paymentIntentId,
        checkoutSessionId: original.providerRef,
      });

      if (!paymentId) {
        return res.status(422).json({
          error:
            "Couldn't locate this payment at PayMongo, so it can't be refunded automatically. " +
            "Refund it from the PayMongo dashboard, then record it here as a cash refund.",
        });
      }

      try {
        const refund = await paymongo.createRefund({
          paymentId,
          amountCentavos: pesosToCentavos(refundAmount),
          reason: "requested_by_customer",
          metadata: {
            bookingId: original.bookingId,
            transactionId: original.id,
            disputeId: disputeId || null,
            businessReason: reason,
          },
        });
        providerRefundId = refund.id;
        gatewayStatus = refund.attributes?.status || null;
      } catch (err) {
        console.error("PayMongo refund failed:", err.message);
        // Nothing has been written yet, so the failure is clean — no orphaned rows.
        return res.status(502).json({
          error: `PayMongo rejected the refund: ${err.message}`,
        });
      }
    }

    // --- Record it ---
    const now = new Date();
    const newRefundedTotal = Number(original.refundedAmount || 0) + refundAmount;
    const fullyRefunded = newRefundedTotal >= Number(original.amount) - 0.001;

    const result = await prisma.$transaction(async (tx) => {
      const documentNo = await nextDocumentNo(tx, "REFUND", now);

      const refundTxn = await tx.transaction.create({
        data: {
          bookingId: original.bookingId,
          type: "REFUND",
          amount: refundAmount,
          method: original.method,
          paymentStatus: "PAID",
          description: `Refund of ${original.description || "payment"} — ${reason}`,
          provider: original.method === "ONLINE" ? "paymongo" : null,
          providerRefundId,
          refundOfTransactionId: original.id,
          refundedByUserId: req.user.id,
          refundReason: reason,
          documentNo,
          paidAt: now,
          metadata: {
            disputeId: disputeId || null,
            gatewayStatus,
            // Cash refunds still need a human to hand money over; flag it so the
            // finance report can show what's outstanding.
            settlement: original.method === "ONLINE" ? "gateway" : "manual_pending",
          },
        },
      });

      await tx.transaction.update({
        where: { id: original.id },
        data: {
          refundedAmount: newRefundedTotal,
          refundedAt: now,
          refundReason: reason,
          refundedByUserId: req.user.id,
          providerRefundId,
          paymentStatus: fullyRefunded ? "REFUNDED" : original.paymentStatus,
        },
      });

      // If the deposit was fully clawed back, the booking is no longer "paid".
      if (fullyRefunded && original.providerRefType === "DEPOSIT") {
        await tx.booking.update({
          where: { id: original.bookingId },
          data: { depositPaid: false },
        });
      }

      return refundTxn;
    });

    // --- Tell everyone ---
    const customer = original.booking.customer;

    await notifyUser(
      io,
      customer.id,
      "REFUND_ISSUED",
      "Refund issued",
      `We've issued a refund of PHP ${refundAmount.toLocaleString()} on your booking. ${
        original.method === "ONLINE"
          ? "It should appear on your original payment method within 5–10 banking days."
          : "Our team will arrange the cash refund with you."
      }`,
      { smsText: `A refund of PHP ${refundAmount.toLocaleString()} has been issued on your booking.` }
    );

    sendRefundEmail({
      to: customer.email,
      fullName: customer.fullName,
      amount: refundAmount,
      reason,
      documentNo: result.documentNo,
      method: original.method,
      bookingId: original.bookingId,
    }).catch((err) => console.error("Refund email failed:", err.message));

    // Keep the dispute record in step when the refund came out of a complaint.
    if (disputeId) {
      await prisma.disputeMessage.create({
        data: {
          disputeId,
          authorId: req.user.id,
          body: `Refund of PHP ${refundAmount.toLocaleString()} issued (${result.documentNo}).`,
        },
      }).catch((err) => console.error("Could not append refund note to dispute:", err.message));
    }

    await logAction(req.user.id, "REFUND_ISSUED", {
      bookingId: original.bookingId,
      originalTransactionId: original.id,
      refundTransactionId: result.id,
      amount: refundAmount,
      method: original.method,
      providerRefundId,
      disputeId: disputeId || null,
    });

    return res.status(201).json({
      refund: result,
      settledVia: original.method === "ONLINE" ? "paymongo" : "manual",
      message:
        original.method === "ONLINE"
          ? "Refund sent to PayMongo. It settles back to the customer's card or wallet in 5–10 banking days."
          : "Cash refund recorded. Remember to hand the money over and keep the signed acknowledgement.",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not issue the refund" });
  }
}

/**
 * Refund register for the finance dashboard.
 */
async function listRefunds(req, res) {
  try {
    const { from, to } = req.query;
    const where = { type: "REFUND" };

    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }

    const refunds = await prisma.transaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        booking: {
          select: {
            id: true,
            serviceAddress: true,
            customer: { select: { fullName: true, email: true } },
            serviceCategory: { select: { name: true } },
          },
        },
      },
    });

    const total = refunds.reduce((sum, r) => sum + Number(r.amount), 0);
    const pendingManual = refunds.filter((r) => r.metadata?.settlement === "manual_pending");

    return res.json({
      refunds,
      total,
      pendingManualCount: pendingManual.length,
      pendingManualTotal: pendingManual.reduce((s, r) => s + Number(r.amount), 0),
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not load refunds" });
  }
}

/**
 * Marks a cash refund as physically handed over.
 */
async function markRefundSettled(req, res) {
  try {
    const { refundId } = req.params;
    const refund = await prisma.transaction.findUnique({ where: { id: refundId } });

    if (!refund || refund.type !== "REFUND") {
      return res.status(404).json({ error: "Refund not found" });
    }
    if (refund.metadata?.settlement !== "manual_pending") {
      return res.status(400).json({ error: "This refund doesn't need manual settlement" });
    }

    const updated = await prisma.transaction.update({
      where: { id: refundId },
      data: {
        metadata: {
          ...(refund.metadata || {}),
          settlement: "manual_settled",
          settledAt: new Date().toISOString(),
          settledByUserId: req.user.id,
        },
      },
    });

    await logAction(req.user.id, "REFUND_MANUALLY_SETTLED", { refundId });
    return res.json(updated);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not mark the refund as settled" });
  }
}

module.exports = {
  getRefundableTransactions,
  issueRefund,
  listRefunds,
  markRefundSettled,
};
