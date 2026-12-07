# Explicit lifecycle flush

PWA lifecycle diagnostics may be captured after Beacon's pagehide listener has
already drained its buffer. Applications need an explicit unload-safe flush that
does not close the SDK (a back/forward-cache restore must keep working).

Beacon 0.7.0-beta.39 adds `flush({ useBeacon: true })`. Existing `flush()` semantics
are unchanged. The default transport now falls back to keepalive fetch when
sendBeacon returns false or throws; authenticated delivery still uses its header.
343 package tests pass, including explicit lifecycle delivery intent, accepted and
refused queues, throwing queues, and authenticated fallback. Native typecheck,
build, manifest/artifact checks and changelog compatibility checks pass.

Dealroom exercises real navigation against a local ingestion server. An initial
fixture used Playwright route interception and showed intermittent missing unload
requests; fault injection now rejects only the version fetch inside the page so
it cannot intercept diagnostic delivery. Four consecutive Chromium runs passed.
This harness behavior does not prove the original production transport cause.
Queue acceptance and successful server handling do not guarantee delivery after a
browser crash; no generic network warning is suppressed by this change.
