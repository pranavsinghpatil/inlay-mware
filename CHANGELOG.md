# Changelog

## v0.3.0 — Observation surface and second agent

### Added

- Local loopback dashboard at `/` and `/dashboard`: runtime state, reported usage
  with coverage, observation integrity, structure and recurrence, recent
  outcomes and saved sessions. Dark compact layout with route, availability,
  flag, state, project and date filters, plus aggregate JSON/CSV exports.
- Permanent content-free history archive (default `~/.inlay/history`, or
  `INLAY_HISTORY_DIR`). Session summaries and approved outcome rows survive
  restarts and are never evicted automatically. Legacy history is imported
  without modifying the original. Optional `INLAY_PROJECT` session label.
- Opt-in structured Codex trajectory observer (`pnpm observe:codex`) with a
  separate loopback viewer: turns, tool requests/results, command exit codes,
  file-change reports, timings and explicit observation gaps. Prompts, code,
  output bodies and original identifiers are not retained.
- Claude Code routing: `POST /v1/messages` and `POST /v1/messages/count_tokens`
  forward to `INLAY_ANTHROPIC_UPSTREAM_BASE_URL` (default
  `https://api.anthropic.com`) with the query string, body and `anthropic-*`
  headers unchanged. One Inlay process serves Codex and Claude Code.
- Messages stream observation: `message_stop` terminal event and numeric usage.
  `inputTokens` is normalized to the total prompt (input + cache writes + cache
  reads), matching the Responses meaning; `cacheCreationInputTokens` is
  reported in `/metrics`.
- `GET /v1/models` pass-through for client model discovery (Codex desktop).
- Process-local lifecycle counters in `GET /metrics` (admitted, active,
  forwarding, finalized). Prepared as v0.1.1; first published here.

### Fixed

- SSE observations are now independent of chunk boundaries for identical
  supported streams. Prepared as v0.1.1; first published here.
- Trajectory aggregate totals and dashboard cards now include cancelled and
  unknown runtime-action outcomes, so the outcome buckets sum to the action count.

### Changed

- Dashboard history is on by default and written to disk. Set
  `INLAY_HISTORY_DIR` to choose the directory. `INLAY_HISTORY_MAX_SESSIONS` no
  longer limits retention.

### Verification

- 144 tests and typecheck on Node 22.15.0 for the checkout and the extracted
  source archive in CI; provider-free CLI startup check.
- Live checks: Codex desktop routing through `/v1/responses`; Claude Code 2.1.337
  through `/v1/messages` with its existing login.

### Limits

No optimization mechanism is shipped. Token, cost and latency reductions, task
correctness and measured developer benefit are not established. Claude Code
session trajectories are not yet read. HTTP exchanges are not linked to
trajectory turns. WebSocket transport remains unsupported.

## Withdrawn designation: v0.2.0

The v0.2.0 designation was withdrawn because this update was not accepted as a
minor-version product milestone. The original tag and artifacts remain unchanged
for provenance. The latest accepted release remains v0.1.0.

## v0.1.0 — Evidence Baseline

### Added

- Transparent, loopback-only middleware foundation for supported HTTP provider
  exchanges.
- Validated Codex HTTP `POST /v1/responses` routing with SSE pass-through.
- Narrow Pi 0.86.0 `POST /v1/codex/responses` compatibility alias for the
  existing `openai-codex` OAuth experiment profile.
- Bounded structural and content-free observation, including zstd structural
  decoding that does not alter forwarded bytes.
- Sanitized C2 capability records and research decision records.

### Research findings

- Context growth and exact canonical recurrence were observed in a narrow
  Codex trajectory, without establishing semantic redundancy or removability.
- ObservationPack, Evidence-Preserving Reducer, and Online Context Compaction
  are not evidence-eligible for the observed trajectory.
- Action Fusion v1 did not preserve capability for its frozen pilot
  configuration and is not a release capability.
- The content-free cross-boundary timeline has no valid completed trajectory.

### Limitations

- No token, cost, latency, tool-call, or efficiency reduction is claimed.
- WebSocket and `GET /v1/models` are unsupported.
- The validated evidence is profile- and task-specific; Inlay does not claim
  general multi-harness support.
- `private: true` is retained: this is a GitHub research release, not an npm
  package publication.
