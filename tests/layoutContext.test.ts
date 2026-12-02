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
