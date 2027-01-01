require("dotenv").config();

const DEFAULT_SUPER_ADMIN_EMAIL = "owner@safehandsplumbing.com";
const DEFAULT_SUPER_ADMIN_PASSWORD = "ChangeMe123!";
const IS_PRODUCTION = process.env.NODE_ENV === "production";

if (
  IS_PRODUCTION &&
  (
    !process.env.SEED_SUPERADMIN_PASSWORD ||
    process.env.SEED_SUPERADMIN_PASSWORD.trim().length < 16 ||
    process.env.SEED_SUPERADMIN_PASSWORD === DEFAULT_SUPER_ADMIN_PASSWORD
  )
) {
  throw new Error(
    "Production seeding requires SEED_SUPERADMIN_PASSWORD with at least 16 characters."
  );
}

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const prisma = new PrismaClient();

// Guard: the extra staff/customer/plumber test accounts below use a known,
// publicly-visible password. Never let this run against production data.
// Set SEED_TEST_ACCOUNTS=true explicitly if you really want them in a non-prod
// environment (e.g. staging) for QA; otherwise only the Super Admin + catalog
// data are created.
const SEED_TEST_ACCOUNTS =
  !IS_PRODUCTION && process.env.SEED_TEST_ACCOUNTS === "true";

async function upsertVerifiedUser({ email, password, fullName, role, rotateCredentials = false }) {
  const passwordHash = await bcrypt.hash(password, 12);
  return prisma.user.upsert({
    where: { email },
    update: rotateCredentials
      ? { passwordHash, emailVerified: true, emailVerifiedAt: new Date(), role }
      : {},
    create: {
      email,
      passwordHash,
      fullName,
      role,
      // Unverified accounts can browse but can't pay a deposit (see auth
      // controller). Seeded accounts need to be pre-verified or nothing
      // past the booking screen is testable locally.
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });
}

async function main() {
  // In production, rotate the known local seed password to the supplied secret.
  const superAdmin = await upsertVerifiedUser({
    email: DEFAULT_SUPER_ADMIN_EMAIL,
    password: IS_PRODUCTION ? process.env.SEED_SUPERADMIN_PASSWORD : DEFAULT_SUPER_ADMIN_PASSWORD,
    fullName: "System Owner",
    role: "SUPER_ADMIN",
    rotateCredentials: IS_PRODUCTION,
  });

  // 2. Service categories
  const categories = [
    { name: "Leak Repair", basePriceMin: 800, basePriceMax: 2500 },
    { name: "Clogged Drain", basePriceMin: 600, basePriceMax: 1800 },
    { name: "Pipe Installation / Repiping", basePriceMin: 2000, basePriceMax: 8000 },
    { name: "Water Heater Repair/Install", basePriceMin: 1500, basePriceMax: 5000 },
    { name: "Masonry-related Plumbing Repair", basePriceMin: 3000, basePriceMax: 10000 },
    { name: "Emergency Plumbing", basePriceMin: 1500, basePriceMax: 6000 },
  ];
  for (const c of categories) {
    await prisma.serviceCategory.upsert({ where: { name: c.name }, update: {}, create: c });
  }

  // Heavy-work prices must be set by the business before they can be requested.
  // Seed inactive items so a Super Admin can configure the actual company rates.
  const serviceAddons = [
    { name: "Concrete Breaking / Chipping", description: "Break or chip concrete to reach the damaged pipe.", unit: "meter" },
    { name: "Tile Removal & Cutting", description: "Carefully remove or cut tiles to access the repair area.", unit: "square meter" },
    { name: "Deep Soil Trenching", description: "Dig a deeper trench to reach or replace a buried pipe.", unit: "meter" },
    { name: "Cement Patching", description: "Patch the concrete after the plumbing repair is complete.", unit: "square meter" },
  ];
  for (const addon of serviceAddons) {
    await prisma.serviceAddon.upsert({
      where: { name: addon.name },
      update: { description: addon.description, unit: addon.unit },
      create: { ...addon, unitPrice: 0, commissionRate: 0.65, isActive: false },
    });
  }

  // 3. Sample inventory
  // NOTE: InventoryItem.name has no unique constraint at the DB level, so this
  // can't be a real upsert. Look the row up by name first and only create if
  // it's missing, otherwise re-running `npm run seed` duplicates every item.
  const items = [
    { name: "PVC Pipe 1/2in (1m)", category: "Pipes", unit: "piece", price: 85, stockQty: 200 },
    { name: "PVC Pipe 1in (1m)", category: "Pipes", unit: "piece", price: 120, stockQty: 150 },
    { name: "Elbow Fitting 1/2in", category: "Fittings", unit: "piece", price: 25, stockQty: 300 },
    { name: "Portland Cement (40kg)", category: "Masonry", unit: "bag", price: 260, stockQty: 50 },
    { name: "Faucet (Standard)", category: "Fixtures", unit: "piece", price: 450, stockQty: 40 },
    { name: "Teflon Tape", category: "Supplies", unit: "roll", price: 20, stockQty: 500 },
  ];
  for (const i of items) {
    const existing = await prisma.inventoryItem.findFirst({ where: { name: i.name } });
    if (!existing) {
      await prisma.inventoryItem.create({ data: i });
    }
  }

  if (!SEED_TEST_ACCOUNTS) {
    console.log("Seed complete.");
    if (IS_PRODUCTION) {
      console.log("Production Super Admin credentials were set from the environment; the password was not printed.");
    } else {
      console.log(`Local Super Admin login: ${superAdmin.email} / ${DEFAULT_SUPER_ADMIN_PASSWORD}`);
    }
    console.log("Skipped test staff/customer/plumber accounts; set SEED_TEST_ACCOUNTS=true only for local QA.");
    return;
  }

  // 4. One verified test account per remaining role, so the full launch-checklist
  // smoke test (register -> book -> assign -> pay -> dispute -> refund, etc.) can
  // actually be walked locally without hand-crafting accounts through the API.
  // All share the password below — never enable SEED_TEST_ACCOUNTS in production.
  const TEST_PASSWORD = "ChangeMe123!";

  const operator = await upsertVerifiedUser({
    email: "operator.test@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Test Operator",
    role: "OPERATOR",
  });

  const admin = await upsertVerifiedUser({
    email: "admin.test@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Test Admin",
    role: "ADMIN",
  });

  const cashier = await upsertVerifiedUser({
    email: "cashier@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Demo Cashier",
    role: "CASHIER",
  });

  const stock = await upsertVerifiedUser({
    email: "stock@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Demo Stock Keeper",
    role: "STOCK_CLERK",
  });

  const plumberUser = await upsertVerifiedUser({
    email: "plumber.test@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Test Plumber",
    role: "PLUMBER",
  });
  await prisma.plumberProfile.upsert({
    where: { userId: plumberUser.id },
    update: {},
    create: {
      userId: plumberUser.id,
      bio: "Seeded test plumber account for local QA.",
      specialties: ["Leak Repair", "Clogged Drain"],
      availability: "AVAILABLE",
    },
  });

  const customer = await upsertVerifiedUser({
    email: "customer.test@safehandsplumbing.com",
    password: TEST_PASSWORD,
    fullName: "Test Customer",
    role: "CUSTOMER",
  });

  console.log("Seed complete.");
  console.log(`  Super Admin: ${superAdmin.email} / ${DEFAULT_SUPER_ADMIN_PASSWORD}`);
  console.log(`  Test Operator: ${operator.email} / ${TEST_PASSWORD}`);
  console.log(`  Test Admin:    ${admin.email} / ${TEST_PASSWORD}`);
  console.log(`  Test Plumber:  ${plumberUser.email} / ${TEST_PASSWORD}`);
  console.log(`  Test Customer: ${customer.email} / ${TEST_PASSWORD}`);
  console.log("All seeded accounts are pre-verified. Change or remove them before going live.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
