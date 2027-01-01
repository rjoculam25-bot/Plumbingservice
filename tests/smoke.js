// Verifies every backend module loads and every route mounts, without a database.
// @prisma/client can't be generated in this sandbox (engine download blocked), so
// we stub it with a Proxy that answers any model/method access.
const Module = require("module");
const origLoad = Module._load;

const modelStub = new Proxy({}, {
  get: () => async () => null,
});
const clientStub = new Proxy({
  $transaction: async (arg) => (typeof arg === "function" ? arg(clientStub) : []),
  $queryRaw: async () => [],
  $connect: async () => {},
  $disconnect: async () => {},
}, {
  get: (target, prop) => (prop in target ? target[prop] : modelStub),
});

Module._load = function (request, parent, isMain) {
  if (request === "@prisma/client") {
    return { PrismaClient: function () { return clientStub; }, Prisma: {} };
  }
  return origLoad.apply(this, arguments);
};

process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
process.env.JWT_ACCESS_SECRET = "test-access-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.RUN_SCHEDULED_JOBS = "false";
process.env.PORT = "0";

const fs = require("fs"), path = require("path");
let fail = 0, ok = 0;
for (const dir of ["controllers", "routes", "utils", "services", "middleware", "jobs"]) {
  const d = path.join(__dirname, '..', "src", dir);
  if (!fs.existsSync(d)) continue;
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith(".js"))) {
    try { require(path.join(d, f)); ok++; }
    catch (e) { fail++; console.error("FAIL", `${dir}/${f}`, "->", e.message); }
  }
}
console.log(`\nModules: ${ok} loaded, ${fail} failed`);

// Now mount the whole express app and enumerate the route table.
try {
  const express = require("express");
  const app = express();
  const mounts = {
    "/api/auth": "authRoutes", "/api/bookings": "bookingRoutes", "/api/inventory": "inventoryRoutes",
    "/api/finance": "financeRoutes", "/api/reviews": "reviewRoutes", "/api/service-categories": "serviceCategoryRoutes",
    "/api/change-orders": "changeOrderRoutes", "/api/staff": "staffRoutes", "/api/uploads": "uploadRoutes",
    "/api/addresses": "addressRoutes", "/api/payments": "paymentRoutes", "/api/disputes": "disputeRoutes",
    "/api/refunds": "refundRoutes", "/api/documents": "documentRoutes", "/api/installments": "installmentRoutes",
    "/api/protection": "protectionRoutes",
    "/api": "miscRoutes",
  };
  const routes = [];
  for (const [base, mod] of Object.entries(mounts)) {
    const r = require(path.join(__dirname, '..', "src", "routes", mod));
    app.use(base, r);
    for (const layer of r.stack || []) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) {
          routes.push(`${m.toUpperCase().padEnd(6)} ${base}${layer.route.path}`);
        }
      }
    }
  }
  console.log(`\nMounted ${routes.length} routes across ${Object.keys(mounts).length} routers:\n`);
  console.log(routes.sort().join("\n"));
} catch (e) {
  console.error("\nRoute mounting FAILED:", e.message);
  process.exitCode = 1;
}
