/**
 * SMS delivery.
 *
 * Two providers are supported, chosen with SMS_PROVIDER:
 *   - "semaphore" (default) — Philippine provider, cheap local rates, supports
 *     a registered alphanumeric sender name.
 *   - "twilio" — international fallback.
 *
 * If the provider isn't configured the call is logged and skipped rather than
 * throwing, so a missing API key never takes down a booking or payment flow.
 */

const SEMAPHORE_API = "https://api.semaphore.co/api/v4/messages";

function hasCredential(value) {
  return Boolean(value && !/^(?:your_|replace_with|change-me)/i.test(value));
}

function isConfigured() {
  const provider = (process.env.SMS_PROVIDER || "semaphore").toLowerCase();
  if (provider === "twilio") {
    return Boolean(
      hasCredential(process.env.TWILIO_ACCOUNT_SID)
      && hasCredential(process.env.TWILIO_AUTH_TOKEN)
      && hasCredential(process.env.TWILIO_FROM_NUMBER)
    );
  }
  if (provider === "semaphore") {
    return hasCredential(process.env.SEMAPHORE_API_KEY || process.env.SMS_API_KEY);
  }
  return false;
}

/**
 * Normalises a Philippine mobile number to E.164 (+639XXXXXXXXX).
 * Accepts 09171234567, 9171234567, +639171234567, 639171234567 and numbers
 * with spaces, dashes or parentheses.
 * Returns null when the input can't be recognised as a PH mobile number.
 */
function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d+]/g, "");

  if (/^\+639\d{9}$/.test(digits)) return digits;
  if (/^639\d{9}$/.test(digits)) return `+${digits}`;
  if (/^09\d{9}$/.test(digits)) return `+63${digits.slice(1)}`;
  if (/^9\d{9}$/.test(digits)) return `+63${digits}`;

  // Already-E.164 non-PH numbers are passed through untouched.
  if (/^\+\d{8,15}$/.test(digits)) return digits;

  return null;
}

async function sendViaSemaphore(to, message) {
  // Semaphore takes local format without the leading +, and rejects E.164 with +.
  const localTo = to.startsWith("+63") ? `0${to.slice(3)}` : to.replace(/^\+/, "");

  const body = new URLSearchParams({
    apikey: process.env.SEMAPHORE_API_KEY || process.env.SMS_API_KEY,
    number: localTo,
    message,
  });
  if (process.env.SMS_SENDER_NAME) {
    body.append("sendername", process.env.SMS_SENDER_NAME);
  }

  const res = await fetch(SEMAPHORE_API, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `Semaphore responded ${res.status}: ${JSON.stringify(json || {}).slice(0, 200)}`
    );
  }
  // Semaphore returns an array of message objects.
  const first = Array.isArray(json) ? json[0] : json;
  return { providerMessageId: first?.message_id || null, raw: first };
}

async function sendViaTwilio(to, message) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      To: to,
      From: process.env.TWILIO_FROM_NUMBER,
      Body: message,
    }),
  });

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`Twilio responded ${res.status}: ${json?.message || "unknown error"}`);
  }
  return { providerMessageId: json?.sid || null, raw: json };
}

/**
 * Sends an SMS. Never throws — returns a result object the caller can log.
 *
 * @param {string} to - recipient number in any common PH format
 * @param {string} message - plain text body (keep under ~150 chars to stay 1 segment)
 */
async function sendSms(to, message) {
  const normalized = normalizePhone(to);

  if (!normalized) {
    console.warn(`[sms:skipped - unparseable number] ${to}`);
    return { skipped: true, reason: "invalid_number" };
  }
  if (!isConfigured()) {
    console.log(`[sms:skipped - provider not configured] To: ${normalized} | ${message}`);
    return { skipped: true, reason: "not_configured" };
  }

  const provider = (process.env.SMS_PROVIDER || "semaphore").toLowerCase();
  if (!["semaphore", "twilio"].includes(provider)) {
    console.error(`SMS delivery skipped: unsupported SMS_PROVIDER "${provider}"`);
    return { skipped: true, reason: "unsupported_provider" };
  }

  try {
    const result =
      provider === "twilio"
        ? await sendViaTwilio(normalized, message)
        : await sendViaSemaphore(normalized, message);
    return { skipped: false, provider, ...result };
  } catch (err) {
    // Deliberately swallowed: an SMS outage must not roll back a paid booking.
    console.error(`Failed to send SMS via ${provider}:`, err.message);
    return { skipped: true, reason: "send_failed", error: err.message };
  }
}

module.exports = { sendSms, normalizePhone, isConfigured };
