require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");

const path = require("path");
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
const { handleWebhook } = require("./controllers/paymentController");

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
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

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
app.use("/api", miscRoutes);

// Central error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong on the server." });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Safe Hands Plumbing API running on port ${PORT}`);
});
