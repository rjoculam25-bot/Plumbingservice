require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");

const { uploadDir } = require("./config/uploadPaths");
const authRoutes = require("./routes/authRoutes");
const bookingRoutes = require("./routes/bookingRoutes");
const inventoryRoutes = require("./routes/inventoryRoutes");
const financeRoutes = require("./routes/financeRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const serviceCategoryRoutes = require("./routes/serviceCategoryRoutes");
const miscRoutes = require("./routes/miscRoutes");
const changeOrderRoutes = require("./routes/changeOrderRoutes");
const staffRoutes = require("./routes/staffRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const addressRoutes = require("./routes/addressRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const disputeRoutes = require("./routes/disputeRoutes");
const refundRoutes = require("./routes/refundRoutes");
const documentRoutes = require("./routes/documentRoutes");
const installmentRoutes = require("./routes/installmentRoutes");
const protectionRoutes = require("./routes/protectionRoutes");
const { handleWebhook } = require("./controllers/paymentController");
const { startScheduledJobs } = require("./jobs/scheduler");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: process.env.CLIENT_URL || "*", credentials: true },
});

// Socket auth: client connects with { auth: { token } }
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Unauthorized"));
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    socket.user = decoded;
    next();
  } catch (err) {
    next(new Error("Unauthorized"));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.user.id}`);
  socket.join(`role:${socket.user.role}`);
});

app.set("io", io);

// Behind a load balancer or reverse proxy (Render, Railway, nginx), req.ip is the
// proxy's address unless we trust the X-Forwarded-For header. Rate limiting and
// session IP logging both depend on getting the real client address.
if (process.env.TRUST_PROXY) {
  app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
}

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || "*", credentials: true }));

// PayMongo webhook MUST be registered before express.json() and receive the raw body,
// since signature verification is computed over the exact bytes PayMongo sent.
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), handleWebhook);

app.use(express.json({ limit: "10mb" }));
app.use(morgan(process.env.NODE_ENV === "development" ? "dev" : "combined"));

app.get("/api/health", (req, res) => res.json({ status: "ok", service: "Safe Hands Plumbing API" }));

// Serve uploaded assessment photos, certifications, etc. In production, swap this
// for S3/Cloudinary and serve via signed URLs instead of local static hosting.
app.use("/uploads/repair-photos", (req, res) => res.sendStatus(404));
app.use("/uploads", express.static(uploadDir));

app.use("/api/auth", authRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/finance", financeRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/service-categories", serviceCategoryRoutes);
app.use("/api/change-orders", changeOrderRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/addresses", addressRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/disputes", disputeRoutes);
app.use("/api/refunds", refundRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/installments", installmentRoutes);
app.use("/api/protection", protectionRoutes);
app.use("/api", miscRoutes);

// Anything that reached here matched no route.
app.use("/api", (req, res) => {
  res.status(404).json({ error: `No such endpoint: ${req.method} ${req.originalUrl}` });
});

// Central error handler.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);

  // Body-parser throws this on malformed JSON; it's a client error, not a 500.
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body is not valid JSON" });
  }
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large" });
  }

  // Never leak stack traces or driver messages to the client in production.
  const isDev = process.env.NODE_ENV === "development";
  return res.status(err.status || 500).json({
    error: "Something went wrong on the server.",
    ...(isDev ? { detail: err.message } : {}),
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Safe Hands Plumbing API running on port ${PORT}`);

  // Recurring maintenance sweeps: overdue instalments, reminder notifications
  // and token housekeeping. Disable with RUN_SCHEDULED_JOBS=false when running
  // more than one instance, and use an external cron hitting scripts/runJobs.js
  // instead so the work isn't duplicated across processes.
  if (process.env.RUN_SCHEDULED_JOBS !== "false") {
    startScheduledJobs(io);
  }
});

// Give in-flight requests a chance to finish on redeploy.
function shutdown(signal) {
  console.log(`${signal} received, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
