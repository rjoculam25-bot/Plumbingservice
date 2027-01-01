/**
 * Values shared between the booking form and the reschedule dialog.
 *
 * The backend's double-booking check (utils/scheduling.js) compares time windows
 * as exact strings, so these labels must match on both screens — a mismatch
 * would silently stop conflict detection from working.
 */
export const TIME_WINDOWS = [
  "8:00 AM - 10:00 AM",
  "10:00 AM - 12:00 PM",
  "1:00 PM - 3:00 PM",
  "3:00 PM - 5:00 PM",
];

export const RECURRENCE_OPTIONS = [
  { value: "NONE", label: "One-time visit", hint: "Just this job." },
  { value: "MONTHLY", label: "Every month", hint: "Best for busy commercial kitchens and rentals." },
  { value: "QUARTERLY", label: "Every 3 months", hint: "Our most popular plan for family homes." },
  { value: "YEARLY", label: "Once a year", hint: "An annual check-up to catch problems early." },
];

export const DISPUTE_CATEGORIES = [
  { value: "WORKMANSHIP", label: "Quality of work", hint: "The repair didn't hold, or wasn't finished properly." },
  { value: "BILLING", label: "Billing or charges", hint: "Charged for something you didn't approve." },
  { value: "PLUMBER_CONDUCT", label: "Plumber's conduct", hint: "Behaviour, punctuality or professionalism." },
  { value: "DAMAGE_TO_PROPERTY", label: "Damage to property", hint: "Something was damaged during the visit." },
  { value: "NO_SHOW", label: "No-show", hint: "Nobody arrived in the booked window." },
  { value: "OTHER", label: "Something else", hint: "Anything not covered above." },
];

export const DISPUTE_STATUS_LABELS = {
  OPEN: "Open",
  UNDER_REVIEW: "Under review",
  AWAITING_CUSTOMER: "Waiting on you",
  RESOLVED: "Resolved",
  REJECTED: "Closed",
  WITHDRAWN: "Withdrawn",
};

export const DISPUTE_STATUS_PILL = {
  OPEN: "pill-pending",
  UNDER_REVIEW: "pill-pending",
  AWAITING_CUSTOMER: "pill-warn",
  RESOLVED: "pill-completed",
  REJECTED: "pill-rejected",
  WITHDRAWN: "pill-rejected",
};

export const BOOKING_STATUS_PILL = {
  PENDING_REVIEW: "pill-pending",
  APPROVED: "pill-approved",
  ASSIGNED: "pill-approved",
  EN_ROUTE: "pill-approved",
  ARRIVED: "pill-approved",
  IN_PROGRESS: "pill-approved",
  COMPLETED: "pill-completed",
  REJECTED: "pill-rejected",
  CANCELLED: "pill-rejected",
};

/** Statuses where a customer may still cancel or reschedule. */
export const MODIFIABLE_STATUSES = [
  "PENDING_REVIEW",
  "APPROVED",
  "ASSIGNED",
];

export const peso = (n) =>
  `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
