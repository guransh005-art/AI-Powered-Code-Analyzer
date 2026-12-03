import express from "express";

const MAX_CODE_BYTES = 8 * 1024;

export function reviewRoutes(reviews, sendReview) {
  const router = express.Router();
  // Allow JSON escape sequences on the wire; limit the decoded snippet separately.
  router.post("/", express.json({ limit: "64kb" }), async (req, res) => {
    const code = req.body?.code;
    if (typeof code !== "string" || !code.trim()) {
      return res.status(400).json({ error: "Send a non-blank code string in a JSON object." });
    }
    if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
      return res.status(413).json({ error: "Code must be at most 8192 UTF-8 bytes." });
    }

    const reviewId = reviews.enqueue(code);
    const statusUrl = `/reviews/${reviewId}`;
    try {
      // A database row is not a scheduled job. Wait for Inngest to accept
      // the event, NOT for Gemini to finish, before promising HTTP 202.
      await sendReview(reviewId);
    } catch {
      const error = "Could not confirm event delivery. Check the Inngest dev server.";
      reviews.failDelivery(reviewId, error);
      return res.status(503).json({ reviewId, statusUrl, error });
    }
    res.location(statusUrl).status(202).json({ reviewId, statusUrl });
  });

  router.get("/:id", (req, res) => {
    const review = reviews.getStatus(req.params.id);
    if (!review) return res.status(404).json({ error: "Review not found." });
    res.set("Cache-Control", "no-store").json(review);
  });
  return router;
}

// Parser exceptions can contain the submitted body. Never echo or log them.
export function httpError(err, req, res, next) {
  if (res.headersSent) return res.destroy();
  if (err.status === 413) return res.status(413).json({ error: "Request body is too large." });
  if (err.status === 415) return res.status(415).json({ error: "Unsupported request encoding." });
  if (err.status === 400) return res.status(400).json({ error: "Invalid request or malformed JSON." });
  res.status(500).json({ error: "The server could not handle this request." });
}
