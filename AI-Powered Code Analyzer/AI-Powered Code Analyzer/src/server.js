import { mkdirSync } from "node:fs";
import express from "express";
import { serve } from "inngest/express";
import { openReviews } from "./database.js";
import { reviewRoutes, httpError } from "./routes.js";
import { inngest, reviewWorkflow, sendReview } from "./workflow.js";

mkdirSync("data", { recursive: true });
const reviews = openReviews("data/reviews.sqlite");
const app = express();

app.use("/reviews", reviewRoutes(reviews, sendReview));
// The dev server invokes the worker through this separate HTTP endpoint.
app.use("/api/inngest", express.json({ limit: "1mb" }), serve({
  client: inngest,
  functions: [reviewWorkflow(reviews)]
}));
app.use(httpError);

app.listen(3000, "127.0.0.1", () => {
  console.log("Snippet Review is listening at http://127.0.0.1:3000");
});
