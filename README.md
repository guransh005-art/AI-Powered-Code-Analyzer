# Snippet Review

[Open the hands-on lab manual](./lab_doc.md)

**DataCouch Technical Intern Assessment · Building Reliable AI Workflows with Node.js**

Submit JavaScript as text. Express returns a receipt as soon as Inngest accepts the job; poll the receipt's URL for the security report. The app never runs the snippet.

## Run on Windows

Use **[Node.js 24.18.0](https://nodejs.org/download/release/v24.18.0/)** with its bundled npm. SQLite is built into this Node release; you do not need Python, a compiler, Docker or an Inngest account. You do need a [Gemini API key](https://aistudio.google.com/apikey) with access to a structured-output model.

Open three PowerShell terminals **in the project directory**. Start each terminal in the extracted folder that contains `package.json`. Use the `.cmd` commands below even if PowerShell blocks npm scripts.

**Terminal 1 — install and start the API**

```powershell
node --version                 # expected: v24.18.0
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Set `GEMINI_API_KEY` in the editor, keep `GEMINI_MODEL=gemini-3.5-flash-lite` or choose an available compatible model, then save and close. Leave `INNGEST_DEV` pointing at the local dev server. Do not submit real secrets: Gemini receives the numbered lines.

```powershell
npm.cmd start
```

**Terminal 2 — start Inngest**

```powershell
npm.cmd run inngest
```

Wait for the app to register: the Functions list at <http://127.0.0.1:8288> should include **review-snippet**. Leave both terminals running.

**Terminal 3 — run the demo**

```powershell
npm.cmd run demo
```

The demo reads [before](./demo/before.js) and [after](./demo/after.js) without executing them. Only line 2 changes: the first logs a password with the event; the second logs only the event. Both submissions go to **real Gemini** through the worker. Compare their IDs, initial HTTP statuses, and final reports. The expected contrast is a sensitive-logging finding on line 2 versus no finding for that log; actual findings can vary. Polling stops after three minutes.

## Follow one review

1. [Routes](./src/routes.js): `POST /reviews` takes `{"code":"..."}` as JSON (non-blank, at most 8,192 UTF-8 bytes). It inserts a queued row and sends **only the ID**. An acknowledgement earns `202 {reviewId, statusUrl}`; an unconfirmed send returns 503 with a lookup URL and marks a still-queued row failed.
2. [Workflow](./src/workflow.js): Inngest calls the Express worker endpoint. A named step marks the row processing, reads its snippet and calls Gemini. The original HTTP request has finished, but **each worker invocation still has its own time limit**. The Gemini call is cut off locally after 30 seconds; Inngest allows two retries for temporary failures. A separate save step can retry without repeating an already-checkpointed model call.
3. [Gemini instructions](./src/gemini.js) and [report validation](./src/report.js): the model names the issue, severity and supporting line. JavaScript checks the entire response, supplies public explanations and fixes from a small vocabulary, and sets risk to the highest severity (or `none` for an explicit empty array). Unknown categories, out-of-range lines and unfinished generations fail rather than passing as clean. A supported issue outside the named categories can be flagged for manual review.
4. [Database](./src/database.js): `GET /reviews/:id` returns `queued`, `processing`, `completed` with a report, or `failed` with a safe error; an unknown ID returns 404. Guarded writes cannot move a completed row backward. The local `data/reviews.sqlite` file stores source and reports for this **single-machine lab**; it is not shared worker storage.

**Offline checks** (no API key, app or dev server needed):

```powershell
npm.cmd test
```

SDK references: [Inngest v3 functions](https://www.inngest.com/docs/reference/typescript/v3/functions/create), [failure callbacks](https://www.inngest.com/docs/reference/typescript/v3/functions/handling-failures), [local dev server](https://www.inngest.com/docs/local-development), [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output), and [JS request configuration](https://googleapis.github.io/js-genai/release_docs/interfaces/types.GenerateContentConfig.html). The app uses the pinned Inngest **3.54.0 SDK** throughout; **1.53.0** is the separate CLI version.
