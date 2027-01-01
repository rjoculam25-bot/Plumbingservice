const assert = require("assert");
const Module = require("module");
const path = require("path");
const jwt = require("jsonwebtoken");

const secret = "test-access-secret-for-auth-tests";
process.env.JWT_ACCESS_SECRET = secret;

let account = { id: "user-1", email: "staff@example.com", role: "PLUMBER", isActive: true };
let queryError = null;
const prismaStub = {
  user: {
    findUnique: async () => {
      if (queryError) throw queryError;
      return account;
    },
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "../config/db" && parent?.filename.endsWith(path.join("middleware", "auth.js"))) {
    return prismaStub;
  }
  return originalLoad.apply(this, arguments);
};

const { authenticate } = require("../src/middleware/auth");

async function run(token) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let nextCalls = 0;
  await authenticate(req, res, () => { nextCalls += 1; });
  return { req, res, nextCalls };
}

async function main() {
  let token = jwt.sign({ id: account.id, role: "CUSTOMER", email: "stale@example.com" }, secret);
  let result = await run(token);
  assert.strictEqual(result.nextCalls, 1, "active user should pass");
  assert.strictEqual(result.req.user.role, "PLUMBER", "current database role should override stale token role");
  assert.strictEqual(result.req.user.email, account.email, "current database email should override stale token email");

  account = { ...account, isActive: false };
  result = await run(token);
  assert.strictEqual(result.res.statusCode, 401, "disabled user should be denied");
  assert.strictEqual(result.nextCalls, 0, "disabled user must not reach the route");

  account = null;
  result = await run(token);
  assert.strictEqual(result.res.statusCode, 401, "deleted user should be denied");

  account = { id: "user-1", email: "staff@example.com", role: "PLUMBER", isActive: true };
  queryError = new Error("database unavailable");
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    result = await run(token);
  } finally {
    console.error = originalConsoleError;
    queryError = null;
  }
  assert.strictEqual(result.res.statusCode, 503, "database failure must not authenticate by default");
  assert.strictEqual(result.nextCalls, 0, "database failure must not reach the route");

  console.log("Account access checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
