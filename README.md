<h1 align="center">
  <img src="assets/inlay-mark.png" width="48" alt="Inlay mark" valign="middle" />
  <span>Inlay</span>
</h1>

<p align="center">
  <a href="https://github.com/pranavsinghpatil/inlay-mware/actions/workflows/ci.yml"><img src="https://github.com/pranavsinghpatil/inlay-mware/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/pranavsinghpatil/inlay-mware/releases/latest"><img src="https://img.shields.io/github/v/release/pranavsinghpatil/inlay-mware?display_name=tag&sort=semver" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License" /></a>
</p>

**Inlay is a small local proxy that measures what coding agents send to their
models, without storing any of it.** Point Codex or Claude Code at Inlay, use
them normally, and Inlay records sizes, token usage, cached tokens and timing
for every model request. It never stores prompts, code, tool output or responses.

```text
Codex / Claude Code → Inlay (127.0.0.1:8787, measures only) → OpenAI / Anthropic
```

## What it found

Measured on two machines (16–22 Dec 2026, 534 requests), **92.9% of Codex
input tokens and 94.6% of Claude Code input tokens were served from the
provider's prompt cache.** Each agent step re-sends the whole conversation,
but almost all of it is already discounted. Trimming history mostly removes
cheap tokens, and changing early context breaks the cache. Independent
studies published in November 2026 reached consistent results.

**Read the write-up:** [docs/findings-2026-12.md](docs/findings-2026-12.md).
It covers what was measured, a corrected estimate, what was ruled out and why,
and the open question about subscription quota.

## Status

**Complete and maintained as-is.** Inlay is a working measurement tool for
Codex and Claude Code on Windows and macOS. Context optimization is
deliberately not being built, and no token, cost or latency reduction is
claimed. Latest release: [v0.3.0](https://github.com/pranavsinghpatil/inlay-mware/releases/tag/v0.3.0).

## Quick start

- **macOS** (no clone needed): `curl -fsSL https://raw.githubusercontent.com/pranavsinghpatil/inlay-mware/main/scripts/install-macos.sh | sh`
  ([details](docs/macos.md))
- **Windows / from source**: see [Installation and configuration](#installation-and-configuration).
- **Claude Code**: set `ANTHROPIC_BASE_URL=http://127.0.0.1:8787` ([details](docs/claude-code.md)).
- **Codex**: point its base URL at `http://127.0.0.1:8787/v1` ([details](docs/codex-desktop.md)).
- Then open the local dashboard at `http://127.0.0.1:8787/`. To summarise
  your own history: `node scripts/history-coverage.mjs ~/.inlay/history`.

## Release history

v0.3.0 added a local observation dashboard with permanent content-free
history, a structured Codex trajectory observer, and Claude Code as a second
routed agent. It also includes the lifecycle counters and SSE consistency
correction prepared as v0.1.1, which was never published separately. v0.1.0
(Oct 2026) was the measurement baseline. The v0.2.0 designation was withdrawn
and its release removed.

## Supported interfaces

| Method and path | Scope |
| --- | --- |
| `GET /health` | Local server and upstream-configuration status |
| `GET /metrics` | Process-local measurement snapshot |
| `GET /`, `GET /dashboard` | Local observation page |
| `GET /dashboard/data` | Approved presentation snapshot |
| `GET /trajectories` | Local redirect to the optional Codex trajectory observer |
| `GET /v1/models` | Unobserved model-catalog pass-through |
| `POST /v1/responses` | Codex HTTP Responses profile |
| `POST /v1/codex/responses` | Narrow Pi Codex Responses alias |
| `POST /v1/chat/completions` | Synthetic-tested compatibility route |
| `POST /v1/messages`, `POST /v1/messages/count_tokens` | Claude Code Anthropic Messages profile |

Codex routing was validated for the recorded HTTP Responses profile.
One Pi 0.86.0 experiment validated the explicitly loaded adapter and alias.
Claude Code 2.1.337 was live-checked through the Messages route with its
existing login. These results do not establish general Codex, Pi, Claude Code or
multi-harness compatibility. Model-catalog forwarding has no catalog retention or
exchange accounting. WebSocket transport remains unsupported.
See [Codex desktop HTTP setup](docs/codex-desktop.md); real desktop compatibility
requires verification after configuration and restart. Claude Code routing
through `ANTHROPIC_BASE_URL` is described in [Claude Code routing](docs/claude-code.md). macOS installation without cloning is described in [macOS installation](docs/macos.md).

Requests are buffered within the configured body limit. Upstream response bytes,
including SSE, pass through without semantic rewriting.

## Installation and configuration

Requirements: Node `>=22.15.0`, pnpm `10.11.0`, and an authenticated supported
harness for provider forwarding. Source releases are distributed through GitHub;
Inlay is not published to npm.

To use the latest release:

```powershell
git clone --branch v0.3.0 --depth 1 https://github.com/pranavsinghpatil/inlay-mware.git
cd inlay-mware
pnpm install --frozen-lockfile
$env:INLAY_UPSTREAM_BASE_URL = 'https://chatgpt.com/backend-api/codex'
$env:INLAY_HOST = '127.0.0.1'
$env:INLAY_PORT = '8787'
pnpm start
```

For the recorded Codex profile, configure the harness's existing
`openai_base_url` to `http://127.0.0.1:8787/v1`. Authentication remains owned by
the harness. Inlay does not obtain or persist provider credentials.

Without an upstream URL, health and metrics remain available and supported POST
routes return 503. Set environment variables in the launching process; Inlay
does not automatically load `.env` files. Configuration examples are provided
in [.env.example](.env.example).

## Measurements

Inlay provides bounded outcome records and optional
structural Responses observation, including approved request aggregates,
transport timing, terminal-event observation and provider-declared numeric usage.
Exact-item recurrence is separately opt-in and does not establish redundancy.

`GET /metrics` also reports `exchangeLifecycle`:
cumulative admitted handlers, currently active handlers, cumulative local fetch
invocations and normal callback finalizations. It can distinguish a pending
supported handler from an empty outcome store in the tested paths. It does not
attribute forwarding to individual active handlers.

See [measurement definitions](docs/measurements.md) for availability, units,
scope, retention and interpretation limits. Synthetic tests establish the stated
technical behavior; they do not establish usefulness or efficiency.

## Local observation surface

The development dashboard at `http://127.0.0.1:8787/` presents existing lifecycle,
reported usage/coverage, observation integrity, structure/recurrence and recent
approved outcomes. It polls locally every two seconds. Missing measurements stay
unavailable; no task interpretation or optimization recommendations are added.

Dashboard history is saved permanently to `~/.inlay/history` by default. Set
`INLAY_HISTORY_DIR` to keep a dedicated private directory across server upgrades.
Content-free outcome measurements and per-server session summaries survive
restarts; nothing is automatically evicted. The dashboard pages through saved
sessions and outcomes, with project and UTC date filters. `INLAY_PROJECT` is an
optional explicit label for this server's new sessions; it does not infer which
client or agent produced an outcome. The legacy `INLAY_HISTORY_MAX_SESSIONS`
setting does not limit or delete the permanent archive.

Existing approved aggregate history is imported while preserving its original
file. Older outcome rows that were already discarded cannot be recovered;
partial saved coverage is shown explicitly. Current counters describe the current
server process, while earlier counters remain in Saved sessions. Disk errors are
shown as unavailable history and do not interrupt forwarding.
See [daily-use setup and persistence boundaries](docs/local-observation.md).

## Privacy and retention

Raw request and response bodies are not persisted. Structural decoding is
transient and bounded. The existing metrics window retains up to 100 records
containing generated identifiers, timestamps, fixed route/category fields,
approved aggregate structure and numeric usage when observed.

Dashboard history is written to disk by default (`~/.inlay/history`); it holds
only validated content-free summaries and outcome rows. The lifecycle counters add fixed aggregate state without per-request
lifecycle records. Metrics remain local and must not be exposed publicly.
Explicit Pi research adapters may write bounded local metadata spools; they are
not loaded automatically.

## Evidence limits

Structural growth and exact canonical recurrence were observed in a narrow
Codex trajectory. Semantic redundancy, removability and transformation safety
were not established. ObservationPack, Evidence-Preserving Reducer and Online
Context Compaction were not evidence-eligible for that trajectory. Action
Fusion v1 failed its capability gate. The cross-boundary timeline measurement
gate did not pass. These findings apply to the studied configurations.

Unexpected observation-exception finalization remains unavailable. No
task-success, provider-receipt, logical-retry or complete-delivery inference is
supported by lifecycle counts.

Detailed protocols and research working records are maintained separately.
This repository contains runtime code, public contracts, tests and selected
evidence summaries.

## Development and releases

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
git diff --check
```

CI verifies the checkout and an extracted source archive on Node 22.15.0.
[Release requirements](docs/releases.md) describe version approval, source
verification and upgrade considerations. Passing technical checks does not
authorize publication or establish a product milestone.

## Structured agent trajectories

The opt-in local Codex record reader adds turn links, tool requests/results, command exit codes, file-change reports, timings and explicit gaps. Its separate loopback viewer runs alongside the exchange dashboard. See [setup, retention and measurement boundaries](docs/agent-trajectories.md). These runtime reports do not establish independently verified task success or semantic tool quality.
