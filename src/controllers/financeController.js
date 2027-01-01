const prisma = require("../config/db");
const { toCsv, sendCsv } = require("../utils/csv");
const { buildFinanceReportPdf } = require("../utils/pdf");
const { logAction } = require("../utils/auditLog");

/**
 * Financial reporting and the accountant hand-off.
 *
 * Read endpoints power the in-app dashboard; the export endpoints produce the
 * files a bookkeeper actually wants — a CSV they can pivot, and a PDF they can
 * file. Both accept the same date-range filter so a dashboard view and its
 * export always agree.
 */

const REVENUE_TYPES = ["BOOKING_PAYMENT"];
const EXPENSE_TYPES = ["MATERIAL_COST", "PLUMBER_PAYOUT", "OPERATIONAL_EXPENSE"];

/**
 * Builds the Prisma `where` clause shared by every report in this file.
 * `to` is pushed to end-of-day so a range of 1st-31st includes the 31st.
 */
function buildDateFilter(query) {
  const { from, to } = query;
  if (!from && !to) return {};

  const createdAt = {};
  if (from) createdAt.gte = new Date(from);
  if (to) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    createdAt.lte = end;
  }
  return { createdAt };
}

function summarise(transactions) {
  const summary = transactions.reduce(
    (acc, t) => {
      const amt = Number(t.amount);
      if (REVENUE_TYPES.includes(t.type) && t.paymentStatus === "PAID") acc.revenue += amt;
      if (EXPENSE_TYPES.includes(t.type)) acc.expenses += amt;
      if (t.type === "REFUND") acc.refunds += amt;
      if (REVENUE_TYPES.includes(t.type) && t.paymentStatus === "UNPAID") acc.receivables += amt;
      return acc;
    },
    { revenue: 0, expenses: 0, refunds: 0, receivables: 0 }
  );

  summary.netIncome = summary.revenue - summary.expenses - summary.refunds;
  // Round once at the end - accumulating rounded values drifts.
  for (const k of Object.keys(summary)) summary[k] = Math.round(summary[k] * 100) / 100;
  return summary;
}

// ---------------------------------------------------------------------------
// Dashboard reads
// ---------------------------------------------------------------------------

async function getSummary(req, res) {
  try {
    const where = buildDateFilter(req.query);
    const transactions = await prisma.transaction.findMany({ where });

    const summary = summarise(transactions);

    // Revenue split by payment method, which is what reconciliation starts from:
    // cash should match the tin, online should match the PayMongo payout report.
    const byMethod = transactions
      .filter((t) => REVENUE_TYPES.includes(t.type) && t.paymentStatus === "PAID")
      .reduce((acc, t) => {
        const key = t.method || "UNSPECIFIED";
        acc[key] = Math.round(((acc[key] || 0) + Number(t.amount)) * 100) / 100;
        return acc;
      }, {});

    return res.json({
      summary,
      byMethod,
      transactionCount: transactions.length,
      period: { from: req.query.from || null, to: req.query.to || null },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to generate financial summary" });
  }
}

async function listTransactions(req, res) {
  try {
    const where = buildDateFilter(req.query);
    if (req.query.type) where.type = req.query.type;

    const transactions = await prisma.transaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        booking: {
          select: {
            id: true,
            serviceAddress: true,
            customer: { select: { fullName: true } },
            serviceCategory: { select: { name: true } },
          },
        },
      },
      take: Number(req.query.limit) || 200,
    });

    return res.json(transactions);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to list transactions" });
  }
}

// Super Admin only - record manual operational expense / payout
async function recordTransaction(req, res) {
  try {
    const { type, amount, description, bookingId } = req.body;

    const tx = await prisma.transaction.create({
      data: {
        type,
        amount,
        description,
        bookingId: bookingId || undefined,
        paymentStatus: "PAID",
        paidAt: new Date(),
      },
    });

    await logAction(req.user.id, "MANUAL_TRANSACTION_RECORDED", {
      transactionId: tx.id,
      type,
      amount,
    });

    return res.status(201).json(tx);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to record the transaction" });
  }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

/**
 * Full transaction ledger as CSV. This is the primary bookkeeping hand-off:
 * one row per transaction with the booking and customer context an accountant
 * needs to categorise it without opening the app.
 */
async function exportTransactionsCsv(req, res) {
  try {
    const where = buildDateFilter(req.query);
    if (req.query.type) where.type = req.query.type;

    const transactions = await prisma.transaction.findMany({
      where,
      orderBy: { createdAt: "asc" },
      include: {
        booking: {
          select: {
            id: true,
            serviceAddress: true,
            scheduledDate: true,
            customer: { select: { fullName: true, email: true } },
            serviceCategory: { select: { name: true } },
          },
        },
      },
    });

    const columns = [
      { label: "Date", map: (t) => new Date(t.createdAt).toISOString().slice(0, 10) },
      { label: "Time", map: (t) => new Date(t.createdAt).toISOString().slice(11, 19) },
      { label: "Document No", map: (t) => t.documentNo || "" },
      { label: "Transaction ID", key: "id" },
      { label: "Type", map: (t) => String(t.type).replace(/_/g, " ") },
      { label: "Description", map: (t) => t.description || "" },
      {
        label: "Debit (Expense)",
        map: (t) =>
          EXPENSE_TYPES.includes(t.type) || t.type === "REFUND" ? Number(t.amount).toFixed(2) : "",
      },
      {
        label: "Credit (Revenue)",
        map: (t) => (REVENUE_TYPES.includes(t.type) ? Number(t.amount).toFixed(2) : ""),
      },
      { label: "Payment Status", key: "paymentStatus" },
      { label: "Method", map: (t) => t.method || "" },
      { label: "Paid At", map: (t) => (t.paidAt ? new Date(t.paidAt).toISOString() : "") },
      { label: "Refunded Amount", map: (t) => (t.refundedAmount ? Number(t.refundedAmount).toFixed(2) : "") },
      { label: "Booking ID", map: (t) => t.booking?.id || "" },
      { label: "Customer", map: (t) => t.booking?.customer?.fullName || "" },
      { label: "Customer Email", map: (t) => t.booking?.customer?.email || "" },
      { label: "Service", map: (t) => t.booking?.serviceCategory?.name || "" },
      { label: "Service Address", map: (t) => t.booking?.serviceAddress || "" },
      { label: "Provider", map: (t) => t.provider || "" },
      { label: "Provider Ref", map: (t) => t.providerRef || "" },
    ];

    const csv = toCsv(columns, transactions);
    const stamp = new Date().toISOString().slice(0, 10);

    await logAction(req.user.id, "FINANCE_CSV_EXPORTED", {
      rows: transactions.length,
      from: req.query.from,
      to: req.query.to,
    });

    return sendCsv(res, `safe-hands-transactions-${stamp}.csv`, csv);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not export transactions" });
  }
}

/**
 * Per-booking revenue summary - the view most useful for spotting jobs that
 * were delivered but never fully collected.
 */
async function exportBookingsCsv(req, res) {
  try {
    const dateFilter = buildDateFilter(req.query);
    const where = dateFilter.createdAt ? { createdAt: dateFilter.createdAt } : {};

    const bookings = await prisma.booking.findMany({
      where,
      orderBy: { createdAt: "asc" },
      include: {
        customer: { select: { fullName: true, email: true, phone: true } },
        serviceCategory: { select: { name: true } },
        plumberProfile: { include: { user: { select: { fullName: true } } } },
        costEstimate: true,
        transactions: true,
        review: { select: { rating: true } },
      },
    });

    const rows = bookings.map((b) => {
      const payments = b.transactions.filter(
        (t) => t.type === "BOOKING_PAYMENT" && t.providerRefType !== "BALANCE_SESSION"
      );
      const collected = payments
        .filter((t) => t.paymentStatus === "PAID")
        .reduce((s, t) => s + Number(t.amount), 0);
      const outstanding = payments
        .filter((t) => t.paymentStatus === "UNPAID")
        .reduce((s, t) => s + Number(t.amount), 0);
      const refunded = b.transactions
        .filter((t) => t.type === "REFUND")
        .reduce((s, t) => s + Number(t.amount), 0);

      return { ...b, collected, outstanding, refunded };
    });

    const columns = [
      { label: "Booking ID", key: "id" },
      { label: "Created", map: (b) => new Date(b.createdAt).toISOString().slice(0, 10) },
      { label: "Scheduled", map: (b) => new Date(b.scheduledDate).toISOString().slice(0, 10) },
      { label: "Completed", map: (b) => (b.completedAt ? new Date(b.completedAt).toISOString().slice(0, 10) : "") },
      { label: "Status", key: "status" },
      { label: "Service", map: (b) => b.serviceCategory?.name || "" },
      { label: "Emergency", map: (b) => (b.isEmergency ? "Yes" : "No") },
      { label: "Customer", map: (b) => b.customer?.fullName || "" },
      { label: "Customer Email", map: (b) => b.customer?.email || "" },
      { label: "Customer Phone", map: (b) => b.customer?.phone || "" },
      { label: "Address", key: "serviceAddress" },
      { label: "Plumber", map: (b) => b.plumberProfile?.user?.fullName || "" },
      { label: "Estimate Min", map: (b) => (b.costEstimate ? Number(b.costEstimate.estimateMin).toFixed(2) : "") },
      { label: "Estimate Max", map: (b) => (b.costEstimate ? Number(b.costEstimate.estimateMax).toFixed(2) : "") },
      { label: "Collected", map: (b) => b.collected.toFixed(2) },
      { label: "Outstanding", map: (b) => b.outstanding.toFixed(2) },
      { label: "Refunded", map: (b) => b.refunded.toFixed(2) },
      { label: "Net", map: (b) => (b.collected - b.refunded).toFixed(2) },
      { label: "Deposit Paid", map: (b) => (b.depositPaid ? "Yes" : "No") },
      { label: "Balance Paid", map: (b) => (b.balancePaid ? "Yes" : "No") },
      { label: "Rating", map: (b) => b.review?.rating ?? "" },
    ];

    const csv = toCsv(columns, rows);
    const stamp = new Date().toISOString().slice(0, 10);

    await logAction(req.user.id, "BOOKINGS_CSV_EXPORTED", { rows: rows.length });
    return sendCsv(res, `safe-hands-bookings-${stamp}.csv`, csv);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not export bookings" });
  }
}

/**
 * Formatted PDF report - summary cards plus the transaction ledger.
 */
async function exportSummaryPdf(req, res) {
  try {
    const where = buildDateFilter(req.query);
    const transactions = await prisma.transaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 500,
    });

    const summary = summarise(transactions);
    const pdf = await buildFinanceReportPdf({
      summary,
      transactions,
      from: req.query.from,
      to: req.query.to,
    });

    const stamp = new Date().toISOString().slice(0, 10);
    await logAction(req.user.id, "FINANCE_PDF_EXPORTED", { rows: transactions.length });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="safe-hands-finance-${stamp}.pdf"`);
    res.setHeader("Content-Length", pdf.length);
    return res.send(pdf);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not generate the report" });
  }
}

module.exports = {
  getSummary,
  listTransactions,
  recordTransaction,
  exportTransactionsCsv,
  exportBookingsCsv,
  exportSummaryPdf,
};
