const prisma = require("../config/db");
const { buildInvoicePdf, buildReceiptPdf } = require("../utils/pdf");
const { sendDocumentEmail } = require("../utils/email");
const { logAction } = require("../utils/auditLog");
const { invoiceNoForBooking, assignDocumentNo } = require("../services/documentNumber");

/**
 * Downloadable / emailable invoices and receipts.
 *
 * An **invoice** is per booking: everything the job cost, what's been paid, what
 * is still owed. A **receipt** is per transaction: proof one specific payment
 * landed. Customers want the receipt; accountants want the invoice.
 *
 * PDFs are generated on demand rather than stored. They're small, cheap to
 * render, and this way a corrected change order or a late refund is reflected
 * the next time the document is opened instead of going stale in a bucket.
 */

const VAT_RATE = Number(process.env.VAT_RATE || 0.12);
const VAT_REGISTERED = String(process.env.COMPANY_VAT_REGISTERED || "false") === "true";

/**
 * Loads a booking with everything an invoice needs, and checks the caller is
 * allowed to see it.
 * @returns {Promise<{booking?: object, error?: string, status?: number}>}
 */
async function loadBookingForDocument(bookingId, user) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      customer: true,
      serviceCategory: true,
      costEstimate: true,
      changeOrders: true,
      transactions: { orderBy: { createdAt: "asc" } },
      jobMaterialsUsed: { include: { inventoryItem: true } },
      plumberProfile: { include: { user: { select: { fullName: true } } } },
    },
  });

  if (!booking) return { error: "Booking not found", status: 404 };

  const isOwner = booking.customerId === user.id;
  const isStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN"].includes(user.role);
  if (!isOwner && !isStaff) {
    return { error: "You don't have access to this booking", status: 403 };
  }

  return { booking };
}

/**
 * Turns a booking into invoice line items.
 *
 * Materials are only itemised when they were actually logged against the job;
 * otherwise the estimate's labour/materials split is used, which is all we know
 * before a plumber has recorded consumption.
 */
function buildLineItems(booking) {
  const items = [];

  if (booking.jobMaterialsUsed?.length) {
    // Real, recorded consumption — the accurate path.
    const labour = booking.costEstimate ? Number(booking.costEstimate.laborEstimate) : 0;
    if (labour > 0) {
      items.push({
        description: `Labour — ${booking.serviceCategory.name}${
          booking.isEmergency ? " (emergency call-out)" : ""
        }`,
        amount: labour,
      });
    }

    for (const m of booking.jobMaterialsUsed) {
      items.push({
        description: m.inventoryItem.name,
        quantity: m.quantity,
        unitPrice: Number(m.priceAtUse),
        amount: Number(m.priceAtUse) * m.quantity,
      });
    }
  } else if (booking.costEstimate) {
    items.push({
      description: `Labour — ${booking.serviceCategory.name}${
        booking.isEmergency ? " (emergency call-out)" : ""
      }`,
      amount: Number(booking.costEstimate.laborEstimate),
    });
    items.push({
      description: "Materials and parts",
      amount: Number(booking.costEstimate.materialsEstimate),
    });
  } else {
    items.push({ description: booking.serviceCategory.name, amount: 0 });
  }

  // Approved extra work found on site.
  for (const co of booking.changeOrders.filter((c) => c.status === "APPROVED")) {
    items.push({
      description: `Additional work: ${co.reason}`,
      amount: Number(co.additionalCost),
    });
  }

  return items;
}

/**
 * Computes the money side of an invoice from recorded transactions, which is the
 * only source of truth for what was actually charged and collected.
 */
function computeTotals(booking, items) {
  const lineTotal = items.reduce((sum, i) => sum + Number(i.amount), 0);

  const payments = booking.transactions.filter(
    (t) => t.type === "BOOKING_PAYMENT" && t.providerRefType !== "BALANCE_SESSION"
  );
  const refunds = booking.transactions.filter((t) => t.type === "REFUND");

  const charged = payments.reduce((sum, t) => sum + Number(t.amount), 0);
  const paid = payments
    .filter((t) => t.paymentStatus === "PAID")
    .reduce((sum, t) => sum + Number(t.amount), 0);
  const refunded = refunds.reduce((sum, t) => sum + Number(t.amount), 0);

  // Prefer what was actually billed over the estimate-derived line total —
  // change orders and manual adjustments make the transaction ledger authoritative.
  const total = charged > 0 ? charged : lineTotal;

  const subtotal = VAT_REGISTERED ? total / (1 + VAT_RATE) : total;
  const vat = VAT_REGISTERED ? total - subtotal : 0;

  return {
    subtotal: Number(subtotal.toFixed(2)),
    vat: Number(vat.toFixed(2)),
    total: Number(total.toFixed(2)),
    amountPaid: Number((paid - refunded).toFixed(2)),
    amountDue: Number(Math.max(0, total - paid + refunded).toFixed(2)),
    refunded: Number(refunded.toFixed(2)),
  };
}

async function buildInvoiceForBooking(booking) {
  const items = buildLineItems(booking);
  const totals = computeTotals(booking, items);

  const notes = [];
  if (totals.refunded > 0) {
    notes.push(`A refund of PHP ${totals.refunded.toLocaleString()} has been issued against this booking.`);
  }
  if (booking.status === "CANCELLED") {
    notes.push(
      booking.isLateCancellation
        ? "This booking was cancelled inside the free-cancellation window; a cancellation fee may apply."
        : "This booking was cancelled ahead of the cutoff window."
    );
  }

  return buildInvoicePdf({
    documentNo: invoiceNoForBooking(booking),
    issuedAt: booking.completedAt || booking.createdAt,
    customer: {
      fullName: booking.customer.fullName,
      email: booking.customer.email,
      phone: booking.customer.phone,
    },
    booking: {
      id: booking.id,
      serviceCategory: booking.serviceCategory.name,
      serviceAddress: booking.serviceAddress,
      scheduledDate: booking.scheduledDate,
    },
    items,
    ...totals,
    notes: notes.join(" ") || null,
  });
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

async function downloadInvoice(req, res) {
  try {
    const { booking, error, status } = await loadBookingForDocument(req.params.bookingId, req.user);
    if (error) return res.status(status).json({ error });

    const pdf = await buildInvoiceForBooking(booking);
    const filename = `invoice-${invoiceNoForBooking(booking)}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", pdf.length);
    return res.send(pdf);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not generate the invoice" });
  }
}

async function emailInvoice(req, res) {
  try {
    const { booking, error, status } = await loadBookingForDocument(req.params.bookingId, req.user);
    if (error) return res.status(status).json({ error });

    const pdf = await buildInvoiceForBooking(booking);
    const documentNo = invoiceNoForBooking(booking);

    const result = await sendDocumentEmail({
      to: booking.customer.email,
      subject: `Invoice ${documentNo} — Safe Hands Plumbing`,
      heading: `Invoice ${documentNo}`,
      body: `Here's the invoice for your ${booking.serviceCategory.name} booking at ${booking.serviceAddress}.`,
      pdfBuffer: pdf,
      filename: `invoice-${documentNo}.pdf`,
    });

    if (result.skipped) {
      return res.status(503).json({
        error: "Email isn't configured on this server, so the invoice couldn't be sent. Download it instead.",
      });
    }

    await logAction(req.user.id, "INVOICE_EMAILED", { bookingId: booking.id, documentNo });
    return res.json({ success: true, sentTo: booking.customer.email });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not email the invoice" });
  }
}

async function downloadReceipt(req, res) {
  try {
    const { transactionId } = req.params;

    const txn = await prisma.transaction.findUnique({
      where: { id: transactionId },
      include: {
        booking: { include: { customer: true, serviceCategory: true, transactions: true } },
      },
    });

    if (!txn || !txn.booking) return res.status(404).json({ error: "Payment not found" });

    const isOwner = txn.booking.customerId === req.user.id;
    const isStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN"].includes(req.user.role);
    if (!isOwner && !isStaff) {
      return res.status(403).json({ error: "You don't have access to this receipt" });
    }
    if (txn.paymentStatus !== "PAID" && txn.paymentStatus !== "REFUNDED") {
      return res.status(400).json({ error: "A receipt is only available once the payment has settled" });
    }

    // Assign a number lazily — older rows paid before this feature existed won't have one.
    const documentNo =
      txn.documentNo || (await assignDocumentNo(txn.id, txn.type === "REFUND" ? "REFUND" : "RECEIPT"));

    const outstanding = txn.booking.transactions
      .filter(
        (t) =>
          t.type === "BOOKING_PAYMENT" &&
          t.paymentStatus === "UNPAID" &&
          t.providerRefType !== "BALANCE_SESSION"
      )
      .reduce((sum, t) => sum + Number(t.amount), 0);

    const isRefund = txn.type === "REFUND";

    const pdf = await buildReceiptPdf({
      documentNo,
      customer: {
        fullName: txn.booking.customer.fullName,
        email: txn.booking.customer.email,
        phone: txn.booking.customer.phone,
      },
      booking: {
        id: txn.booking.id,
        serviceCategory: txn.booking.serviceCategory.name,
        serviceAddress: txn.booking.serviceAddress,
        scheduledDate: txn.booking.scheduledDate,
      },
      items: [
        {
          description: txn.description || (isRefund ? "Refund" : "Payment"),
          amount: Number(txn.amount),
        },
      ],
      amountPaid: Number(txn.amount),
      method: txn.method || "CASH",
      paidAt: txn.paidAt || txn.createdAt,
      outstandingBalance: isRefund ? 0 : outstanding,
    });

    const filename = `${isRefund ? "refund" : "receipt"}-${documentNo}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", pdf.length);
    return res.send(pdf);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not generate the receipt" });
  }
}

/**
 * Lists every document available for a booking, so the customer's UI can render
 * download links without guessing what exists.
 */
async function listDocuments(req, res) {
  try {
    const { booking, error, status } = await loadBookingForDocument(req.params.bookingId, req.user);
    if (error) return res.status(status).json({ error });

    const receipts = booking.transactions
      .filter(
        (t) =>
          ["PAID", "REFUNDED"].includes(t.paymentStatus) &&
          t.providerRefType !== "BALANCE_SESSION" &&
          Number(t.amount) > 0
      )
      .map((t) => ({
        type: t.type === "REFUND" ? "REFUND" : "RECEIPT",
        transactionId: t.id,
        documentNo: t.documentNo,
        description: t.description,
        amount: Number(t.amount),
        paidAt: t.paidAt || t.createdAt,
        url: `/api/documents/receipts/${t.id}`,
      }));

    return res.json({
      invoice: {
        documentNo: invoiceNoForBooking(booking),
        url: `/api/documents/bookings/${booking.id}/invoice`,
      },
      receipts,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Could not list documents" });
  }
}

module.exports = {
  downloadInvoice,
  emailInvoice,
  downloadReceipt,
  listDocuments,
  // exported for reuse by the payment webhook
  buildInvoiceForBooking,
};
