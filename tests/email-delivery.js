const assert = require("assert");
const nodemailer = require("nodemailer");

let deliveryFails = false;
nodemailer.createTransport = () => ({
  sendMail: async () => {
    if (deliveryFails) throw new Error("SMTP authentication details must not reach customers");
  },
});

for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) delete process.env[key];
const { sendEmail } = require("../src/utils/email");

async function run() {
  const notConfigured = await sendEmail({ to: "customer@example.com", subject: "Test", html: "" });
  assert.deepStrictEqual(notConfigured, {
    sent: false,
    skipped: true,
    reason: "not_configured",
  });

  process.env.SMTP_HOST = "smtp.test.invalid";
  process.env.SMTP_USER = "test-user";
  process.env.SMTP_PASS = "test-password";

  const sent = await sendEmail({ to: "customer@example.com", subject: "Test", html: "" });
  assert.strictEqual(sent.sent, true);

  deliveryFails = true;
  const failed = await sendEmail({ to: "customer@example.com", subject: "Test", html: "" });
  assert.strictEqual(failed.sent, false);
  assert.strictEqual(failed.reason, "delivery_failed");
  assert.strictEqual(failed.error, undefined);

  console.log("Email delivery status tests passed");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
