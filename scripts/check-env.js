#!/usr/bin/env node
/**
 * Environment preflight.
 *
 * Run before a deploy (`npm run check:env`). Catches the class of problem that
 * otherwise surfaces as a confusing runtime failure hours later: a missing JWT
 * secret, a webhook secret that was never set so payments never confirm, or the
 * two JWT secrets accidentally being the same string.
 *
 * Exits non-zero on anything fatal, so it can gate a CI pipeline.
 */
require("dotenv").config();
const { getDirectPaymentOptions } = require("../src/utils/paymentPolicy");

const errors = [];
const warnings = [];
const isProd = process.env.NODE_ENV === "production";

const val = (k) => (process.env[k] || "").trim();
const isPlaceholder = (v) =>
  !v ||
  /^(replace_with|change-me|your_|sk_test_your|pk_test_your|whsk_your)/i.test(v) ||
  v === "changeme";

function required(key, why) {
  if (!val(key)) errors.push(`${key} is not set — ${why}`);
}
function requiredInProd(key, why) {
  if (!val(key)) (isProd ? errors : warnings).push(`${key} is not set — ${why}`);
}
function notPlaceholder(key, why) {
  if (val(key) && isPlaceholder(val(key))) {
    (isProd ? errors : warnings).push(`${key} still holds its example value — ${why}`);
  }
}

// --- Always required --------------------------------------------------------
required("DATABASE_URL", "the API cannot reach Postgres without it");
required("JWT_ACCESS_SECRET", "access tokens cannot be signed");
required("JWT_REFRESH_SECRET", "refresh tokens cannot be signed");

notPlaceholder("JWT_ACCESS_SECRET", "anyone reading this repo can forge a login token");
notPlaceholder("JWT_REFRESH_SECRET", "anyone reading this repo can forge a refresh token");

if (val("JWT_ACCESS_SECRET") && val("JWT_ACCESS_SECRET") === val("JWT_REFRESH_SECRET")) {
  errors.push(
    "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET are identical — a stolen access token could then be replayed as a refresh token"
  );
}
for (const k of ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"]) {
  const v = val(k);
  if (v && v.length < 32) {
    (isProd ? errors : warnings).push(`${k} is only ${v.length} characters — use at least 32 (64 hex is ideal)`);
  }
}

// --- CORS -------------------------------------------------------------------
// server.js refuses to boot in production without this, so fail here first
// where the message is more useful than a crash loop.
requiredInProd("CLIENT_URL", "the server refuses to start in production without an explicit CORS origin");
if (val("CLIENT_URL").includes("*")) {
  errors.push("CLIENT_URL must not contain a wildcard — list each allowed origin explicitly");
}
if (isProd && val("CLIENT_URL").includes("localhost")) {
  warnings.push("CLIENT_URL points at localhost while NODE_ENV=production");
}

// --- Payments ---------------------------------------------------------------
requiredInProd("PAYMONGO_SECRET_KEY", "no payment can be created");
requiredInProd("PAYMONGO_WEBHOOK_SECRET", "payments are taken but never confirm, so bookings stay unpaid");
notPlaceholder("PAYMONGO_SECRET_KEY", "payments will be rejected by PayMongo");
notPlaceholder("PAYMONGO_WEBHOOK_SECRET", "every incoming webhook will fail signature verification");

if (isProd && val("PAYMONGO_SECRET_KEY").startsWith("sk_test_")) {
  errors.push("PAYMONGO_SECRET_KEY is a TEST key while NODE_ENV=production — use a live key before accepting real payments");
}

const depositPct = Number(process.env.DEPOSIT_PERCENTAGE || 0.3);
if (!(depositPct > 0 && depositPct <= 1)) {
  errors.push(`DEPOSIT_PERCENTAGE must be a fraction between 0 and 1 (got "${process.env.DEPOSIT_PERCENTAGE}")`);
}
const inspectionFee = Number(val("INSPECTION_DIAGNOSTIC_FEE") || 300);
if (!Number.isFinite(inspectionFee) || inspectionFee < 0) {
  errors.push("INSPECTION_DIAGNOSTIC_FEE must be a non-negative amount");
}

// --- Deployment shape -------------------------------------------------------
if (isProd && !val("TRUST_PROXY")) {
  warnings.push(
    "TRUST_PROXY is not set — behind a load balancer every request looks like it came from the proxy, so one abusive client shares a rate-limit bucket with everyone"
  );
}
requiredInProd("UPLOAD_DIR", "job photos must be stored on a persistent mounted volume");

// --- Optional integrations, warn only ---------------------------------------
for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) {
  requiredInProd(key, "email verification, password recovery, and receipts depend on SMTP");
  notPlaceholder(key, "email delivery will fail with example SMTP credentials");
}
const smsProvider = (val("SMS_PROVIDER") || "semaphore").toLowerCase();
if (!["semaphore", "twilio"].includes(smsProvider)) {
  (isProd ? errors : warnings).push(`SMS_PROVIDER "${smsProvider}" is unsupported; use semaphore or twilio`);
}
const smsReady = smsProvider === "twilio"
  ? ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"]
    .every((key) => val(key) && !isPlaceholder(val(key)))
  : smsProvider === "semaphore"
    ? (val("SEMAPHORE_API_KEY") && !isPlaceholder(val("SEMAPHORE_API_KEY")))
      || (val("SMS_API_KEY") && !isPlaceholder(val("SMS_API_KEY")))
    : false;
if (!smsReady) warnings.push(`SMS provider "${smsProvider}" is not configured — SMS notifications will not be delivered`);

const directPaymentReady = Object.values(getDirectPaymentOptions())
  .some((option) => option.enabled);
if (!directPaymentReady) {
  warnings.push("No GCash, Maya, or bank transfer details are configured — customers will need to use cash until a company account is set up");
}

// --- Legal / BIR ------------------------------------------------------------
if (isProd) {
  for (const k of ["COMPANY_TIN", "COMPANY_ADDRESS", "COMPANY_NAME"]) {
    if (!val(k)) warnings.push(`${k} is blank — it prints on every receipt and invoice (see LAUNCH_CHECKLIST.md)`);
  }
}
if (val("COMPANY_VAT_REGISTERED") === "true") {
  warnings.push(
    "COMPANY_VAT_REGISTERED=true — confirm you actually hold BIR VAT registration; claiming it wrongly is a real problem"
  );
}

const minInstallment = Number(process.env.INSTALLMENT_MIN_AMOUNT || 0);
if (minInstallment > 0 && minInstallment < 1e7) {
  warnings.push(
    `In-house financing is reachable (INSTALLMENT_MIN_AMOUNT=${minInstallment}). This is lending — see the red section of LAUNCH_CHECKLIST.md before going live.`
  );
}

// --- Report -----------------------------------------------------------------
const bad = (s) => `\x1b[31m${s}\x1b[0m`;
const warn = (s) => `\x1b[33m${s}\x1b[0m`;
const good = (s) => `\x1b[32m${s}\x1b[0m`;

console.log(`\nEnvironment check (NODE_ENV=${process.env.NODE_ENV || "undefined"})\n`);
if (errors.length) {
  console.log(bad(`${errors.length} problem(s) that will break the app:`));
  errors.forEach((e) => console.log(bad("  ✗ ") + e));
  console.log();
}
if (warnings.length) {
  console.log(warn(`${warnings.length} thing(s) worth checking:`));
  warnings.forEach((w) => console.log(warn("  ! ") + w));
  console.log();
}
if (!errors.length && !warnings.length) console.log(good("  ✓ Everything looks configured.\n"));

process.exit(errors.length ? 1 : 0);
