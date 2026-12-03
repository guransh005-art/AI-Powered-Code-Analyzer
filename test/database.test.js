import assert from "node:assert/strict";
import test from "node:test";
import { openReviews } from "../src/database.js";

test("a duplicate event, late failure or stale save cannot overwrite completion", t => {
  const reviews = openReviews(":memory:");
  t.after(() => reviews.close());
  const code = "// private test input";
  const id = reviews.enqueue(code);
  assert.deepEqual(reviews.getStatus(id), { reviewId: id, status: "queued" });
  assert.equal(reviews.startProcessing(id).code, code);

  reviews.failDelivery(id, "Acknowledgement was lost.");
  assert.deepEqual(reviews.getStatus(id), { reviewId: id, status: "processing" });
  const report = { riskLevel: "none", findings: [] };
  reviews.complete(id, report);
  assert.equal(reviews.startProcessing(id), undefined);
  reviews.failWorkflow(id, "Late failure.");
  reviews.complete(id, { stale: true });
  assert.deepEqual(reviews.getStatus(id), { reviewId: id, status: "completed", report });
});
