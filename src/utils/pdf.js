const PDFDocument = require("pdfkit");

/**
 * PDF document generation for receipts, invoices and finance exports.
 *
 * Everything is rendered to an in-memory Buffer rather than written to disk, so
 * these can be streamed straight to an HTTP response or attached to an email
 * without leaving temp files behind on the server.
 *
 * Note on tax: Philippine BIR rules for an *official receipt* require
 * BIR-accredited invoicing (ATP / CAS permit, serial ranges, TIN on the face of
 * the document). What we generate here is a payment acknowledgement / billing
 * statement, and it says so. See LAUNCH_CHECKLIST.md before promoting these as
 * official receipts.
 */

const COLORS = {
  navy: "#0b2545",
  blue: "#1d5fa8",
  orange: "#ff7a30",
  gray: "#5c6b7a",
  light: "#eef1f6",
  danger: "#d64545",
  success: "#1e9e5a",
};

function company() {
  return {
    name: process.env.COMPANY_NAME || "Safe Hands Plumbing Services",
    address: process.env.COMPANY_ADDRESS || "Polomolok, South Cotabato, Philippines",
    phone: process.env.COMPANY_PHONE || "+63 917 123 4567",
    email: process.env.COMPANY_EMAIL || "hello@safehandsplumbing.com",
    tin: process.env.COMPANY_TIN || "",
    license: process.env.COMPANY_LICENSE_NO || "",
    vatRegistered: String(process.env.COMPANY_VAT_REGISTERED || "false") === "true",
    vatRate: Number(process.env.VAT_RATE || 0.12),
  };
}

function peso(amount) {
  const n = Number(amount || 0);
  // "PHP" rather than the ₱ glyph: pdfkit's built-in Helvetica is WinAnsi-encoded
  // and renders ₱ as a blank box. Swap to an embedded Unicode font if you want the sign.
  return `PHP ${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(d) {
  return new Date(d).toLocaleString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Collects a pdfkit document into a single Buffer.
 * @param {(doc: PDFKit.PDFDocument) => void} render
 * @returns {Promise<Buffer>}
 */
function toBuffer(render) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      render(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

function drawHeader(doc, { title, subtitle }) {
  const c = company();

  doc.rect(0, 0, doc.page.width, 96).fill(COLORS.navy);

  doc
    .fillColor("#ffffff")
    .fontSize(18)
    .font("Helvetica-Bold")
    .text("SAFE HANDS PLUMBING", 50, 30);

  doc
    .fillColor("#c9d8ee")
    .fontSize(9)
    .font("Helvetica")
    .text(c.address, 50, 54)
    .text(`${c.phone}  |  ${c.email}`, 50, 66);

  doc
    .fillColor("#ffffff")
    .fontSize(15)
    .font("Helvetica-Bold")
    .text(title, 320, 32, { width: 225, align: "right" });

  if (subtitle) {
    doc
      .fillColor("#c9d8ee")
      .fontSize(9)
      .font("Helvetica")
      .text(subtitle, 320, 54, { width: 225, align: "right" });
  }

  doc.fillColor("#000000").font("Helvetica");
  doc.y = 120;
}

function drawFooter(doc, note) {
  const c = company();
  const width = doc.page.width - 100;

  // pdfkit auto-inserts a page as soon as text crosses `height - margins.bottom`.
  // The footer lives inside that bottom margin by design, so we drop the margin
  // to zero while drawing it and restore it afterwards. Without this, every
  // document gains one or two blank trailing pages.
  const originalBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;

  try {
    const idLine = [c.tin ? `TIN: ${c.tin}` : null, c.license ? `License: ${c.license}` : null]
      .filter(Boolean)
      .join("   |   ");
    const generated = `Generated ${formatDate(new Date())} by ${c.name}`;

    doc.fontSize(7.5).font("Helvetica");

    // Measure first, then lay the block out from the bottom of the page upward so
    // a long note never pushes the last line off the sheet.
    const noteHeight = note ? doc.heightOfString(note, { width, align: "center" }) : 0;
    const idHeight = idLine ? doc.heightOfString(idLine, { width, align: "center" }) : 0;
    const genHeight = doc.heightOfString(generated, { width, align: "center" });

    const blockHeight = noteHeight + idHeight + genHeight + 14;
    let y = doc.page.height - 24 - blockHeight;

    doc
      .moveTo(50, y - 10)
      .lineTo(doc.page.width - 50, y - 10)
      .strokeColor(COLORS.light)
      .lineWidth(1)
      .stroke();

    doc.fillColor(COLORS.gray);

    if (idLine) {
      doc.text(idLine, 50, y, { width, align: "center" });
      y += idHeight + 4;
    }
    if (note) {
      doc.text(note, 50, y, { width, align: "center" });
      y += noteHeight + 4;
    }
    doc.text(generated, 50, y, { width, align: "center" });
  } finally {
    doc.page.margins.bottom = originalBottom;
  }
}

/** Two-column label/value block. Returns the y coordinate after the block. */
function drawMetaBlock(doc, rows, startY) {
  let y = startY;
  doc.fontSize(10);

  for (const [label, value] of rows) {
    if (value === null || value === undefined || value === "") continue;
    doc.fillColor(COLORS.gray).font("Helvetica").text(label, 50, y, { width: 180 });
    doc
      .fillColor("#16233a")
      .font("Helvetica-Bold")
      .text(String(value), 230, y, { width: doc.page.width - 280 });
    y += 18;
  }
  return y + 6;
}

/** Simple line-items table. Returns y after the table. */
function drawLineItems(doc, items, startY) {
  const left = 50;
  const right = doc.page.width - 50;
  const qtyX = 330;
  const unitX = 390;
  const amtX = 470;
  let y = startY;

  doc.rect(left, y, right - left, 22).fill(COLORS.light);
  doc.fillColor(COLORS.gray).fontSize(9).font("Helvetica-Bold");
  doc.text("DESCRIPTION", left + 8, y + 7, { width: 260 });
  doc.text("QTY", qtyX, y + 7, { width: 40, align: "right" });
  doc.text("UNIT", unitX, y + 7, { width: 70, align: "right" });
  doc.text("AMOUNT", amtX, y + 7, { width: 75, align: "right" });
  y += 28;

  doc.font("Helvetica").fontSize(10).fillColor("#16233a");

  for (const item of items) {
    // Page break guard for long jobs with lots of materials.
    if (y > doc.page.height - 190) {
      doc.addPage();
      y = 60;
    }

    const descHeight = doc.heightOfString(item.description, { width: 260 });
    doc.fillColor("#16233a").text(item.description, left + 8, y, { width: 260 });

    if (item.quantity != null) {
      doc.text(String(item.quantity), qtyX, y, { width: 40, align: "right" });
    }
    if (item.unitPrice != null) {
      doc.text(peso(item.unitPrice), unitX, y, { width: 70, align: "right" });
    }
    doc.text(peso(item.amount), amtX, y, { width: 75, align: "right" });

    y += Math.max(descHeight, 12) + 8;

    doc.moveTo(left, y - 4).lineTo(right, y - 4).strokeColor("#f0f3f8").lineWidth(1).stroke();
  }

  return y + 6;
}

/** Right-aligned totals stack. */
function drawTotals(doc, rows, startY) {
  const right = doc.page.width - 50;
  const labelX = 320;
  const valueX = 450;
  let y = startY;

  for (const row of rows) {
    const isGrand = row.emphasis === true;
    doc
      .fontSize(isGrand ? 12 : 10)
      .font(isGrand ? "Helvetica-Bold" : "Helvetica")
      .fillColor(isGrand ? "#16233a" : COLORS.gray)
      .text(row.label, labelX, y, { width: 120, align: "right" });

    doc
      .font("Helvetica-Bold")
      .fillColor(row.color || (isGrand ? COLORS.blue : "#16233a"))
      .text(peso(row.amount), valueX, y, { width: 95, align: "right" });

    y += isGrand ? 22 : 17;

    if (isGrand) {
      doc.moveTo(labelX, y - 4).lineTo(right, y - 4).strokeColor(COLORS.light).stroke();
    }
  }
  return y;
}

function drawStatusBadge(doc, text, color, x, y) {
  const width = doc.widthOfString(text, { fontSize: 9 }) + 20;
  doc.roundedRect(x, y, width, 18, 9).fill(color);
  doc
    .fillColor("#ffffff")
    .fontSize(9)
    .font("Helvetica-Bold")
    .text(text, x + 10, y + 5.5);
  doc.fillColor("#000000").font("Helvetica");
}

// ---------------------------------------------------------------------------
// Receipt — proof a payment was received
// ---------------------------------------------------------------------------

/**
 * @param {object} data
 * @param {string} data.documentNo
 * @param {object} data.customer - { fullName, email, phone }
 * @param {object} data.booking  - { id, serviceAddress, scheduledDate, serviceCategory }
 * @param {Array}  data.items    - [{ description, amount, quantity?, unitPrice? }]
 * @param {number} data.amountPaid
 * @param {string} data.method   - "ONLINE" | "CASH"
 * @param {Date}   data.paidAt
 * @param {number} [data.outstandingBalance]
 */
async function buildReceiptPdf(data) {
  const c = company();

  return toBuffer((doc) => {
    drawHeader(doc, {
      title: "PAYMENT RECEIPT",
      subtitle: `No. ${data.documentNo}`,
    });

    drawStatusBadge(doc, "PAID", COLORS.success, 50, 112);

    let y = drawMetaBlock(
      doc,
      [
        ["Receipt No.", data.documentNo],
        ["Date Paid", formatDate(data.paidAt)],
        ["Payment Method", data.method === "CASH" ? "Cash (on-site)" : "Online (PayMongo)"],
        ["Booking Reference", data.booking?.id],
        ["Service", data.booking?.serviceCategory],
        ["Service Address", data.booking?.serviceAddress],
        ["Billed To", data.customer?.fullName],
        ["Email", data.customer?.email],
      ],
      146
    );

    y = drawLineItems(doc, data.items, y + 10);

    const totals = [{ label: "Amount Paid", amount: data.amountPaid, emphasis: true }];
    if (data.outstandingBalance > 0) {
      totals.push({
        label: "Still Outstanding",
        amount: data.outstandingBalance,
        color: COLORS.danger,
      });
    }
    y = drawTotals(doc, totals, y + 8);

    doc
      .fontSize(9)
      .fillColor(COLORS.gray)
      .font("Helvetica")
      .text(
        c.vatRegistered
          ? `Amounts shown are VAT-inclusive at ${(c.vatRate * 100).toFixed(0)}%.`
          : "This document acknowledges receipt of payment. It is not a BIR Official Receipt.",
        50,
        y + 24,
        { width: doc.page.width - 100 }
      );

    drawFooter(doc, "Keep this document as proof of payment.");
  });
}

// ---------------------------------------------------------------------------
// Invoice — what is owed, before it's paid
// ---------------------------------------------------------------------------

async function buildInvoicePdf(data) {
  const c = company();

  return toBuffer((doc) => {
    drawHeader(doc, {
      title: "INVOICE",
      subtitle: `No. ${data.documentNo}`,
    });

    const fullyPaid = Number(data.amountDue || 0) <= 0;
    drawStatusBadge(
      doc,
      fullyPaid ? "PAID IN FULL" : "PAYMENT DUE",
      fullyPaid ? COLORS.success : COLORS.orange,
      50,
      112
    );

    let y = drawMetaBlock(
      doc,
      [
        ["Invoice No.", data.documentNo],
        ["Issue Date", formatDate(data.issuedAt || new Date())],
        ["Due Date", data.dueDate ? formatDate(data.dueDate) : "Upon receipt"],
        ["Booking Reference", data.booking?.id],
        ["Service", data.booking?.serviceCategory],
        ["Service Date", data.booking?.scheduledDate ? formatDate(data.booking.scheduledDate) : null],
        ["Service Address", data.booking?.serviceAddress],
        ["Billed To", data.customer?.fullName],
        ["Email", data.customer?.email],
        ["Contact", data.customer?.phone],
      ],
      146
    );

    y = drawLineItems(doc, data.items, y + 10);

    const totals = [{ label: "Subtotal", amount: data.subtotal }];

    if (c.vatRegistered) {
      totals.push({ label: `VAT (${(c.vatRate * 100).toFixed(0)}%)`, amount: data.vat || 0 });
    }
    totals.push({ label: "Total", amount: data.total, emphasis: true });

    if (Number(data.amountPaid || 0) > 0) {
      totals.push({ label: "Less: Paid", amount: -Number(data.amountPaid), color: COLORS.success });
    }
    totals.push({
      label: "Amount Due",
      amount: data.amountDue,
      emphasis: true,
      color: fullyPaid ? COLORS.success : COLORS.danger,
    });

    y = drawTotals(doc, totals, y + 8);

    if (data.notes) {
      doc
        .fontSize(9)
        .fillColor(COLORS.gray)
        .font("Helvetica")
        .text(data.notes, 50, y + 20, { width: doc.page.width - 100 });
      y += 40;
    }

    doc
      .fontSize(9)
      .fillColor(COLORS.gray)
      .text(
        "Payment can be settled online from your Safe Hands dashboard (card, GCash, Maya, GrabPay) " +
          "or in cash directly to the assigned plumber on site.",
        50,
        y + 14,
        { width: doc.page.width - 100 }
      );

    drawFooter(doc, "Questions about this invoice? Reply to our support line with the booking reference.");
  });
}

// ---------------------------------------------------------------------------
// Finance report — the accountant hand-off
// ---------------------------------------------------------------------------

/**
 * @param {object} data
 * @param {object} data.summary - { revenue, expenses, refunds, netIncome }
 * @param {Array}  data.transactions
 * @param {string} [data.from] @param {string} [data.to]
 */
async function buildFinanceReportPdf(data) {
  return toBuffer((doc) => {
    const period =
      data.from || data.to
        ? `${data.from ? new Date(data.from).toLocaleDateString("en-PH") : "start"} – ${
            data.to ? new Date(data.to).toLocaleDateString("en-PH") : "today"
          }`
        : "All time";

    drawHeader(doc, { title: "FINANCIAL REPORT", subtitle: period });

    let y = 130;

    // Summary cards
    const cards = [
      { label: "Revenue", value: data.summary.revenue, color: COLORS.success },
      { label: "Expenses", value: data.summary.expenses, color: COLORS.orange },
      { label: "Refunds", value: data.summary.refunds, color: COLORS.danger },
      { label: "Net Income", value: data.summary.netIncome, color: COLORS.blue },
    ];

    const cardW = (doc.page.width - 100 - 30) / 4;
    cards.forEach((card, i) => {
      const x = 50 + i * (cardW + 10);
      doc.roundedRect(x, y, cardW, 58, 8).fill(COLORS.light);
      doc
        .fillColor(COLORS.gray)
        .fontSize(8)
        .font("Helvetica-Bold")
        .text(card.label.toUpperCase(), x + 10, y + 12, { width: cardW - 20 });
      doc
        .fillColor(card.color)
        .fontSize(12)
        .font("Helvetica-Bold")
        .text(peso(card.value), x + 10, y + 30, { width: cardW - 20 });
    });

    y += 84;

    doc
      .fillColor("#16233a")
      .fontSize(12)
      .font("Helvetica-Bold")
      .text(`Transactions (${data.transactions.length})`, 50, y);
    y += 22;

    // Table header
    const cols = { date: 50, type: 140, desc: 250, status: 410, amount: 470 };
    doc.rect(50, y, doc.page.width - 100, 20).fill(COLORS.light);
    doc.fillColor(COLORS.gray).fontSize(8).font("Helvetica-Bold");
    doc.text("DATE", cols.date + 6, y + 6);
    doc.text("TYPE", cols.type, y + 6);
    doc.text("DESCRIPTION", cols.desc, y + 6);
    doc.text("STATUS", cols.status, y + 6);
    doc.text("AMOUNT", cols.amount, y + 6, { width: 75, align: "right" });
    y += 26;

    doc.font("Helvetica").fontSize(8.5);

    for (const t of data.transactions) {
      if (y > doc.page.height - 110) {
        doc.addPage();
        y = 60;
      }

      const isCredit = t.type === "BOOKING_PAYMENT";
      doc.fillColor("#16233a");
      doc.text(new Date(t.createdAt).toLocaleDateString("en-PH"), cols.date + 6, y, { width: 85 });
      doc.text(String(t.type).replace(/_/g, " "), cols.type, y, { width: 105 });
      doc.text((t.description || "—").slice(0, 46), cols.desc, y, { width: 155 });
      doc.fillColor(t.paymentStatus === "PAID" ? COLORS.success : COLORS.gray);
      doc.text(t.paymentStatus, cols.status, y, { width: 60 });
      doc.fillColor(isCredit ? COLORS.success : COLORS.danger);
      doc.text(`${isCredit ? "" : "-"}${peso(t.amount)}`, cols.amount, y, {
        width: 75,
        align: "right",
      });

      y += 16;
    }

    drawFooter(
      doc,
      "Figures are drawn from recorded transactions and are for management reporting. " +
        "Have them reconciled against bank and PayMongo settlement reports before filing."
    );
  });
}

module.exports = {
  buildReceiptPdf,
  buildInvoicePdf,
  buildFinanceReportPdf,
  peso,
};
