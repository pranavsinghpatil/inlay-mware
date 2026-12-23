// Counts-only usage summary of an Inlay history archive (INLAY_HISTORY_DIR).
// Usage: node scripts/history-coverage.mjs <historyDir> [sinceISO] [untilISO] [label]
// Reads outcomes/*.jsonl, which hold only measurements, and prints per-route totals.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, since = "1970-01-01T00:00:00Z", until = "9999-12-31T00:00:00Z", label = "local"] = process.argv.slice(2);
if (!dir) { console.error("usage: node scripts/history-coverage.mjs <historyDir> [sinceISO] [untilISO] [label]"); process.exit(2); }
const sinceMs = Date.parse(since), untilMs = Date.parse(until);
const routes = {};
// Assumed relative weights for the weightedShare estimate (modelled on API list pricing, not plan quota).
const W = { uncached: 1, cached: 0.1, output: 8 };

for (const name of readdirSync(join(dir, "outcomes")).filter((n) => n.endsWith(".jsonl"))) {
  for (const line of readFileSync(join(dir, "outcomes", name), "utf8").split("\n")) {
    if (!line.trim()) continue;
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    const row = rec.row; const at = Date.parse(rec.summary?.updatedAt ?? "");
    if (!row || !(at >= sinceMs && at < untilMs)) continue;
    const r = (routes[row.route ?? "unknown"] ??= { rows: 0, completed: 0, completedWithUsage: 0, terminal: 0, terminalWithUsage: 0, cancelled: 0, incomplete: 0,
      input: 0, cached: 0, output: 0, sessions: new Set(), first: at, last: at });
    r.rows++; r.sessions.add(rec.summary.sessionId);
    r.first = Math.min(r.first, at); r.last = Math.max(r.last, at);
    if (row.cancelled) r.cancelled++;
    if (row.terminalEventObserved) { r.terminal++; if (Number.isFinite(row.inputTokens)) r.terminalWithUsage++; }
    if (row.responseObservationIncomplete) r.incomplete++;
    if (row.completed) { r.completed++; if (Number.isFinite(row.inputTokens)) r.completedWithUsage++; }
    if (Number.isFinite(row.inputTokens)) { r.input += row.inputTokens; r.cached += row.cachedInputTokens ?? 0; r.output += row.outputTokens ?? 0; }
  }
}

const out = { label, since, until, routes: {} };
for (const [k, r] of Object.entries(routes)) {
  const uncached = r.input - r.cached;
  const weighted = uncached * W.uncached + r.cached * W.cached + r.output * W.output;
  out.routes[k] = {
    rows: r.rows, sessions: r.sessions.size, first: new Date(r.first).toISOString(), last: new Date(r.last).toISOString(),
    completed: r.completed, completedWithUsage: r.completedWithUsage,
    terminalEventObserved: r.terminal, terminalWithUsage: r.terminalWithUsage,
    usageCoverage: r.completed ? +(r.completedWithUsage / r.completed).toFixed(4) : null,
    cancelled: r.cancelled, observationIncomplete: r.incomplete,
    tokens: { input: r.input, cached: r.cached, uncached, output: r.output },
    cachedShareOfInput: r.input ? +(r.cached / r.input).toFixed(4) : null,
    weightedShare: weighted ? { uncached: +(uncached / weighted).toFixed(3), cached: +(r.cached * W.cached / weighted).toFixed(3), output: +(r.output * W.output / weighted).toFixed(3) } : null,
  };
}
console.log(JSON.stringify(out, null, 2));
