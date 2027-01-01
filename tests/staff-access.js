const assert = require("assert");
const Module = require("module");
const path = require("path");

let target = null;
let activeOwnerCount = 0;
let updateCount = 0;
let revokedUserId = null;
const tx = {
  user: {
    findUnique: async () => target,
    count: async () => activeOwnerCount,
    updateMany: async () => ({ count: updateCount }),
  },
};
const prismaStub = { $transaction: async (callback) => callback(tx) };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "../config/db" && parent?.filename.endsWith(path.join("controllers", "staffController.js"))) {
    return prismaStub;
  }
  if (request === "../utils/auditLog" && parent?.filename.endsWith(path.join("controllers", "staffController.js"))) {
    return { logAction: async () => {} };
  }
  if (request === "../services/sessionService" && parent?.filename.endsWith(path.join("controllers", "staffController.js"))) {
    return { revokeAllForUser: async (userId) => { revokedUserId = userId; } };
  }
  return originalLoad.apply(this, arguments);
};

const { setStaffActive } = require("../src/controllers/staffController");
Module._load = originalLoad;

async function invoke(id, isActive, requesterId = "owner-1") {
  const req = { params: { id }, body: { isActive }, user: { id: requesterId } };
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await setStaffActive(req, res);
  return res;
}

async function main() {
  target = { id: "customer-1", role: "CUSTOMER", isActive: true };
  updateCount = 1;
  let res = await invoke(target.id, false);
  assert.strictEqual(res.statusCode, 404, "customer accounts cannot be managed as staff");

  target = { id: "owner-2", role: "SUPER_ADMIN", isActive: true };
  activeOwnerCount = 0;
  res = await invoke(target.id, false);
  assert.strictEqual(res.statusCode, 409, "the final active Owner cannot be disabled");

  target = { id: "plumber-1", role: "PLUMBER", isActive: true };
  updateCount = 1;
  revokedUserId = null;
  res = await invoke(target.id, false);
  assert.strictEqual(res.body.isActive, false, "staff account should be disabled");
  assert.strictEqual(revokedUserId, target.id, "staff refresh sessions should be revoked");

  res = await invoke("plumber-1", "false");
  assert.strictEqual(res.statusCode, 400, "account state must be a boolean");

  console.log("Staff account safety checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
