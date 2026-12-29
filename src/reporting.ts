import { automatedUserAgent } from "./automation";
/** Convert browser Reporting API deliveries into the normal Beacon envelope. */
import { identityDigest } from "./identity";
import { cspExtensionScheme } from "./cspExtension";
import { BEACON_SIGNAL } from "./contracts";
import type { BeaconEvent } from "./index";

export type BrowserReportContext = {
  receivedAt?: number;
  /** WebDriver evidence from the observing page only. */
  webdriver?: boolean;
  delivery?: "reporting-api" | "observer";
  /** Opt in to bounded browser identification; never infer a user identity. */
  includeUserAgent?: boolean;
  /** Fallback when the report omits user_agent (e.g. the delivery header). */
  userAgent?: string;
};

type BrowserReportingOptions = {
  project: string;
  release?: string;
  environment?: string;
};

type BrowserReport = {
  age?: unknown;
  body?: unknown;
  type?: unknown;
  url?: unknown;
  user_agent?: unknown;
};

const text = (value: unknown, maximum = 200): string | undefined =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim().slice(0, maximum)
    : undefined;

const reportIdentity = (type: string, body: Record<string, unknown>): string =>
  text(body.id) ??
  text(body.effectiveDirective) ??
  text(body["effective-directive"]) ??
  text(body.violatedDirective) ??
  text(body["violated-directive"]) ??
  text(body.reason) ??
  type;

// A CSP event can also carry earlier network activity. Avoid reattaching
// a signed resource path through a fetch/XHR message or browser error text.
// Project copies so other events sharing the ring buffer keep their evidence.
const cspNetworkCrumb = (value: unknown): unknown => {
  if (
    !value ||
    typeof value !== "object" ||
    !("type" in value) ||
    (value.type !== "fetch" && value.type !== "xhr")
  )
    return value;
  const message =
    "message" in value && typeof value.message === "string"
      ? value.message
      : "";
  const match =
    /^([a-z]{1,16}) (.+) → (failed|error|abort|aborted|timeout|[0-9]{1,3})$/iu.exec(
      message,
    );
  let target = "request";
  if (match) {
    try {
      const url = new URL(match[2]!);
      if (["https:", "http:"].includes(url.protocol)) target = url.origin;
    } catch {
      /* Relative and invalid URLs have no safe origin. */
    }
  }
  const data =
    "data" in value && value.data && typeof value.data === "object"
      ? value.data
      : {};
  const fields: Record<string, unknown> = {};
  if (
    "requestAttemptId" in data &&
    typeof data.requestAttemptId === "string" &&
    /^[a-f0-9]{32}$/iu.test(data.requestAttemptId)
  )
    fields.requestAttemptId = data.requestAttemptId;
  if ("status" in data && typeof data.status === "number")
    fields.status = data.status;
  return {
    type: value.type,
    ...("at" in value && typeof value.at === "number" ? { at: value.at } : {}),
    message: match
      ? match[1] + " " + target + " → " + match[3]
      : "Network request",
    ...(Object.keys(fields).length ? { data: fields } : {}),
  };
};

/** Sanitize network history on CSP events, including cached client uploads. */
export const cspReportExtra = (extra: Record<string, unknown>) =>
  Array.isArray(extra.breadcrumbs)
    ? { ...extra, breadcrumbs: extra.breadcrumbs.map(cspNetworkCrumb) }
    : extra;

/** Shared by native reports, live signals and ingestion of cached clients.
 * Only replace default groups. Keep extension attribution tied to the source.
 * Use a compact identity because ingest truncates keys at 200 characters. */
export const cspDestinationGroup = (
  tags: Record<string, unknown>,
  groupingKey: unknown,
  blockedURL?: unknown,
) => {
  const live = tags.signal === BEACON_SIGNAL.CSP_VIOLATION;
  if (!live && tags.reportType !== "csp-violation") return;
  const rawDirective = live ? tags.directive : tags.reportIdentity;
  if (
    typeof rawDirective !== "string" ||
    !/^[a-z][a-z0-9-]{0,63}$/iu.test(rawDirective)
  )
    return;
  const raw = live ? tags.blockedUri : blockedURL;
  if (typeof raw !== "string") return;
  const directive = rawDirective.toLowerCase();
  const extension =
    tags.reportSource === "extension" || !!cspExtensionScheme(tags.sourceFile);
  const prefix =
    "browser-report:csp-violation:" +
    (extension ? "extension:" : "") +
    directive;
  const mode =
    tags.disposition === "enforce" || tags.disposition === "report"
      ? tags.disposition
      : "unknown";
  let origin: string;
  let destination: string;
  let identity: string;
  if (raw === "inline" && /^style-src(?:-elem|-attr)?$/u.test(directive)) {
    const path = reportPath(live ? tags.url : tags.sourcePath);
    // Never put dynamic route values, CSS samples or source URLs in issue titles.
    const route = path
      .split("/")
      .slice(0, 3)
      .map((part) => (/^[a-z][a-z-]{0,39}$/iu.test(part) ? part : ""))
      .join("/");
    const page =
      path === "/" ? "home" : "page-" + identityDigest(route).slice(0, 8);
    const source = extension
      ? "extension"
      : reportPath(tags.sourceFile) === "/pptr"
        ? "pptr"
        : tags.reportSource === "third-party"
          ? "third-party"
          : tags.reportSource === "first-party"
            ? "first-party"
            : typeof tags.sourceFile === "string" &&
                tags.sourceFile.startsWith("/")
              ? "first-party"
              : "unknown";
    origin = "inline";
    identity = "inline:" + page + ":" + source;
    destination = "inline — " + page + " — " + source;
  } else {
    if (!/^(?:https?|wss?):\/\//iu.test(raw)) return;
    try {
      origin = new URL(raw).origin;
    } catch {
      return;
    }
    if (origin === "null" || origin.length > 300) return;
    identity = identityDigest(origin);
    destination = origin;
  }
  const key = prefix + ":" + mode + ":" + identity;
  const defaultKey =
    groupingKey === undefined ||
    groupingKey === key ||
    (live
      ? typeof groupingKey === "string" &&
        /^beacon-signal:csp_violation:[a-f0-9]{16}$/u.test(groupingKey)
      : groupingKey === prefix ||
        groupingKey === "browser-report:csp-violation:" + directive);
  const label = extension
    ? "Browser extension CSP report"
    : "Browser report — csp-violation";
  const safeTags: Record<string, string> = {
    blockedSource: origin,
    disposition: mode,
  };
  if (live) safeTags.blockedUri = origin;
  return {
    ...(defaultKey
      ? {
          groupingKey: key,
          message: label + " " + directive + " — " + mode + " — " + destination,
        }
      : {}),
    tags: safeTags,
  };
};

const reportPath = (value: unknown): string => {
  if (typeof value !== "string") return "unknown";
  try {
    const url = new URL(value, "https://errors.invalid");
    return url.pathname || "/";
  } catch {
    return value.replace(/[?#].*$/u, "").slice(0, 200) || "unknown";
  }
};

/** Extension-origin scripts are outside the application's shipped runtime.
 * Keep first-party reports even when their URL path merely mentions extensions. */
const isExtensionSource = (value: unknown): boolean => {
  if (typeof value !== "string") return false;
  try {
    return [
      "chrome-extension:",
      "moz-extension:",
      "safari-web-extension:",
    ].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

// CSP deliveries can contain signed upload/recording URLs, inline code and
// the entire nonce-bearing policy. Retain only bounded diagnostic fields.
const cspBody = (raw: Record<string, unknown>): Record<string, unknown> => {
  const body: Record<string, unknown> = {};
  for (const key of ["lineNumber", "columnNumber", "statusCode"]) {
    if (typeof raw[key] === "number" && Number.isSafeInteger(raw[key]))
      body[key] = raw[key];
  }
  for (const key of [
    "effectiveDirective",
    "violatedDirective",
    "effective-directive",
    "violated-directive",
    "disposition",
  ]) {
    const value = text(raw[key]);
    if (value && /^[a-z][a-z0-9-]{0,63}$/i.test(value)) body[key] = value;
  }
  for (const key of [
    "blockedURL",
    "blocked-uri",
    "sourceFile",
    "source-file",
  ]) {
    const value = text(raw[key], 2048);
    if (!value) continue;
    const extension = cspExtensionScheme(value);
    if (extension) {
      body[key] = extension;
      continue;
    }
    if (
      /^(inline|eval|wasm-eval|trusted-types-policy|trusted-types-sink|blob|data)$/i.test(
        value,
      )
    ) {
      body[key] = value;
      continue;
    }
    try {
      const url = new URL(value, "https://errors.invalid");
      if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) {
        body[key] = url.protocol;
        continue;
      }
      const origin = url.origin === "https://errors.invalid" ? "" : url.origin;
      body[key] = key.startsWith("source")
        ? origin + url.pathname
        : origin || "self";
    } catch {
      // Invalid input is never safe to echo.
    }
  }
  return body;
};

const documentMetric = "beacon-report";
const validDocument = (value?: string | null): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$/u.test(value);

/** Attach only to fresh HTML responses, never a shared cached representation.
 * Append timing to Server-Timing and use endpoint for Reporting-Endpoints.
 * The random value identifies one navigation, never an account or session. */
export const browserReportingDocument = (path: string) => {
  if (!/^\/(?!\/)[a-zA-Z0-9_./-]+$/u.test(path))
    throw new Error("Expected a same-origin reporting path");
  const documentId = crypto.randomUUID().replaceAll("-", "");
  return {
    endpoint: 'default="' + path + "?br=" + documentId + '"',
    timing: documentMetric + ';desc="' + documentId + '"',
  };
};

const navigationDocument = () => {
  try {
    const navigation = performance.getEntriesByType("navigation")[0] as
      PerformanceNavigationTiming | undefined;
    const metrics = navigation?.serverTiming?.filter(
      (entry) => entry.name === documentMetric,
    );
    return metrics?.length === 1 ? metrics[0]?.description : undefined;
  } catch {
    return undefined;
  }
};

/** Count represented page loads separately from deliveries. Never assign an
 * event id here: distinct blocks and live/native diagnostics must survive. */
export const cspDocumentTags = (
  documentId?: string | null,
): Record<string, string> =>
  validDocument(documentId)
    ? { cspDocument: identityDigest("csp:" + documentId) }
    : {};

export const liveCspDocumentTags = () => cspDocumentTags(navigationDocument());

/** Applies only to the supplied sample, not all occurrences or unique users. */
export const summarizeCspReports = (
  events: readonly { tags?: Record<string, unknown> | null }[],
) => {
  const documents = new Set<string>();
  let reports = 0;
  let unattributed = 0;
  for (const { tags } of events) {
    if (
      tags?.signal !== BEACON_SIGNAL.CSP_VIOLATION &&
      tags?.reportType !== "csp-violation"
    )
      continue;
    reports++;
    const key = tags.cspDocument;
    if (typeof key === "string" && /^[a-f0-9]{16}$/u.test(key))
      documents.add(key);
    else unattributed++;
  }
  return { reports, pageLoads: documents.size, unattributed };
};

/** One deprecation per document, location and feature, as in the observer.
 * Apply on native ingress with the br parameter from the reporting endpoint.
 * Without positive document and source coordinates, retain both deliveries. */
export const correlateBrowserDeprecation = (
  event: BeaconEvent,
  documentId?: string | null,
): BeaconEvent => {
  const tags = event.tags;
  if (
    event.id !== undefined ||
    !validDocument(documentId) ||
    tags?.reportType !== "deprecation" ||
    !tags.reportIdentity ||
    tags.reportIdentity === "deprecation" ||
    tags.reportIdentity === "unknown" ||
    !tags.sourcePath ||
    !/^[1-9]\d*$/u.test(tags.sourceLine ?? "") ||
    !/^\d+$/u.test(tags.sourceColumn ?? "")
  )
    return event;
  const location = JSON.stringify([
    tags.reportIdentity,
    tags.sourcePath,
    tags.sourceFile ?? "",
    tags.sourceLine,
    tags.sourceColumn,
  ]);
  return { ...event, id: "br-" + documentId + "-" + identityDigest(location) };
};

export const browserReportEvent = (
  value: unknown,
  context: BrowserReportContext = {},
): BeaconEvent | null => {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const report = value as BrowserReport;
  const receivedAt = context.receivedAt ?? Date.now();
  const type = text(report.type, 80);
  if (type === undefined) return null;
  let rawBody = report.body;
  if (rawBody !== null && typeof rawBody === "object") {
    const serialize = Reflect.get(rawBody, "toJSON");
    if (typeof serialize === "function")
      rawBody = Reflect.apply(serialize, rawBody, []);
  }
  const fields =
    rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};
  const body = type === "csp-violation" ? cspBody(fields) : fields;
  if (
    ["deprecation", "intervention", "permissions-policy-violation"].includes(
      type,
    ) &&
    isExtensionSource(body.sourceFile)
  )
    return null;
  const path = reportPath(report.url);
  const identity = type === "crash" ? path : reportIdentity(type, body);
  const age =
    typeof report.age === "number" &&
    Number.isFinite(report.age) &&
    report.age >= 0
      ? report.age
      : 0;
  const crash = type === "crash";
  const userAgent =
    context.includeUserAgent === true
      ? (text(report.user_agent, 512) ?? text(context.userAgent, 512))
      : undefined;
  const sourceFile =
    text(body.sourceFile, 2048) ??
    (type === "csp-violation" ? text(body["source-file"], 2048) : undefined);
  // The blocked destination alone cannot identify the initiating script.
  const extension =
    type === "csp-violation" && cspExtensionScheme(sourceFile) !== undefined;
  let reportSource = sourceFile === undefined ? "unavailable" : "unresolved";
  let sourceOrigin: string | undefined;
  let safeSourceFile = sourceFile;
  let page: URL | undefined;
  try {
    page = new URL(typeof report.url === "string" ? report.url : "");
  } catch {
    /* Unknown document origin. */
  }
  try {
    const source =
      sourceFile === undefined ? undefined : new URL(sourceFile, page);
    if (source) {
      if (["http:", "https:"].includes(source.protocol)) {
        sourceOrigin = source.origin;
        if (page && ["http:", "https:"].includes(page.protocol))
          reportSource =
            source.origin === page.origin ? "first-party" : "third-party";
      }
      source.username = "";
      source.password = "";
      source.search = "";
      source.hash = "";
      // Keep relative source spelling for compatibility with existing consumers.
      safeSourceFile = sourceFile?.startsWith("/")
        ? source.pathname
        : source.toString();
    }
  } catch {
    safeSourceFile = sourceFile?.replace(/[?#].*$/u, "");
  }

  const event: BeaconEvent = {
    at: Math.max(0, receivedAt - age),
    extra: {
      reportBody: {
        ...body,
        ...(safeSourceFile === undefined ? {} : { sourceFile: safeSourceFile }),
      },
      reportDeliveryAgeMs: age,
    },
    groupingKey: extension
      ? `browser-report:csp-violation:extension:${identity}`
      : `browser-report:${type}:${identity}`,
    level: crash ? "error" : "warning",
    message: crash
      ? `Browser process crashed — ${path}`
      : extension
        ? `Browser extension CSP report — ${identity} — ${path}`
        : `Browser report — ${type} ${identity} — ${path}`,
    name: crash ? "BrowserCrash" : "BrowserReport",
    tags: {
      reportIdentity: identity,
      ...(type === "deprecation" &&
      context.delivery === "observer" &&
      context.webdriver === true
        ? { reportAutomation: "webdriver" }
        : {}),
      ...(safeSourceFile === undefined ? {} : { sourceFile: safeSourceFile }),
      ...(typeof body.lineNumber === "number" &&
      Number.isInteger(body.lineNumber) &&
      body.lineNumber >= 0
        ? { sourceLine: String(body.lineNumber) }
        : {}),
      ...(typeof body.columnNumber === "number" &&
      Number.isInteger(body.columnNumber) &&
      body.columnNumber >= 0
        ? { sourceColumn: String(body.columnNumber) }
        : {}),
      reportDelivery: context.delivery ?? "reporting-api",
      reportReleaseAttribution:
        context.delivery === "observer" ? "page" : "delivery",
      reportSource: extension ? "extension" : reportSource,
      ...(sourceOrigin === undefined ? {} : { sourceOrigin }),
      ...(userAgent === undefined
        ? {}
        : {
            userAgent,
            userAgentSource:
              text(report.user_agent, 512) === undefined
                ? context.delivery === "observer"
                  ? "observer"
                  : "delivery"
                : "report",
          }),
      reportType: type,
      signal: crash
        ? BEACON_SIGNAL.BROWSER_CRASH
        : BEACON_SIGNAL.BROWSER_REPORT,
      sourcePath: path,
    },
  };
  if (type === "deprecation" && context.delivery === "observer")
    return correlateBrowserDeprecation(event, navigationDocument());
  if (type !== "csp-violation" || !event.tags) return event;
  if (context.delivery === "observer")
    Object.assign(event.tags, liveCspDocumentTags());
  const group = cspDestinationGroup(
    { ...event.tags, disposition: body.disposition },
    event.groupingKey,
    body.blockedURL ?? body["blocked-uri"],
  );
  return group
    ? { ...event, ...group, tags: { ...event.tags, ...group.tags } }
    : event;
};

/** Opt-in grouping for unassigned automated deprecations only. Apply after
 * document correlation on both channels. Keep custom groups, attributed code
 * and ambiguous reports actionable. User agents are diagnostic hints only. */
export const automatedDeprecationGroup = (
  tags: Record<string, unknown>,
  groupingKey: unknown,
  id?: unknown,
) => {
  const feature = tags.reportIdentity;
  if (
    tags.signal !== BEACON_SIGNAL.BROWSER_REPORT ||
    tags.reportType !== "deprecation" ||
    typeof feature !== "string" ||
    !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/u.test(feature) ||
    feature === "unknown" ||
    feature === "deprecation" ||
    groupingKey !== "browser-report:deprecation:" + feature ||
    tags.reportSource !== "unavailable" ||
    tags.sourceFile ||
    tags.sourceOrigin
  )
    return;
  const webdriver =
    tags.reportDelivery === "observer" && tags.reportAutomation === "webdriver";
  const agent = tags.userAgent;
  if (
    !webdriver &&
    ((tags.userAgentSource !== "observer" &&
      tags.userAgentSource !== "report") ||
      typeof agent !== "string" ||
      !automatedUserAgent(agent.slice(0, 512)))
  )
    return;
  return {
    groupingKey: "browser-automation:deprecation:" + feature,
    message: "Automated browser — deprecation " + feature,
    // Keep cross-channel deduplication within the automation group without
    // consuming the id of a warning lacking evidence of automation.
    ...(typeof id === "string" && /^br-[a-f0-9]{32}-[a-f0-9]{16}$/u.test(id)
      ? { id: "ba-" + id.slice(3) }
      : {}),
    tags: { reportAutomation: webdriver ? "webdriver" : "user-agent" },
  };
};
