const prisma = require("../config/db");

// List the logged-in customer's saved addresses (default first)
async function listMyAddresses(req, res) {
  try {
    const addresses = await prisma.savedAddress.findMany({
      where: { userId: req.user.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    return res.json(addresses);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to load saved addresses" });
  }
}

// Save a new address (e.g. right after confirming a booking, if the customer opts in)
async function createAddress(req, res) {
  try {
    const { label, address, latitude, longitude, isDefault } = req.body;
    if (!address || latitude == null || longitude == null) {
      return res.status(400).json({ error: "address, latitude, and longitude are required" });
    }

    if (isDefault) {
      // Only one default address per customer
      await prisma.savedAddress.updateMany({
        where: { userId: req.user.id },
        data: { isDefault: false },
      });
    }

    const saved = await prisma.savedAddress.create({
      data: {
        userId: req.user.id,
        label: label || "Home",
        address,
        latitude,
        longitude,
        isDefault: !!isDefault,
      },
    });
    return res.status(201).json(saved);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to save address" });
  }
}

async function deleteAddress(req, res) {
  try {
    const { addressId } = req.params;
    const existing = await prisma.savedAddress.findUnique({ where: { id: addressId } });
    if (!existing || existing.userId !== req.user.id) {
      return res.status(403).json({ error: "You can only delete your own saved addresses" });
    }
    await prisma.savedAddress.delete({ where: { id: addressId } });
    return res.status(204).send();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to delete address" });
  }
}

module.exports = { listMyAddresses, createAddress, deleteAddress };
