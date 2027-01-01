const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");
const { sendReceiptEmail } = require("../utils/email");
const paymongo = require("../services/paymongoClient");
const { assignDocumentNo } = require("../services/documentNumber");
const { markInstallmentPaid } = require("./installmentController");

const DEPOSIT_PERCENTAGE = Number(process.env.DEPOSIT_PERCENTAGE || 0.3); // 30% default
const MIN_DEPOSIT = 200; // ₱200 floor so tiny estimates don't produce a near-zero deposit

function pesosToCentavos(pesos) {
  return Math.round(Number(pesos) * 100);
}

function clientUrl() {
  return process.env.CLIENT_URL || "http://localhost:5173";
}

// ---------------------------------------------------------------------------
// STEP: Customer pays a deposit right after finalizing schedule/address/plumber.
// A booking is not eligible for the operator queue until depositPaid = true
// (see bookingController.getPendingBookings).
// ---------------------------------------------------------------------------
async function createDepositCheckout(req, res) {
  try {
    const { bookingId } = req.params;
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { costEstimate: true, customer: true, serviceCategory: true },
    });

    if (!booking || booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only pay for your own booking" });
    }
    if (!booking.costEstimate?.customerApproved) {
      return res.status(400).json({ error: "Approve the cost estimate before paying the deposit" });
    }
    if (!booking.serviceAddress || !booking.scheduledTimeWindow) {
      return res.status(400).json({ error: "Finalize your schedule and address before paying the deposit" });
    }
    if (booking.depositPaid) {
      return res.status(400).json({ error: "Deposit has already been paid for this booking" });
    }

    const depositAmount = Math.max(
      MIN_DEPOSIT,
      Math.round(Number(booking.costEstimate.estimateMin) * DEPOSIT_PERCENTAGE)
    );

    // Reuse an existing pending checkout session if one was already created and hasn't expired,
    // so retrying doesn't spawn duplicate PayMongo sessions for the same booking.
    const existing = await prisma.transaction.findFirst({
      where: { bookingId, providerRefType: "DEPOSIT", paymentStatus: "UNPAID" },
      orderBy: { createdAt: "desc" },
    });
    if (existing?.providerRef) {
      try {
        const session = await paymongo.retrieveCheckoutSession(existing.providerRef);
        if (session.attributes.status === "active" && session.attributes.checkout_url) {
          return res.json({ checkoutUrl: session.attributes.checkout_url, amount: depositAmount });
        }
      } catch {
        // fall through and create a new session if the old one can't be retrieved
      }
    }

    const session = await paymongo.createCheckoutSession({
      amountCentavos: pesosToCentavos(depositAmount),
      description: `Booking deposit — ${booking.serviceCategory.name}`,
      referenceNumber: `DEPOSIT-${booking.id}`,
      successUrl: `${clientUrl()}/customer/bookings?payment=success&type=deposit&bookingId=${booking.id}`,
      cancelUrl: `${clientUrl()}/customer/bookings?payment=cancelled&type=deposit&bookingId=${booking.id}`,
      customerEmail: booking.customer.email,
      customerName: booking.customer.fullName,
      metadata: { bookingId: booking.id, refType: "DEPOSIT" },
    });

    await prisma.$transaction([
      prisma.transaction.create({
        data: {
          bookingId: booking.id,
          type: "BOOKING_PAYMENT",
          amount: depositAmount,
          method: "ONLINE",
          paymentStatus: "UNPAID",
          description: `Deposit for booking ${booking.id}`,
          provider: "paymongo",
          providerRefType: "DEPOSIT",
          providerRef: session.id,
          metadata: { checkoutSessionId: session.id },
        },
      }),
      prisma.booking.update({ where: { id: booking.id }, data: { depositAmount } }),
    ]);

    await logAction(req.user.id, "DEPOSIT_CHECKOUT_CREATED", { bookingId: booking.id, depositAmount });
    return res.json({ checkoutUrl: session.attributes.checkout_url, amount: depositAmount });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "Failed to start deposit payment" });
  }
}

// ---------------------------------------------------------------------------
// STEP: After job completion, customer pays the remaining balance online.
// Bundles the base balance (estimate - deposit) plus any approved, unpaid
// change-order transactions into a single checkout amount.
// ---------------------------------------------------------------------------
async function createBalanceCheckout(req, res) {
  try {
    const { bookingId } = req.params;
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { customer: true, serviceCategory: true },
    });

    if (!booking || booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only pay for your own booking" });
    }
    if (booking.status !== "COMPLETED") {
      return res.status(400).json({ error: "Balance can only be paid once the job is completed" });
    }
    if (booking.balancePaid) {
      return res.status(400).json({ error: "Balance has already been settled for this booking" });
    }
    const pendingSubmission = await prisma.paymentSubmission.findFirst({
      where: { bookingId, status: "PENDING" },
      select: { id: true },
    });
    if (pendingSubmission) {
      return res.status(409).json({ error: "A transfer reference is awaiting verification. Wait for the company before paying another way." });
    }

    const unpaidTxns = await prisma.transaction.findMany({
      where: {
        bookingId,
        type: "BOOKING_PAYMENT",
        paymentStatus: "UNPAID",
        NOT: { providerRefType: { in: ["DEPOSIT", "BALANCE_SESSION", "BALANCE_SESSION_EXPIRED"] } },
      },
    });

    const totalDue = unpaidTxns.reduce((sum, t) => sum + Number(t.amount), 0);
    if (totalDue <= 0) {
      return res.status(400).json({ error: "There is no outstanding balance to pay" });
    }

    const existingSession = await prisma.transaction.findFirst({
      where: { bookingId, providerRefType: "BALANCE_SESSION", paymentStatus: "UNPAID" },
      orderBy: { createdAt: "desc" },
    });
    if (existingSession?.providerRef) {
      try {
        const existingCheckout = await paymongo.retrieveCheckoutSession(existingSession.providerRef);
        if (existingCheckout.attributes.status === "active" && existingCheckout.attributes.checkout_url) {
          return res.json({ checkoutUrl: existingCheckout.attributes.checkout_url, amount: totalDue });
        }
        await prisma.transaction.update({
          where: { id: existingSession.id },
          data: { providerRefType: "BALANCE_SESSION_EXPIRED" },
        });
      } catch (err) {
        console.error("Could not verify the existing balance checkout:", err.message);
        return res.status(503).json({ error: "We could not check the previous payment link. Please try again shortly." });
      }
    }

    const session = await paymongo.createCheckoutSession({
      amountCentavos: pesosToCentavos(totalDue),
      description: `Remaining balance — ${booking.serviceCategory.name}`,
      referenceNumber: `BALANCE-${booking.id}`,
      successUrl: `${clientUrl()}/customer/bookings?payment=success&type=balance&bookingId=${booking.id}`,
      cancelUrl: `${clientUrl()}/customer/bookings?payment=cancelled&type=balance&bookingId=${booking.id}`,
      customerEmail: booking.customer.email,
      customerName: booking.customer.fullName,
      metadata: { bookingId: booking.id, refType: "BALANCE", transactionIds: unpaidTxns.map((t) => t.id) },
    });

    // The session row carries the transaction IDs; leave each charge's original
    // type intact so refunds and reports retain the right accounting category.
    await prisma.transaction.create({
      data: {
        bookingId: booking.id,
        type: "BOOKING_PAYMENT",
        amount: 0,
        paymentStatus: "UNPAID",
        description: `Balance checkout session for booking ${booking.id}`,
        provider: "paymongo",
        providerRefType: "BALANCE_SESSION",
        providerRef: session.id,
        metadata: { transactionIds: unpaidTxns.map((t) => t.id) },
      },
    });

    await logAction(req.user.id, "BALANCE_CHECKOUT_CREATED", { bookingId: booking.id, totalDue });
    return res.json({ checkoutUrl: session.attributes.checkout_url, amount: totalDue });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || "Failed to start balance payment" });
  }
}

// ---------------------------------------------------------------------------
// Operator/Plumber marks the balance as settled in cash on-site.
// ---------------------------------------------------------------------------
async function markCashPayment(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId } = req.params;

    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (booking.status !== "COMPLETED") {
      return res.status(409).json({ error: "Use the signed cash-payment step on the plumber’s job screen before completing the job." });
    }
    if (!booking.cashSignatureUrl) {
      return res.status(400).json({ error: "The customer must sign for the exact cash amount before it can be recorded." });
    }
    if (booking.balancePaid) return res.status(400).json({ error: "Balance already settled" });
    const pendingSubmission = await prisma.paymentSubmission.findFirst({
      where: { bookingId, status: "PENDING" },
      select: { id: true },
    });
    if (pendingSubmission) {
      return res.status(409).json({ error: "A transfer reference is awaiting verification. Do not record cash as well." });
    }
    const pendingCheckout = await prisma.transaction.findFirst({
      where: { bookingId, providerRefType: "BALANCE_SESSION", paymentStatus: "UNPAID" },
      select: { id: true },
    });
    if (pendingCheckout) {
      return res.status(409).json({ error: "A company payment link is still open. Confirm or cancel it before recording cash." });
    }

    const unpaidTxns = await prisma.transaction.findMany({
      where: { bookingId, type: "BOOKING_PAYMENT", paymentStatus: "UNPAID", NOT: { providerRefType: "DEPOSIT" } },
    });
    if (!unpaidTxns.length) {
      return res.status(400).json({ error: "There is no outstanding balance to mark as paid" });
    }
    const totalDue = unpaidTxns.reduce((sum, t) => sum + Number(t.amount), 0);
    if (totalDue <= 0) return res.status(400).json({ error: "There is no outstanding cash balance to record." });
    const now = new Date();

    const payableTxns = unpaidTxns.filter((item) => item.providerRefType !== "BALANCE_SESSION");
    let recorded;
    try {
      recorded = await prisma.$transaction(async (tx) => {
        const claimed = await tx.booking.updateMany({
          where: { id: bookingId, status: "COMPLETED", balancePaid: false },
          data: { balancePaid: true, balancePaidAt: now },
        });
        if (!claimed.count) return false;

        const updated = await tx.transaction.updateMany({
          where: {
            id: { in: payableTxns.map((item) => item.id) },
            paymentStatus: "UNPAID",
          },
          data: { paymentStatus: "PAID", method: "CASH", paidAt: now },
        });
        if (updated.count !== payableTxns.length) {
          throw new Error("The outstanding cash balance changed; reload and try again.");
        }
        return true;
      }, { isolationLevel: "Serializable" });
    } catch (transactionError) {
      if (transactionError.code === "P2034") {
        return res.status(409).json({ error: "The payment changed while it was being recorded. Refresh and try again." });
      }
      throw transactionError;
    }
    if (!recorded) return res.status(409).json({ error: "This balance was already settled. Refresh the job record." });

    // Cash payments get receipt numbers from the same series as online ones, so
    // the document register stays continuous regardless of how the money arrived.
    for (const t of payableTxns) {
      // eslint-disable-next-line no-await-in-loop
      await assignDocumentNo(t.id, "RECEIPT").catch((err) =>
        console.error("Could not assign receipt number:", err.message)
      );
    }

    await notifyUser(io, booking.customerId, "PAYMENT_CONFIRMATION", "Payment Received",
      `We've recorded your cash payment of ₱${totalDue.toLocaleString()}. Thank you!`);
    await logAction(req.user.id, "BALANCE_MARKED_CASH", { bookingId, totalDue });

    return res.json({ success: true, amount: totalDue });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to record cash payment" });
  }
}

// ---------------------------------------------------------------------------
// Read-only: payment summary for a booking (used by the customer's My Bookings page
// and by the operator when following up on outstanding balances).
// ---------------------------------------------------------------------------
async function getPaymentStatus(req, res) {
  try {
    const { bookingId } = req.params;
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return res.status(404).json({ error: "Booking not found" });
    if (req.user.role === "CUSTOMER" && booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "Not your booking" });
    }

    const transactions = await prisma.transaction.findMany({
      where: { bookingId, type: "BOOKING_PAYMENT", NOT: { providerRefType: "BALANCE_SESSION" } },
      orderBy: { createdAt: "asc" },
    });

    const outstandingBalance = transactions
      .filter((t) => t.paymentStatus === "UNPAID" && t.providerRefType !== "DEPOSIT")
      .reduce((sum, t) => sum + Number(t.amount), 0);

    return res.json({
      depositAmount: booking.depositAmount,
      depositPaid: booking.depositPaid,
      depositPaidAt: booking.depositPaidAt,
      balancePaid: booking.balancePaid,
      balancePaidAt: booking.balancePaidAt,
      outstandingBalance,
      transactions,
    });
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch payment status" });
  }
}

// ---------------------------------------------------------------------------
// PayMongo webhook — public endpoint, verified via HMAC signature.
// Mounted with express.raw() in server.js so we can verify the exact bytes sent.
// ---------------------------------------------------------------------------
async function handleWebhook(req, res) {
  const io = req.app.get("io");
  try {
    const signatureHeader = req.headers["paymongo-signature"];
    const rawBody = req.body; // Buffer, thanks to express.raw()
    const valid = paymongo.verifyWebhookSignature(
      rawBody.toString("utf8"),
      signatureHeader,
      process.env.PAYMONGO_WEBHOOK_SECRET
    );

    if (!valid) {
      console.warn("Rejected PayMongo webhook: invalid signature");
      return res.status(401).json({ error: "Invalid signature" });
    }

    const event = JSON.parse(rawBody.toString("utf8"));
    const eventType = event?.data?.attributes?.type;
    const resource = event?.data?.attributes?.data;

    // We only care about a checkout session finishing successfully.
    if (eventType !== "checkout_session.payment.paid") {
      return res.json({ received: true, ignored: eventType });
    }

    const checkoutSessionId = resource?.id;
    if (!checkoutSessionId) return res.status(400).json({ error: "Checkout session ID is missing." });

    // Find the transaction(s) tied to this checkout session.
    const depositTxn = await prisma.transaction.findFirst({
      where: { providerRef: checkoutSessionId, providerRefType: "DEPOSIT" },
    });
    const balanceSessionTxn = await prisma.transaction.findFirst({
      where: { providerRef: checkoutSessionId, providerRefType: "BALANCE_SESSION" },
    });
    const installmentTxn = await prisma.transaction.findFirst({
      where: { providerRef: checkoutSessionId, providerRefType: "INSTALLMENT" },
    });
    if (!depositTxn && !balanceSessionTxn && !installmentTxn) {
      console.warn("PayMongo checkout session is not registered yet:", checkoutSessionId);
      return res.status(503).json({ error: "Payment record is not ready. PayMongo should retry this event." });
    }

    const now = new Date();
    const paymentIntentId = resource?.attributes?.payment_intent?.id || null;

    // --- Instalment payment ---
    // Delegated to the installment controller, which also opens up the next
    // instalment and closes the plan when the last one lands.
    if (installmentTxn?.installmentId) {
      // Webhooks can be delivered more than once; markInstallmentPaid is a no-op
      // if the instalment is already PAID.
      await markInstallmentPaid(io, installmentTxn.installmentId, now, paymentIntentId);
      await assignDocumentNo(installmentTxn.id, "RECEIPT").catch((err) =>
        console.error("Could not assign receipt number:", err.message)
      );
      return res.json({ received: true });
    }

    if (depositTxn) {
      const booking = await prisma.booking.findUnique({ where: { id: depositTxn.bookingId }, include: { customer: true } });
      if (!booking) throw new Error("The deposit booking was not found.");
      const claimed = await prisma.$transaction(async (tx) => {
        const updated = await tx.transaction.updateMany({
          where: { id: depositTxn.id, providerRefType: "DEPOSIT", paymentStatus: "UNPAID" },
          data: { paymentStatus: "PAID", paidAt: now, paymentIntentId },
        });
        if (!updated.count) return false;
        await tx.booking.update({
          where: { id: depositTxn.bookingId },
          data: { depositPaid: true, depositPaidAt: now },
        });
        return true;
      });

      if (claimed) {
        // Sequential receipt number, assigned once and reused on webhook replays.
        const depositReceiptNo = await assignDocumentNo(depositTxn.id, "RECEIPT");

        await notifyUser(io, booking.customerId, "PAYMENT_CONFIRMATION", "Deposit Received",
          "Your deposit has been received. Your booking is now with our operator for review.");
        await sendReceiptEmail({
          to: booking.customer.email,
          customerName: booking.customer.fullName,
          receiptNo: depositReceiptNo,
          description: "Booking deposit",
          amount: depositTxn.amount,
          method: "Online (PayMongo)",
          paidAt: now,
          bookingId: booking.id,
        });
        await logAction(booking.customerId, "DEPOSIT_PAID", { bookingId: booking.id, transactionId: depositTxn.id });
      }
    }

    if (balanceSessionTxn) {
      const bundledIds = balanceSessionTxn.metadata?.transactionIds || [];
      const booking = await prisma.booking.findUnique({ where: { id: balanceSessionTxn.bookingId }, include: { customer: true } });
      if (!booking) throw new Error("The balance booking was not found.");
      const processed = await prisma.$transaction(async (tx) => {
        const claimed = await tx.transaction.updateMany({
          where: {
            id: balanceSessionTxn.id,
            providerRefType: "BALANCE_SESSION",
            paymentStatus: "UNPAID",
          },
          data: {
            paymentStatus: "PAID",
            paidAt: now,
            paymentIntentId,
          },
        });
        if (!claimed.count) return null;

        const bundled = await tx.transaction.findMany({
          where: { id: { in: bundledIds }, paymentStatus: "UNPAID" },
        });
        await tx.transaction.updateMany({
          where: { id: { in: bundled.map((item) => item.id) } },
          data: { paymentStatus: "PAID", method: "ONLINE", paidAt: now, paymentIntentId, provider: "paymongo" },
        });
        await tx.booking.update({
          where: { id: balanceSessionTxn.bookingId },
          data: { balancePaid: true, balancePaidAt: now },
        });
        return {
          bundled,
          totalPaid: bundled.reduce((sum, item) => sum + Number(item.amount), 0),
        };
      });

      if (processed) {
        // Number only rows transitioned by this event so webhook retries stay idempotent.
        for (const item of processed.bundled) {
          // eslint-disable-next-line no-await-in-loop
          await assignDocumentNo(item.id, "RECEIPT");
        }
        const balanceReceiptNo = await assignDocumentNo(balanceSessionTxn.id, "RECEIPT");

        await notifyUser(io, booking.customerId, "PAYMENT_CONFIRMATION", "Balance Payment Received",
          `We've received your payment of ₱${processed.totalPaid.toLocaleString()}. Thank you!`);
        await sendReceiptEmail({
          to: booking.customer.email,
          customerName: booking.customer.fullName,
          receiptNo: balanceReceiptNo,
          description: "Remaining balance",
          amount: processed.totalPaid,
          method: "Online (PayMongo)",
          paidAt: now,
          bookingId: booking.id,
        });
        await logAction(booking.customerId, "BALANCE_PAID", { bookingId: booking.id });
      }
    }

    return res.json({ received: true });
  } catch (err) {
    console.error("PayMongo webhook error:", err);
    return res.status(500).json({ error: "Payment confirmation could not be processed. Please retry the webhook." });
  }
}

module.exports = {
  createDepositCheckout,
  createBalanceCheckout,
  markCashPayment,
  getPaymentStatus,
  handleWebhook,
};
