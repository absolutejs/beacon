import { test, expect } from "bun:test";
import {
  browserReportEvent,
  automatedDeprecationGroup,
} from "../src/reporting";

const report = {
  type: "deprecation",
  body: { id: "FencedFrame" },
  url: "https://example.test/",
};
const key = "browser-report:deprecation:FencedFrame";
const agent = "HeadlessChrome/158.0";
test("native and observer evidence can opt into one diagnostic group", () => {
  const native = browserReportEvent(
    { ...report, user_agent: agent },
    { includeUserAgent: true },
  );
  const observer = browserReportEvent(report, {
    delivery: "observer",
    webdriver: true,
  });
  const id = "br-" + "a".repeat(32) + "-" + "b".repeat(16);
  for (const event of [native, observer]) {
    if (!event?.tags) throw Error("missing tags");
    expect(event.groupingKey).toBe(key);
    const group = automatedDeprecationGroup(event.tags, event.groupingKey, id);
    expect(group?.groupingKey).toBe(
      "browser-automation:deprecation:FencedFrame",
    );
    expect(group?.id).toBe("ba-" + id.slice(3));
    expect(automatedDeprecationGroup(event.tags, "custom")).toBeUndefined();
  }
});
test("unknown, ordinary and attributed reports remain warnings", () => {
  const event = browserReportEvent(
    { ...report, user_agent: "Chrome/158" },
    { includeUserAgent: true, userAgent: agent, webdriver: true },
  );
  if (!event?.tags) throw Error("missing tags");
  expect(automatedDeprecationGroup(event.tags, key)).toBeUndefined();
  for (const change of [
    { sourceFile: "/app.js" },
    { reportSource: "first-party" },
    { reportType: "csp-violation" },
    { signal: "other" },
    { userAgentSource: "delivery" },
    { userAgent: "NotHeadlessChrome/158" },
    { userAgent: "" },
  ])
    expect(
      automatedDeprecationGroup(
        { ...event.tags, userAgent: agent, ...change },
        key,
      ),
    ).toBeUndefined();
});
