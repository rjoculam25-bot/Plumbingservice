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
 * Retrieves a payment intent, which is where the underlying payment id lives.
 * A refund is issued against a *payment*, not against the checkout session, so
 * we have to walk session -> payment intent -> payments[0].id.
 */
async function retrievePaymentIntent(id) {
  const json = await paymongoRequest(`/payment_intents/${id}`);
  return json.data;
}

/**
 * Resolves the refundable PayMongo payment id for one of our transactions.
 * Tries the payment intent first (the normal path), then falls back to
 * re-reading the checkout session in case the intent id was never stored.
 *
 * @returns {Promise<string|null>} the `pay_...` id, or null if none is refundable
 */
async function resolvePaymentId({ paymentIntentId, checkoutSessionId }) {
  if (paymentIntentId) {
    try {
      const intent = await retrievePaymentIntent(paymentIntentId);
      const payment = intent?.attributes?.payments?.[0];
      if (payment?.id) return payment.id;
    } catch {
      // fall through to the checkout session lookup
    }
  }

  if (checkoutSessionId) {
    try {
      const session = await retrieveCheckoutSession(checkoutSessionId);
      const payment = session?.attributes?.payments?.[0];
      if (payment?.id) return payment.id;
      const intentId = session?.attributes?.payment_intent?.id;
      if (intentId) {
        const intent = await retrievePaymentIntent(intentId);
        return intent?.attributes?.payments?.[0]?.id || null;
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Issues a refund against a settled payment.
 *
 * PayMongo reasons are a fixed vocabulary — anything else is rejected by the API,
 * so a free-text business reason goes in metadata instead.
 *
 * @param {object} opts
 * @param {string} opts.paymentId - "pay_..." id
 * @param {number} opts.amountCentavos - omit-equivalent (null) refunds the full amount
 * @param {"duplicate"|"fraudulent"|"requested_by_customer"|"others"} [opts.reason]
 * @param {object} [opts.metadata]
 */
async function createRefund({ paymentId, amountCentavos, reason = "requested_by_customer", metadata = {} }) {
  const allowedReasons = ["duplicate", "fraudulent", "requested_by_customer", "others"];
  const safeReason = allowedReasons.includes(reason) ? reason : "others";

  const attributes = {
    payment_id: paymentId,
    reason: safeReason,
    metadata,
  };
  if (amountCentavos != null) attributes.amount = amountCentavos;

  const json = await paymongoRequest("/refunds", {
    method: "POST",
    body: { data: { attributes } },
  });
  return json.data; // { id, attributes: { status, amount, ... } }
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
  retrievePaymentIntent,
  resolvePaymentId,
  createRefund,
  verifyWebhookSignature,
};
