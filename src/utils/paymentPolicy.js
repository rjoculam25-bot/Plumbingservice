function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function isSettledRefund(item) {
  return item.type === "REFUND"
    && (item.provider === "paymongo" || item.metadata?.settlement === "manual_settled");
}

function getCreditedAmount(transactions = [], submissions = []) {
  const payments = transactions
    .filter((item) =>
      item.type !== "REFUND"
      && ["PAID", "PARTIAL", "REFUNDED"].includes(item.paymentStatus)
      && item.providerRefType !== "DIRECT_MANUAL"
      && item.providerRefType !== "BALANCE_SESSION"
      && item.provider !== "direct"
    )
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const verifiedSubmissionTotal = submissions
    .filter((item) => item.status === "VERIFIED")
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const settledRefundTotal = transactions
    .filter(isSettledRefund)
    .reduce((sum, item) => sum + Number(item.amount), 0);
  return roundMoney(payments + verifiedSubmissionTotal - settledRefundTotal);
}

function getCreditedBaseAmount(transactions = [], submissions = []) {
  const basePayments = transactions
    .filter((item) =>
      item.type !== "REFUND"
      && ["PAID", "PARTIAL", "REFUNDED"].includes(item.paymentStatus)
      && item.providerRefType !== "DIRECT_MANUAL"
      && item.providerRefType !== "CHANGE_ORDER"
      && item.providerRefType !== "BALANCE_SESSION"
      && item.provider !== "direct"
    )
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const verifiedSubmissionTotal = submissions
    .filter((item) => item.status === "VERIFIED")
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const changeOrderIds = new Set(
    transactions.filter((item) => item.providerRefType === "CHANGE_ORDER").map((item) => item.id)
  );
  const settledRefundTotal = transactions
    .filter((item) => isSettledRefund(item) && !changeOrderIds.has(item.refundOfTransactionId))
    .reduce((sum, item) => sum + Number(item.amount), 0);
  return roundMoney(basePayments + verifiedSubmissionTotal - settledRefundTotal);
}

function getOverpaymentAmount(total, transactions = [], submissions = []) {
  return Math.max(0, roundMoney(getCreditedAmount(transactions, submissions) - Number(total)));
}

function getOutstandingAmount(total, transactions = [], submissions = []) {
  return Math.max(0, roundMoney(Number(total) - getCreditedAmount(transactions, submissions)));
}

function paymentMatchesOutstanding(paymentAmount, outstandingAmount) {
  return roundMoney(paymentAmount) === roundMoney(outstandingAmount);
}

function configuredValue(value) {
  return typeof value === "string"
    && Boolean(value.trim())
    && !/^(?:your_|replace_with|change-me|example)/i.test(value.trim());
}

function validQrUrl(value) {
  if (!configuredValue(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function getDirectPaymentOptions(env = process.env) {
  const gcash = {
    qrImageUrl: env.GCASH_QR_IMAGE_URL || "",
    accountName: env.GCASH_ACCOUNT_NAME || "",
    accountNumber: env.GCASH_ACCOUNT_NUMBER || "",
  };
  gcash.enabled = validQrUrl(gcash.qrImageUrl)
    || (configuredValue(gcash.accountName) && configuredValue(gcash.accountNumber));

  const maya = {
    qrImageUrl: env.MAYA_QR_IMAGE_URL || "",
    accountName: env.MAYA_ACCOUNT_NAME || "",
    accountNumber: env.MAYA_ACCOUNT_NUMBER || "",
  };
  maya.enabled = validQrUrl(maya.qrImageUrl)
    || (configuredValue(maya.accountName) && configuredValue(maya.accountNumber));

  const bankTransfer = {
    bankName: env.BANK_NAME || "",
    accountName: env.BANK_ACCOUNT_NAME || "",
    accountNumber: env.BANK_ACCOUNT_NUMBER || "",
  };
  bankTransfer.enabled = Boolean(
    configuredValue(bankTransfer.bankName)
    && configuredValue(bankTransfer.accountName)
    && configuredValue(bankTransfer.accountNumber)
  );

  return { gcash, maya, bankTransfer };
}

function isDirectPaymentEnabled(method, env = process.env) {
  const options = getDirectPaymentOptions(env);
  if (method === "GCASH") return options.gcash.enabled;
  if (method === "MAYA") return options.maya.enabled;
  if (method === "BANK_TRANSFER") return options.bankTransfer.enabled;
  return false;
}

module.exports = {
  roundMoney,
  getCreditedAmount,
  getCreditedBaseAmount,
  getOutstandingAmount,
  getOverpaymentAmount,
  paymentMatchesOutstanding,
  getDirectPaymentOptions,
  isDirectPaymentEnabled,
};
