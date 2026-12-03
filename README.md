<h1 align="center">
  <img src="assets/inlay-mark.png" width="48" alt="Inlay mark" valign="middle" />
  <span>Inlay</span>
</h1>

<p align="center">
  <a href="https://github.com/pranavsinghpatil/inlay-mware/actions/workflows/ci.yml"><img src="https://github.com/pranavsinghpatil/inlay-mware/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/pranavsinghpatil/inlay-mware/releases/latest"><img src="https://img.shields.io/github/v/release/pranavsinghpatil/inlay-mware?display_name=tag&sort=semver" alt="Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License" /></a>
</p>

**See exactly what your coding agent sends and receives.** Inlay is a local, zero-dependency HTTP middleware that sits between a coding agent such as Codex and its model provider. It forwards every request and response byte-for-byte, and records timing, sizes, structure and token usage for each exchange.

```text
coding agent (Codex, Pi) → Inlay on 127.0.0.1 → model provider
                                 │
                                 └── GET /metrics: per-exchange timing, bytes, usage, lifecycle
```

## Why

Coding agents re-send large, growing contexts on every turn, and you cannot improve what you cannot measure. Inlay gives a trustworthy measurement layer first: it never rewrites traffic, never stores raw bodies, and reports a measurement as unavailable rather than guessing.

## Highlights

- **Transparent proxy.** Request and response bytes, including SSE streams, pass through unchanged.
- **Structural measurement.** Request aggregates, time to first byte, response bytes, terminal events and provider-reported token usage per exchange.
- **Lifecycle accounting.** Counters for admitted, active, forwarding and finalized handlers, so a stuck request is visible even when nothing was recorded.
- **Private by design.** Binds to loopback, keeps at most 100 records in memory, never persists request or response bodies.
- **Small and tested.** About 1,400 lines of TypeScript, no runtime dependencies, 54 tests, CI on Node 22, tagged releases.

## What /metrics looks like

Captured from a fresh server with no traffic yet:

```json
{
  "totalRequests": 0,
  "totalRequestBytes": 0,
  "recent": [],
  "retention": "in-memory only; raw request and response bodies are never stored",
  "exchangeLifecycle": {
    "admitted": 0, "active": 0, "forwarding": 0, "finalized": 0,
    "availability": "AVAILABLE", "incomplete": false, "unavailableReason": null
  }
}
```

## Supported interfaces

| Method and path | Scope |
| --- | --- |
| `GET /health` | Local server and upstream-configuration status |
| `GET /metrics` | Process-local measurement snapshot |
| `POST /v1/responses` | Codex HTTP Responses profile |
| `POST /v1/codex/responses` | Narrow Pi Codex Responses alias |
| `POST /v1/chat/completions` | Synthetic-tested compatibility route |

Codex routing was validated for the recorded HTTP Responses profile.
One Pi 0.86.0 experiment validated the explicitly loaded adapter and alias.
These results do not establish general Codex, Pi or multi-harness compatibility.
Model discovery and WebSocket transport are unsupported.

Requests are buffered within the configured body limit. Upstream response bytes,
including SSE, pass through without semantic rewriting.

## Installation and configuration

Requirements: Node `>=22.15.0`, pnpm `10.11.0`, and an authenticated supported
harness for provider forwarding. Source releases are distributed through GitHub;
Inlay is not published to npm.

To use the accepted release:

```powershell
git clone --branch v0.1.0 --depth 1 https://github.com/pranavsinghpatil/inlay-mware.git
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

The accepted v0.1.0 baseline provides bounded outcome records and optional
structural Responses observation, including approved request aggregates,
transport timing, terminal-event observation and provider-declared numeric usage.
Exact-item recurrence is separately opt-in and does not establish redundancy.

The unreleased patch candidate adds `exchangeLifecycle` to `GET /metrics`:
cumulative admitted handlers, currently active handlers, cumulative local fetch
invocations and normal callback finalizations. It can distinguish a pending
supported handler from an empty outcome store in the tested paths. It does not
attribute forwarding to individual active handlers.

See [measurement definitions](docs/measurements.md) for availability, units,
scope, retention and interpretation limits. Synthetic tests establish the stated
technical behavior; they do not establish usefulness or efficiency.

## Privacy and retention

Raw request and response bodies are not persisted. Structural decoding is
transient and bounded. The existing metrics window retains up to 100 records
containing generated identifiers, timestamps, fixed route/category fields,
approved aggregate structure and numeric usage when observed.

The proposed lifecycle counters add fixed aggregate state without per-request
lifecycle records. Metrics remain local and must not be exposed publicly.
Explicit Pi research adapters may write bounded local metadata spools; they are
not loaded automatically.

## Limitations

Inlay measures; it does not yet optimize. Research on the recorded Codex trajectories found structural growth and exact repeated items, but did not show that any of it can be safely removed, so no compaction or reduction feature ships. Compatibility is validated for the recorded Codex HTTP Responses profile and one Pi 0.86.0 adapter, not for every harness. Model discovery and WebSocket transport are unsupported.

The latest release is [v0.1.0](https://github.com/pranavsinghpatil/inlay-mware/releases/tag/v0.1.0); the lifecycle counters on `main` are the next patch. See [measurement definitions](docs/measurements.md) and the [changelog](CHANGELOG.md) for exact scope.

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
