/** Bounded structural history. Never includes page text, input values, raw CSS or URLs. */
export const observeLayoutContext = () => {
  // A failed fetch can still leave an empty sheet in document.styleSheets.
  // Only a captured error proves failure. Unattached sheets may still load.
  const failures = new WeakSet<HTMLLinkElement>();
  const stylesheetHealth = () => {
    const counts = {
      failed: 0,
      unattached: 0,
      disabled: 0,
      inactive: 0,
      opaque: 0,
      empty: 0,
      withRules: 0,
      truncated: false,
    };
    const links = document.querySelectorAll<HTMLLinkElement>(
      'link[rel~="stylesheet" i]',
    );
    for (const [index, link] of links.entries()) {
      if (index >= 32) {
        counts.truncated = true;
        break;
      }
      if (failures.has(link)) counts.failed++;
      else if (link.disabled || link.sheet?.disabled) counts.disabled++;
      else if (
        link.media &&
        window.matchMedia &&
        !window.matchMedia(link.media).matches
      )
        counts.inactive++;
      else if (!link.sheet) counts.unattached++;
      else {
        try {
          if (link.sheet.cssRules.length) counts.withRules++;
          else counts.empty++;
        } catch {
          counts.opaque++;
        }
      }
    }
    return counts;
  };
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
    const computed = getComputedStyle(document.documentElement);
    const rootFont = Number.parseFloat(computed.fontSize);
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
      stylesheetHealth: stylesheetHealth(),
      // Optional application signal. Rule counts alone cannot establish application.
      stylesheetMarkerPresent:
        computed.getPropertyValue("--beacon-styles-ready").trim() === "1",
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
      event.target.rel.toLowerCase().split(/\s+/).includes("stylesheet")
    ) {
      if (event.type === "error") failures.add(event.target);
      else failures.delete(event.target);
      record(event.type === "error" ? "stylesheet-error" : "stylesheet-loaded");
    }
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
  document.addEventListener("error", onLoad, true);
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
      document.removeEventListener("error", onLoad, true);
      document.fonts?.removeEventListener("loadingdone", onFonts);
    },
  };
};
