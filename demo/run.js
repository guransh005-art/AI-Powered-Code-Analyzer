import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const baseUrl = "http://127.0.0.1:3000";
const versions = ["before", "after"];
// One deadline covers submissions, HTTP reads, and polling, not just the sleeps.
const deadline = AbortSignal.timeout(180_000);

async function submitAndPoll(version) {
  // Read the examples as text; importing them would execute the logging calls.
  const code = await readFile(new URL(`./${version}.js`, import.meta.url), "utf8");
  const submitted = await fetch(`${baseUrl}/reviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
    signal: deadline
  });
  const receipt = await submitted.json();
  console.log(`${version}: POST HTTP ${submitted.status} | reviewId: ${receipt.reviewId ?? "not issued"}`);
  if (submitted.status !== 202) throw new Error(receipt.error ?? "Submission not accepted.");

  while (true) {
    const response = await fetch(baseUrl + receipt.statusUrl, { signal: deadline });
    if (!response.ok) throw new Error(`Status lookup returned HTTP ${response.status}.`);
    const review = await response.json();
    if (review.status === "completed") return review.report;
    if (review.status === "failed") throw new Error(review.error);
    await sleep(1000, undefined, { signal: deadline });
  }
}

const results = await Promise.allSettled(versions.map(submitAndPoll));
for (const [index, result] of results.entries()) {
  console.log(`\n${versions[index].toUpperCase()} — final result`);
  if (result.status === "fulfilled") {
    console.log(JSON.stringify(result.value, null, 2));
  } else {
    console.error(deadline.aborted ? "Demo deadline reached (3 minutes)." : result.reason.message);
    process.exitCode = 1;
  }
}
if (results.every(result => result.status === "fulfilled")) {
  const [before, after] = results.map(result => result.value);
  console.log(`\nRemoved the password from the log. Risk: ${before.riskLevel} -> ${after.riskLevel}.`);
}
