import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, opendirSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isSessionSummary, type SessionSummary } from "./local-history.ts";
import { isApprovedRecent, type ApprovedRecent } from "./local-observation.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export interface ArchivedSession extends SessionSummary { project: string | null }
export interface ArchiveFilters { cursor?: string; state?: string; from?: string; to?: string; order?: string; project?: string }
export class LocalArchive {
  readonly ready: Promise<void>;
  readonly directory: string;
  #status: "ready" | "unavailable" = "unavailable";
  #reason: "locked" | "invalid_history" | "io_error" | null = null;
  #lockOwned = false;
  #closed = false;
  #latest: ApprovedRecent[] = [];
  constructor(directory: string) { this.directory = directory; this.#initialize(); this.ready = Promise.resolve(); }
  #fail(reason: "locked" | "invalid_history" | "io_error"): void { this.#status = "unavailable"; this.#reason = reason; }
  #write(summary: ArchivedSession): void {
    if (!validSummary(summary)) throw new Error("invalid_history");
    const filename = key(summary) + ".json";
    const temporary = join(this.directory, "sessions", filename + "." + randomUUID() + ".tmp");
    const fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify(summary)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, join(this.directory, "sessions", filename));
  }
  #initialize(): void {
    try {
      mkdirSync(join(this.directory, "sessions"), { recursive: true });
      mkdirSync(join(this.directory, "outcomes"), { recursive: true });
      if (!["sessions", "outcomes"].every(name => lstatSync(join(this.directory, name)).isDirectory() && !lstatSync(join(this.directory, name)).isSymbolicLink())) throw new Error("invalid_history");
      const lockPath = join(this.directory, "inlay-archive.lock");
      if (existsSync(lockPath)) {
        const stat = lstatSync(lockPath);
        if (!stat.isFile() || stat.size > 32) { this.#fail("locked"); return; }
        const pid = Number(readFileSync(lockPath, "utf8"));
        if (!Number.isSafeInteger(pid) || pid <= 0) { this.#fail("locked"); return; }
        try { process.kill(pid, 0); this.#fail("locked"); return; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") { this.#fail("locked"); return; } }
        unlinkSync(lockPath);
      }
      const fd = openSync(lockPath, "wx", 0o600);
      try { writeFileSync(fd, String(process.pid)); fsyncSync(fd); } finally { closeSync(fd); }
      this.#lockOwned = true;
      // Copy approved legacy summaries. Keep the original file exactly as it was.
      const legacy = join(this.directory, "inlay-history.json");
      if (existsSync(legacy)) {
        if (!lstatSync(legacy).isFile() || lstatSync(legacy).size > 2 * 1024 * 1024) throw new Error("invalid_history");
        const data = JSON.parse(readFileSync(legacy, "utf8")) as { version?: unknown; sessions?: unknown };
        if (Object.keys(data).some(k => !["version", "sessions"].includes(k)) || data.version !== 1 || !Array.isArray(data.sessions) || data.sessions.length > 100 || !data.sessions.every(isSessionSummary)) throw new Error("invalid_history");
        for (const session of data.sessions) {
          const imported = { ...session, project: null };
          if (!existsSync(join(this.directory, "sessions", key(imported) + ".json"))) this.#write(imported);
        }
      }
      const journals = opendirSync(join(this.directory, "outcomes"));
      try { let entry; while ((entry = journals.readSync()) !== null) {
        if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
        const sessionId = entry.name.slice(0, -6);
        if (!UUID.test(sessionId)) throw new Error("invalid_history");
        const summary = this.outcomes(sessionId, 0, true).lastSummary;
        if (this.#reason) throw new Error("invalid_history");
        if (summary) {
          const path = join(this.directory, "sessions", key(summary) + ".json");
          if (!existsSync(path) || summary.totals.outcomes > this.#read(key(summary) + ".json").totals.outcomes) this.#write(summary);
        }
      } } finally { journals.closeSync(); }
      const dir = opendirSync(join(this.directory, "sessions"));
      try { let entry; while ((entry = dir.readSync()) !== null) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        let session = this.#read(entry.name);
        const journal = this.outcomes(session.sessionId, 0, true).lastSummary;
        if (journal && (journal.totals.outcomes > session.totals.outcomes || journal.updatedAt > session.updatedAt)) session = journal;
        if (session.state === "running") session = { ...session, state: "end_unknown", endedAt: null };
        this.#write(session);
      }
      } finally { dir.closeSync(); }
      if (this.#reason) throw new Error("invalid_history");
      this.#status = "ready";
      this.#importRecovery();
      const latestGroups: { key: string; rows: ApprovedRecent[] }[] = [];
      const recentDir = opendirSync(join(this.directory, "sessions"));
      try { let entry; while ((entry = recentDir.readSync()) !== null) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const session = this.#read(entry.name), sessionKey = key(session);
        if (latestGroups.length === 20 && sessionKey < latestGroups[19]!.key) continue;
        const rows = this.outcomes(session.sessionId, 0, true).rows;
        if (!rows.length) continue;
        latestGroups.push({key: sessionKey, rows}); latestGroups.sort((a,b) => b.key.localeCompare(a.key));
        if (latestGroups.length > 20) latestGroups.pop();
      } } finally { recentDir.closeSync(); }
      this.#latest = latestGroups.flatMap(group => [...group.rows].reverse()).slice(0,20);
    } catch (error) { this.#fail((error as Error).message === "invalid_history" ? "invalid_history" : "io_error"); this.#release(); }
  }
  #importRecovery(): void {
    const path = join(this.directory, "inlay-recovery.json");
    if (!existsSync(path)) return;
    if (!lstatSync(path).isFile() || lstatSync(path).size > 16 * 1024 * 1024) throw new Error("invalid_history");
    const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (Object.keys(data).some(k => !["version", "sessions", "recent"].includes(k)) || data.version !== 1 || !Array.isArray(data.sessions) || !data.sessions.every(isSessionSummary)) throw new Error("invalid_history");
    for (const session of data.sessions) {
      const imported = { ...session, project: null, state: session.state === "running" ? "end_unknown" as const : session.state };
      const filename = key(imported) + ".json";
      if (!existsSync(join(this.directory, "sessions", filename)) || this.#read(filename).updatedAt < imported.updatedAt) this.#write(imported);
    }
    const recent = data.recent as Record<string, unknown>;
    if (!recent || Object.keys(recent).some(k => !["sessionId", "rows"].includes(k)) || typeof recent.sessionId !== "string" || !UUID.test(recent.sessionId) || !Array.isArray(recent.rows) || recent.rows.length > 25000 || !recent.rows.every(isApprovedRecent)) throw new Error("invalid_history");
    const rowsPath = join(this.directory, "outcomes", recent.sessionId + ".jsonl");
    if (!existsSync(rowsPath)) {
      const fd = openSync(rowsPath, "wx", 0o600);
      try { writeFileSync(fd, [...recent.rows].reverse().map(row => JSON.stringify(row) + "\n").join("")); fsyncSync(fd); } finally { closeSync(fd); }
    }
  }
  #read(filename: string): ArchivedSession {
    if (!/^[0-9]{13}-[0-9a-f-]{36}\.json$/.test(filename)) throw new Error("invalid_history");
    const path = join(this.directory, "sessions", filename);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 32 * 1024) throw new Error("invalid_history");
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!validSummary(value) || key(value) + ".json" !== filename) throw new Error("invalid_history");
    return value;
  }
  page(filters: ArchiveFilters = {}) {
    const sessions: ArchivedSession[] = [];
    if (this.#status === "ready") {
      try {
        const oldest = filters.order === "oldest";
        const dir = opendirSync(join(this.directory, "sessions"));
        try { let entry; while ((entry = dir.readSync()) !== null) {
          if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
          const session = this.#read(entry.name), cursor = key(session), day = session.startedAt.slice(0, 10);
          if (filters.cursor && (oldest ? cursor <= filters.cursor : cursor >= filters.cursor)) continue;
          if (filters.state && (session.state === "end_unknown" ? "unknown" : session.state) !== filters.state) continue;
          if (filters.from && day < filters.from || filters.to && day > filters.to) continue;
          if (filters.project && (session.project ?? "unassigned") !== filters.project) continue;
          sessions.push(session); sessions.sort((a,b) => oldest ? key(a).localeCompare(key(b)) : key(b).localeCompare(key(a)));
          if (sessions.length > 101) sessions.pop();
        } } finally { dir.closeSync(); }
      } catch { this.#fail("invalid_history"); }
    }
    const hasNext = sessions.length > 100; sessions.length = Math.min(sessions.length, 100);
    return { status: this.#status, reason: this.#reason, retentionSessions: null, sessions, nextCursor: hasNext ? key(sessions[sessions.length - 1]!) : null };
  }
  recent(): ApprovedRecent[] { return this.#latest.map(row => ({...row})); }
  save(summary: ArchivedSession): void {
    if (this.#status !== "ready" || this.#closed) return;
    try { this.#write(summary); } catch { this.#fail("io_error"); }
  }
  record(summary: ArchivedSession, row: ApprovedRecent): void {
    if (this.#status !== "ready" || this.#closed) return;
    if (!validSummary(summary) || !isApprovedRecent(row)) { this.#fail("invalid_history"); return; }
    try {
      const rowsPath = join(this.directory, "outcomes", summary.sessionId + ".jsonl");
      if (existsSync(rowsPath) && !lstatSync(rowsPath).isFile()) throw new Error("invalid_history");
      const fd = openSync(rowsPath, "a", 0o600);
      try { writeFileSync(fd, JSON.stringify({row, summary}) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
      this.#write(summary);
      this.#latest.unshift({...row}); this.#latest.length = Math.min(this.#latest.length, 20);
    } catch { this.#fail("io_error"); }
  }
  outcomes(session: string, offset = 0, latest = false): { rows: ApprovedRecent[]; nextOffset: number | null; savedRows: number; missingEarlierRows: boolean; incompleteTail: boolean; lastSummary: ArchivedSession | null } {
    const rows: ApprovedRecent[] = [];
    if (!UUID.test(session) || !Number.isSafeInteger(offset) || offset < 0) return { rows, nextOffset: null, savedRows: 0, missingEarlierRows: true, incompleteTail: false, lastSummary: null };
    const path = join(this.directory, "outcomes", session + ".jsonl");
    if (!existsSync(path)) return { rows, nextOffset: null, savedRows: 0, missingEarlierRows: true, incompleteTail: false, lastSummary: null };
    let fd: number | undefined;
    try {
      if (!lstatSync(path).isFile()) throw new Error("invalid_history");
      fd = openSync(path, "r");
      const chunk = Buffer.alloc(8192); let pending = "", index = 0, more = false, lastSummary: ArchivedSession | null = null;
      while (true) {
        const size = readSync(fd, chunk, 0, chunk.length, null); if (!size) break;
        pending += chunk.subarray(0, size).toString("utf8");
        let end: number;
        while ((end = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0,end); pending = pending.slice(end + 1);
          if (line.length > 32768) throw new Error("invalid_history");
          const value: unknown = JSON.parse(line);
          let row: unknown = value;
          if (typeof value === "object" && value !== null && "row" in value) {
            const envelope = value as Record<string, unknown>;
            if (Object.keys(envelope).length !== 2 || !validSummary(envelope.summary) || envelope.summary.sessionId !== session || !isApprovedRecent(envelope.row)) throw new Error("invalid_history");
            lastSummary = envelope.summary; row = envelope.row;
          }
          if (!isApprovedRecent(row)) throw new Error("invalid_history");
          if (latest) { rows.push(row); if (rows.length > 20) rows.shift(); }
          else if (index >= offset) { if (rows.length === 50) more = true; else rows.push(row); }
          index++;
        }
        if (pending.length > 32768) throw new Error("invalid_history");
      }
      let totalOutcomes = index;
      const dir = opendirSync(join(this.directory, "sessions"));
      try { let entry; while ((entry = dir.readSync()) !== null) {
        if (entry.isFile() && entry.name.endsWith("-" + session + ".json")) { totalOutcomes = this.#read(entry.name).totals.outcomes; break; }
      } } finally { dir.closeSync(); }
      return { rows, nextOffset: more ? offset + rows.length : null, savedRows: index, missingEarlierRows: index < totalOutcomes, incompleteTail: pending.length > 0, lastSummary };
    } catch { this.#fail("invalid_history"); return { rows: [], nextOffset: null, savedRows: 0, missingEarlierRows: true, incompleteTail: true, lastSummary: null }; }
    finally { if (fd !== undefined) closeSync(fd); }
  }
  close(summary?: ArchivedSession): void { if (summary) this.save(summary); this.#closed = true; this.#release(); }
  #release(): void { if (!this.#lockOwned) return; this.#lockOwned = false; try { unlinkSync(join(this.directory, "inlay-archive.lock")); } catch {} }
}
function key(summary: SessionSummary): string { return String(Date.parse(summary.startedAt)).padStart(13,"0") + "-" + summary.sessionId; }
function validSummary(value: unknown): value is ArchivedSession {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { project, ...summary } = value as Record<string, unknown>;
  return (project === null || typeof project === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(project)) && isSessionSummary(summary);
}
