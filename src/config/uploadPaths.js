const path = require("path");

const projectRoot = path.join(__dirname, "..", "..");
const uploadDir = path.resolve(projectRoot, process.env.UPLOAD_DIR || "uploads");
const repairPhotoDir = path.join(uploadDir, "repair-photos");

module.exports = { uploadDir, repairPhotoDir };
