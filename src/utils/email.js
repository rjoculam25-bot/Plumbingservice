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
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  return transporter;
}

/**
 * Sends a plain HTML email. Falls back to console logging if SMTP isn't configured,
 * so local/dev environments don't crash the payment flow just because email isn't set up yet.
 */
async function sendEmail({ to, subject, html }) {
  const t = getTransporter();
  if (!to) {
    console.error(`Cannot send email without a recipient: ${subject}`);
    return { sent: false, skipped: true, reason: "missing_recipient" };
  }
  if (!t) {
    console.log(`[email:skipped - SMTP not configured] To: ${to} | Subject: ${subject}`);
    return { sent: false, skipped: true, reason: "not_configured" };
  }

  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      html,
    });
    return { sent: true, skipped: false };
  } catch (err) {
    console.error("Failed to send email:", err.message);
    return { sent: false, skipped: true, reason: "delivery_failed" };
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

// ---------------------------------------------------------------------------
// Shared chrome so every transactional email looks like it came from the same
// company. Keep these inline-styled — Gmail and Outlook both strip <style> blocks.
// ---------------------------------------------------------------------------
function layout(bodyHtml, { preheader = "" } = {}) {
  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 520px; margin: auto; color:#1f2937;">
      <div style="background:#0b2545;padding:18px 24px;border-radius:12px 12px 0 0;">
        <span style="color:#fff;font-weight:800;letter-spacing:.5px;font-size:17px;">
          SAFE HANDS <span style="color:#ff7a30;">PLUMBING</span>
        </span>
      </div>
      <div style="border:1px solid #e5e9f0;border-top:none;border-radius:0 0 12px 12px;padding:28px 24px;">
        ${bodyHtml}
      </div>
      <p style="color:#8a97a8;font-size:12px;line-height:1.5;text-align:center;margin-top:18px;">
        Safe Hands Plumbing Services &middot; Polomolok, Philippines<br />
        This is an automated message — please don't reply directly to it.
      </p>
    </div>
  `;
}

function button(url, label) {
  return `
    <p style="margin:26px 0;">
      <a href="${url}" style="background:#ff7a30;color:#fff;padding:13px 26px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">${label}</a>
    </p>
    <p style="color:#8a97a8;font-size:12px;word-break:break-all;">
      If the button doesn't work, paste this into your browser:<br />${url}
    </p>
  `;
}

/**
 * Sent on signup. The link carries a single-use token that expires in 24h.
 */
async function sendVerificationEmail({ to, fullName, verifyUrl }) {
  const html = layout(
    `
      <h2 style="color:#1d5fa8;margin-top:0;">Confirm your email address</h2>
      <p style="font-size:15px;line-height:1.6;">Hi ${fullName || "there"},</p>
      <p style="font-size:15px;line-height:1.6;">
        Thanks for creating a Safe Hands account. Please confirm this email address so we can
        send you booking confirmations, plumber arrival updates and payment receipts.
      </p>
      ${button(verifyUrl, "Verify My Email")}
      <p style="color:#5c6b7a;font-size:13px;">
        This link expires in 24 hours. If you didn't create an account, you can safely ignore this email.
      </p>
    `,
    { preheader: "Confirm your email to finish setting up your Safe Hands account." }
  );

  return sendEmail({ to, subject: "Confirm your email — Safe Hands Plumbing", html });
}

/**
 * Password reset. Deliberately vague about whether the account exists — the
 * controller sends the same API response either way to avoid account enumeration.
 */
async function sendPasswordResetEmail({ to, fullName, resetUrl, expiresMinutes = 60 }) {
  const html = layout(
    `
      <h2 style="color:#1d5fa8;margin-top:0;">Reset your password</h2>
      <p style="font-size:15px;line-height:1.6;">Hi ${fullName || "there"},</p>
      <p style="font-size:15px;line-height:1.6;">
        We received a request to reset the password on your Safe Hands account.
        Click below to choose a new one.
      </p>
      ${button(resetUrl, "Choose a New Password")}
      <p style="color:#5c6b7a;font-size:13px;">
        This link expires in ${expiresMinutes} minutes and can only be used once.
        <b>If you didn't request this, no action is needed</b> — your password hasn't changed.
      </p>
    `,
    { preheader: "Reset your Safe Hands password." }
  );

  return sendEmail({ to, subject: "Reset your password — Safe Hands Plumbing", html });
}

/**
 * Security alert — sent when a password actually changes or 2FA is toggled, so a
 * compromised account gets noticed by its real owner.
 */
async function sendSecurityAlertEmail({ to, fullName, event, occurredAt, ipAddress }) {
  const html = layout(
    `
      <h2 style="color:#1d5fa8;margin-top:0;">Security update on your account</h2>
      <p style="font-size:15px;line-height:1.6;">Hi ${fullName || "there"},</p>
      <p style="font-size:15px;line-height:1.6;">${event}</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
        <tr><td style="padding:6px 0;color:#5c6b7a;">When</td><td style="text-align:right;">${new Date(occurredAt).toLocaleString()}</td></tr>
        ${ipAddress ? `<tr><td style="padding:6px 0;color:#5c6b7a;">IP address</td><td style="text-align:right;">${ipAddress}</td></tr>` : ""}
      </table>
      <p style="color:#d64545;font-size:14px;line-height:1.6;">
        If this wasn't you, reset your password immediately and contact our support line.
      </p>
    `,
    { preheader: "A security setting on your account changed." }
  );

  return sendEmail({ to, subject: "Security alert — Safe Hands Plumbing", html });
}

/**
 * Confirmation that a complaint was logged, with the reference the customer can
 * quote on the phone.
 */
async function sendDisputeAckEmail({ to, fullName, reference, subject, dueBy }) {
  const html = layout(
    `
      <h2 style="color:#1d5fa8;margin-top:0;">We've received your complaint</h2>
      <p style="font-size:15px;line-height:1.6;">Hi ${fullName || "there"},</p>
      <p style="font-size:15px;line-height:1.6;">
        Your case has been logged and assigned to our service team. Please quote this
        reference in any follow-up:
      </p>
      <p style="font-size:22px;font-weight:700;color:#0b2545;letter-spacing:1px;margin:18px 0;">${reference}</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
        <tr><td style="padding:6px 0;color:#5c6b7a;">Subject</td><td style="text-align:right;">${subject}</td></tr>
        ${dueBy ? `<tr><td style="padding:6px 0;color:#5c6b7a;">We'll respond by</td><td style="text-align:right;">${new Date(dueBy).toLocaleString()}</td></tr>` : ""}
      </table>
      <p style="color:#5c6b7a;font-size:13px;">
        You can follow the progress of this case from the Support section of your dashboard.
      </p>
    `,
    { preheader: `Complaint ${reference} received.` }
  );

  return sendEmail({ to, subject: `Complaint ${reference} received — Safe Hands Plumbing`, html });
}

/**
 * Sent when an admin issues a refund, so the customer isn't left guessing when
 * the money will land.
 */
async function sendRefundEmail({ to, fullName, amount, reason, documentNo, method, bookingId }) {
  const settlementNote =
    method === "CASH"
      ? "Our team will arrange the cash refund with you directly."
      : "Refunds to cards and e-wallets typically settle in 5–10 banking days, depending on your bank or provider.";

  const html = layout(
    `
      <h2 style="color:#1d5fa8;margin-top:0;">A refund has been issued</h2>
      <p style="font-size:15px;line-height:1.6;">Hi ${fullName || "there"},</p>
      <p style="font-size:15px;line-height:1.6;">We've processed a refund on your booking.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">
        <tr><td style="padding:6px 0;color:#5c6b7a;">Refund No.</td><td style="text-align:right;">${documentNo || "—"}</td></tr>
        <tr><td style="padding:6px 0;color:#5c6b7a;">Booking Ref.</td><td style="text-align:right;">${bookingId}</td></tr>
        <tr><td style="padding:6px 0;color:#5c6b7a;">Amount</td><td style="text-align:right;font-weight:700;">${formatCurrency(amount)}</td></tr>
        ${reason ? `<tr><td style="padding:6px 0;color:#5c6b7a;">Reason</td><td style="text-align:right;">${reason}</td></tr>` : ""}
      </table>
      <p style="color:#5c6b7a;font-size:13px;">${settlementNote}</p>
    `,
    { preheader: `Refund of ${formatCurrency(amount)} issued.` }
  );

  return sendEmail({ to, subject: `Refund issued — Safe Hands Plumbing`, html });
}

/**
 * Emails a PDF invoice or receipt as an attachment.
 * @param {Buffer} pdfBuffer
 */
async function sendDocumentEmail({ to, subject, heading, body, pdfBuffer, filename }) {
  const t = getTransporter();
  const html = layout(`
    <h2 style="color:#1d5fa8;margin-top:0;">${heading}</h2>
    <p style="font-size:15px;line-height:1.6;">${body}</p>
    <p style="color:#5c6b7a;font-size:13px;">Your document is attached as a PDF.</p>
  `);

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
      attachments: pdfBuffer
        ? [{ filename: filename || "document.pdf", content: pdfBuffer, contentType: "application/pdf" }]
        : [],
    });
    return { skipped: false };
  } catch (err) {
    console.error("Failed to send document email:", err.message);
    return { skipped: true, error: err.message };
  }
}

module.exports = {
  sendEmail,
  sendReceiptEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendSecurityAlertEmail,
  sendDisputeAckEmail,
  sendRefundEmail,
  sendDocumentEmail,
  formatCurrency,
};
