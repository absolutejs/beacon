// Static checks only. Never evaluate caller expressions or report option values.
const targets = [
  {
    name: "createBeacon",
    from: "@absolutejs/beacon",
    fields: {
      project: "string",
      endpoint: "string",
      release: "string",
      environment: "string",
      key: "string",
      maxBatch: "number",
      flushIntervalMs: "number",
      maxQueuedEvents: "number",
      maxBreadcrumbs: "number",
      sampleRate: "number",
      beforeSend: "function",
      redact: "boolean",
      filterKnownNoise: "boolean",
      getReplayId: "function",
      getTraceId: "function",
      transport: "function",
    },
  },
];
function inspectBeacon(review, { absent, unknown }) {
  const { call, errors, pending } = review;
  const target = targets.find(
    (entry) => entry.name === call.name && entry.from === call.from,
  );
  for (const [key, kind] of Object.entries(target.fields)) {
    const field = call.argumentField?.(0, key);
    if (!field || field.literal === absent) {
      continue;
    }
    const { literal: value, callback } = field;
    if (value === unknown && callback === unknown) {
      pending.add(key);
      continue;
    }
    const valid = Array.isArray(kind)
      ? kind.includes(value)
      : kind === "function"
        ? callback === true
        : typeof value === kind;
    if (!valid) {
      errors.add(
        "Set " +
          key +
          " to " +
          (Array.isArray(kind) ? "one of " + kind.join(", ") : "a " + kind),
      );
      continue;
    }
    if (["project"].includes(key) && !(value.trim().length > 0))
      errors.add("Use nonblank text for " + key);
    if (
      ["maxBatch", "maxQueuedEvents", "maxBreadcrumbs"].includes(key) &&
      !(Number.isSafeInteger(value) && value > 0)
    )
      errors.add("Use a positive integer for " + key);
    if (["sampleRate"].includes(key) && !(value >= 0 && value <= 1))
      errors.add("Use a ratio from 0 to 1 for " + key);
  }
}
export default {
  contract: 1,
  check(context) {
    if (!context.reviewSource)
      return [
        {
          id: "source",
          label: "beacon diagnostics",
          status: "skip",
          detail: "Use Doctor 0.147.0 or later for package source checks.",
        },
      ];
    return context.reviewSource(targets, inspectBeacon);
  },
};
