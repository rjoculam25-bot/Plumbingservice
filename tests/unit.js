const assert = require("assert");
const { normalizePhone, isConfigured: isSmsConfigured } = require("../src/utils/sms");
const { toCsv, escapeCell } = require("../src/utils/csv");
const { parseDuration, hashToken, generateRecoveryCodes, safeEqual } = require("../src/utils/tokens");
const {
  getCreditedAmount,
  getCreditedBaseAmount,
  getOutstandingAmount,
  getOverpaymentAmount,
  paymentMatchesOutstanding,
  getDirectPaymentOptions,
  isDirectPaymentEnabled,
} = require("../src/utils/paymentPolicy");

let pass = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok  " + name); } catch (e) { console.error("  FAIL " + name + " -> " + e.message); process.exitCode = 1; } };

console.log("\nPH phone normalisation");
t("09xx local", () => assert.strictEqual(normalizePhone("09171234567"), "+639171234567"));
t("with spaces/dashes", () => assert.strictEqual(normalizePhone("0917 123-4567"), "+639171234567"));
t("63 prefix", () => assert.strictEqual(normalizePhone("639171234567"), "+639171234567"));
t("already E.164", () => assert.strictEqual(normalizePhone("+639171234567"), "+639171234567"));
t("bare 9xx", () => assert.strictEqual(normalizePhone("9171234567"), "+639171234567"));
t("parenthesised", () => assert.strictEqual(normalizePhone("(0917) 123 4567"), "+639171234567"));
t("landline rejected", () => assert.strictEqual(normalizePhone("082-221-1234"), null));
t("garbage rejected", () => assert.strictEqual(normalizePhone("not a number"), null));
t("empty rejected", () => assert.strictEqual(normalizePhone(""), null));
t("Semaphore reads its documented key and ignores placeholders", () => {
  const previous = {
    provider: process.env.SMS_PROVIDER,
    semaphoreKey: process.env.SEMAPHORE_API_KEY,
    legacyKey: process.env.SMS_API_KEY,
  };
  process.env.SMS_PROVIDER = "semaphore";
  process.env.SEMAPHORE_API_KEY = "real-test-key";
  delete process.env.SMS_API_KEY;
  assert.strictEqual(isSmsConfigured(), true);
  process.env.SEMAPHORE_API_KEY = "your_sms_api_key";
  assert.strictEqual(isSmsConfigured(), false);
  if (previous.provider === undefined) delete process.env.SMS_PROVIDER;
  else process.env.SMS_PROVIDER = previous.provider;
  if (previous.semaphoreKey === undefined) delete process.env.SEMAPHORE_API_KEY;
  else process.env.SEMAPHORE_API_KEY = previous.semaphoreKey;
  if (previous.legacyKey === undefined) delete process.env.SMS_API_KEY;
  else process.env.SMS_API_KEY = previous.legacyKey;
});

console.log("\nCSV escaping / injection safety");
t("formula prefixed", () => assert.strictEqual(escapeCell("=1+1"), "'=1+1"));
t("plus prefixed", () => assert.strictEqual(escapeCell("+44 phone"), "'+44 phone"));
t("at prefixed", () => assert.strictEqual(escapeCell("@SUM(A1)"), "'@SUM(A1)"));
t("minus prefixed", () => assert.strictEqual(escapeCell("-500"), "'-500"));
t("comma quoted", () => assert.strictEqual(escapeCell("Santos, Maria"), '"Santos, Maria"'));
t("quotes doubled", () => assert.strictEqual(escapeCell('He said "hi"'), '"He said ""hi"""'));
t("newline quoted", () => assert.ok(escapeCell("a\nb").startsWith('"')));
t("null -> empty", () => assert.strictEqual(escapeCell(null), ""));
t("plain untouched", () => assert.strictEqual(escapeCell("Leak Repair"), "Leak Repair"));
t("csv has BOM + CRLF", () => {
  const csv = toCsv([{ label: "A", key: "a" }], [{ a: 1 }]);
  assert.ok(csv.startsWith("\uFEFF"), "missing BOM");
  assert.ok(csv.includes("\r\n"), "missing CRLF");
});

console.log("\nDuration parsing");
t("15m", () => assert.strictEqual(parseDuration("15m", 0), 900000));
t("7d", () => assert.strictEqual(parseDuration("7d", 0), 604800000));
t("24h", () => assert.strictEqual(parseDuration("24h", 0), 86400000));
t("bad value -> fallback", () => assert.strictEqual(parseDuration("banana", 123), 123));
t("undefined -> fallback", () => assert.strictEqual(parseDuration(undefined, 456), 456));

console.log("\nTokens");
t("hash is stable", () => assert.strictEqual(hashToken("abc"), hashToken("abc")));
t("hash differs", () => assert.notStrictEqual(hashToken("abc"), hashToken("abd")));
t("hash is 64 hex", () => assert.match(hashToken("x"), /^[0-9a-f]{64}$/));
t("recovery codes unique & formatted", () => {
  const codes = generateRecoveryCodes(10);
  assert.strictEqual(codes.length, 10);
  assert.strictEqual(new Set(codes).size, 10);
  codes.forEach((c) => assert.match(c, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/));
});
t("safeEqual true/false", () => {
  assert.strictEqual(safeEqual("abc", "abc"), true);
  assert.strictEqual(safeEqual("abc", "abd"), false);
  assert.strictEqual(safeEqual("abc", "abcd"), false);
});

console.log("\nPayment totals and configuration");
t("verified payments and provider payments count once", () => {
  const transactions = [
    { amount: 300, paymentStatus: "PAID", providerRefType: "DEPOSIT", provider: "paymongo" },
    { amount: 500, paymentStatus: "PAID", providerRefType: "BALANCE_BASE", provider: "direct" },
    { amount: 500, paymentStatus: "PAID", providerRefType: "DIRECT_MANUAL" },
    { amount: 900, paymentStatus: "UNPAID", providerRefType: "BALANCE_BASE" },
  ];
  const submissions = [
    { amount: 500, status: "VERIFIED" },
    { amount: 200, status: "PENDING" },
  ];
  assert.strictEqual(getCreditedAmount(transactions, submissions), 800);
  assert.strictEqual(getOutstandingAmount(1000, transactions, submissions), 200);
});
t("payment verification requires the exact outstanding balance to the cent", () => {
  assert.strictEqual(paymentMatchesOutstanding(1000, 1000), true);
  assert.strictEqual(paymentMatchesOutstanding(1000.001, 1000), true);
  assert.strictEqual(paymentMatchesOutstanding(999.99, 1000), false);
});
t("refunds reduce credited payments only when settled", () => {
  const payments = [
    { type: "BOOKING_PAYMENT", amount: 1500, paymentStatus: "PAID", provider: "paymongo", providerRefType: "DEPOSIT" },
    { type: "REFUND", amount: 1200, paymentStatus: "PAID", provider: null, metadata: { settlement: "manual_pending" } },
  ];
  assert.strictEqual(getOverpaymentAmount(300, payments), 1200);
  payments[1].metadata.settlement = "manual_settled";
  assert.strictEqual(getOutstandingAmount(300, payments), 0);
  assert.strictEqual(getOverpaymentAmount(300, payments), 0);
});
t("full online refunds reverse a fully refunded payment", () => {
  const transactions = [
    { type: "BOOKING_PAYMENT", amount: 300, paymentStatus: "REFUNDED", provider: "paymongo", providerRefType: "DEPOSIT" },
    { type: "REFUND", amount: 300, paymentStatus: "PAID", provider: "paymongo" },
  ];
  assert.strictEqual(getCreditedAmount(transactions), 0);
  assert.strictEqual(getOutstandingAmount(300, transactions), 300);
});
t("a refunded change order does not reduce base-price credit", () => {
  const transactions = [
    { id: "base", type: "BOOKING_PAYMENT", amount: 1000, paymentStatus: "PAID", provider: "paymongo" },
    { id: "addon", type: "BOOKING_PAYMENT", amount: 500, paymentStatus: "PAID", provider: "paymongo", providerRefType: "CHANGE_ORDER" },
    { type: "REFUND", amount: 200, paymentStatus: "PAID", provider: "paymongo", refundOfTransactionId: "addon" },
  ];
  assert.strictEqual(getCreditedBaseAmount(transactions), 1000);
});
t("deposit reduces the remaining base amount", () => {
  const transactions = [
    { amount: 300, paymentStatus: "PAID", providerRefType: "DEPOSIT", provider: "paymongo" },
    { amount: 200, paymentStatus: "PAID", providerRefType: "CHANGE_ORDER", provider: "paymongo" },
  ];
  assert.strictEqual(getCreditedBaseAmount(transactions), 300);
});
t("manual transfer configuration requires usable company details", () => {
  const options = getDirectPaymentOptions({
    GCASH_ACCOUNT_NAME: "Safe Hands",
    GCASH_ACCOUNT_NUMBER: "09171234567",
    MAYA_ACCOUNT_NAME: "Safe Hands",
    BANK_NAME: "Bank",
    BANK_ACCOUNT_NAME: "Safe Hands",
    BANK_ACCOUNT_NUMBER: "123",
  });
  assert.strictEqual(options.gcash.enabled, true);
  assert.strictEqual(options.maya.enabled, false);
  assert.strictEqual(options.bankTransfer.enabled, true);
  assert.strictEqual(isDirectPaymentEnabled("MAYA", {}), false);
});

// installmentController pulls in prisma, so stub it first.
const Module = require("module"); const orig = Module._load;
Module._load = function (r) { if (r === "@prisma/client") return { PrismaClient: function () { return new Proxy({}, { get: () => () => {} }); } }; return orig.apply(this, arguments); };
const { computePlan } = require("../src/controllers/installmentController");

console.log("\nInstallment plan maths");
t("schedule sums exactly to financed amount", () => {
  for (const [total, down, term] of [[20000, 4000, 3], [33333.33, 6666.67, 6], [15000, 3000, 12], [99999.99, 20000, 6]]) {
    const p = computePlan(total, down, term);
    const sum = p.schedule.reduce((s, i) => s + i.amount, 0);
    assert.ok(Math.abs(sum - p.financedAmount) < 0.005,
      `term ${term}: schedule ${sum} != financed ${p.financedAmount}`);
    assert.strictEqual(p.schedule.length, term);
  }
});
t("final instalment absorbs remainder", () => {
  const p = computePlan(10000, 2000, 3); // 8000/3 doesn't divide evenly
  assert.ok(p.finalMonthAmount >= p.monthlyAmount);
});
t("due dates are monthly and ascending", () => {
  const p = computePlan(20000, 4000, 6);
  for (let i = 1; i < p.schedule.length; i++) {
    assert.ok(p.schedule[i].dueDate > p.schedule[i - 1].dueDate);
  }
});
t("total repayable = down + financed", () => {
  const p = computePlan(50000, 10000, 12);
  assert.ok(Math.abs(p.totalRepayable - (p.downPaymentAmount + p.financedAmount)) < 0.005);
});
t("zero-fee term adds nothing", () => {
  const p = computePlan(20000, 4000, 3); // 3-month default fee is 0
  assert.strictEqual(p.serviceFee, 0);
  assert.strictEqual(p.financedAmount, 16000);
});

console.log(`\n${pass} assertions passed`);
