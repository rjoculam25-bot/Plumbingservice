const prisma = require("../config/db");

async function createReview(req, res) {
  try {
    const { bookingId, rating, comment } = req.body;
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });

    if (!booking || booking.customerId !== req.user.id) {
      return res.status(403).json({ error: "You can only review your own completed bookings" });
    }
    if (booking.status !== "COMPLETED") {
      return res.status(400).json({ error: "Booking must be completed before reviewing" });
    }

    const review = await prisma.review.create({
      data: {
        bookingId,
        customerId: req.user.id,
        plumberProfileId: booking.plumberProfileId,
        rating,
        comment,
      },
    });

    // Recalculate plumber's average rating
    const allReviews = await prisma.review.findMany({ where: { plumberProfileId: booking.plumberProfileId } });
    const avg = allReviews.reduce((sum, r) => sum + r.rating, 0) / allReviews.length;
    await prisma.plumberProfile.update({
      where: { id: booking.plumberProfileId },
      data: { ratingAverage: avg },
    });

    return res.status(201).json(review);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to submit review" });
  }
}

async function listReviewsForPlumber(req, res) {
  const { plumberProfileId } = req.params;
  const reviews = await prisma.review.findMany({
    where: { plumberProfileId },
    include: { customer: { select: { fullName: true } } },
    orderBy: { createdAt: "desc" },
  });
  return res.json(reviews);
}

module.exports = { createReview, listReviewsForPlumber };
