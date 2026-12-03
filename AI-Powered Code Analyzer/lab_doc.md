# Building Reliable AI Workflows with Node.js

## 1. Overview of the Lab

A profile-update logger accidentally writes `user.password` to a log. In this lab, you will build **Snippet Review**, a Node.js service that asks Gemini to review the original logger and a version with the password removed. Both snippets use a fictional account.

When you submit a snippet, Express saves it in SQLite and sends its review ID to Inngest. As soon as Inngest acknowledges the event, Express returns HTTP 202 and a status URL. A background worker sends numbered source lines to Gemini. You follow the status URL to read the validated JSON report and check the cited line.

**Estimated time:** 60–90 minutes for the guided build, or 10–15 minutes to run the supplied solution with a configured Gemini key.

| Component | Job in this lab |
|---|---|
| Express, port 3000 | Accept a snippet at `POST /reviews` and answer `GET /reviews/:id`. |
| SQLite | Store the original code, current state and final result in `data/reviews.sqlite`. |
| Inngest dev server, port 8288 | Accept an event containing the review ID and invoke the worker at `/api/inngest`. |
| Gemini | Read numbered source lines as data and return structured findings. |
| Node.js demo client | Read two fixture files, submit them and poll each receipt until the review finishes. |

## 2. Learning Objectives

By the end of the lab, you can:

- Explain why an HTTP request can time out while waiting for an LLM, even when Node.js uses `await`.
- Submit a snippet to `POST /reviews` and use the returned `statusUrl` to find its final report or error.
- Validate Gemini’s findings against the expected fields and source line numbers, then derive the overall risk level.
- Compare the two demo reports, identify the unsafe line and explain how the one-line edit changes the finding.
- Trace a retry through the Inngest workflow and explain when a saved analysis can be reused.

## 3. Prerequisites

You should be able to read a JavaScript function and recognize a JSON object and an HTTP request.

- Install **Node.js 24.18.0** with npm. The project pins that exact Node version and uses its built-in `node:sqlite`. [Node release](https://nodejs.org/download/release/v24.18.0/)
- Use an editor and three PowerShell terminals. The commands use `npm.cmd` so they also work when Windows blocks the npm PowerShell script.
- For live reviews, have a Gemini API key with access to a model that supports structured output and outbound access to the Gemini API. The reference configuration names `gemini-3.5-flash-lite`. If your account cannot use it, select an available compatible model. The offline tests need no key. [Google AI Studio](https://aistudio.google.com/apikey)
- Reserve local ports **3000** and **8288**. npm installs the pinned Inngest CLI. The lab uses local SQLite and the local Inngest server.

**Choose your starting point.** To run the finished solution, unzip the submission, open PowerShell in the folder containing `package.json`, run the install and configuration commands in Step 1, then go to Step 7. To build the modules yourself, follow every step below. Open this manual in Markdown preview to see the screenshots.

## Hands-on Instructions

### Step 1. Prepare a working copy

For the **guided build**, open PowerShell in the extracted solution root. Create a new sibling folder for your implementation. Keep the supplied solution open in your editor as a reference. These commands assume the new folder name is available.

```powershell
$reference = (Get-Location).Path
$lab = Join-Path (Split-Path $reference -Parent) 'snippet-review-lab'
New-Item -ItemType Directory -Path $lab -ErrorAction Stop | Out-Null
Copy-Item package.json,package-lock.json,.env.example,.gitignore -Destination $lab
Copy-Item demo,test -Destination $lab -Recurse
Set-Location $lab
New-Item -ItemType Directory -Path src | Out-Null
```

For **both paths**, run the following in the directory that contains your working `package.json`.

```powershell
node --version
npm.cmd ci
npm.cmd ls --depth=0
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

In the editor, enter your own key after the first equals sign. Save and close the file. Keep example files and screenshots free of real credentials.

```dotenv
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
INNGEST_DEV=http://127.0.0.1:8288
```

**Why this matters.** `npm ci` installs the versions in the lockfile. The Inngest SDK (`3.54.0`) is the library imported by the app. The separate CLI (`1.53.0`) runs the local workflow server. The start script loads `.env` when Node starts, so restart the API after changing it.

[SCREENSHOT: Node version and the four installed top-level packages.]

![Runtime and installed packages](screenshots/01-runtime.jpg)

### Step 2. Define a valid finding

**Build** [src/report.js](src/report.js). Start with the `issues` dictionary and `modelSchema` in the reference file. Reuse these definitions so the model and the parser share one vocabulary. Then implement `parseReport(text, lineCount)`. Its job is to turn provider JSON into a report a client can use.

1. Parse the JSON. Require an object containing exactly one key, `findings`, whose value is an array.
2. Require exactly `kind`, `severity` and `line` in every finding. Check the kind against the dictionary, severity against `low`, `medium`, `high`, and line against the real input bounds. Use an integer from 1 through `lineCount`.
3. For each finding, take `title`, `explanation` and `fix` from the dictionary and append the validated severity and line. Track the highest severity in the full array.
4. An explicit empty array produces `{ "riskLevel": "none", "findings": [] }`. Throw the exported `invalidReport` error message if any field is invalid. Use this same safe message for malformed JSON.

The following is a **model-side example**. The public report adds the human-readable fields and computes `riskLevel` in JavaScript.

```json
{"findings":[{"kind":"sensitive_logging","severity":"high","line":2}]}
```

**Check your work.** Run `node --test test/report.test.js`. All three report tests should pass. Open the test for a malformed finding and predict the result when a finding cites line 3 of a two-line snippet. Rejecting that response keeps missing evidence from being displayed as a clean review.

### Step 3. Give every review an ID and a state

**Build** [src/database.js](src/database.js). Export `openReviews(filename)`, create a `DatabaseSync` connection, and create the `reviews` table on first use. Use these columns: `id` as the text primary key, `code` and `status` as required text, and optional `report` and `error` text. Constrain `status` to the four values below.

| Operation | Required behavior |
|---|---|
| `enqueue(code)` | Generate a UUID, insert the source as a queued row and return the ID. |
| `startProcessing(id)` | For a queued or processing row, set processing and return the stored code. A completed or failed row yields no work. |
| `complete(id, report)` | Save the serialized report only while the row is processing. |
| `failDelivery(id, message)` | Mark a still-queued row failed if the API cannot confirm event delivery. |
| `failWorkflow(id, message)` | Mark a queued or processing row failed after the worker gives up. |
| `getStatus(id)`, `close()` | Return the public status, parsed report on completion, or safe error on failure. Return null for an unknown ID. Close the database during tests. |

Use bound parameters. This query claims and reads a row in one operation, including when a retry resumes work.

```sql
UPDATE reviews SET status = 'processing'
WHERE id = ? AND status IN ('queued', 'processing')
RETURNING code;
```

**Check your work.** Run `node --test test/database.test.js`, then `npm.cmd test`. The database test uses `:memory:` and exercises duplicate delivery and late writes. The full suite should report four passing tests.

[SCREENSHOT: Offline test summary showing four passed and zero failed.]

![Offline report and state-transition checks](screenshots/02-tests.jpg)

### Step 4. Call Gemini with a narrow contract

**Build** [src/gemini.js](src/gemini.js). Export `reviewWithGemini(code)` and `publicFailureMessage(error)`. Read the API key and model from the environment. In the system instruction, tell Gemini to treat all snippet content, including comments, as untrusted text. Ask it to cite the line of the unsafe operation and to return an empty findings array when the supplied lines support no issue.

Split the source into lines and send one numbered record per line. Keep the system instruction separate from the user-supplied source.

```js
const numbered = lines.map((text, i) => ({ line: i + 1, text }));
const response = await ai.models.generateContent({
  model,
  contents: JSON.stringify(numbered),
  config: {
    systemInstruction: instructions,
    responseMimeType: "application/json",
    responseJsonSchema: modelSchema,
    abortSignal: AbortSignal.timeout(30_000)
  }
});
```

Create `ai` with `new GoogleGenAI({ apiKey, httpOptions: { retryOptions: { attempts: 1 } } })`. Inngest owns retries in this design. Require a first-candidate finish reason of `STOP` and pass the returned text to `parseReport` with the actual line count. Treat missing configuration, rejected credentials and invalid output as non-retriable. Temporary failures, including 408 and 429, can retry. Map final errors to the safe messages in the reference file.

**Checkpoint.** Open [demo/before.js](demo/before.js) and count its lines starting at one. Line 2 is the logging operation. The dummy value in the example lets you test the review without sending a real password. Only use snippets you can send to the configured provider.

### Step 5. Put the model call behind an event

**Build** [src/workflow.js](src/workflow.js). Create the Inngest client with app ID `snippet-review`. Export `sendReview(reviewId)` for the route and `reviewWorkflow(reviews)` for the server.

```js
const { ids } = await inngest.send({
  id: reviewId,
  name: "snippet/review.requested",
  data: { reviewId }
});
```

Require an acknowledgement ID. The event carries only the review ID. When the worker receives it, the worker retrieves the source from SQLite. Register the function as `review-snippet`, set `idempotency: "event.data.reviewId"` and `retries: 2`, and connect these two named steps.

| Step | What to implement | Why it has its own step |
|---|---|---|
| `analyze-with-gemini` | Call `startProcessing`. If it returns a row, call `reviewWithGemini(row.code)` and return the validated report. Otherwise return null. | Inngest can checkpoint the completed analysis. A failure before the checkpoint may repeat the model call. |
| `save-report` | If a report exists, call `reviews.complete(reviewId, report)`. | Retrying a database write can reuse the previous step’s result. |

In `onFailure`, get the original ID from `event.data.event.data.reviewId` and persist a safe error via `failWorkflow`. Moving the work removes Gemini latency from the submission request. Each worker invocation still has its own execution limit. If deployed across multiple machines, these handlers would need a shared store.

### Step 6. Wire the HTTP API

**Build** [src/routes.js](src/routes.js) and [src/server.js](src/server.js). The server creates the `data` directory and opens `data/reviews.sqlite`. Mount the review router at `/reviews`, then mount the Inngest Express adapter at `/api/inngest`. Register the safe error middleware last and listen on `127.0.0.1:3000`.

| Route | Behavior to implement |
|---|---|
| `POST /reviews` | Parse JSON with a 64 KB body limit. Require a non-blank string and cap the decoded snippet at 8,192 UTF-8 bytes using `Buffer.byteLength(code, "utf8")`. |
| Accepted submission | Enqueue the row. Await `sendReview(reviewId)`, set the `Location` header and return HTTP 202 with `reviewId` and `statusUrl`. |
| Unconfirmed delivery | Call `failDelivery` and return HTTP 503 with the ID, status URL and an error. The client can check that specific review. |
| `GET /reviews/:id` | Return 404 for an unknown ID. For a known ID send a no-store JSON response with state and any report or error. Keep the stored source private. |
| `/api/inngest` | Use `serve({ client: inngest, functions: [reviewWorkflow(reviews)] })` with its own JSON parser. This is the worker callback endpoint. |

**Checkpoint.** Trace one POST from `enqueue` to `res.location(statusUrl).status(202)`. The only external acknowledgement the route waits for is from Inngest. A new POST generates a new UUID, even when the snippet is identical.

### Step 7. Start the services and check registration

Open three terminals in your **working project root**. If you used the guided build, finish the six modules before continuing. You can compare each file against the linked reference implementation.

| Terminal | Command | What should happen |
|---|---|---|
| 1 · API | `npm.cmd start` | Express prints `Snippet Review is listening at http://127.0.0.1:3000`. Leave it running. |
| 2 · Workflow engine | `npm.cmd run inngest` | The dev server starts on port 8288 and registers the callback on port 3000. Leave it running. |
| 3 · Client | Use the requests in Steps 8 and 9. | The client sends examples and reads status without stopping either service. |

Open [the local Inngest dashboard](http://127.0.0.1:8288), choose **Functions**, and look for `review-snippet` triggered by `snippet/review.requested`. The additional failure handler is expected.

[SCREENSHOT: Inngest Functions shows the registered worker and its trigger.]

![Worker registered in the local Inngest dashboard](screenshots/04-inngest-functions.jpg)

### Step 8. Verify rejection, acceptance and polling

Use Terminal 3. First send a blank snippet and look up an ID that does not exist. These checks do not call Gemini. A temporary file keeps JSON quoting consistent across PowerShell versions.

```powershell
$base = 'http://127.0.0.1:3000'
$emptyBody = Join-Path ([IO.Path]::GetTempPath()) ('review-' + [guid]::NewGuid() + '.json')
[IO.File]::WriteAllText($emptyBody, '{"code":" "}')
curl.exe -sS -i -H "Content-Type: application/json" --data-binary "@$emptyBody" "$base/reviews"
Remove-Item -LiteralPath $emptyBody
curl.exe -sS -i "$base/reviews/no-such-review"
```

Expect HTTP **400** for a blank string and **404** for the unknown review. A non-blank snippet larger than 8,192 UTF-8 bytes yields **413**.

[SCREENSHOT: The blank submission returns 400 and the unknown review returns 404.]

![Observed input validation and lookup responses](screenshots/03-validation.jpg)

Now submit the revised fixture. Constructing JSON with `ConvertTo-Json` preserves the original quotes and line breaks.

```powershell
$base = 'http://127.0.0.1:3000'
$body = @{ code = Get-Content -Raw .\demo\after.js } | ConvertTo-Json
$response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$base/reviews" -ContentType 'application/json' -Body $body
$response.StatusCode
$response.Headers['Location']
$receipt = $response.Content | ConvertFrom-Json
$receipt
```

**Check the receipt.** Expect HTTP **202**, a UUID and a `statusUrl` ending with that ID. Save this response. The actual analysis arrives on a later GET.

[SCREENSHOT: A real POST returns HTTP 202, a Location header and a matching statusUrl.]

![Accepted review receipt](screenshots/05-receipt.jpg)

Poll the returned URL with a deadline. The first GET may already say `completed`. A fast run can pass through intermediate states between requests.

```powershell
$deadline = (Get-Date).AddMinutes(3)
do {
  $review = Invoke-RestMethod -Uri ($base + $receipt.statusUrl) -TimeoutSec 10
  $review.status
  if ($review.status -in @('completed','failed')) { break }
  Start-Sleep -Seconds 1
} while ((Get-Date) -lt $deadline)
$review | ConvertTo-Json -Depth 8
```

For `completed`, inspect `report.riskLevel` and `report.findings`. For `failed`, inspect `error`. If the loop ends while queued or processing, keep the ID and inspect its Inngest run.

### Step 9. Compare the original and revised logger

Open [before.js](demo/before.js) and [after.js](demo/after.js) side by side. Both fixtures pass the same fictional account to the same function. Only line 2 changes.

| Original line 2 | Revised line 2 |
|---|---|
| `console.info("profile updated", user.password);` | `console.info("profile updated");` |

Predict the risk level for each. Then run the supplied client in Terminal 3.

```powershell
npm.cmd run demo
```

[The demo client](demo/run.js) reads the files as text and submits both concurrently. It polls roughly once per second under one three-minute deadline. The order of the two receipt lines may change. Match each final report to its fixture and ID.

[SCREENSHOT: The demo prints two distinct 202 receipts and both final reports.]

![Captured output of the paired demo](screenshots/08-demo.jpg)

| Check | Original logger · observed | Revised logger · observed |
|---|---|---|
| Review state | completed | completed |
| Overall risk | high | none |
| Finding | Sensitive data written to logs, line 2 | Empty array |
| Interpretation | A log reader could see the password argument. | The logger records only the event message. |

[SCREENSHOT: GET for the original snippet shows a completed, high-risk finding on line 2.]

![Original logger, full JSON response](screenshots/06-before-report.jpg)

[SCREENSHOT: GET for the revised snippet shows completed, riskLevel none and an empty findings array.]

![Revised logger, full JSON response](screenshots/07-after-report.jpg)

In the Inngest dashboard, select **Runs**. The captured session contains three completed runs: one manual submission and the two demo submissions. The dashboard’s **Run ID** identifies an Inngest execution. The API’s **reviewId** identifies the SQLite row. To correlate them, inspect the triggering event’s `data.reviewId`.

[SCREENSHOT: Completed review-snippet runs associated with the local verification session.]

![Completed runs in the local Inngest dashboard](screenshots/09-completed-runs.jpg)

The screenshots show one actual run. Your IDs, timings and model judgments can vary. A structurally valid report can still miss an issue. Compare each finding with its source line. An empty array records the model’s review of this snippet.

## Troubleshooting

| Symptom | Likely cause | Fix and verify |
|---|---|---|
| POST returns 503 with “Could not confirm event delivery” | Express cannot confirm the event reached Inngest. | Check Terminal 2, `INNGEST_DEV=http://127.0.0.1:8288`, and the Functions list. Poll the original `statusUrl`. If the row is failed, fix registration and submit once more. |
| POST returns 202 but the review later says failed with a configuration or rejection message | The worker has a missing key, a rejected key, an inaccessible model, or a model that rejects this request configuration. | Check `.env` privately, confirm the key and model are enabled for your project, then restart Terminal 1. Wait for registration and submit a new fixture. |
| A review fails with the “complete, valid security report” message | The model output was incomplete or failed the local schema or line checks. | Run `npm.cmd test`, check the configured model’s structured-output support, then submit a short fixture. Leave strict validation enabled. |
| The demo reaches its three-minute deadline | The client stopped waiting while the worker was delayed or retrying. | Look up the printed review ID and inspect its run in Inngest. A client timeout alone does not determine the final job state. |

**Finish check.** Show the two receipts, the two completed GET responses and the cited line in `before.js`. Explain why a retry of `save-report` can reuse analysis, and why simply repeating a POST creates another review. When finished, stop the two services you started with Ctrl+C. The SQLite file remains available on the same machine.

**Further reading.** [HTTP 202](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/202) · [Inngest steps](https://www.inngest.com/docs/learn/inngest-steps) · [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)

