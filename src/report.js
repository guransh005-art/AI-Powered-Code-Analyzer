// The model chooses the issue, severity and line. We own the public wording:
// there is no free-text field in which it can echo source or a secret.
const issues = {
  sensitive_logging: {
    title: "Sensitive data written to logs",
    explanation: "Someone who can read the logs could see private account data.",
    fix: "Log only the event name. Leave passwords, tokens and account objects out."
  },
  embedded_secret: {
    title: "Credential stored in source",
    explanation: "Anyone with access to the source could reuse the credential.",
    fix: "Load the value from a secret or environment variable and rotate the exposed credential."
  },
  unsafe_query: {
    title: "Input used as part of a database query",
    explanation: "The database may interpret an input value as an instruction.",
    fix: "Use a parameterized query and pass input values separately."
  },
  unsafe_execution: {
    title: "Untrusted input executed as instructions",
    explanation: "Input can change what the program or shell runs.",
    fix: "Replace dynamic execution with a fixed operation and pass validated data separately."
  },
  unsafe_html: {
    title: "Untrusted content inserted as HTML",
    explanation: "The browser may interpret user-supplied text as active page content.",
    fix: "Use a text-only DOM operation or sanitize HTML with a trusted library."
  },
  missing_access_check: {
    title: "Access granted without checking permission",
    explanation: "The operation allows a caller to act on a resource they may not own.",
    fix: "Verify the caller's identity and permission for this resource before the operation."
  },
  unsafe_path: {
    title: "File access controlled by untrusted input",
    explanation: "Input can point the program outside the intended directory.",
    fix: "Map allowed identifiers to known files or verify the resolved path stays inside the allowed directory."
  },
  other: {
    title: "Security issue requiring manual review",
    explanation: "Gemini flagged this line for an issue outside the lab's named categories.",
    fix: "Trace the values and permissions used on this line and add a test for the unsafe case before shipping."
  }
};

const severities = ["low", "medium", "high"];
export const modelSchema = {
  type: "object",
  additionalProperties: false,
  required: ["findings"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "severity", "line"],
        properties: {
          kind: { type: "string", enum: Object.keys(issues) },
          severity: { type: "string", enum: severities },
          line: { type: "integer", minimum: 1 }
        }
      }
    }
  }
};

export const invalidReport = "Gemini did not return a complete, valid security report.";

function hasExactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

export function parseReport(text, lineCount) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    // A JSON parser error can quote raw model output. Replace it.
    throw new Error(invalidReport);
  }
  if (!hasExactKeys(result, ["findings"]) || !Array.isArray(result.findings)) {
    throw new Error(invalidReport);
  }

  let highest = -1;
  const findings = result.findings.map(item => {
    if (!hasExactKeys(item, ["kind", "severity", "line"])
      || typeof item.kind !== "string" || !Object.hasOwn(issues, item.kind)
      || !severities.includes(item.severity)
      || !Number.isInteger(item.line) || item.line < 1 || item.line > lineCount) {
      throw new Error(invalidReport); // Reject the whole report; never drop a bad finding.
    }
    highest = Math.max(highest, severities.indexOf(item.severity));
    return { ...issues[item.kind], severity: item.severity, line: item.line };
  });
  return { riskLevel: severities[highest] ?? "none", findings };
}
