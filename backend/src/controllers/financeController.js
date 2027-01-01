const prisma = require("../config/db");

// Admin (view-only) and Super Admin (full) both hit this — permission difference
// is enforced at the route/edit-endpoint level, not here, since this is read-only.
async function getSummary(req, res) {
  try {
    const { from, to } = req.query;
    const dateFilter = {};
    if (from) dateFilter.gte = new Date(from);
    if (to) dateFilter.lte = new Date(to);

    const where = Object.keys(dateFilter).length ? { createdAt: dateFilter } : {};

    const transactions = await prisma.transaction.findMany({ where });

    const summary = transactions.reduce(
      (acc, t) => {
        const amt = Number(t.amount);
        if (t.type === "BOOKING_PAYMENT") acc.revenue += amt;
        if (["MATERIAL_COST", "PLUMBER_PAYOUT", "OPERATIONAL_EXPENSE"].includes(t.type)) acc.expenses += amt;
        if (t.type === "REFUND") acc.refunds += amt;
        return acc;
      },
      { revenue: 0, expenses: 0, refunds: 0 }
    );
    summary.netIncome = summary.revenue - summary.expenses - summary.refunds;

    return res.json({ summary, transactionCount: transactions.length });
  } catch (err) {
    return res.status(500).json({ error: "Failed to generate financial summary" });
  }
}

async function listTransactions(req, res) {
  const transactions = await prisma.transaction.findMany({
    orderBy: { createdAt: "desc" },
    include: { booking: { select: { id: true, serviceAddress: true } } },
    take: 200,
  });
  return res.json(transactions);
}

// Super Admin only — record manual operational expense / payout
async function recordTransaction(req, res) {
  const { type, amount, description, bookingId } = req.body;
  const tx = await prisma.transaction.create({
    data: { type, amount, description, bookingId: bookingId || undefined, paymentStatus: "PAID" },
  });
  return res.status(201).json(tx);
}

module.exports = { getSummary, listTransactions, recordTransaction };
