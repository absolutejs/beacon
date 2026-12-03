import { expect, test } from "bun:test";
import { createBeacon, type BeaconEnvelope } from "../src/index";

test("classifies resize notification ordering without suppressing unrelated earlier shifts", async () => {
  const originalObserver = globalThis.PerformanceObserver;
  const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const visibilityDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "visibilityState",
  );
  const nowDescriptor = Object.getOwnPropertyDescriptor(performance, "now");
  let now = 100;
  let callback: PerformanceObserverCallback | undefined;
  class FakeObserver {
    constructor(private readonly cb: PerformanceObserverCallback) {}
    observe(options: PerformanceObserverInit): void {
      if (options.type === "layout-shift") callback = this.cb;
    }
    disconnect(): void {}
    takeRecords(): PerformanceEntryList {
      return [];
    }
  }
  globalThis.PerformanceObserver =
    FakeObserver as unknown as typeof PerformanceObserver;
  Object.defineProperty(performance, "now", {
    configurable: true,
    value: () => now,
  });
  const visibility = (state: DocumentVisibilityState) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: state,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  visibility("visible");
  const sent: BeaconEnvelope[] = [];
  const beacon = createBeacon({
    project: "test",
    signals: {},
    instrument: {
      clicks: false,
      console: false,
      fetch: false,
      globalErrors: false,
      history: false,
      unhandledRejections: false,
    },
    transport: ({ body }) => {
      sent.push(JSON.parse(body) as BeaconEnvelope);
    },
  });
  const emit = (targetName: string, startTime: number) => {
    const node = document.createElement("div");
    node.className = targetName;
    callback?.(
      {
        getEntries: () => [
          {
            duration: 0,
            entryType: "layout-shift",
            hadRecentInput: false,
            sources: [{ node }],
            startTime,
            value: 0.5,
          } as unknown as PerformanceEntry,
        ],
      } as PerformanceObserverEntryList,
      new FakeObserver(() => {}) as unknown as PerformanceObserver,
    );
  };
  try {
    now = 202.5;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 487,
    });
    window.dispatchEvent(new Event("resize"));
    now = 240;
    emit("same-frame-resize", 200);
    emit("unrelated-earlier-shift", 170);
    now = 1002.5;
    window.dispatchEvent(new Event("resize"));
    now = 1040;
    emit("unchanged-viewport", 1000);
    await beacon.flush();
    const shifts = sent
      .flatMap((envelope) => envelope.events)
      .filter((event) => event.tags?.signal === "disruptive_layout_shift");
    expect(shifts.map((event) => event.tags?.target)).toEqual([
      "div.unrelated-earlier-shift",
      "div.unchanged-viewport",
    ]);
  } finally {
    await beacon.close();
    if (widthDescriptor)
      Object.defineProperty(window, "innerWidth", widthDescriptor);
    else Reflect.deleteProperty(window, "innerWidth");
    globalThis.PerformanceObserver = originalObserver;
    if (visibilityDescriptor)
      Object.defineProperty(document, "visibilityState", visibilityDescriptor);
    else Reflect.deleteProperty(document, "visibilityState");
    if (nowDescriptor) Object.defineProperty(performance, "now", nowDescriptor);
    else Reflect.deleteProperty(performance, "now");
  }
});
