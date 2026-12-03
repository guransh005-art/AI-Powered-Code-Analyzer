import { Inngest } from "inngest";
import { reviewWithGemini, publicFailureMessage } from "./gemini.js";

export const inngest = new Inngest({ id: "snippet-review" });
const reviewRequested = "snippet/review.requested";

export async function sendReview(reviewId) {
  // Only an ID crosses the queue. Re-sending this event ID is deduplicated.
  const { ids } = await inngest.send({ id: reviewId, name: reviewRequested, data: { reviewId } });
  if (!ids?.[0]) throw new Error("Missing event acknowledgement.");
}

export function reviewWorkflow(reviews) {
  return inngest.createFunction(
    {
      id: "review-snippet",
      idempotency: "event.data.reviewId",
      retries: 2,
      onFailure: async ({ event, error }) => {
        // Inngest wraps the original event inside the failure event.
        reviews.failWorkflow(event.data.event.data.reviewId, publicFailureMessage(error));
      }
    },
    { event: reviewRequested },
    async ({ event, step }) => {
      const { reviewId } = event.data;
      const report = await step.run("analyze-with-gemini", async () => {
        const row = reviews.startProcessing(reviewId);
        if (!row) return null;
        // The slow network call belongs here so the original HTTP request
        // can end early. Only the validated report becomes durable step data.
        return reviewWithGemini(row.code);
      });
      if (report) {
        // A database write retry reuses the step result instead of calling Gemini again.
        await step.run("save-report", () => reviews.complete(reviewId, report));
      }
    }
  );
}
