const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");
const { sendReceiptEmail } = require("../utils/email");
const paymongo = require("../services/paymongoClient");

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

    const unpaidTxns = await prisma.transaction.findMany({
      where: { bookingId, type: "BOOKING_PAYMENT", paymentStatus: "UNPAID", NOT: { providerRefType: "DEPOSIT" } },
    });

    const totalDue = unpaidTxns.reduce((sum, t) => sum + Number(t.amount), 0);
    if (totalDue <= 0) {
      return res.status(400).json({ error: "There is no outstanding balance to pay" });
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

    // Tag every bundled transaction with this checkout session so the webhook can mark them
    // all PAID together once payment succeeds.
    await prisma.transaction.updateMany({
      where: { id: { in: unpaidTxns.map((t) => t.id) } },
      data: { provider: "paymongo", providerRefType: "BALANCE", metadata: { checkoutSessionId: session.id } },
    });
    // providerRef must be unique per row — store the checkout session id on a lookup transaction instead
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
    if (booking.balancePaid) return res.status(400).json({ error: "Balance already settled" });

    const unpaidTxns = await prisma.transaction.findMany({
      where: { bookingId, type: "BOOKING_PAYMENT", paymentStatus: "UNPAID", NOT: { providerRefType: "DEPOSIT" } },
    });
    if (!unpaidTxns.length) {
      return res.status(400).json({ error: "There is no outstanding balance to mark as paid" });
    }
    const totalDue = unpaidTxns.reduce((sum, t) => sum + Number(t.amount), 0);
    const now = new Date();

    await prisma.$transaction([
      prisma.transaction.updateMany({
        where: { id: { in: unpaidTxns.filter((t) => t.providerRefType !== "BALANCE_SESSION").map((t) => t.id) } },
        data: { paymentStatus: "PAID", method: "CASH", paidAt: now },
      }),
      prisma.booking.update({
        where: { id: bookingId },
        data: { balancePaid: true, balancePaidAt: now },
      }),
    ]);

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
    if (!checkoutSessionId) return res.json({ received: true });

    // Find the transaction(s) tied to this checkout session.
    const depositTxn = await prisma.transaction.findFirst({
      where: { providerRef: checkoutSessionId, providerRefType: "DEPOSIT" },
    });
    const balanceSessionTxn = await prisma.transaction.findFirst({
      where: { providerRef: checkoutSessionId, providerRefType: "BALANCE_SESSION" },
    });

    const now = new Date();
    const paymentIntentId = resource?.attributes?.payment_intent?.id || null;

    if (depositTxn) {
      const booking = await prisma.booking.findUnique({ where: { id: depositTxn.bookingId }, include: { customer: true } });
      await prisma.$transaction([
        prisma.transaction.update({
          where: { id: depositTxn.id },
          data: { paymentStatus: "PAID", paidAt: now, paymentIntentId },
        }),
        prisma.booking.update({
          where: { id: depositTxn.bookingId },
          data: { depositPaid: true, depositPaidAt: now },
        }),
      ]);

      await notifyUser(io, booking.customerId, "PAYMENT_CONFIRMATION", "Deposit Received",
        "Your deposit has been received. Your booking is now with our operator for review.");
      await sendReceiptEmail({
        to: booking.customer.email,
        customerName: booking.customer.fullName,
        receiptNo: depositTxn.id.slice(0, 8).toUpperCase(),
        description: "Booking deposit",
        amount: depositTxn.amount,
        method: "Online (PayMongo)",
        paidAt: now,
        bookingId: booking.id,
      });
      await logAction(booking.customerId, "DEPOSIT_PAID", { bookingId: booking.id, transactionId: depositTxn.id });
    }

    if (balanceSessionTxn) {
      const bundledIds = balanceSessionTxn.metadata?.transactionIds || [];
      const booking = await prisma.booking.findUnique({ where: { id: balanceSessionTxn.bookingId }, include: { customer: true } });
      const bundled = await prisma.transaction.findMany({ where: { id: { in: bundledIds } } });
      const totalPaid = bundled.reduce((sum, t) => sum + Number(t.amount), 0);

      await prisma.$transaction([
        prisma.transaction.updateMany({
          where: { id: { in: bundledIds } },
          data: { paymentStatus: "PAID", method: "ONLINE", paidAt: now, paymentIntentId },
        }),
        prisma.transaction.update({
          where: { id: balanceSessionTxn.id },
          data: { paymentStatus: "PAID", paidAt: now },
        }),
        prisma.booking.update({
          where: { id: balanceSessionTxn.bookingId },
          data: { balancePaid: true, balancePaidAt: now },
        }),
      ]);

      await notifyUser(io, booking.customerId, "PAYMENT_CONFIRMATION", "Balance Payment Received",
        `We've received your payment of ₱${totalPaid.toLocaleString()}. Thank you!`);
      await sendReceiptEmail({
        to: booking.customer.email,
        customerName: booking.customer.fullName,
        receiptNo: balanceSessionTxn.id.slice(0, 8).toUpperCase(),
        description: "Remaining balance",
        amount: totalPaid,
        method: "Online (PayMongo)",
        paidAt: now,
        bookingId: booking.id,
      });
      await logAction(booking.customerId, "BALANCE_PAID", { bookingId: booking.id });
    }

    return res.json({ received: true });
  } catch (err) {
    console.error("PayMongo webhook error:", err);
    // Return 200 anyway for malformed/unrecognized events so PayMongo doesn't retry forever
    // on events we intentionally ignore; genuine errors are logged above for investigation.
    return res.status(200).json({ received: true, error: "logged" });
  }
}

module.exports = {
  createDepositCheckout,
  createBalanceCheckout,
  markCashPayment,
  getPaymentStatus,
  handleWebhook,
};
