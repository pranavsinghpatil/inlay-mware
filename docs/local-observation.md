# Local observation surface

Status: unreleased M2 development work. This surface does not change the accepted
release designation or the existing `/metrics` contract.

## Open the dashboard

Start the source checkout containing M2, then open `http://127.0.0.1:8787/` or
`http://127.0.0.1:8787/dashboard`. The same loopback service serves the page and
its assets; no separate frontend build, account or internet connection is needed.
Existing harness routing and authentication stay unchanged. The dashboard uses a
dark theme with section navigation and a responsive activity layout. The compact overview prioritizes runtime
counts; usage totals show field coverage alongside values.
Integrity, recurrence, response flags and saved session details expand on demand.
Scope and setup guidance explains routing, retention and measurement limits.
Saved session disclosures retain their open state and focus across checkpoints.

Only traffic explicitly routed through Inlay is observed. Keeping the service
running does not discover other open coding agents. Multiple clients using the
same instance contribute to combined totals without client attribution. General
multi-client compatibility and WebSocket transport are not established.

The page polls `GET /dashboard/data` every two seconds after the preceding poll
settles. Failed polls retain the last successful view with an explicit stale
notice. Data and assets use no-store responses and a self-only content policy.
Dashboard routes reject foreign browser origins and non-loopback Host headers.
Existing health, metrics and provider routes retain their behavior.

## Existing measurements presented

- Server-instance lifecycle: admitted, active, actual local forwarding invocations
  and normally finalized handlers, with existing availability and incomplete state.
- Sums and per-field coverage for encountered reported input, output, total and
  cached-input usage. Zero is retained; an absent field is missing, not zero.
- Recorded request/observed response bytes, transport flags and their availability.
- Canonical structural bytes, input counts/composition, fixed unavailable reasons,
  and exact recurrence counts/bytes and limit flags where enabled.
- The latest 20 saved approved outcome summaries across server sessions,
  without request identifiers, per-request timestamps or arbitrary strings.

Session rollups consume existing `MetricsStore.record` outcomes before window
retention removes old rows. They are derived aggregates, not additional upstream
instrumentation. They cover records received after this server instance was
created. A session is one `createInlayServer` lifetime, not a harness session,
project, task or conversation. Production starts with a fresh outcome store.
If applications deliberately share a store, rollups describe its writes while
attached; lifecycle remains per server and cannot attribute shared records.

Coverage denominators count recorded outcomes, including paths without structural
observation. They do not count all ingress or logical requests. Body-read failures
retain the existing zero-byte placeholder. Unsupported routes and unconfigured
upstream responses do not create outcome records. Lifecycle can therefore show
activity absent from outcome totals.

Enable existing observation modes only when needed:

```powershell
$env:INLAY_OBSERVATION = 'structural'
# Optional, using the existing bounded recurrence observer:
$env:INLAY_RECURRENCE_PROBE = 'exact-item'
pnpm start
```

Structural observation still applies only to supported Responses routes. Timing,
usage, terminal and incomplete values retain their [existing meanings](measurements.md).
Usage sums are encountered provider-reported values over the recorded population,
not verified final accounting, bills or task totals. The UI does not rank runs or
recommend optimizations. Structural bytes are not tokens, and recurrence is not
semantic redundancy or removability. Incomplete=false is not exhaustive coverage.

## Permanent local dashboard history

The standard server saves dashboard measurements to `~/.inlay/history` by default.
Choose a stable private directory to keep the archive across upgrades:

```powershell
$env:INLAY_HISTORY_DIR = '.inlay/history'
# Optional explicit label applied only to new server sessions:
$env:INLAY_PROJECT = 'Inlay'
pnpm start
```

No archive session or outcome is automatically evicted. The legacy
`INLAY_HISTORY_MAX_SESSIONS` setting is still accepted for compatibility but does
not trim the permanent archive. Relative directories resolve from the launching
process; use an absolute path when launching from different folders. `.inlay/`
is ignored by this repository. The local path never appears in dashboard data.

The archive separates `sessions/` summary files from `outcomes/` append-only
content-free journals. Sessions contain their local UUID, UTC start/update/known-end
timestamps, state, approved aggregates, lifecycle and recurrence summaries, and
an optional explicit project label. The label describes this server instance;
it does not attribute outcomes to a client, coding agent, task or conversation.
Older sessions remain Unassigned. Current counters start fresh on each server
restart; previous counters remain available in Saved sessions.

Outcome rows preserve only the dashboard's closed allowlist: fixed route,
nonnegative numeric duration/byte/token/structure/recurrence measurements,
boolean transport flags, fixed unavailable reasons, and null missing values.
Their journal also records the corresponding approved session checkpoint for
crash recovery. Request IDs, per-request timestamps, recurrence fingerprints,
raw prompts/source/tool output, requests/responses, headers, credentials, SSE,
raw logs and timeline events are excluded. Browser storage keeps only default
project/date filters; measurements stay in the local server archive.

Each completed measurement journal entry is flushed to disk before updating the
summary with an atomic file replacement. Lifecycle summaries also checkpoint every
five seconds and on normal close. Abrupt termination can leave an incomplete
final journal line, or lifecycle activity since its last checkpoint; these are
not presented as verified complete observations. Restart recovers the latest
valid journal checkpoint. A previously running session becomes `end_unknown`
without an invented end timestamp. A process-owned archive lock blocks concurrent
writers; a verifiably dead process lock is recovered automatically.

Approved legacy `inlay-history.json` aggregate summaries are imported without
changing the original file. Explicit content-free recovery snapshots may preserve
previously visible rows. Rows discarded before persistence was enabled cannot be
reconstructed; saved-row coverage is shown separately from the full-session
aggregate outcome count. Identical measurements remain distinct outcomes.

Reads and pages use bounded memory while disk history grows with use. Keep the
private directory backed up and monitor available disk space. POSIX files use mode
0600; Windows inherits directory access controls. Storage is local plaintext.
Malformed files are rejected, and fixed locked/invalid-history/I/O reasons are
shown without paths or exception text. Storage failure leaves forwarding active
and makes history explicitly unavailable; it does not claim unsaved measurements
are durable. The direct library API can leave persistence off by omitting
`historyDirectory`; the normal `loadConfig` server path supplies the permanent default.

## Data endpoint and limits

`GET /dashboard/data` is a separate version-1 presentation endpoint containing
`modes`, `current`, `recent`, `history`, `refreshMs` and `checkpointMs`. Current
and history summaries use a closed schema. Numeric coverage has `sum`, `available`
and `missing`; transport flags have `yes`, `no` and `unavailable`. A null sum with
available observations can also indicate an unrepresentable aggregate, not zero.
History reports `off`, `ready` or `unavailable` with a fixed reason. Stored running
summaries are last checkpoints and can lag the live view; historical rows are
shown newest first by default in pages of at most 100; `retentionSessions: null`
means no automatic eviction. `nextCursor` navigates all saved sessions.

`GET /dashboard/history` accepts `cursor`, `order` (`newest` or `oldest`),
`state`, UTC `from`/`to` dates, and `project`. Filters apply across the full disk
archive. The response includes sessions and `nextCursor`.
`GET /dashboard/outcomes?session=<local-session-UUID>&offset=0` returns chronological
pages of at most 50 approved rows, `nextOffset`, `savedRows`, `missingEarlierRows`,
and `incompleteTail`. These local endpoints have the same loopback/browser access
checks as the dashboard. The dashboard lets users choose default project and date
filters and inspect a saved session's outcome pages.

No task success, provider receipt, logical retry, whole-run capture, cross-session
item identity, cost savings or measured developer benefit follows from this UI.
The purpose is to inspect existing evidence during daily use. Technical tests
validate mapping, refresh, privacy, retention and compatibility; real-world value
remains to be learned through use.


## Filters and aggregate exports

Recent filters select route, reported input-usage availability and existing
transport flags within the visible outcome page: the latest 20 saved rows or
a selected session page of at most 50 rows. Flags can overlap; completed
means the existing completed flag is true, not task success. Missing input usage
is distinct from a reported zero. Filtering does not recalculate session totals.
Saved-session filters select state, an explicit project label, and inclusive
start dates in UTC, with newest or oldest ordering, across the full archive.
Project and date defaults persist in this browser; Unassigned selects older or
unlabeled sessions. First/next session pages and previous/next outcome pages
keep the visible record window bounded. No-match and no-data states
are distinct. Reversed date ranges are identified explicitly.

Export JSON or CSV downloads unfiltered current aggregates and the selected
saved-session aggregates through a fixed allowlist. The saved checkpoint for the
current session is omitted to avoid duplicating it. Both formats include usage
coverage, lifecycle, transport, structural and recurrence aggregates, history
availability, selection metadata and export time. CSV uses blank cells for null
or unavailable values; coverage columns preserve their meaning. Offline exports
are marked stale. A saved running session is only its last checkpoint.

Recent rows, request/session identifiers, prompts, source, tool output, raw
requests/responses, headers, credentials, configuration URLs and local paths are
excluded. The exported file is a deliberate user-selected local copy of approved
aggregates; it is not a transcript, task total, billing record or cloud upload.
The export scripts and existing project logo are served by the guarded dashboard
routes, without dependencies or a new provider observation boundary.

## Continuous local operation

Inlay observes compatible HTTP traffic explicitly routed through its configured
upstream. Keeping it running, including through a local Windows sign-in task,
does not observe this chat, discover other applications, establish per-agent
identity or cover WebSocket traffic. The unreleased `GET /v1/models` route
forwards discovery without observation or retention; it does not populate
exchange counts. See [Codex desktop setup](codex-desktop.md). Choose a stable archive directory
before starting it, then verify admitted and recorded outcome counts during a
normal client session before claiming real-data collection. A healthy dashboard
alone does not verify client routing or provider receipt.

A local startup task is operator configuration, not a released universal-agent
integration. Use a pinned, verified source checkout, a dedicated history directory
and the existing credential-owning client. Automatic startup cannot guarantee
availability while the machine is off or asleep. Preserve the stale-lock recovery
rule above rather than silently deleting a lock on restart.
