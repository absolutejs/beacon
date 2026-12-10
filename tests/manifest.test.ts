import { describe, expect, test } from "bun:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { manifest } from "../src/manifest";

describe("Beacon manifest", () => {
  test("keeps both privacy protections enabled by default", () => {
    const properties = manifest.settings.properties;

    expect(properties.redact).toHaveProperty("default", true);
    expect(properties.filterKnownNoise).toHaveProperty("default", true);
  });

  test("never exposes host credentials as Studio settings", () => {
    const properties = manifest.settings.properties;

    expect(properties).not.toHaveProperty("key");
    expect(properties).not.toHaveProperty("transport");
    expect(properties).not.toHaveProperty("beforeSend");
    expect(properties).not.toHaveProperty("getReplayId");
  });

  test("builds its settings and tools with typebox 1.x", () => {
    expect(Type.IsObject(manifest.settings)).toBe(true);

    for (const [name, tool] of Object.entries(manifest.tools ?? {})) {
      expect({
        name,
        typebox: Type.IsObject(tool.input) || Type.IsUnion(tool.input),
      }).toEqual({ name, typebox: true });
    }
  });

  test("applies setting defaults through typebox 1.x", () => {
    const settings = Value.Default(manifest.settings, {});

    expect(settings).toMatchObject({
      endpoint: "/api/errors/ingest",
      filterKnownNoise: true,
      project: "web",
      redact: true,
      sampleRate: 1,
      signals: true,
    });
  });
});
