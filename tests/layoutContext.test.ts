import { expect, test } from "bun:test";
import { observeLayoutContext } from "../src/layoutContext";

test("layout context retains bounded root/viewport history without DOM content and cleans up", async () => {
  const originalStyle = document.documentElement.getAttribute("style");
  const context = observeLayoutContext();
  try {
    document.documentElement.style.fontSize = "24px";
    document.documentElement.style.backgroundImage =
      'url("https://private.test/SECRET")';
    await new Promise((resolve) => setTimeout(resolve, 0));
    window.dispatchEvent(new Event("resize"));
    const evidence = context.read();
    expect(
      evidence.recentChanges.some(
        (entry) =>
          entry.reason === "root-attributes" && entry.rootFontPx === 24,
      ),
    ).toBe(true);
    expect(evidence.atReport.rootFontPx).toBe(24);
    expect(JSON.stringify(evidence)).not.toContain("SECRET");
    for (let i = 0; i < 40; i++) window.dispatchEvent(new Event("resize"));
    expect(context.read().recentChanges.length).toBe(24);
    context.close();
    const before = context.read().recentChanges;
    window.dispatchEvent(new Event("resize"));
    expect(context.read().recentChanges).toEqual(before);
  } finally {
    context.close();
    if (originalStyle === null)
      document.documentElement.removeAttribute("style");
    else document.documentElement.setAttribute("style", originalStyle);
  }
});

test("root changes separate html and body and retain only known state flags", async () => {
  const root = document.documentElement;
  const body = document.body;
  const original = root.className,
    hidden = body.hidden;
  const context = observeLayoutContext();
  try {
    root.classList.add("dark", "translated-rtl", "PRIVATE-CLASS");
    root.classList.add("PRIVATE-MORE");
    body.hidden = true;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const changes = context
      .read()
      .recentChanges.filter((entry) => entry.rootChange);
    const change = changes.at(-1)?.rootChange;
    expect(
      [
        ...new Set(
          changes.flatMap((entry) => entry.rootChange?.attributes ?? []),
        ),
      ].sort(),
    ).toEqual(["body.hidden", "html.class"]);
    expect(change?.current).toMatchObject({
      darkClass: true,
      translationMarker: true,
      bodyHidden: true,
    });
    root.classList.remove("dark", "translated-rtl");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const evidence = context.read();
    expect(evidence.recentChanges.at(-1)?.rootChange?.previous).toEqual(
      change?.current,
    );
    expect(evidence.recentChanges.at(-1)?.rootChange?.current.darkClass).toBe(
      false,
    );
    expect(JSON.stringify(evidence)).not.toContain("PRIVATE");
  } finally {
    context.close();
    root.className = original;
    body.hidden = hidden;
  }
});

test("stylesheet health separates errors from unavailable, empty and opaque sheets", () => {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.dataset.name = "SECRET";
  document.head.append(link);
  const context = observeLayoutContext();
  const health = () => context.read().atReport.stylesheetHealth;
  try {
    Object.defineProperty(link, "sheet", { configurable: true, value: null });
    expect(health().unattached).toBe(1);
    link.dispatchEvent(new Event("error"));
    expect(health().failed).toBe(1);
    Object.defineProperty(link, "sheet", {
      configurable: true,
      value: { cssRules: [] },
    });
    link.dispatchEvent(new Event("load"));
    expect(health().failed).toBe(0);
    expect(health().empty).toBe(1);
    Object.defineProperty(link, "sheet", {
      configurable: true,
      value: {
        get cssRules() {
          throw new Error("SECRET");
        },
      },
    });
    expect(health().opaque).toBe(1);
    expect(JSON.stringify(context.read())).not.toContain("SECRET");
    context.close();
    link.dispatchEvent(new Event("error"));
    expect(health().failed).toBe(0);
  } finally {
    context.close();
    link.remove();
  }
});
