# I built a token proxy for coding agents. Here's why trimming context doesn't save quota.

*Pranav Singh Patil, December 2026. An independent, self-directed
investigation. Measurements come from my own Windows PC and Mac, 16–22 Dec
2026. Each claim is labelled **measured**, **calculated** (assumption named),
**read** (source code or publication) or **hypothesis**. Prepared with AI
assistance; the measurements, decisions and conclusions are mine.*

---

## 1. The problem

I use Codex and Claude Code every day for real work, and I keep running into
their usage limits: a 5-hour window and a weekly allowance. On my own ChatGPT
usage page, a single Codex chat once used 88.7% of a 5-hour limit. When that
happens, the work stops. My starting belief was simple: agents waste tokens,
and if a layer between the agent and the model could see that waste, it could
remove it.

## 2. How it started, and what went wrong first

Inlay began on 21 Sep 2026, inspired by
[SoL-Pi](https://arxiv.org/pdf/2609.20519), which uses an automated research
loop to discover efficiency mechanisms for agents: Action Fusion, Online
Context Compaction, ObservationPack and an Evidence-Preserving Reducer. My plan
was to put mechanisms like these into a middleware layer that any coding agent
could use.

I built the proxy and tested each mechanism against gates before allowing it on
real traffic. **None passed.** ObservationPack, the Reducer and Online Context
Compaction were not evidence-eligible on the studied Codex trajectory, and
Action Fusion v1 failed its capability gate (see the README's
[Evidence limits](../README.md#evidence-limits)). So
[v0.1.0](https://github.com/pranavsinghpatil/inlay-mware/releases/tag/v0.1.0)
(3 Oct) shipped as an **"Evidence Baseline"**: measurement only, no optimisation.

Looking back, I had transplanted mechanisms from a paper without first
measuring my own problem. I didn't yet know the research cycle: baseline, one
change at a time, keep only what is proven. In December I stopped, re-asked
what Inlay was for, and started again from measurement.

## 3. What I built

**Inlay** is a small local proxy. Codex and Claude Code send their model
requests to `127.0.0.1:8787` instead of directly to OpenAI or Anthropic. Inlay
forwards each request unchanged and passes the response back unchanged. While
the traffic passes through, it records **only measurements**: sizes, the token
usage reported by the provider, cached tokens, timing, and whether the
response finished.

- v0.1.0 (3 Oct): measurement baseline for Codex. v0.3.0 (7 Dec): Claude Code
  support and a local dashboard. Runs on Windows and macOS
  ([one-line installer](macos.md)). No runtime dependencies.
- It listens only on the local machine. Its dashboard states its own limits: it
  cannot tell whether a task succeeded or whether anything was saved.

It never stores prompts, code, tool output or responses. My prompts contain my
code, coursework and personal files, and I would not trust a tool that kept
copies, so I wouldn't ask anyone else to. The trade-off is real: Inlay can show
*how much* was sent, never *what*.

## 4. What I measured

### Caching dominates (measured, 16–22 Dec 2026)

| Agent, machine | Requests | Input tokens | From cache | Requests with usage |
|---|---|---|---|---|
| Codex, Windows | 239 | 22.5 M | 93.9% | 237 / 237 finished |
| Codex, Mac | 61 | 2.0 M | 81.4% | 61 / 61 |
| Claude Code, Windows | 170 | 20.8 M | 93.3% | 165 / 166 |
| Claude Code, Mac | 64 | 18.5 M | 96.0% | 64 / 64 |
| **Codex, both** | 300 | 24.5 M | **92.9%** | 298 / 298 |
| **Claude Code, both** | 234 | 39.3 M | **94.6%** | 229 / 230 |

```mermaid
xychart-beta
    title "Share of input tokens served from cache"
    x-axis ["Codex Win", "Codex Mac", "Claude Win", "Claude Mac", "Codex all", "Claude all"]
    y-axis "% of input" 0 --> 100
    bar [93.9, 81.4, 93.3, 96.0, 92.9, 94.6]
```

Nine sessions in total, so this is a small sample. Hypothesis, not tested: the Mac's lower Codex share
reflects shorter conversations (about 34k input tokens per request vs 94k on
Windows), so each new piece is a larger fraction. Anyone running Inlay with a
history directory can reproduce this table for their own traffic with
[`scripts/history-coverage.mjs`](../scripts/history-coverage.mjs).

**Why it is this high.** In a decoder model, a token's key and value vectors
depend only on the tokens before it. Providers therefore keep the computed
state for the start of a prompt for a few minutes, and reuse it when the next
prompt begins with exactly the same tokens. An agent conversation only grows at
the end, so each request is the previous request plus a small new piece:

```mermaid
flowchart LR
    A["Request 1<br/>system + tools + task"] --> B["Request 2<br/>= Request 1 + reply + tool result"]
    B --> C["Request 3<br/>= Request 2 + reply + tool result"]
    C --> D["…each step re-sends everything;<br/>only the new tail is uncached"]
```

One real row: a single Claude Code step sent 483 KB, which was **149,281** input
tokens. Of those, **149,185** came from cache, and it produced **88** output tokens. Averages are
lower than that row's 99.9% because first requests, pauses longer than the
cache lifetime, large new inputs and compaction all miss the cache.

### Measuring found a bug in my own tool

Large Codex responses arrive as streamed events bigger than Inlay's 64 KB
per-event limit, and Inlay was dropping the final event that carries usage.
These were the most expensive requests, so they were exactly the ones going unmeasured. The fix
([#26](https://github.com/pranavsinghpatil/inlay-mware/pull/26), 15 Dec) keeps
a bounded start and end of oversized events and recovers the usage without
keeping content. Afterwards, usage was captured on 527 of 528 finished
requests across both machines and both agents.

## 5. What I got wrong, and corrected

My first profile (11 Dec) read Codex's local session logs. It estimated that
tool outputs made up 48% of re-read context, and that capping them could remove
up to 25–41%. Then I read the Codex source (`openai/codex` at `d38f09a`).
Every Codex model already cuts each tool output to about 10,000 tokens (plus
20%) before sending, and users can lower that with `tool_output_token_limit`.
The logs store the *uncut* outputs.

```mermaid
xychart-beta
    title "Upper bound on re-read context removed by a tool-output cap (calculated, bytes)"
    x-axis ["2 KB cap", "4 KB cap", "8 KB cap", "16 KB cap"]
    y-axis "% of re-read context" 0 --> 45
    bar [41.2, 37.6, 32.2, 25.4]
    bar [30.9, 26.5, 20.2, 12.2]
```
*First bar: first estimate. Second bar: corrected for Codex's own cap. Both
are upper bounds in bytes, not measured savings.*

My first number was wrong because I measured what was *stored*, not what was
*sent*. Had I built a trimmer on that number, I would have spent weeks
"saving" tokens Codex was already cutting. The lesson I take to any project:
before trusting a number, check where it is measured against what actually
reaches the system I care about.

## 6. What the field already shows

- **Kontext token-saving benchmark**
  ([report](https://kontext.security/blog/token-saving-tools-benchmark),
  21 Nov 2026, public code): it tested RTK, Caveman, Headroom, Parsec and SWE-Pruner
  on stock Claude Code and Codex, with 5 runs each, a no-tool baseline, a no-op
  control and cache-correct pricing. "Five of the 20 are reliable, and all five are
  increases."
- **"Context Has a Price"** ([arXiv 2611.22238](https://arxiv.org/abs/2611.22238),
  17 Nov 2026, 20,000+ runs): pruning old observations saved 19–36% at full
  price, and *raised* cost 38–116% when cached tokens cost a tenth.
- **Paritok gateway study** ([arXiv 2609.22114](https://arxiv.org/abs/2609.22114),
  Aug 2026): on real Claude Code and Codex sessions, trimming tool definitions
  was the only reliable lever; content compression gave about 2% per turn.

```mermaid
timeline
    title Independent paths to the same conclusion
    Aug 2026 : Paritok gateway study (field already active)
    21 Sep 2026 : Inlay first commit
    25 Sep 2026 : Inlay records cached tokens
    3 Oct 2026 : Inlay v0.1.0 (measurement only)
    17 Nov 2026 : "Context Has a Price"
    21 Nov 2026 : Kontext benchmark
    11–23 Dec 2026 : Inlay profile, Codex check, conclusion
```

My measurements point the same way: when ~93–95% of input is already cached,
removing history mostly removes cheap tokens, and editing anything early in the
prompt breaks the cache for everything after it. I built my measuring tool
independently, before the two November studies appeared, and my own data
reached conclusions consistent with theirs. This is **independent agreement,
not priority**: the area was already active, and I published no claim earlier.

## 7. What I ruled out

```mermaid
flowchart TD
    Q["Goal: fewer tokens per task<br/>(hit usage limits later)"] --> T["Trim tool outputs?"]
    Q --> B["Build a neutral benchmark?"]
    Q --> M["Analytics of spent tokens?"]
    T -->|"Codex already caps; compressors exist;<br/>independent tests: no reliable saving"| X1["Ruled out"]
    B -->|"Kontext built it, rigorously"| X2["Ruled out"]
    M -->|"Spend is irreversible; ChatGPT<br/>already shows per-chat usage"| X3["Ruled out"]
    Q --> O["How is plan quota charged<br/>per token type?"]
    O --> H["Open question"]
```

Each was ruled out **before** building, by checking source code and prior work.

## 8. The open question

Every study above prices tokens in **API dollars**. Subscription users run into
**plan quota**, and providers do not publish how quota is charged per token
type (new, cached, output) or per model and effort. If cached tokens barely
count, context compression is nearly irrelevant for quota. If they count fully,
the API-price studies do not transfer.

Both providers report quota on responses: Codex through `x-codex-*` rate-limit
headers (read in source), Claude subscriptions through
`anthropic-ratelimit-unified-*` headers. Others are already on this: the
[context-guru](https://github.com/rossoctl/context-guru/issues/984) project
logs the Claude headers next to token counts and found they move only in
whole-percent steps for the whole account, so attributing quota to a single
request is impossible. A fit over many requests might still work, but no weights
have been published yet.

## 9. What I learned about doing research

```mermaid
flowchart LR
    O[Observe] --> H[Hypothesis] --> C["Check source<br/>& prior work"] --> D[Decide] --> R[Record]
    R --> O
```

I started without a mentor and without the vocabulary. The biggest change was
learning to put the cheap check before the expensive build: reading the
agent's source and searching for existing studies ruled out two directions in a
single day. I also learned to label every claim (measured, calculated, read,
or hypothesis) so I always know what I actually know. Next time, before
writing any code, I would first write down the one problem I am solving and
search for who has already measured it.

## 10. Status

Inlay is **complete and maintained as-is**: a working, content-free
measurement proxy for Codex and Claude Code on Windows and macOS. Context
optimisation is deliberately **not** being built. Known small issues: the
dashboard's setup text still says coding-agent compatibility is unsupported,
and its "Agent trajectories" link leads nowhere unless the separate trajectory
viewer is running.
