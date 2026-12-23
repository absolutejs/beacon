import { expect, test } from "bun:test";
import {
  browserReportEvent,
  cspDestinationGroup,
  browserReportingDocument,
  correlateBrowserDeprecation,
} from "../src/reporting";
import { createBeacon, type BeaconEnvelope } from "../src/index";

const report = (sourceFile?: string) => ({
  type: "deprecation",
  url: "https://app.test/?secret=private",
  user_agent: "Original browser",
  age: 50,
  body: {
    id: "PersistentQuotaType",
    message: "Use navigator.storage",
    lineNumber: 2262,
    columnNumber: 49,
    ...(sourceFile === undefined ? {} : { sourceFile }),
  },
});
test("preserves explicit missing attribution, original browser and delivery age without inferring a session", () => {
  const event = browserReportEvent(report(), {
    receivedAt: 1000,
    includeUserAgent: true,
    userAgent: "Delivery browser",
  });
  expect(event).toMatchObject({
    at: 950,
    groupingKey: "browser-report:deprecation:PersistentQuotaType",
    tags: {
      userAgent: "Original browser",
      userAgentSource: "report",
      reportSource: "unavailable",
      reportDelivery: "reporting-api",
    },
    extra: {
      reportBody: {
        lineNumber: 2262,
        columnNumber: 49,
        message: "Use navigator.storage",
      },
    },
  });
  expect(event?.extra?.sessionId).toBeUndefined();
  expect(JSON.stringify(event)).not.toContain("secret=private");
  expect(browserReportEvent(report())?.tags?.userAgent).toBeUndefined();
  expect(
    browserReportEvent(
      { ...report(), user_agent: " " },
      { includeUserAgent: true, userAgent: "fallback" },
    )?.tags,
  ).toMatchObject({ userAgent: "fallback", userAgentSource: "delivery" });
  expect(
    browserReportEvent(
      { ...report(), user_agent: "x".repeat(600) },
      { includeUserAgent: true },
    )?.tags?.userAgent?.length,
  ).toBe(512);
});
test("classifies actual source origins and strips URL credentials and query data", () => {
  expect(
    browserReportEvent(report("/app.js?token=private#fragment"))?.tags
      ?.reportSource,
  ).toBe("first-party");
  const event = browserReportEvent(
    report("https://user:password@vendor.test/script.js?key=private#fragment"),
  );
  expect(event?.tags).toMatchObject({
    reportSource: "third-party",
    sourceOrigin: "https://vendor.test",
  });
  expect(event?.extra?.reportBody).toMatchObject({
    sourceFile: "https://vendor.test/script.js",
  });
  const unknown = browserReportEvent({
    ...report("https://user:password@vendor.test/script.js?key=private"),
    url: undefined,
  });
  expect(unknown?.tags?.reportSource).toBe("unresolved");
  expect(JSON.stringify(unknown)).not.toContain("password");
  expect(
    browserReportEvent(report("chrome-extension://id/injected.js")),
  ).toBeNull();
  expect(
    browserReportEvent(report("https://app.test/chrome-extension/file.js")),
  ).not.toBeNull();
});
test("malformed reports are rejected and native report-body serializers retain prototype-backed fields", () => {
  expect(browserReportEvent(null)).toBeNull();
  expect(browserReportEvent([])).toBeNull();
  expect(browserReportEvent({ type: 4 })).toBeNull();
  class Body {
    toJSON() {
      return report().body;
    }
  }
  expect(
    browserReportEvent({ ...report(), body: new Body() })?.extra?.reportBody,
  ).toEqual(report().body);
});
test.each(["legacy", "reporting-api", "disabled"] as const)(
  "observer attribution mode %s preserves grouping, correlation and callback isolation",
  async (mode) => {
    const original = globalThis.ReportingObserver;
    let deliver: ReportingObserverCallback | undefined;
    class Observer {
      constructor(private callback: ReportingObserverCallback) {}
      observe(options?: unknown) {
        void options;
        deliver = this.callback;
      }
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    globalThis.ReportingObserver =
      Observer as unknown as typeof ReportingObserver;
    const sent: BeaconEnvelope[] = [];
    const beacon = createBeacon({
      project: "test",
      signals: {
        browserInterventions: false,
        reloadLoops: false,
        browserPolicyViolations: mode !== "disabled",
        browserReportGrouping: mode === "reporting-api" ? mode : "legacy",
      },
      instrument: {
        console: false,
        fetch: false,
        history: false,
        globalErrors: false,
        unhandledRejections: false,
      },
      transport: ({ body }) => {
        sent.push(JSON.parse(body));
      },
    });
    try {
      beacon.addBreadcrumb({ message: "context before report" });
      const good = report("https://vendor.test/script.js");
      const bad = {
        ...good,
        body: {
          toJSON() {
            throw Error("bad report serializer");
          },
        },
      };
      const entries =
        mode === "reporting-api" ? [bad, bad, good, good] : [good, good];
      deliver?.(
        entries as unknown as Report[],
        new Observer(() => {}) as unknown as ReportingObserver,
      );
      await beacon.flush();
      const events = sent.flatMap((e) => e.events);
      if (mode === "disabled")
        expect(
          events.filter((event) =>
            ["browser_report", "browser_policy_violation"].includes(
              event.tags?.signal ?? "",
            ),
          ),
        ).toHaveLength(0);
      else if (mode === "legacy") {
        expect(
          events.filter(
            (event) => event.tags?.signal === "browser_policy_violation",
          ),
        ).toHaveLength(1);
        expect(
          events.filter((event) => event.tags?.signal === "browser_report"),
        ).toHaveLength(0);
      } else {
        const captured = events.filter(
          (e) => e.tags?.signal === "browser_report",
        );
        expect(captured).toHaveLength(1);
        expect(captured[0]?.groupingKey).toBe(
          browserReportEvent(good)?.groupingKey,
        );
        expect(captured[0]?.extra).toMatchObject({
          sdkVersion: expect.any(String),
          sessionId: expect.any(String),
          breadcrumbs: [
            {
              message: "context before report",
              at: expect.any(Number),
              type: "custom",
            },
          ],
          reportBody: {
            columnNumber: 49,
            lineNumber: 2262,
            sourceFile: "https://vendor.test/script.js",
          },
        });
        expect(captured[0]?.tags?.reportDelivery).toBe("observer");
        expect(
          events.filter((e) => e.tags?.component === "beacon.browser-report"),
        ).toHaveLength(1);
      }
    } finally {
      await beacon.close();
      globalThis.ReportingObserver = original;
    }
  },
);

test("CSP reports retain the directive and blocked origin without signed URLs, code or nonces", () => {
  for (const delivery of ["observer", "reporting-api"] as const) {
    const event = browserReportEvent(
      {
        ...report(),
        type: "csp-violation",
        body: {
          effectiveDirective: "media-src",
          disposition: "report",
          lineNumber: 7,
          blockedURL:
            "https://user:private@storage.test/private.webm?X-Amz-Signature=private",
          sourceFile: "https://app.test/static.js?private#private",
          originalPolicy: "nonce-private",
          sample: "private",
          referrer: "https://private",
          documentURL: "https://app.test/?private",
          "blocked-uri": "data:text/plain,private",
        },
      },
      { delivery },
    );
    expect(event?.extra?.reportBody).toMatchObject({
      effectiveDirective: "media-src",
      blockedURL: "https://storage.test",
      sourceFile: "https://app.test/static.js",
      disposition: "report",
      lineNumber: 7,
    });
    expect(JSON.stringify(event)).not.toContain("private");
  }
});

test("CSP keeps extension markers out of site groups without exposing extension details", () => {
  for (const source of [
    "chrome-extension",
    "moz-extension:",
    "SAFARI-WEB-EXTENSION://private/file.js?private",
    "chrome-extension://private/injected.js",
    "safari-extension://private",
  ]) {
    for (const key of ["sourceFile", "source-file"]) {
      const event = browserReportEvent({
        type: "csp-violation",
        url: "https://app.test/",
        body: {
          [key]: source,
          blockedURL: "eval",
          effectiveDirective: "script-src",
          disposition: "enforce",
        },
      });
      expect(event?.groupingKey).toBe(
        "browser-report:csp-violation:extension:script-src",
      );
      expect(event?.tags).toMatchObject({
        reportSource: "extension",
        reportIdentity: "script-src",
        sourceFile: source.split(":")[0]?.toLowerCase() + ":",
      });
      expect(event?.tags?.sourceOrigin).toBeUndefined();
      expect(event?.message).toContain("Browser extension CSP report");
      expect(JSON.stringify(event)).not.toContain("private");
    }
  }
});

test("a web script or an unknown source keeps its CSP group even if the blocked target is an extension", () => {
  for (const sourceFile of [
    "/chrome-extension",
    "chrome-extension/app.js",
    "chrome-extension.js",
    "https://app.test/chrome-extension",
    "https://chrome-extension.test/",
    undefined,
  ]) {
    const event = browserReportEvent({
      type: "csp-violation",
      url: "https://app.test/",
      body: {
        sourceFile,
        blockedURL: "chrome-extension://private/path",
        effectiveDirective: "script-src",
      },
    });
    expect(event?.tags?.reportSource).toBe(
      !sourceFile
        ? "unavailable"
        : sourceFile.includes("chrome-extension.test")
          ? "third-party"
          : "first-party",
    );
    expect(event?.groupingKey).toBe("browser-report:csp-violation:script-src");
    expect(JSON.stringify(event)).not.toContain("private");
  }
});

test("CSP network groups follow the destination and policy mode across routes and deliveries", () => {
  const group = (
    url: string,
    disposition = "enforce",
    directive = "connect-src",
    sourceFile = "/app.js",
    legacy = false,
  ) =>
    browserReportEvent(
      {
        type: "csp-violation",
        url: legacy ? "https://app.test/other" : "https://app.test/home",
        body: {
          [legacy ? "blocked-uri" : "blockedURL"]: url,
          [legacy ? "effective-directive" : "effectiveDirective"]: directive,
          sourceFile,
          disposition,
        },
      },
      { delivery: legacy ? "observer" : "reporting-api" },
    );
  const origin = "https://upload.test";
  const event = group(
    "https://private:private@UPLOAD.test:443/private?token=private#private",
  );
  expect(event?.tags).toMatchObject({
    blockedSource: origin,
    disposition: "enforce",
  });
  expect(event?.message).toContain(
    "connect-src — enforce — https://upload.test",
  );
  expect(JSON.stringify(event)).not.toContain("private");
  expect(
    group(origin + "/other", "enforce", "connect-src", "/second.js", true)
      ?.groupingKey,
  ).toBe(event?.groupingKey);
  const keys = [
    event,
    group("https://ads.test"),
    group(origin, "report"),
    group(origin, "unknown"),
    group(origin, "enforce", "media-src"),
    group(origin, "enforce", "connect-src", "chrome-extension"),
    group("https://upload.test:8080"),
    group("wss://upload.test/path"),
    group("wss://other.test/query"),
    group("http://upload.test"),
  ].map((e) => e?.groupingKey);
  expect(new Set(keys).size).toBe(keys.length);
  const prefix = "https://" + ("a".repeat(54) + ".").repeat(4);
  const long = group(prefix + "one.test")?.groupingKey;
  expect(long?.length).toBeLessThanOrEqual(200);
  expect(group(prefix + "two.test")?.groupingKey).not.toBe(long);
});

test("document-scoped deprecation ids pair native and observer reports without identifying visitors", () => {
  const make = (
    lineNumber = 6,
    type = "deprecation",
    path = "/signin",
    sourceFile?: string,
  ) =>
    browserReportEvent({
      url: "https://site.test" + path,
      type,
      body: { id: "FencedFrame", lineNumber, columnNumber: 31, sourceFile },
    })!;
  const documentHeaders = browserReportingDocument("/ingest/reports");
  const doc = documentHeaders.endpoint.match(/br=([a-f0-9]+)/)?.[1];
  expect(doc).toHaveLength(32);
  expect(documentHeaders.timing).toContain(doc!);
  const native = correlateBrowserDeprecation(make(), doc);
  expect(native.id).toHaveLength(52);
  expect(correlateBrowserDeprecation(make(), doc).id).toBe(native.id);
  for (const other of [
    make(7),
    make(6, "deprecation", "/"),
    make(6, "deprecation", "/signin", "/app.js"),
  ])
    expect(correlateBrowserDeprecation(other, doc).id).not.toBe(native.id);
  expect(correlateBrowserDeprecation(make(), "b".repeat(32)).id).not.toBe(
    native.id,
  );
  expect(correlateBrowserDeprecation(make(), "invalid").id).toBeUndefined();
  expect(correlateBrowserDeprecation(make(0), doc).id).toBeUndefined();
  expect(
    correlateBrowserDeprecation(make(1, "intervention"), doc).id,
  ).toBeUndefined();
  expect(correlateBrowserDeprecation({ ...make(), id: "saved" }, doc).id).toBe(
    "saved",
  );
  expect(() => browserReportingDocument("//external.test")).toThrow();
});

test("inline style groups separate pages and sources across native, live and cached reports", () => {
  const native = (path: string, sourceFile: string, disposition = "enforce") =>
    browserReportEvent({
      type: "csp-violation",
      url: "https://app.test" + path,
      body: {
        blockedURL: "inline",
        effectiveDirective: "style-src-elem",
        sourceFile,
        disposition,
      },
    });
  const home = native("/", "/pptr");
  expect(home?.message).toContain("home — pptr");
  const intake = native("/portal/intake?private", "/app.js");
  expect(intake?.groupingKey).not.toBe(
    native("/portal/credits", "/app.js")?.groupingKey,
  );
  expect(intake?.groupingKey).not.toBe(
    native("/portal/intake", "/pptr")?.groupingKey,
  );
  expect(intake?.groupingKey).not.toBe(
    native("/portal/intake", "/app.js", "report")?.groupingKey,
  );
  expect(intake?.groupingKey).toBe(
    native("/portal/intake#secret", "/app.js")?.groupingKey,
  );
  const live = {
    signal: "csp_violation",
    directive: "style-src-elem",
    disposition: "enforce",
    blockedUri: "inline",
    sourceFile: "/app.js",
    url: "/portal/intake",
  };
  const group = cspDestinationGroup(
    live,
    "beacon-signal:csp_violation:1234567890abcdef",
  );
  expect(group?.groupingKey).toBe(intake?.groupingKey);
  expect(JSON.stringify(group)).not.toContain("intake");
  expect(cspDestinationGroup(live, "custom")?.groupingKey).toBeUndefined();
  expect(
    cspDestinationGroup({ ...live, directive: "script-src" }, undefined),
  ).toBeUndefined();
  expect(
    cspDestinationGroup(
      intake?.tags ?? {},
      "browser-report:csp-violation:style-src-elem",
      "inline",
    )?.groupingKey,
  ).toBe(intake?.groupingKey);
});
