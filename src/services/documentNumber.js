const prisma = require("../config/db");

/**
 * Sequential document numbers for receipts, invoices and refunds.
 *
 * Why not just use the transaction UUID? Because an accountant (and the BIR)
 * expects documents to carry a readable, ordered series — SH-2026-000042 — where
 * a gap is a question worth asking. UUIDs give you neither order nor an obvious
 * "is anything missing here".
 *
 * Concurrency
 * -----------
 * Two customers paying at the same instant must not both be handed number 42.
 * `SELECT max(...) + 1` is a lost-update race under concurrent load, so we take
 * a Postgres advisory transaction lock keyed on the series. It serialises just
 * the numbering step, is released automatically when the transaction ends (even
 * on rollback or a crashed connection), and doesn't lock the transactions table
 * for ordinary reads.
 */

const PREFIXES = {
  RECEIPT: process.env.RECEIPT_PREFIX || "SH",
  INVOICE: process.env.INVOICE_PREFIX || "INV",
  REFUND: process.env.REFUND_PREFIX || "REF",
};

// Arbitrary but stable per-series key for pg_advisory_xact_lock.
const LOCK_KEYS = { RECEIPT: 815001, INVOICE: 815002, REFUND: 815003 };

/**
 * Reserves the next number in a series.
 *
 * Must be called inside an interactive transaction so the advisory lock covers
 * the read-and-write as one unit. Pass the transaction client as `tx`.
 *
 * @param {import("@prisma/client").Prisma.TransactionClient} tx
 * @param {"RECEIPT"|"INVOICE"|"REFUND"} series
 * @param {Date} [now]
 * @returns {Promise<string>} e.g. "SH-2026-000042"
 */
async function nextDocumentNo(tx, series, now = new Date()) {
  const prefix = PREFIXES[series];
  const lockKey = LOCK_KEYS[series];
  if (!prefix) throw new Error(`Unknown document series: ${series}`);

  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${lockKey}::bigint)`;

  const year = now.getFullYear();
  const pattern = `${prefix}-${year}-`;

  // Numbers restart each calendar year, so we only scan the current year's rows.
  const latest = await tx.transaction.findFirst({
    where: { documentNo: { startsWith: pattern } },
    orderBy: { documentNo: "desc" },
    select: { documentNo: true },
  });

  const lastSeq = latest?.documentNo ? Number(latest.documentNo.slice(pattern.length)) : 0;
  const nextSeq = (Number.isFinite(lastSeq) ? lastSeq : 0) + 1;

  return `${pattern}${String(nextSeq).padStart(6, "0")}`;
}

/**
 * Assigns a document number to a transaction if it doesn't already have one.
 * Idempotent: replaying a webhook won't burn a second number.
 *
 * @returns {Promise<string>} the existing or newly assigned number
 */
async function assignDocumentNo(transactionId, series) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.transaction.findUnique({
      where: { id: transactionId },
      select: { documentNo: true },
    });
    if (current?.documentNo) return current.documentNo;

    const documentNo = await nextDocumentNo(tx, series);
    await tx.transaction.update({ where: { id: transactionId }, data: { documentNo } });
    return documentNo;
  });
}

/**
 * Invoice numbers are derived per booking rather than per transaction, since an
 * invoice covers the whole job. We hang it off the booking's deposit row so the
 * same booking always renders the same invoice number.
 */
function invoiceNoForBooking(booking) {
  const year = new Date(booking.createdAt).getFullYear();
  // Short, stable, derived from the booking id — no extra table needed, and
  // regenerating the PDF never produces a different number.
  const suffix = booking.id.replace(/-/g, "").slice(0, 6).toUpperCase();
  return `${PREFIXES.INVOICE}-${year}-${suffix}`;
}

module.exports = { nextDocumentNo, assignDocumentNo, invoiceNoForBooking, PREFIXES };
