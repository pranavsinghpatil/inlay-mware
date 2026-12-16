// Counts-only: share of re-read context by item type and tool-output size, and ceilings for capping tool outputs.
// Usage: node codex-reread.mjs <sessions-dir> [since YYYY-MM-DD]
import { readFileSync, readdirSync, statSync } from "node:fs"; import { join } from "node:path"; import { zstdDecompressSync } from "node:zlib";
const root = process.argv[2], since = process.argv[3] ?? "2000-01-01";
const files = []; const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(p); } }; walk(root);
const SAFE = /^[a-z_]{1,40}$/; const TOOL = new Set(["custom_tool_call_output", "function_call_output"]);
const byType = {}; const buckets = { "<=2KB": [0,0,0], "2-8KB": [0,0,0], "8-32KB": [0,0,0], ">32KB": [0,0,0] }; // [count, bytes, reReadBytes]
const bk = b => b <= 2048 ? "<=2KB" : b <= 8192 ? "2-8KB" : b <= 32768 ? "8-32KB" : ">32KB";
let total = 0; const capSave = { 2048: 0, 4096: 0, 8192: 0, 16384: 0 };
for (const f of files) { const m = /rollout-(\d{4}-\d{2}-\d{2})/.exec(f); if (!m || m[1] < since) continue;
  let text; try { const b = readFileSync(f); text = (f.endsWith(".zst") ? zstdDecompressSync(b) : b).toString("utf8"); } catch { continue; }
  let live = []; let lastSig = null;
  for (const line of text.split("\n")) { if (!line) continue; let r; try { r = JSON.parse(line); } catch { continue; } const p = r.payload ?? {};
    if (r.type === "compacted") { live = []; continue; }
    if (r.type === "response_item") { live.push({ t: SAFE.test(p.type) ? p.type : "unrecognized", b: Buffer.byteLength(JSON.stringify(p)) }); continue; }
    if (r.type === "event_msg" && p.type === "token_count" && p.info?.last_token_usage) { const u = p.info.last_token_usage; const sig = u.input_tokens + ":" + u.output_tokens; if (sig === lastSig) continue; lastSig = sig;
      for (const it of live) { (byType[it.t] ??= 0); byType[it.t] += it.b; total += it.b;
        if (TOOL.has(it.t)) { const k = bk(it.b); buckets[k][2] += it.b; for (const c of Object.keys(capSave)) if (it.b > +c) capSave[c] += it.b - +c; } } } }
  for (const it of live) if (TOOL.has(it.t)) { const k = bk(it.b); buckets[k][0]++; buckets[k][1] += it.b; } }
const pct = (a, b) => ((100 * a) / b).toFixed(1) + "%";
console.log(JSON.stringify({ reReadShareByType: Object.fromEntries(Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, pct(v, total)])),
  toolOutputsBySize: Object.fromEntries(Object.entries(buckets).map(([k, [n, b, rr]]) => [k, { outputsAtSessionEnd: n, reReadShareOfAllContext: pct(rr, total) }])),
  ceilingIfToolOutputsCappedAt: Object.fromEntries(Object.entries(capSave).map(([c, v]) => [c + " bytes", pct(v, total) + " of re-read context"])) }, null, 1));
