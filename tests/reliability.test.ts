import { expect, test } from "bun:test";
import { createBeacon, type WebVitalsModule } from "../src/index";
import { createMemoryOutboxStore, createOutbox } from "../src/outbox";

type Metric = Parameters<Parameters<WebVitalsModule["onLCP"]>[0]>[0];

const instrument = {
  clicks: false,
  console: false,
  fetch: false,
  globalErrors: false,
  history: false,
  unhandledRejections: false,
} as const;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a refused vitals beacon falls back to fetch", async () => {
  const originalBeacon = navigator.sendBeacon;
  const originalFetch = globalThis.fetch;
  const fetched: string[] = [];
  let report: ((metric: Metric) => void) | undefined;
  navigator.sendBeacon = () => false;
  globalThis.fetch = (async (url: string) => {
    fetched.push(String(url));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const beacon = createBeacon({
    instrument,
    project: "p",
    transport: () => undefined,
    vitals: {
      endpoint: "https://app.test/vitals",
      webVitals: {
        onCLS: () => {},
        onFCP: () => {},
        onINP: () => {},
        onLCP: (listener) => {
          report = listener as (metric: Metric) => void;
        },
        onTTFB: () => {},
      },
    },
  });
  try {
    report?.({
      id: "v1",
      name: "LCP",
      navigationType: "navigate",
      rating: "good",
      value: 1,
    } as Metric);
    await tick();
    expect(fetched).toEqual(["https://app.test/vitals"]);
  } finally {
    await beacon.close();
    navigator.sendBeacon = originalBeacon;
    globalThis.fetch = originalFetch;
  }
});

test("the release probe passes a timeout signal", async () => {
  const original = window.fetch;
  const signals: unknown[] = [];
  window.fetch = (async (_url: string, init?: RequestInit) => {
    signals.push(init?.signal);
    return Response.json({ commit: "v1" });
  }) as unknown as typeof window.fetch;
  const beacon = createBeacon({
    instrument,
    project: "p",
    release: "v1",
    releaseProbe: { endpoint: "https://app.test/version" },
    transport: () => undefined,
  });
  try {
    await tick();
    expect(signals.length).toBeGreaterThan(0);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  } finally {
    await beacon.close();
    window.fetch = original;
  }
});

test("a prune failing after a durable save still reports the save", async () => {
  const store = createMemoryOutboxStore();
  const list = store.list.bind(store);
  let fail = false;
  store.list = async () => {
    if (fail) throw Error("list failed");
    return list();
  };
  const put = store.put.bind(store);
  store.put = async (record) => {
    await put(record);
    fail = true;
  };
  const box = createOutbox({ store, send: async (record) => record.id });
  const id = await box.enqueue({ a: 1 });
  fail = false;
  expect((await store.list()).map((record) => record.id)).toEqual([id]);
  expect(box.stats().storageErrors).toBe(1);
});
