// Inspect the caller only. Do not create a browser SDK or send telemetry.
const pkg = "@absolutejs/beacon";
const capture = [
  "captureException",
  "captureMessage",
  "addBreadcrumb",
  "observeCapability",
];
const methods = [...capture, "setTags", "setUser", "flush", "close"];
const targets = [
  ...["createBeacon", "initBeacon"].map((name) => ({
    from: pkg,
    name,
    methods,
  })),
  ...capture.map((name) => ({ from: pkg, name })),
  ...[
    "createNoisePolicy",
    "createResourceFailurePolicy",
    "reliabilitySignalPreset",
  ].map((name) => ({ from: pkg + "/policy", name })),
  {
    from: pkg + "/outbox",
    name: "createOutbox",
    methods: ["stats", "flush", "enqueue"],
  },
  ...["createIndexedDBOutboxStore", "createMemoryOutboxStore"].map((name) => ({
    from: pkg + "/outbox",
    name,
    methods: ["put", "list", "remove"],
  })),
];
const nonblank = (v) => typeof v === "string" && v.trim().length > 0;
const ratio = (v) => Number.isFinite(v) && v >= 0 && v <= 1;
const timerMax = 2147483647;
function inspectBeacon(r, { absent, unknown }) {
  const { call, get, errors, pending, warnings, prod } = r;
  const api = call.method ?? call.name;
  const arg = (i) => call.argumentLiteral(i);
  function check(v, key, test, optional = true) {
    if (v === unknown) pending.add(key);
    else if (!(optional && v === absent) && !test(v))
      errors.add("Check " + key);
  }
  function field(key, test) {
    if (r.structured(key)) errors.add("Check " + key);
    else check(get(key), key, test);
  }
  function flags(keys, prefix = "") {
    for (const k of keys) field(prefix + k, (v) => typeof v === "boolean");
  }
  function list(key, callback = false) {
    if (get(key) === absent) return;
    const items = call.members(key, "list");
    if (!items) {
      if (get(key) === unknown && !r.structured(key)) pending.add(key);
      else errors.add("Supply a list for " + key);
      return;
    }
    for (const item of items)
      check(
        callback ? item.callback("$self") : item.literal("$self"),
        key,
        callback ? (v) => v === true : nonblank,
        false,
      );
  }
  function timer(key) {
    r.limit(key);
    r.range(key, timerMax);
  }
  function noArgs() {
    if (arg(0) !== absent)
      errors.add("Remove unexpected " + api + " arguments");
  }
  switch (api) {
    case "list":
    case "createMemoryOutboxStore":
    case "close":
    case "stats":
      return noArgs();
    case "flush":
      if (call.name === "createOutbox") return noArgs();
      if (arg(0) !== absent && r.object("$self")) flags(["useBeacon"]);
      return;
    case "remove":
      check(arg(0), "record id", nonblank, false);
      return;
    case "put":
      r.text("id");
      r.text("body");
      for (const key of ["createdAt", "bytes"]) {
        r.required(key);
        r.limit(key, 0);
      }
      if (
        typeof get("body") === "string" &&
        typeof get("bytes") === "number" &&
        new TextEncoder().encode(get("body")).length !== get("bytes")
      )
        errors.add("Count UTF-8 bytes for the serialized body");
      return;
    case "enqueue":
      if (arg(0) === absent) errors.add("Supply a JSON value to enqueue");
      check(arg(1), "record id", nonblank);
      return;
    case "createIndexedDBOutboxStore":
      check(arg(0), "database name", nonblank);
      return;
    case "createOutbox": {
      const store = call.factory("store");
      if (
        store?.from !== pkg + "/outbox" ||
        !["createMemoryOutboxStore", "createIndexedDBOutboxStore"].includes(
          store.name,
        )
      )
        r.methods("store", "list", "put", "remove");
      else if (prod && store.name === "createMemoryOutboxStore")
        warnings.add("A memory outbox loses pending records on reload");
      r.callback("send");
      r.callback("now", true);
      r.callback("random", true);
      for (const k of ["maxItems", "maxBytes", "maxRecordBytes", "maxAgeMs"])
        r.limit(k);
      timer("timeoutMs");
      if (
        typeof get("maxRecordBytes") === "number" &&
        typeof get("maxBytes") === "number" &&
        get("maxRecordBytes") > get("maxBytes")
      )
        warnings.add("maxBytes caps maxRecordBytes for every enqueue");
      return;
    }
    case "captureException":
      if (arg(0) === absent) errors.add("Provide the captured exception");
      return;
    case "captureMessage":
      check(arg(0), "message", nonblank, false);
      check(arg(1), "message level", (v) =>
        ["info", "warning", "error", "fatal"].includes(v),
      );
      return;
    case "addBreadcrumb":
      r.text("message");
      field("type", (v) =>
        ["console", "click", "navigation", "fetch", "xhr", "custom"].includes(
          v,
        ),
      );
      if (get("data") !== absent) r.object("data");
      return;
    case "setTags":
      r.object("$self");
      return;
    case "setUser":
      if (arg(0) !== null && r.object("$self")) {
        r.optionalText("id");
        r.optionalText("email");
      }
      return;
    case "observeCapability":
      check(arg(0), "capability name", nonblank, false);
      if (arg(1) !== unknown || call.argumentCallback(1) === true)
        errors.add("Pass the operation promise");
      else pending.add("operation promise");
      return;
    case "createNoisePolicy":
    case "createResourceFailurePolicy":
    case "reliabilitySignalPreset":
      if (arg(0) === absent || !r.object("$self")) return;
      if (api === "createNoisePolicy") {
        flags([
          "ownsReleaseUpdates",
          "ignoreHiddenReadFailures",
          "ignoreServerCapturedFailures",
          "ignoreStaleChunkImports",
          "ignoreThemeExtensionHydration",
          "ignoreOpaqueScriptErrors",
        ]);
        list("rules", true);
        list("externalDeprecations");
        list("probeEndpoints");
      } else if (api === "createResourceFailurePolicy") {
        flags(["optionalCrossOriginImages"]);
        list("thirdPartyHosts");
        list("optionalPathPrefixes");
      } else {
        flags([
          "behavioural",
          "hasReportingEndpoint",
          "ownsLatencyElsewhere",
          "ownsReleaseUpdates",
          "restoresFromServerState",
        ]);
        list("ignoredBfcacheReasons");
      }
      return;
  }
  r.text("project");
  r.endpoint("endpoint", true);
  for (const k of ["release", "environment", "key"]) r.optionalText(k);
  if (prod && get("redact") === false)
    warnings.add(
      "Check the replacement redaction boundary before sending telemetry",
    );
  if (prod && nonblank(get("key")))
    warnings.add("Use only a browser-safe ingestion key");
  flags(["filterKnownNoise", "redact"]);
  for (const k of ["beforeSend", "getReplayId", "getTraceId", "transport"])
    r.callback(k, true);
  field("sampleRate", ratio);
  r.limit("maxBatch");
  r.limit("maxQueuedEvents");
  r.limit("maxBreadcrumbs", 0);
  timer("flushIntervalMs");
  if (
    (typeof get("maxBatch") === "number" && get("maxBatch") > 100) ||
    (typeof get("maxBreadcrumbs") === "number" &&
      get("maxBreadcrumbs") > 200) ||
    (typeof get("flushIntervalMs") === "number" && get("flushIntervalMs") < 250)
  )
    warnings.add(
      "For manifest settings use maxBatch up to 100, maxBreadcrumbs up to 200 and flushIntervalMs at least 250",
    );
  const batch = get("maxBatch") === absent ? 30 : get("maxBatch");
  if (
    typeof batch === "number" &&
    typeof get("maxQueuedEvents") === "number" &&
    get("maxQueuedEvents") < batch
  )
    warnings.add("maxQueuedEvents is raised to maxBatch at runtime");
  if (get("releaseProbe") !== absent && r.object("releaseProbe")) {
    r.text("release");
    r.required("releaseProbe.endpoint");
    r.endpoint("releaseProbe.endpoint", true);
    if (/^https?:/i.test(String(get("releaseProbe.endpoint"))))
      warnings.add("Verify the releaseProbe endpoint shares the page origin");
    timer("releaseProbe.intervalMs");
    r.callback("releaseProbe.subscribe", true);
    r.callback("releaseProbe.onStale", true);
  }
  if (get("instrument") !== absent && r.object("instrument")) {
    flags(INSTRUMENT, "instrument.");
    for (const k of [
      "imageFailureGroup",
      "isRetryManagedFetch",
      "classifyResponse",
      "classifyErrorResponse",
    ])
      r.callback("instrument." + k, true);
    if (call.callback("instrument.resourceErrors") !== true)
      flags(["resourceErrors"], "instrument.");
  }
  if (
    get("vitals") !== absent &&
    typeof get("vitals") !== "boolean" &&
    r.object("vitals")
  ) {
    field("vitals.samplingRate", ratio);
    r.limit("vitals.schemaVersion");
    r.endpoint("vitals.endpoint", true);
    r.callback("vitals.transport", true);
    r.callback("vitals.onVital", true);
    r.optionalText("vitals.sdkVersion");
  }
  if (
    get("signals") !== absent &&
    typeof get("signals") !== "boolean" &&
    r.object("signals")
  ) {
    flags(SIGNALS, "signals.");
    for (const k of COUNTS) r.limit("signals." + k);
    for (const k of INTERVALS) {
      r.limit("signals." + k, 0);
      r.range("signals." + k, timerMax, 0);
    }
    field("signals.browserReportGrouping", (v) =>
      ["legacy", "reporting-api"].includes(v),
    );
    field(
      "signals.disruptiveLayoutShiftMin",
      (v) => Number.isFinite(v) && v >= 0,
    );
    list("signals.ignoredBfcacheReasons");
  }
}
const INSTRUMENT = [
  "globalErrors",
  "unhandledRejections",
  "console",
  "clicks",
  "fetch",
  "xhr",
  "requestCorrelation",
  "history",
  "networkChanges",
  "userTiming",
];
const SIGNALS = [
  "suppressAutomatedBrowsers",
  "bfcacheBlocks",
  "blankAppRoots",
  "authFailureStorms",
  "browserInterventions",
  "browserPolicyViolations",
  "cspViolations",
  "clipboardFailures",
  "controlCollisions",
  "rageClicks",
  "deadClicks",
  "errorClicks",
  "serverErrors",
  "slowResponses",
  "failedRequests",
  "consoleErrors",
  "focusLoss",
  "fontFailures",
  "formFrustration",
  "formAbandonment",
  "focusedControlsOffscreen",
  "embeddedContentStalls",
  "invisibleText",
  "layoutOverflows",
  "disruptiveLayoutShifts",
  "documentDiscards",
  "mainThreadStalls",
  "slowInteractions",
  "mediaFailures",
  "collapsedModals",
  "modalFocusEscape",
  "occludedControls",
  "rateLimits",
  "reloadLoops",
  "stalledNavigations",
  "requestStorms",
  "scrollJail",
  "serviceWorkerFailures",
  "socketAbnormalCloses",
  "socketServerCloses",
  "socketFlapping",
  "sseFlapping",
  "staleReleases",
  "stalledStreams",
  "stuckLoading",
  "themeMismatches",
  "webglContextLosses",
  "workerFailures",
  "slowResources",
  "storageFailures",
  "thrashedCursors",
];
const COUNTS = [
  "authFailureStormCount",
  "controlCollisionGapPx",
  "layoutOverflowMaxReports",
  "mainThreadStallCount",
  "rageClickCount",
  "requestStormCount",
  "sseFlapCount",
  "themeMismatchMinArea",
  "themeMismatchControlMinArea",
  "thrashedCursorReversals",
];
const INTERVALS = [
  "blankAppRootSettleMs",
  "authFailureStormWindowMs",
  "errorClickWindowMs",
  "fontFailureConfirmMs",
  "focusedControlSettleMs",
  "embeddedContentStallMs",
  "layoutOverflowSettleMs",
  "slowInteractionMs",
  "mediaStallMs",
  "mainThreadStallMs",
  "mainThreadStallWindowMs",
  "requestStormWindowMs",
  "serviceWorkerRecoveryMs",
  "sseFlapWindowMs",
  "stalledStreamMs",
  "stuckLoadingMs",
  "webglRestoreGraceMs",
  "navigationResponseMs",
  "slowResponseMs",
  "slowResourceMs",
];
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "beacon diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectBeacon);
  },
};
