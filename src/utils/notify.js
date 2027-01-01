const prisma = require("../config/db");
const { sendEmail } = require("./email");
const { sendSms } = require("./sms");

/**
 * Central notification fan-out: in-app record + socket push, plus optional
 * email and SMS depending on the user's preferences.
 *
 * Channel policy
 * --------------
 * TRANSACTIONAL messages (booking confirmed, plumber en route, receipt, security
 * alerts) are things the customer needs in order to receive the service they paid
 * for. They respect the notifyByEmail / notifyBySms channel switches but are not
 * gated behind a marketing opt-in.
 *
 * MARKETING messages (promos, "time for your annual check-up" upsells) require an
 * explicit opt-in — marketingEmailsOptIn / marketingSmsOptIn — which is what the
 * PH Data Privacy Act's consent requirement is about.
 *
 * Delivery failures are logged, never thrown: a dead SMTP server must not roll
 * back a booking transaction.
 */

// Notification types that should also try to reach the user by SMS. Kept
// deliberately short — every SMS costs money and burns goodwill.
const SMS_WORTHY = new Set([
  "PLUMBER_ASSIGNED",
  "STATUS_UPDATE",
  "CHANGE_ORDER",
  "PAYMENT_CONFIRMATION",
  "INSTALLMENT_DUE",
  "ACCOUNT_SECURITY",
]);

function wrapEmailHtml(title, message, ctaUrl, ctaLabel) {
  const cta =
    ctaUrl && ctaLabel
      ? `<p style="margin:26px 0;">
           <a href="${ctaUrl}" style="background:#ff7a30;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">${ctaLabel}</a>
         </p>`
      : "";

  return `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: auto; color:#1f2937;">
      <h2 style="color:#1d5fa8; margin-bottom:8px;">${title}</h2>
      <p style="font-size:15px; line-height:1.6;">${message}</p>
      ${cta}
      <hr style="border:none;border-top:1px solid #e5e9f0;margin:28px 0 14px;" />
      <p style="color:#8a97a8; font-size:12px; line-height:1.5;">
        Safe Hands Plumbing Services &middot; Polomolok, Philippines<br />
        You're receiving this because you have an active account with us.
        You can manage which updates you receive in your account settings.
      </p>
    </div>
  `;
}

/**
 * @param {object} io - socket.io server instance (may be null in scripts/cron)
 * @param {string} userId
 * @param {string} type - NotificationType enum value
 * @param {string} title
 * @param {string} message
 * @param {object} [options]
 * @param {"TRANSACTIONAL"|"MARKETING"} [options.category="TRANSACTIONAL"]
 * @param {boolean} [options.email=true] - attempt email for this message
 * @param {boolean} [options.sms] - override the SMS_WORTHY default
 * @param {string}  [options.smsText] - shorter body for SMS; falls back to `message`
 * @param {string}  [options.ctaUrl]
 * @param {string}  [options.ctaLabel]
 */
async function notifyUser(io, userId, type, title, message, options = {}) {
  const {
    category = "TRANSACTIONAL",
    email = true,
    sms,
    smsText,
    ctaUrl,
    ctaLabel,
  } = options;

  const notification = await prisma.notification.create({
    data: { userId, type, title, message },
  });

  if (io) {
    io.to(`user:${userId}`).emit("notification", notification);
  }

  // Fetch just what we need to decide on delivery channels.
  let user = null;
  try {
    user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        phone: true,
        fullName: true,
        notifyByEmail: true,
        notifyBySms: true,
        marketingEmailsOptIn: true,
        marketingSmsOptIn: true,
      },
    });
  } catch (err) {
    console.error("notifyUser: failed to load user preferences:", err.message);
  }
  if (!user) return notification;

  const isMarketing = category === "MARKETING";

  const mayEmail = isMarketing ? user.marketingEmailsOptIn : user.notifyByEmail;
  const maySms = isMarketing ? user.marketingSmsOptIn : user.notifyBySms;

  if (email && mayEmail && user.email) {
    sendEmail({
      to: user.email,
      subject: `${title} — Safe Hands Plumbing`,
      html: wrapEmailHtml(title, message, ctaUrl, ctaLabel),
    }).catch((err) => console.error("notifyUser email failed:", err.message));
  }

  const wantsSms = sms === undefined ? SMS_WORTHY.has(type) : sms;
  if (wantsSms && maySms && user.phone) {
    const body = `Safe Hands: ${smsText || message}`;
    sendSms(user.phone, body.slice(0, 300)).catch((err) =>
      console.error("notifyUser SMS failed:", err.message)
    );
  }

  return notification;
}

/**
 * Fan-out helper for staff broadcasts (e.g. low-stock alerts to all Super Admins).
 * In-app + socket only; we don't spam staff phones.
 */
async function notifyRole(io, role, type, title, message) {
  const users = await prisma.user.findMany({
    where: { role, isActive: true },
    select: { id: true },
  });

  const created = await Promise.all(
    users.map((u) =>
      prisma.notification.create({ data: { userId: u.id, type, title, message } })
    )
  );

  if (io) io.to(`role:${role}`).emit("notification", { type, title, message });
  return created;
}

module.exports = { notifyUser, notifyRole };
