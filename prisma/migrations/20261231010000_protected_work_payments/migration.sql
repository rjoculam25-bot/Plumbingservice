-- CreateEnum
CREATE TYPE "PaymentSubmissionStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "EarningStatus" AS ENUM ('PENDING_VERIFICATION', 'AVAILABLE', 'ON_HOLD', 'PAID');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'PAID');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PaymentMethod" ADD VALUE 'GCASH';
ALTER TYPE "PaymentMethod" ADD VALUE 'MAYA';
ALTER TYPE "PaymentMethod" ADD VALUE 'BANK_TRANSFER';

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "arrivalPin" VARCHAR(4),
ADD COLUMN     "beforePhotoUrl" TEXT,
ADD COLUMN     "cashSignatureUrl" TEXT,
ADD COLUMN     "checkinAt" TIMESTAMP(3),
ADD COLUMN     "checkoutAt" TIMESTAMP(3),
ADD COLUMN     "duringPhotoUrl" TEXT,
ADD COLUMN     "finishedPhotoUrl" TEXT,
ADD COLUMN     "inspectionOnly" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "receiptCheckExpiresAt" TIMESTAMP(3),
ADD COLUMN     "receiptCheckTokenHash" TEXT,
ADD COLUMN     "receiptCheckedAt" TIMESTAMP(3),
ADD COLUMN     "receiptConcreteBroken" BOOLEAN,
ADD COLUMN     "receiptPaidExact" BOOLEAN;

UPDATE "bookings"
SET "arrivalPin" = LPAD((floor(random() * 9000) + 1000)::int::text, 4, '0')
WHERE "arrivalPin" IS NULL;

-- AlterTable
ALTER TABLE "change_orders" ADD COLUMN     "approvalTokenExpiresAt" TIMESTAMP(3),
ADD COLUMN     "approvalTokenHash" TEXT,
ADD COLUMN     "commissionAmount" DECIMAL(10,2),
ADD COLUMN     "inspectionOnlyRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "photoUrl" TEXT,
ADD COLUMN     "quantity" DECIMAL(10,2),
ADD COLUMN     "serviceAddonId" TEXT,
ADD COLUMN     "unitPrice" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "service_addons" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "commissionRate" DECIMAL(5,4) NOT NULL DEFAULT 0.65,
    "isHeavy" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "service_addons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_submissions" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "referenceNo" TEXT,
    "signatureUrl" TEXT,
    "status" "PaymentSubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,

    CONSTRAINT "payment_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_audit_flags" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "isResolved" BOOLEAN NOT NULL DEFAULT false,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_audit_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plumber_earnings" (
    "id" TEXT NOT NULL,
    "plumberProfileId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "changeOrderId" TEXT,
    "sourceKey" TEXT NOT NULL,
    "grossAmount" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "EarningStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "eligibleAt" TIMESTAMP(3),
    "payoutBatchId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plumber_earnings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_batches" (
    "id" TEXT NOT NULL,
    "plumberProfileId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "referenceNo" TEXT,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_addons_name_key" ON "service_addons"("name");

-- CreateIndex
CREATE INDEX "payment_submissions_bookingId_status_idx" ON "payment_submissions"("bookingId", "status");

-- CreateIndex
CREATE INDEX "job_audit_flags_isResolved_createdAt_idx" ON "job_audit_flags"("isResolved", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "job_audit_flags_bookingId_code_key" ON "job_audit_flags"("bookingId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "plumber_earnings_sourceKey_key" ON "plumber_earnings"("sourceKey");

-- CreateIndex
CREATE INDEX "plumber_earnings_plumberProfileId_status_idx" ON "plumber_earnings"("plumberProfileId", "status");

-- CreateIndex
CREATE INDEX "payout_batches_plumberProfileId_status_idx" ON "payout_batches"("plumberProfileId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_receiptCheckTokenHash_key" ON "bookings"("receiptCheckTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "change_orders_approvalTokenHash_key" ON "change_orders"("approvalTokenHash");

-- AddForeignKey
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_serviceAddonId_fkey" FOREIGN KEY ("serviceAddonId") REFERENCES "service_addons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_submissions" ADD CONSTRAINT "payment_submissions_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_audit_flags" ADD CONSTRAINT "job_audit_flags_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plumber_earnings" ADD CONSTRAINT "plumber_earnings_plumberProfileId_fkey" FOREIGN KEY ("plumberProfileId") REFERENCES "plumber_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plumber_earnings" ADD CONSTRAINT "plumber_earnings_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plumber_earnings" ADD CONSTRAINT "plumber_earnings_changeOrderId_fkey" FOREIGN KEY ("changeOrderId") REFERENCES "change_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plumber_earnings" ADD CONSTRAINT "plumber_earnings_payoutBatchId_fkey" FOREIGN KEY ("payoutBatchId") REFERENCES "payout_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_plumberProfileId_fkey" FOREIGN KEY ("plumberProfileId") REFERENCES "plumber_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
