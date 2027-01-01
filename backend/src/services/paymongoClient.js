/**
 * Minimal PayMongo REST API wrapper.
 * Docs: https://developers.paymongo.com/reference/checkout-sessions
 *
 * We use PayMongo's hosted Checkout Sessions so we never touch raw card data
 * ourselves (PCI scope stays with PayMongo). Amounts are in centavos (PHP smallest unit).
 */
const crypto = require("crypto");

const PAYMONGO_API_BASE = "https://api.paymongo.com/v1";

function getSecretKey() {
  const key = process.env.PAYMONGO_SECRET_KEY;
  if (!key) {
    throw new Error("PAYMONGO_SECRET_KEY is not configured");
  }
  return key;
}

function authHeader() {
  const encoded = Buffer.from(`${getSecretKey()}:`).toString("base64");
  return `Basic ${encoded}`;
}

async function paymongoRequest(path, { method = "GET", body } = {}) {
  const res = await fetch(`${PAYMONGO_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = json?.errors?.[0]?.detail || `PayMongo request failed (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    err.paymongoErrors = json?.errors;
    throw err;
  }
  return json;
}

/**
 * Creates a hosted Checkout Session for a single line item.
 * @param {object} opts
 * @param {number} opts.amountCentavos - integer amount in centavos (PHP)
 * @param {string} opts.description - shown to the payer in checkout
 * @param {string} opts.referenceNumber - our internal reference (e.g. bookingId:type)
 * @param {string} opts.successUrl
 * @param {string} opts.cancelUrl
 * @param {object} [opts.metadata]
 * @param {string} opts.customerEmail
 * @param {string} opts.customerName
 */
async function createCheckoutSession({
  amountCentavos,
  description,
  referenceNumber,
  successUrl,
  cancelUrl,
  metadata = {},
  customerEmail,
  customerName,
}) {
  const payload = {
    data: {
      attributes: {
        send_email_receipt: true,
        show_description: true,
        show_line_items: true,
        cancel_url: cancelUrl,
        success_url: successUrl,
        description,
        reference_number: referenceNumber,
        line_items: [
          {
            currency: "PHP",
            amount: amountCentavos,
            name: description,
            quantity: 1,
          },
        ],
        payment_method_types: ["card", "gcash", "paymaya", "grab_pay"],
        billing: customerEmail || customerName
          ? { name: customerName, email: customerEmail }
          : undefined,
        metadata,
      },
    },
  };

  const json = await paymongoRequest("/checkout_sessions", { method: "POST", body: payload });
  return json.data; // { id, attributes: { checkout_url, payment_intent, ... } }
}

async function retrieveCheckoutSession(id) {
  const json = await paymongoRequest(`/checkout_sessions/${id}`);
  return json.data;
}

/**
 * Verifies a PayMongo webhook signature.
 * Header format: "Paymongo-Signature: t=<timestamp>,te=<test_sig>,li=<live_sig>"
 * The signed payload is `${timestamp}.${rawBody}`, HMAC-SHA256 with the webhook secret.
 */
function verifyWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  if (!signatureHeader || !webhookSecret) return false;

  const parts = Object.fromEntries(
    signatureHeader.split(",").map((kv) => {
      const [k, v] = kv.split("=");
      return [k, v];
    })
  );

  const timestamp = parts.t;
  const signature = parts.li || parts.te; // live signature in production, test signature in dev
  if (!timestamp || !signature) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto.createHmac("sha256", webhookSecret).update(signedPayload).digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch {
    return false; // length mismatch etc.
  }
}

module.exports = {
  createCheckoutSession,
  retrieveCheckoutSession,
  verifyWebhookSignature,
};
