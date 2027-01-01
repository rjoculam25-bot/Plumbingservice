ALTER TABLE "bookings"
ADD COLUMN "arrivalPinAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "arrivalPinLockedUntil" TIMESTAMP(3);
