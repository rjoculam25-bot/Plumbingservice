-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "workPhotoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[];
