import type { BeaconEvent } from "./index";

// A native img error doesn't expose the network exception. Use only the
// matching timing entry from this attempt. Never retry a URL for telemetry.
export const imageEvidence = (url: URL) => {
  const result: {
    path: string;
    online?: boolean;
    status?: number;
    durationMs?: number;
    transferBytes?: number;
  } = { path: url.pathname.slice(0, 240) };
  try {
    result.online = navigator.onLine;
    url.hash = "";
    const entry = performance.getEntriesByName(url.href, "resource").at(-1) as
      PerformanceResourceTiming | undefined;
    if (
      !entry ||
      entry.initiatorType !== "img" ||
      Math.abs(performance.now() - entry.responseEnd) > 1000
    )
      return result;
    if (entry.responseStatus >= 100 && entry.responseStatus <= 599)
      result.status = entry.responseStatus;
    result.durationMs = Math.round(entry.duration);
    result.transferBytes = entry.transferSize;
  } catch {
    /* Resource Timing may be restricted. */
  }
  return result;
};

export function imageWindow(emit: (event: BeaconEvent) => void) {
  let current:
    | {
        page: string;
        group: string;
        start: number;
        first: BeaconEvent;
        rows: Map<string, unknown>;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const drain = () => {
    const batch = current;
    if (!batch) return;
    current = undefined;
    clearTimeout(batch.timer);
    const { first, group, rows } = batch;
    if (rows.size === 1) {
      emit(first);
      return;
    }
    const warning = first.level === "warning";
    const tags = { ...first.tags };
    delete tags.resourceUrl;
    delete tags.resourceTarget;
    emit({
      ...first,
      tags,
      groupingKey: "image-load:" + group + ":" + first.level,
      name: warning ? "ResourceLoadWarning" : "ResourceLoadError",
      message: "Multiple images failed to load (" + group + ")",
      extra: { ...first.extra, imageFailures: [...rows.values()] },
    });
  };
  return {
    drain,
    add: (event: BeaconEvent, group: string, path: string) => {
      const page = location.href;
      const now = Date.now();
      if (
        current &&
        (current.page !== page ||
          current.group !== group ||
          now - current.start >= 1000 ||
          current.rows.size >= 32)
      )
        drain();
      current ??= {
        page,
        group,
        start: now,
        first: event,
        rows: new Map(),
        timer: setTimeout(drain, 1000),
      };
      if (event.level === "error") current.first = event;
      current.rows.set(
        path,
        event.extra?.imageFailures instanceof Array
          ? event.extra.imageFailures[0]
          : {},
      );
    },
  };
}
