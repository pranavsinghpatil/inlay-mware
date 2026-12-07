# Claude Code routing (development)

Inlay can sit between Claude Code and the Anthropic Messages API. Claude Code
keeps its own authentication; Inlay forwards the request and never stores
credentials.

```text
Claude Code ──ANTHROPIC_BASE_URL──▶ Inlay (127.0.0.1) ──▶ api.anthropic.com
```

## Routes

| Method and path | Behavior |
| --- | --- |
| `POST /v1/messages` | Forwarded to `<anthropic upstream>/v1/messages`, query string kept (Claude Code sends `?beta=true`) |
| `POST /v1/messages/count_tokens` | Forwarded the same way; not stream-observed |

Request bodies and all non-hop-by-hop headers are forwarded unchanged,
including `authorization`, `x-api-key`, `anthropic-version` and every
`anthropic-beta` value. Upstream status, error bodies and SSE events (including
`ping`) pass through unchanged.

There is one exception. Inlay asks the upstream for `accept-encoding: identity`.
Node's `fetch` decodes compressed bodies, so forwarding a compressed
`content-encoding` would corrupt the response. If an upstream compresses anyway,
Inlay drops the stale `content-encoding` and `content-length` headers from the
decoded response.

The Anthropic upstream is configured separately from the Codex upstream, so one
Inlay process can serve both agents:

| Variable | Default |
| --- | --- |
| `INLAY_ANTHROPIC_UPSTREAM_BASE_URL` | `https://api.anthropic.com` |

## Configure Claude Code

Point a single Claude Code process at Inlay. Don't change the global settings
until the route is verified.

```powershell
$env:ANTHROPIC_BASE_URL = 'http://127.0.0.1:8787'
claude
```

## What is measured

With `INLAY_OBSERVATION=structural`, Messages streams get the same
content-free outcome record as Codex responses: route, status, bytes, timing,
terminal event (`message_stop`) and numeric provider usage.

Anthropic reports `input_tokens` excluding prompt-cache reads and writes.
Inlay normalizes usage so both protocols share one meaning:

| Inlay field | Messages source |
| --- | --- |
| `inputTokens` | `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` |
| `cachedInputTokens` | `cache_read_input_tokens` |
| `cacheCreationInputTokens` | `cache_creation_input_tokens` (`/metrics` only) |
| `outputTokens` | final `output_tokens` from `message_delta` |
| `totalTokens` | `inputTokens + outputTokens` |

Request structure, exact-item recurrence and the trajectory observer remain
Codex Responses features. Claude Code session trajectories are not yet read.

## Limits

- Live compatibility is recorded per verified Claude Code version, not assumed.
- Inlay does not authenticate local callers; it listens on loopback only.
- Requests are buffered within `INLAY_MAX_BODY_BYTES`.
