# Browser report attribution

Dealroom issue `eded2116bfa9277e` recorded one `PersistentQuotaType` deprecation
on 2026-12-05. A deprecated persistent-quota API was used somewhere in the browser
context. No originating script URL or session was retained, so application code,
a provider and injected code cannot be distinguished for that historical event.
Searches found no call in the application or inspected homepage scripts, and a
fresh homepage visit did not reproduce it. No failed customer action is established.

The native adapter intentionally omitted browser identification and Dealroom had
disabled policy observers to avoid separate native/observer issue identities.
The repair provides one shared browser-safe converter, opt-in native grouping,
bounded opt-in original/report-delivery browser identification, explicit source
origin availability, and source URL/line/column. URLs drop credentials, query and
fragment values. Extension exclusion policy stays unchanged. Native delayed
reports do not inherit a current member/session; observer reports receive normal
SDK session, lifecycle, release and breadcrumb enrichment. Delivery kind and
page-versus-delivery release attribution are explicit. Two delivery observations
can still produce two events in the same issue, not two different issues or two
proven affected users. Repeated observer reports are bounded/deduplicated.

Verification: 341 Beacon tests, native typecheck, package build, artifact/export
verification and API/changelog gates passed. A real Chromium deprecated persistent
quota call in an isolated synthetic document produced the exact warning with
session/lifecycle/breadcrumb/UA correlation and zero page errors. Chromium returned
no filename for the evaluated script; the converter correctly retained its line
and column while marking source unavailable. No production mutation occurred.

This repairs diagnostics, not the unidentified historical API caller. Keep the
production warning open until the consuming application deployment and review its
disposition with that uncertainty explicitly preserved.
