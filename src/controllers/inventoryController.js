const prisma = require("../config/db");
const { notifyUser } = require("../utils/notify");
const { logAction } = require("../utils/auditLog");

async function listItems(req, res) {
  const items = await prisma.inventoryItem.findMany({ where: { isActive: true }, orderBy: { category: "asc" } });
  return res.json(items);
}

// Super Admin only
async function createItem(req, res) {
  const item = await prisma.inventoryItem.create({ data: req.body });
  await logAction(req.user.id, "INVENTORY_ITEM_CREATED", { itemId: item.id });
  return res.status(201).json(item);
}

async function updateItem(req, res) {
  const { id } = req.params;
  const item = await prisma.inventoryItem.update({ where: { id }, data: req.body });
  await logAction(req.user.id, "INVENTORY_ITEM_UPDATED", { itemId: id });
  return res.json(item);
}

// Plumber requests/uses materials for a job; auto-deducts stock and logs cost
async function useMaterial(req, res) {
  try {
    const io = req.app.get("io");
    const { bookingId, inventoryItemId, quantity } = req.body;

    const plumberProfile = await prisma.plumberProfile.findUnique({ where: { userId: req.user.id } });
    const item = await prisma.inventoryItem.findUnique({ where: { id: inventoryItemId } });

    if (!item || item.stockQty < quantity) {
      return res.status(400).json({ error: "Insufficient stock" });
    }

    const [usage] = await prisma.$transaction([
      prisma.jobMaterialUsed.create({
        data: {
          bookingId,
          inventoryItemId,
          plumberProfileId: plumberProfile.id,
          quantity,
          priceAtUse: item.price,
        },
      }),
      prisma.inventoryItem.update({
        where: { id: inventoryItemId },
        data: { stockQty: { decrement: quantity } },
      }),
      prisma.transaction.create({
        data: {
          bookingId,
          type: "MATERIAL_COST",
          amount: Number(item.price) * quantity,
          description: `${quantity} x ${item.name} used on booking ${bookingId}`,
        },
      }),
    ]);

    const updatedItem = await prisma.inventoryItem.findUnique({ where: { id: inventoryItemId } });
    if (updatedItem.stockQty <= updatedItem.lowStockThreshold) {
      const superAdmins = await prisma.user.findMany({ where: { role: "SUPER_ADMIN" } });
      for (const admin of superAdmins) {
        await notifyUser(io, admin.id, "LOW_STOCK", "Low Stock Alert", `${item.name} is running low (${updatedItem.stockQty} left).`);
      }
    }

    return res.status(201).json(usage);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to log material usage" });
  }
}

module.exports = { listItems, createItem, updateItem, useMaterial };
