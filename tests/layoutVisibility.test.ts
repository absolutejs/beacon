import { expect, test } from "bun:test";
import { createBeacon, type BeaconEnvelope } from "../src/index";

test.each([
  [false, false],
  [true, false],
  [true, true],
])(
  "classifies layout visibility without requiring findLast (missing=%s)",
  async (missingFindLast, faultInjection) => {
    const findLastDescriptor = Object.getOwnPropertyDescriptor(
      Array.prototype,
      "findLast",
    );
    if (missingFindLast)
      Object.defineProperty(Array.prototype, "findLast", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    const originalObserver = globalThis.PerformanceObserver;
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
            ...(faultInjection
              ? [
                  {
                    get startTime(): number {
                      throw new Error("synthetic layout entry failure");
                    },
                  } as PerformanceEntry,
                ]
              : []),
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
      now = 200;
      visibility("hidden");
      emit("visible-before-hidden", 150);
      now = 260;
      emit("hidden-at-delivery", 250);
      now = 300;
      visibility("visible");
      emit("hidden-before-visible", 250);
      now = 360;
      emit("visible-after-resume", 350);
      emit("unknown-before-observation", 50);
      await beacon.flush();
      const shifts = sent
        .flatMap((envelope) => envelope.events)
        .filter((event) => event.tags?.signal === "disruptive_layout_shift");
      const failures = sent
        .flatMap((envelope) => envelope.events)
        .filter((event) => event.tags?.component === "beacon.layout-shift");
      expect(failures).toHaveLength(faultInjection ? 1 : 0);
      if (faultInjection)
        expect(failures[0]?.message).toContain(
          "synthetic layout entry failure",
        );
      expect(shifts.map((event) => event.tags?.target)).toEqual([
        "div.visible-before-hidden",
        "div.visible-after-resume",
        "div.unknown-before-observation",
      ]);
      expect(shifts.map((event) => event.tags?.layoutShiftVisibility)).toEqual([
        "visible",
        "visible",
        "unknown",
      ]);
    } finally {
      if (findLastDescriptor)
        Object.defineProperty(Array.prototype, "findLast", findLastDescriptor);
      await beacon.close();
      globalThis.PerformanceObserver = originalObserver;
      if (visibilityDescriptor)
        Object.defineProperty(
          document,
          "visibilityState",
          visibilityDescriptor,
        );
      else Reflect.deleteProperty(document, "visibilityState");
      if (nowDescriptor)
        Object.defineProperty(performance, "now", nowDescriptor);
      else Reflect.deleteProperty(performance, "now");
    }
  },
);
