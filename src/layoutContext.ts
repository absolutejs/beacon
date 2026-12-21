/** Bounded structural history. Never reads text, input values, style values or URLs. */
export const observeLayoutContext = () => {
  const startedAt = performance.now();
  const rootState = () => {
    const html = document.documentElement;
    return {
      darkClass: html.classList.contains("dark"),
      translationMarker:
        html.classList.contains("translated-ltr") ||
        html.classList.contains("translated-rtl"),
      htmlHidden: html.hasAttribute("hidden"),
      bodyHidden: document.body?.hasAttribute("hidden") ?? false,
    };
  };
  let previousRoot = rootState();
  type RootChange = {
    attributes: string[];
    previous: ReturnType<typeof rootState>;
    current: ReturnType<typeof rootState>;
  };
  const snapshot = (reason: string, rootChange?: RootChange) => {
    const rootFont = Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    return {
      at: performance.now(),
      reason,
      ...(rootChange ? { rootChange } : {}),
      rootFontPx: Number.isFinite(rootFont) ? rootFont : null,
      devicePixelRatio: window.devicePixelRatio,
      width: window.innerWidth,
      height: window.innerHeight,
      visibility: document.visibilityState,
      stylesheets: document.styleSheets.length,
    };
  };
  const entries: ReturnType<typeof snapshot>[] = [];
  const record = (reason: string, rootChange?: RootChange) => {
    entries.push(snapshot(reason, rootChange));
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
    // Mutation batches can include both nodes. Keep at most six fixed labels,
    // never attribute values, free-form class names or DOM references.
    const attributes = new Set<string>();
    for (const mutation of records) {
      const node =
        mutation.target === document.documentElement
          ? "html"
          : mutation.target === document.body
            ? "body"
            : null;
      const name = mutation.attributeName;
      if (node && (name === "class" || name === "style" || name === "hidden"))
        attributes.add(node + "." + name);
    }
    if (!attributes.size) return;
    const current = rootState();
    record("root-attributes", {
      attributes: [...attributes],
      previous: previousRoot,
      current,
    });
    previousRoot = current;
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
