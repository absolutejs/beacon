/** Bounded structural history. Never reads text, input values, style values or URLs. */
export const observeLayoutContext = () => {
  const startedAt = performance.now();
  const entries: {
    at: number;
    reason: string;
    rootFontPx: number | null;
    devicePixelRatio: number;
    width: number;
    height: number;
    visibility: string;
    stylesheets: number;
  }[] = [];
  const snapshot = (reason: string) => {
    const rootFont = Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    return {
      at: performance.now(),
      reason,
      rootFontPx: Number.isFinite(rootFont) ? rootFont : null,
      devicePixelRatio: window.devicePixelRatio,
      width: window.innerWidth,
      height: window.innerHeight,
      visibility: document.visibilityState,
      stylesheets: document.styleSheets.length,
    };
  };
  const record = (reason: string) => {
    entries.push(snapshot(reason));
    if (entries.length > 24) entries.shift();
  };
  const onResize = () => record("viewport-resize");
  const onVisibility = () => record("visibility-change");
  const onFonts = () => record("fonts-complete");
  const onLoad = (event: Event) => {
    if (
      event.target instanceof HTMLLinkElement &&
      event.target.rel === "stylesheet"
    )
      record("stylesheet-loaded");
  };
  const rootObserver = new MutationObserver((records) => {
    if (records.length) record("root-attributes");
  });
  const headObserver = new MutationObserver((records) => {
    if (
      records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            node instanceof Element &&
            (node.tagName === "STYLE" || node.tagName === "LINK"),
        ),
      )
    )
      record("stylesheet-set-changed");
  });
  rootObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  if (document.body)
    rootObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
    });
  if (document.head) headObserver.observe(document.head, { childList: true });
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);
  document.addEventListener("load", onLoad, true);
  document.fonts?.addEventListener("loadingdone", onFonts);
  record("observer-start");
  return {
    read: () => ({
      startedAt,
      recentChanges: entries.slice(),
      atReport: snapshot("report"),
    }),
    close: () => {
      rootObserver.disconnect();
      headObserver.disconnect();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("load", onLoad, true);
      document.fonts?.removeEventListener("loadingdone", onFonts);
    },
  };
};
