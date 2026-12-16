// Counts-only profile of Codex session logs: per-call token usage, cache share, cache-miss causes and item types.
// Reads ~/.codex/sessions in memory; prints only numbers and closed type names. Usage: node codex-sessions.mjs <sessions-dir> [since YYYY-MM-DD]
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
const root = process.argv[2]; const since = process.argv[3] ?? "2000-01-01";
const files = []; const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } }; walk(root);
const q = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + "%" : "n/a");
const SAFE = /^[a-z_]{1,40}$/; // closed type names only
const itemTypes = {}; const calls = []; let filesUsed = 0, compactions = 0, badLines = 0;
for (const f of files) {
  const m = /rollout-(\d{4}-\d{2}-\d{2})/.exec(f); if (!m || m[1] < since) continue;
  let text; try { const b = readFileSync(f); text = (f.endsWith(".zst") ? zstdDecompressSync(b) : b).toString("utf8"); } catch { continue; }
  filesUsed++; let prevTs = null, idx = 0, afterCompact = false, lastInput = null;
  for (const line of text.split("\n")) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch { badLines++; continue; }
    const t = r.type, p = r.payload ?? {};
    if (t === "compacted" || (t === "event_msg" && p.type === "context_compacted")) { compactions++; afterCompact = true; continue; }
    if (t === "response_item") { const ty = SAFE.test(p.type) ? p.type : "unrecognized"; (itemTypes[ty] ??= { count: 0, bytes: 0 }); itemTypes[ty].count++; itemTypes[ty].bytes += Buffer.byteLength(JSON.stringify(p)); continue; }
    if (t === "event_msg" && p.type === "token_count" && p.info?.last_token_usage) {
      const u = p.info.last_token_usage; const ts = Date.parse(r.timestamp);
      const input = u.input_tokens ?? 0, cached = u.cached_input_tokens ?? 0;
      if (lastInput !== null && input === lastInput.input && cached === lastInput.cached && u.output_tokens === lastInput.output) continue; // repeated report
      lastInput = { input, cached, output: u.output_tokens };
      calls.push({ input, cached, output: u.output_tokens ?? 0, reasoning: u.reasoning_output_tokens ?? 0, gapS: prevTs ? (ts - prevTs) / 1000 : null, idx: idx++, afterCompact, window: p.info.model_context_window ?? null });
      prevTs = ts; afterCompact = false;
    }
  }
}
const S = (k, set = calls) => set.reduce((a, c) => a + c[k], 0);
const inp = S("input"), cached = S("cached"), out = S("output"), reas = S("reasoning");
const big = calls.filter(c => c.input > 5000); const miss = big.filter(c => c.cached / c.input < 0.5);
const cls = { firstCallOfSession: 0, afterCompaction: 0, gapOver5min: 0, gap1to5min: 0, other: 0 }; const clsTok = { ...cls };
for (const c of miss) { const k = c.idx === 0 ? "firstCallOfSession" : c.afterCompact ? "afterCompaction" : c.gapS > 300 ? "gapOver5min" : c.gapS > 60 ? "gap1to5min" : "other"; cls[k]++; clsTok[k] += c.input - c.cached; }
const unc = inp - cached; const W = { uncached: 1, cached: 0.1, output: 8 }; const cost = unc + cached * 0.1 + out * 8;
const gaps = calls.filter(c => c.gapS != null).map(c => c.gapS);
const report = {
  filesUsed, since, calls: calls.length, compactions, badLines,
  tokens: { input: inp, cached, uncached: unc, output: out, reasoningOutput: reas, cachedShare: pct(cached, inp), reasoningShareOfOutput: pct(reas, out) },
  costShareAssumingWeights: { W, uncachedInput: pct(unc, cost), cachedInput: pct(cached * 0.1, cost), output: pct(out * 8, cost) },
  perCall: { input: { p50: q(calls.map(c => c.input), .5), p90: q(calls.map(c => c.input), .9), max: q(calls.map(c => c.input), 1) }, uncached: { p50: q(calls.map(c => c.input - c.cached), .5), p90: q(calls.map(c => c.input - c.cached), .9) }, output: { p50: q(calls.map(c => c.output), .5), p90: q(calls.map(c => c.output), .9) }, gapSeconds: { p50: q(gaps, .5), p90: q(gaps, .9) } },
  cacheMisses: { count: miss.length, ofLargeCalls: big.length, uncachedTokens: S("input", miss) - S("cached", miss), shareOfAllUncached: pct(S("input", miss) - S("cached", miss), unc), byCause: cls, uncachedByCause: Object.fromEntries(Object.entries(clsTok).map(([k, v]) => [k, pct(v, unc)])) },
  itemTypesByLoggedBytes: Object.fromEntries(Object.entries(itemTypes).sort((a, b) => b[1].bytes - a[1].bytes)),
};
console.log(JSON.stringify(report, null, 1));
