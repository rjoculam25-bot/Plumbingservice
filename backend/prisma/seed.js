require("dotenv").config();

const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");
const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to use the legacy backend seed in production. Use the repository-root Prisma seed.");
  }

  // 1. Super Admin (owner/programmer) account
  const superAdminPassword = await bcrypt.hash("ChangeMe123!", 12);
  await prisma.user.upsert({
    where: { email: "owner@safehandsplumbing.com" },
    update: {},
    create: {
      email: "owner@safehandsplumbing.com",
      passwordHash: superAdminPassword,
      fullName: "System Owner",
      role: "SUPER_ADMIN",
    },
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

  // 3. Sample inventory
  const items = [
    { name: "PVC Pipe 1/2in (1m)", category: "Pipes", unit: "piece", price: 85, stockQty: 200 },
    { name: "PVC Pipe 1in (1m)", category: "Pipes", unit: "piece", price: 120, stockQty: 150 },
    { name: "Elbow Fitting 1/2in", category: "Fittings", unit: "piece", price: 25, stockQty: 300 },
    { name: "Portland Cement (40kg)", category: "Masonry", unit: "bag", price: 260, stockQty: 50 },
    { name: "Faucet (Standard)", category: "Fixtures", unit: "piece", price: 450, stockQty: 40 },
    { name: "Teflon Tape", category: "Supplies", unit: "roll", price: 20, stockQty: 500 },
  ];
  for (const i of items) {
    await prisma.inventoryItem.upsert({ where: { id: i.name }, update: {}, create: i }).catch(async () => {
      await prisma.inventoryItem.create({ data: i });
    });
  }

  console.log("Seed complete. Super Admin login: owner@safehandsplumbing.com / ChangeMe123!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
