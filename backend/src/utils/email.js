const nodemailer = require("nodemailer");

let transporter = null;

function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null; // Not configured — caller should log instead of sending.
  }
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transporter;
}

/**
 * Sends a plain HTML email. Falls back to console logging if SMTP isn't configured,
 * so local/dev environments don't crash the payment flow just because email isn't set up yet.
 */
async function sendEmail({ to, subject, html }) {
  const t = getTransporter();
  if (!t || !to) {
    console.log(`[email:skipped - SMTP not configured] To: ${to} | Subject: ${subject}`);
    return { skipped: true };
  }

  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      html,
    });
    return { skipped: false };
  } catch (err) {
    console.error("Failed to send email:", err.message);
    return { skipped: true, error: err.message };
  }
}

function formatCurrency(amount) {
  return `₱${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
}

/**
 * Sends a payment receipt to the customer once a Transaction is marked PAID.
 */
async function sendReceiptEmail({ to, customerName, receiptNo, description, amount, method, paidAt, bookingId }) {
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; color: #1f2937;">
      <h2 style="color:#1d5fa8;">Payment Receipt — Safe Hands Plumbing Services</h2>
      <p>Hi ${customerName || "there"},</p>
      <p>We've received your payment. Here are the details:</p>
      <table style="width:100%; border-collapse: collapse; margin: 16px 0;">
        <tr><td style="padding:6px 0; color:#5c6b7a;">Receipt No.</td><td style="text-align:right;">${receiptNo}</td></tr>
        <tr><td style="padding:6px 0; color:#5c6b7a;">Booking Ref.</td><td style="text-align:right;">${bookingId}</td></tr>
        <tr><td style="padding:6px 0; color:#5c6b7a;">Description</td><td style="text-align:right;">${description}</td></tr>
        <tr><td style="padding:6px 0; color:#5c6b7a;">Amount Paid</td><td style="text-align:right; font-weight:700;">${formatCurrency(amount)}</td></tr>
        <tr><td style="padding:6px 0; color:#5c6b7a;">Method</td><td style="text-align:right;">${method}</td></tr>
        <tr><td style="padding:6px 0; color:#5c6b7a;">Date</td><td style="text-align:right;">${new Date(paidAt).toLocaleString()}</td></tr>
      </table>
      <p style="color:#5c6b7a; font-size: 13px;">Keep this email as your official receipt. If you have questions about this charge, reply to this email or contact our support line.</p>
      <p>Thank you for trusting Safe Hands Plumbing Services.</p>
    </div>
  `;

  return sendEmail({ to, subject: `Payment Receipt #${receiptNo} — Safe Hands Plumbing`, html });
}

module.exports = { sendEmail, sendReceiptEmail };
