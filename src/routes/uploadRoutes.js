const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { uploadDir, repairPhotoDir } = require("../config/uploadPaths");
const router = express.Router();
const prisma = require("../config/db");
const { authenticate, authorize } = require("../middleware/auth");

if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
if (!fs.existsSync(repairPhotoDir)) fs.mkdirSync(repairPhotoDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
    cb(null, unique);
  },
});

const allowedTypes = /jpeg|jpg|png|webp|mp4|mov|pdf/;
const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(".", "");
    if (allowedTypes.test(ext)) return cb(null, true);
    cb(new Error("Unsupported file type"));
  },
});

const photoTypes = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
const repairPhotoUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, repairPhotoDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${crypto.randomBytes(16).toString("hex")}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (photoTypes[ext] === file.mimetype) return cb(null, true);
    return cb(new Error("Choose a JPG, PNG, or WebP photo."));
  },
}).array("files", 4);
const repairPhotoSingleUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, repairPhotoDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `${crypto.randomBytes(16).toString("hex")}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (photoTypes[ext] === file.mimetype) return cb(null, true);
    return cb(new Error("Choose a JPG, PNG, or WebP photo."));
  },
}).single("file");

// Used for: assessment photos/videos, plumber certifications, before/after job photos
router.post("/", authenticate, upload.array("files", 6), (req, res) => {
  const urls = (req.files || []).map((f) => `/uploads/${f.filename}`);
  res.status(201).json({ urls });
});

router.post("/repair-photos", authenticate, authorize("CUSTOMER"), (req, res) => {
  repairPhotoUpload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({
        error: err.code === "LIMIT_FILE_SIZE"
          ? "Each photo must be 5 MB or smaller."
          : "Upload up to 4 photos at a time.",
      });
    }
    if (err) return res.status(400).json({ error: err.message });

    const urls = (req.files || []).map((file) => `/uploads/repair-photos/${file.filename}`);
    return res.status(201).json({ urls });
  });
});

router.post(
  "/repair-photos/job/:bookingId/:slot",
  authenticate,
  authorize("PLUMBER"),
  async (req, res, next) => {
    try {
      const booking = await prisma.booking.findUnique({
        where: { id: req.params.bookingId },
        include: { plumberProfile: true },
      });
      if (!booking || booking.plumberProfile?.userId !== req.user.id) {
        return res.sendStatus(404);
      }
      const fields = {
        before: "beforePhotoUrl",
        during: "duringPhotoUrl",
        finished: "finishedPhotoUrl",
        signature: "cashSignatureUrl",
      };
      if (!["extra-work", "signature", ...Object.keys(fields)].includes(req.params.slot)) {
        return res.status(400).json({ error: "Unknown job photo type." });
      }
      if (req.params.slot !== "signature" && !["ARRIVED", "IN_PROGRESS"].includes(booking.status)) {
        return res.status(409).json({ error: "Job photos can only be uploaded while the plumber is on site." });
      }
      req.booking = booking;
      return next();
    } catch (err) {
      return next(err);
    }
  },
  (req, res, next) => {
    repairPhotoSingleUpload(req, res, async (err) => {
      try {
        if (err instanceof multer.MulterError) {
          return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
            error: err.code === "LIMIT_FILE_SIZE" ? "Each photo must be 5 MB or smaller." : "Upload one photo at a time.",
          });
        }
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: "Choose a photo to upload." });

        const url = `/uploads/repair-photos/${req.file.filename}`;
        const fields = {
          before: "beforePhotoUrl",
          during: "duringPhotoUrl",
          finished: "finishedPhotoUrl",
          signature: "cashSignatureUrl",
        };
        if (fields[req.params.slot]) {
          await prisma.booking.update({
            where: { id: req.booking.id },
            data: { [fields[req.params.slot]]: url },
          });
        } else if (req.params.slot === "extra-work") {
          await prisma.booking.update({
            where: { id: req.booking.id },
            data: { workPhotoUrls: { push: url } },
          });
        }
        return res.status(201).json({ url, slot: req.params.slot });
      } catch (uploadError) {
        return next(uploadError);
      }
    });
  }
);

router.get(
  "/repair-photos/:filename",
  authenticate,
  authorize("CUSTOMER", "OPERATOR", "ADMIN", "SUPER_ADMIN", "PLUMBER"),
  (req, res, next) => {
    const { filename } = req.params;
    if (!/^[a-f0-9]{32}\.(?:jpe?g|png|webp)$/i.test(filename)) return res.sendStatus(404);

    const photoUrl = `/uploads/repair-photos/${filename}`;
    Promise.all([
      prisma.assessmentForm.findFirst({
      where: { photoUrls: { has: photoUrl } },
      include: {
        booking: {
          select: {
            customerId: true,
            plumberProfile: { select: { userId: true } },
          },
        },
      },
      }),
      prisma.booking.findFirst({
        where: {
          OR: [
            { beforePhotoUrl: photoUrl },
            { duringPhotoUrl: photoUrl },
            { finishedPhotoUrl: photoUrl },
            { cashSignatureUrl: photoUrl },
            { workPhotoUrls: { has: photoUrl } },
          ],
        },
        include: { plumberProfile: { select: { userId: true } } },
      }),
      prisma.changeOrder.findFirst({
        where: { photoUrl },
        include: { booking: { include: { plumberProfile: { select: { userId: true } } } } },
      }),
      prisma.paymentSubmission.findFirst({
        where: { signatureUrl: photoUrl },
        include: { booking: { include: { plumberProfile: { select: { userId: true } } } } },
      }),
    ]).then(([assessment, booking, changeOrder, submission]) => {
      const relatedBooking = assessment?.booking || booking || changeOrder?.booking || submission?.booking;
      if (!relatedBooking) return res.sendStatus(404);

      const isCustomer = req.user.role === "CUSTOMER" && relatedBooking.customerId === req.user.id;
      const isAssignedPlumber = req.user.role === "PLUMBER"
        && relatedBooking.plumberProfile?.userId === req.user.id;
      const isBookingStaff = ["OPERATOR", "ADMIN", "SUPER_ADMIN", "CASHIER"].includes(req.user.role);
      if (!isCustomer && !isAssignedPlumber && !isBookingStaff) return res.sendStatus(404);

      return res.sendFile(path.join(repairPhotoDir, filename), {
        headers: { "Cache-Control": "private, no-store" },
      }, (sendError) => {
        if (sendError && !res.headersSent) next(sendError);
      });
    }).catch(next);
  }
);

module.exports = router;
