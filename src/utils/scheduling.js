const prisma = require("../config/db");

// Bookings in these statuses hold a real slot on the plumber's calendar.
// REJECTED/CANCELLED bookings free up the slot again.
const SLOT_HOLDING_STATUSES = ["PENDING_REVIEW", "APPROVED", "ASSIGNED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];

function sameCalendarDay(a, b) {
  const da = new Date(a);
  const db = new Date(b);
  return da.getUTCFullYear() === db.getUTCFullYear()
    && da.getUTCMonth() === db.getUTCMonth()
    && da.getUTCDate() === db.getUTCDate();
}

/**
 * Returns the conflicting booking if this plumber is already booked into the
 * same time window on the same day, otherwise null. Time windows come from a
 * fixed set of slots (see NewBooking.jsx), so an exact string + same-day match
 * is a reliable double-booking check without needing real interval overlap math.
 *
 * @param {string} plumberProfileId
 * @param {Date|string} scheduledDate
 * @param {string} scheduledTimeWindow
 * @param {string} [excludeBookingId] - skip this booking (e.g. when rescheduling itself)
 */
async function findPlumberConflict(plumberProfileId, scheduledDate, scheduledTimeWindow, excludeBookingId) {
  if (!plumberProfileId || !scheduledDate || !scheduledTimeWindow) return null;

  const dayStart = new Date(scheduledDate);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const candidates = await prisma.booking.findMany({
    where: {
      plumberProfileId,
      status: { in: SLOT_HOLDING_STATUSES },
      scheduledTimeWindow,
      scheduledDate: { gte: dayStart, lt: dayEnd },
      ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
    },
    select: { id: true, scheduledDate: true, serviceAddress: true },
  });

  const conflict = candidates.find((b) => sameCalendarDay(b.scheduledDate, scheduledDate));
  return conflict || null;
}

// How far ahead of the appointment a customer can cancel/reschedule for free.
// Configurable via env so the business can tune this without a code change.
const CANCELLATION_CUTOFF_HOURS = Number(process.env.CANCELLATION_CUTOFF_HOURS || 4);

function isLateCancellation(scheduledDate) {
  const hoursUntil = (new Date(scheduledDate).getTime() - Date.now()) / (1000 * 60 * 60);
  return hoursUntil < CANCELLATION_CUTOFF_HOURS;
}

module.exports = { findPlumberConflict, isLateCancellation, CANCELLATION_CUTOFF_HOURS };
