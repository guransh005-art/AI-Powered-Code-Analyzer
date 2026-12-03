import assert from "node:assert/strict";
import test from "node:test";
import { invalidReport, parseReport } from "../src/report.js";

const finding = { kind: "sensitive_logging", severity: "high", line: 2 };
const json = findings => JSON.stringify({ findings });

test("only an explicit empty findings array produces a clean report", () => {
  assert.deepEqual(parseReport(json([]), 2), { riskLevel: "none", findings: [] });
  for (const text of ["", "not JSON", "null", "[]", "{}", '{"findings":null}',
    '{"findings":"none"}', '{"riskLevel":"none","findings":[]}']) {
    assert.throws(() => parseReport(text, 2), { message: invalidReport });
  }
});

test("one malformed finding rejects the entire report", () => {
  for (const invalid of [null, {}, { ...finding, line: 0 }, { ...finding, line: 3 },
    { ...finding, line: 1.5 }, { ...finding, line: "2" }, { ...finding, severity: "none" },
    { ...finding, kind: "__proto__" }, { ...finding, fix: "echo untrusted text" }]) {
    assert.throws(() => parseReport(json([finding, invalid]), 2), { message: invalidReport });
  }
});

test("risk comes from the highest validated severity, not the last finding", () => {
  const report = parseReport(json([finding, { kind: "unsafe_path", severity: "low", line: 1 }]), 2);
  assert.equal(report.riskLevel, "high");
  assert.deepEqual(report.findings[0], {
    title: "Sensitive data written to logs",
    severity: "high",
    line: 2,
    explanation: "Someone who can read the logs could see private account data.",
    fix: "Log only the event name. Leave passwords, tokens and account objects out."
  });
});
