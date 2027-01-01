const prisma = require("../config/db");

/**
 * Creates an in-app notification and emits it via socket.io if available.
 * Email/SMS sending can be wired in here later using nodemailer / Twilio / Semaphore.
 */
async function notifyUser(io, userId, type, title, message) {
  const notification = await prisma.notification.create({
    data: { userId, type, title, message },
  });

  if (io) {
    io.to(`user:${userId}`).emit("notification", notification);
  }

  return notification;
}

module.exports = { notifyUser };
