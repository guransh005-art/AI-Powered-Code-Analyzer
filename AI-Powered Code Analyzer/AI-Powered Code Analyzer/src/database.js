import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export function openReviews(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
      report TEXT,
      error TEXT
    )
  `);

  return {
    enqueue(code) {
      const id = randomUUID();
      db.prepare("INSERT INTO reviews (id, code, status) VALUES (?, ?, 'queued')").run(id, code);
      return id;
    },

    // Claim and read in one statement. A retry may resume processing, but
    // neither a retry nor a duplicate event may reopen a terminal review.
    startProcessing(id) {
      return db.prepare(`
        UPDATE reviews SET status = 'processing'
        WHERE id = ? AND status IN ('queued', 'processing') RETURNING code
      `).get(id);
    },

    complete(id, report) {
      db.prepare(`
        UPDATE reviews SET status = 'completed', report = ?
        WHERE id = ? AND status = 'processing'
      `).run(JSON.stringify(report), id);
    },

    failDelivery(id, message) {
      // If the ACK was lost but the worker already started, let it finish.
      db.prepare("UPDATE reviews SET status = 'failed', error = ? WHERE id = ? AND status = 'queued'")
        .run(message, id);
    },

    failWorkflow(id, message) {
      db.prepare(`
        UPDATE reviews SET status = 'failed', error = ?
        WHERE id = ? AND status IN ('queued', 'processing')
      `).run(message, id);
    },

    getStatus(id) {
      // Do not select the snippet on the public read path.
      const row = db.prepare("SELECT status, report, error FROM reviews WHERE id = ?").get(id);
      if (!row) return null;
      const result = { reviewId: id, status: row.status };
      if (row.status === "completed") result.report = JSON.parse(row.report);
      if (row.status === "failed") result.error = row.error;
      return result;
    },

    close() { db.close(); }
  };
}
