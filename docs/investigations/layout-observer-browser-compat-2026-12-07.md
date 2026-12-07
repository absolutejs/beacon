# Layout observer browser compatibility

Production fingerprint: `b9dd8e4473cd3203` in Dealroom. Two events on
2026-12-05 at 17:58:22.556 and 17:58:24.198 UTC, SDK 0.7.0-beta.36,
application release `989acafb48badf352a24bfdc61921ee94da98078`.

## Cause and scope

The layout-shift observer called `visibilityHistory.findLast` without checking
runtime support. The history is an internal array; this was not an Eden/API
contract failure. ESNext library declarations made the method type-valid but did
not provide a browser polyfill. Commit `f391003` introduced this lookup while
improving event-time visibility attribution. The setup try/catch did not catch
later asynchronous observer errors.

The events were on the homepage in one session. The user agent claimed Chrome 61,
but that does not establish the actual engine (the observer API itself is newer).
The missing method establishes the runtime capability failure. Subsequent layout
scans continued. Retained events do not establish a failed customer business action
or prove the entire session was unaffected.

## Repair

0.7.0-beta.37 replaces the lookup with a reverse loop, preserving visible, hidden,
and unknown event-time visibility. Buffered and live entries are isolated. Entry
processing and entry-list failures cannot escape into the host application; one
exception per observer instance is captured with component and operation tags.
A failing entry does not prevent later valid entries from being processed.
The diagnostic-reporting boundary also contains failures in reporting itself.

## Verification

- Added missing-method test reproduced the exact production TypeError before repair.
- Native `absolute typecheck` passed using Bun 1.4.5+absolute.2.
- 335 tests passed, including native/missing-method visibility and injected entry
  failures. Repeated failures produced one diagnostic; valid entries still arrived.
- Built package Chromium verification used isolated temporary profiles, synthetic
  content, and native PerformanceObserver delivery. Normal runtime and runtime with
  `Array.prototype.findLast` removed each reported the induced visible layout shift
  with zero page errors. No shared browser profile or customer data was used.
- Package build and public outbox artifact verification passed.

This fixes the demonstrated capability gap; it does not claim universal support
for all historical browsers. Keep the production issue open until the consuming
application deploys the new package and is verified.
