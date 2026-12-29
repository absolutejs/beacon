import { test, expect } from "bun:test";
import { cspDocumentTags, summarizeCspReports } from "../src/reporting";

test("CSP reports count known documents without dropping delivery evidence or exposing navigation tokens", () => {
  const id = "0123456789abcdef".repeat(2);
  const first = cspDocumentTags(id);
  const next = cspDocumentTags("a".repeat(32));
  expect(JSON.stringify(first)).not.toContain(id);
  expect(first).not.toEqual(next);
  const events = [
    { tags: { signal: "csp_violation", ...first } },
    { tags: { reportType: "csp-violation", ...first } },
    { tags: { reportType: "csp-violation", ...first } },
    { tags: { signal: "csp_violation", ...next } },
    { tags: { signal: "csp_violation" } },
    { tags: { reportType: "csp-violation", cspDocument: "invalid" } },
    { tags: { signal: "other", ...next } },
  ];
  expect(summarizeCspReports(events)).toEqual({
    reports: 6,
    pageLoads: 2,
    unattributed: 2,
  });
  expect(summarizeCspReports(events.slice(0, 3))).toEqual({
    reports: 3,
    pageLoads: 1,
    unattributed: 0,
  });
  expect(events.length).toBe(7);
  for (const invalid of [null, undefined, "", id + "a", "x".repeat(32)])
    expect(cspDocumentTags(invalid)).toEqual({});
});
