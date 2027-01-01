-- Performance indexes.
--
-- PostgreSQL creates an index for a PRIMARY KEY and for UNIQUE constraints, but
-- NOT for foreign keys, and Prisma does not add them either. Every column below
-- is filtered, joined or sorted on in a request path that runs constantly. At
-- seed-data volumes the planner just sequential-scans and nobody notices; the
-- cost shows up once there are real bookings, and it shows up on the pages
-- customers and operators use most.
--
-- All of these are IF NOT EXISTS so the migration is safe to re-run and safe to
-- apply to a database where someone already added an index by hand.
--
-- On a large existing table, CREATE INDEX takes an ACCESS EXCLUSIVE lock for the
-- duration. If this is being applied to a production database that is already
-- serving traffic, run these as CREATE INDEX CONCURRENTLY outside a transaction
-- instead (Prisma wraps migrations in a transaction, so that means running them
-- manually via psql and then marking this migration applied with
-- `prisma migrate resolve --applied 20260916140000_performance_indexes`).

-- --- bookings --------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "bookings_customerId_createdAt_idx"       ON "bookings"("customerId", "createdAt");
CREATE INDEX IF NOT EXISTS "bookings_status_scheduledDate_idx"       ON "bookings"("status", "scheduledDate");
CREATE INDEX IF NOT EXISTS "bookings_plumberProfileId_status_idx"    ON "bookings"("plumberProfileId", "status");
CREATE INDEX IF NOT EXISTS "bookings_operatorId_idx"                 ON "bookings"("operatorId");
CREATE INDEX IF NOT EXISTS "bookings_serviceCategoryId_idx"          ON "bookings"("serviceCategoryId");
CREATE INDEX IF NOT EXISTS "bookings_recurrenceParentId_idx"         ON "bookings"("recurrenceParentId");
CREATE INDEX IF NOT EXISTS "bookings_scheduledDate_idx"              ON "bookings"("scheduledDate");
CREATE INDEX IF NOT EXISTS "bookings_completedAt_idx"                ON "bookings"("completedAt");

-- --- transactions ----------------------------------------------------------
CREATE INDEX IF NOT EXISTS "transactions_bookingId_createdAt_idx"    ON "transactions"("bookingId", "createdAt");
CREATE INDEX IF NOT EXISTS "transactions_paymentStatus_createdAt_idx" ON "transactions"("paymentStatus", "createdAt");
CREATE INDEX IF NOT EXISTS "transactions_type_createdAt_idx"         ON "transactions"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "transactions_refundOfTransactionId_idx"  ON "transactions"("refundOfTransactionId");

-- --- notifications ---------------------------------------------------------
-- The notification bell polls unread counts for every signed-in user, which
-- makes this the most frequently executed query in the system.
CREATE INDEX IF NOT EXISTS "notifications_userId_isRead_createdAt_idx" ON "notifications"("userId", "isRead", "createdAt");

-- --- audit_logs ------------------------------------------------------------
-- Append-only and unbounded; the Super Admin viewer reads newest-first.
CREATE INDEX IF NOT EXISTS "audit_logs_createdAt_idx"                ON "audit_logs"("createdAt");
CREATE INDEX IF NOT EXISTS "audit_logs_userId_createdAt_idx"         ON "audit_logs"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "audit_logs_action_idx"                   ON "audit_logs"("action");

-- --- saved_addresses -------------------------------------------------------
CREATE INDEX IF NOT EXISTS "saved_addresses_userId_idx"              ON "saved_addresses"("userId");

-- --- reviews ---------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "reviews_plumberProfileId_createdAt_idx"  ON "reviews"("plumberProfileId", "createdAt");
CREATE INDEX IF NOT EXISTS "reviews_customerId_idx"                  ON "reviews"("customerId");

-- --- call_text_logs --------------------------------------------------------
CREATE INDEX IF NOT EXISTS "call_text_logs_bookingId_createdAt_idx"  ON "call_text_logs"("bookingId", "createdAt");
CREATE INDEX IF NOT EXISTS "call_text_logs_operatorId_idx"           ON "call_text_logs"("operatorId");

-- --- job_materials_used ----------------------------------------------------
CREATE INDEX IF NOT EXISTS "job_materials_used_bookingId_idx"        ON "job_materials_used"("bookingId");
CREATE INDEX IF NOT EXISTS "job_materials_used_inventoryItemId_idx"  ON "job_materials_used"("inventoryItemId");
CREATE INDEX IF NOT EXISTS "job_materials_used_plumberProfileId_idx" ON "job_materials_used"("plumberProfileId");

-- --- change_orders ---------------------------------------------------------
CREATE INDEX IF NOT EXISTS "change_orders_bookingId_status_idx"      ON "change_orders"("bookingId", "status");

-- --- certifications --------------------------------------------------------
CREATE INDEX IF NOT EXISTS "certifications_plumberProfileId_idx"     ON "certifications"("plumberProfileId");

-- --- inventory_items -------------------------------------------------------
CREATE INDEX IF NOT EXISTS "inventory_items_isActive_category_idx"   ON "inventory_items"("isActive", "category");

-- A unique constraint on name, so `prisma/seed.js` can use a real upsert and
-- re-running the seed can never duplicate the starter catalogue again.
--
-- An earlier version of the seed script duplicated every item on each run, so a
-- database seeded more than once will have duplicates that block the constraint.
-- Merge them first: keep the oldest row for each name, move any material-usage
-- records and stock onto it, then delete the rest. This is a no-op on a clean
-- database.
DO $$
DECLARE
  dup RECORD;
BEGIN
  FOR dup IN
    SELECT name, MIN("createdAt") AS oldest
    FROM "inventory_items"
    GROUP BY name
    HAVING COUNT(*) > 1
  LOOP
    -- The survivor: oldest row with this name.
    WITH keeper AS (
      SELECT id FROM "inventory_items"
      WHERE name = dup.name
      ORDER BY "createdAt" ASC, id ASC
      LIMIT 1
    ),
    losers AS (
      SELECT id FROM "inventory_items"
      WHERE name = dup.name AND id <> (SELECT id FROM keeper)
    ),
    moved AS (
      UPDATE "job_materials_used"
      SET "inventoryItemId" = (SELECT id FROM keeper)
      WHERE "inventoryItemId" IN (SELECT id FROM losers)
      RETURNING 1
    ),
    summed AS (
      UPDATE "inventory_items"
      SET "stockQty" = "stockQty" + COALESCE(
        (SELECT SUM("stockQty") FROM "inventory_items" WHERE id IN (SELECT id FROM losers)), 0
      )
      WHERE id = (SELECT id FROM keeper)
      RETURNING 1
    )
    DELETE FROM "inventory_items" WHERE id IN (SELECT id FROM losers);

    RAISE NOTICE 'Merged duplicate inventory item: %', dup.name;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_items_name_key" ON "inventory_items"("name");
