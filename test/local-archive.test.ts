import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { LocalArchive, type ArchivedSession } from "../src/local-archive.ts";
import { ObservationAccumulator, projectRecent } from "../src/local-observation.ts";
import type { RequestMetric } from "../src/metrics.ts";
function summary(i = 0): ArchivedSession {
 const timestamp = new Date(Date.UTC(2026,9,14,0,0,i)).toISOString();
 return { sessionId: randomUUID(), startedAt: timestamp, updatedAt: timestamp, endedAt: timestamp, state: "closed", project: null,
 totals: new ObservationAccumulator().snapshot(), lifecycle: { admitted:0, active:0, forwarding:0, finalized:0, availability:"AVAILABLE", incomplete:false, unavailableReason:null }, recurrence:null };
}
async function fixture(t: test.TestContext) { const dir = await mkdtemp(join(tmpdir(),"inlay-archive-")); t.after(() => rm(dir,{recursive:true,force:true})); return dir; }
const metric: RequestMetric = {requestId:"private-request-id",route:"/v1/responses",startedAt:"2026-10-14T00:00:00.000Z",durationMs:10,requestBytes:42};
test("durable approved rows survive restart with bounded pages and no session eviction",async t => {
 const dir = await fixture(t), store = new LocalArchive(dir); await store.ready;
 for(let i=0;i<105;i++) store.save(summary(i));
 const first = store.page(); assert.equal(first.sessions.length,100); assert.equal(first.retentionSessions,null); assert.ok(first.nextCursor);
 const next = store.page({cursor:first.nextCursor!}); assert.equal(next.sessions.length,5); assert.equal(next.nextCursor,null);
 const session = summary(106), acc = new ObservationAccumulator();
 for(let i=0;i<65;i++) { acc.record(metric); session.totals=acc.snapshot(); store.record(session,projectRecent(metric)); }
 assert.equal(store.outcomes(session.sessionId).rows.length,50); assert.equal(store.outcomes(session.sessionId).nextOffset,50);
 assert.equal(store.outcomes(session.sessionId,50).rows.length,15); assert.equal(store.outcomes(session.sessionId).savedRows,65);
 store.close(); const reopened = new LocalArchive(dir); await reopened.ready;
 assert.equal(reopened.page().status,"ready"); assert.equal(reopened.recent().length,20); assert.equal(reopened.outcomes(session.sessionId).savedRows,65);
 const rows = await readFile(join(dir,"outcomes",session.sessionId+".jsonl"),"utf8"); assert.equal(rows.includes("private-request-id"),false); assert.equal(rows.includes("authorization"),false);
 reopened.close(); assert.equal((await readdir(join(dir,"sessions"))).filter(p=>p.endsWith(".json")).length,106);
});
test("legacy and live recovery preserve summaries, partial row coverage, and original evidence",async t=>{
 const dir=await fixture(t), old=summary(), live=summary(1), acc=new ObservationAccumulator(); for(let i=0;i<98;i++)acc.record(metric);live.totals=acc.snapshot();live.state="running";live.endedAt=null;
 const {project: oldProject, ...oldSummary}=old, {project: liveProject, ...liveSummary}=live;
 const legacy=JSON.stringify({version:1,sessions:[oldSummary]}); await writeFile(join(dir,"inlay-history.json"),legacy);
 await writeFile(join(dir,"inlay-recovery.json"),JSON.stringify({version:1,sessions:[oldSummary,liveSummary],recent:{sessionId:live.sessionId,rows:Array.from({length:20},()=>projectRecent(metric))}}));
 const store=new LocalArchive(dir);assert.equal(store.page().sessions.length,2);assert.equal(store.outcomes(live.sessionId).savedRows,20);assert.equal(store.outcomes(live.sessionId).missingEarlierRows,true);assert.equal(store.page().sessions.find(s=>s.sessionId===live.sessionId)?.state,"end_unknown");store.close();
 assert.equal(await readFile(join(dir,"inlay-history.json"),"utf8"),legacy);
 const reopened=new LocalArchive(dir);assert.equal(reopened.outcomes(live.sessionId).savedRows,20);reopened.close();
});
test("rejects injected fields and recovers dead-process locks without deleting archive files",async t=>{
 const dir=await fixture(t); await writeFile(join(dir,"inlay-archive.lock"),"2147483646");const store=new LocalArchive(dir);assert.equal(store.page().status,"ready");
 const session=summary(); store.record(session,{...projectRecent(metric),requestId:"must-not-save"} as any);assert.equal(store.page().reason,"invalid_history"); assert.deepEqual(await readdir(join(dir,"outcomes")),[]);store.close();
});
test("filters project/date across every page and detects an interrupted row tail",async t=>{
 const dir=await fixture(t),store=new LocalArchive(dir),session=summary();session.project="Inlay";store.save(session);store.save(summary(1));
 assert.equal(store.page({project:"Inlay",from:"2026-10-14",to:"2026-10-14"}).sessions.length,1);assert.equal(store.page({from:"2026-10-15"}).sessions.length,0);
 await writeFile(join(dir,"outcomes",session.sessionId+".jsonl"),JSON.stringify(projectRecent(metric))+"\n{\"route\":");const outcomes=store.outcomes(session.sessionId);assert.equal(outcomes.savedRows,1);assert.equal(outcomes.incompleteTail,true);store.close();
});

test("recovers an fsynced journal checkpoint when the summary file lags after interruption", async t => {
 const dir=await fixture(t),session=summary(),store=new LocalArchive(dir);session.state="running";session.endedAt=null;store.save(session);store.close();
 const acc=new ObservationAccumulator();acc.record(metric);const updated={...session,totals:acc.snapshot(),updatedAt:"2026-10-14T00:01:00.000Z"};
 // The exact durable state after append+fsync but before atomic summary replacement.
 await writeFile(join(dir,"outcomes",session.sessionId+".jsonl"),JSON.stringify({row:projectRecent(metric),summary:updated})+"\n");
 const recovered=new LocalArchive(dir);assert.equal(recovered.page().sessions[0]?.totals.outcomes,1);assert.equal(recovered.page().sessions[0]?.state,"end_unknown");assert.equal(recovered.outcomes(session.sessionId).savedRows,1);recovered.close();
});

test("a killed process leaves durable rows and automatically recoverable end state",async t=>{
 const dir=await fixture(t);
 const child=spawnSync(process.execPath,["--experimental-strip-types","--input-type=module","-e",`
 import { LocalArchive } from './src/local-archive.ts';
 import { ObservationAccumulator, projectRecent } from './src/local-observation.ts';
 import { randomUUID } from 'node:crypto';
 const metric={requestId:'must-not-retain',route:'/v1/responses',startedAt:'2026-10-14T00:00:00.000Z',durationMs:10,requestBytes:42};
 const acc=new ObservationAccumulator();acc.record(metric);
 const timestamp='2026-10-14T00:00:00.000Z';
 const summary={sessionId:randomUUID(),startedAt:timestamp,updatedAt:timestamp,endedAt:null,state:'running',project:null,totals:acc.snapshot(),lifecycle:{admitted:0,active:0,forwarding:0,finalized:0,availability:'AVAILABLE',incomplete:false,unavailableReason:null},recurrence:null};
 const archive=new LocalArchive(process.argv[1]);archive.record(summary,projectRecent(metric));process.kill(process.pid,'SIGKILL');
 `,dir],{encoding:'utf8'});
 assert.notEqual(child.status,0);
 const reopened=new LocalArchive(dir);const session=reopened.page().sessions[0];assert.equal(reopened.page().status,'ready');assert.equal(session?.state,'end_unknown');assert.equal(session?.totals.outcomes,1);assert.equal(reopened.outcomes(session!.sessionId).savedRows,1);reopened.close();
});

test("recovers an orphan first-outcome journal before any summary replacement",async t=>{
 const dir=await fixture(t);await mkdir(join(dir,'sessions'));await mkdir(join(dir,'outcomes'));
 const session=summary();session.state='running';session.endedAt=null;const acc=new ObservationAccumulator();acc.record(metric);session.totals=acc.snapshot();
 await writeFile(join(dir,'outcomes',session.sessionId+'.jsonl'),JSON.stringify({row:projectRecent(metric),summary:session})+'\n');
 const reopened=new LocalArchive(dir);assert.equal(reopened.page().status,'ready');assert.equal(reopened.page().sessions[0]?.totals.outcomes,1);assert.equal(reopened.page().sessions[0]?.state,'end_unknown');reopened.close();
});
test("fails closed when a child storage directory is a symlink",async t=>{
 const dir=await fixture(t), target=await fixture(t);await symlink(target,join(dir,'sessions'),process.platform==='win32'?'junction':'dir');
 const store=new LocalArchive(dir);assert.equal(store.page().reason,'invalid_history');store.close();assert.deepEqual(await readdir(target),[]);
});

test("latest durable rows remain visible after more than100 newer empty sessions", async t => {
 const dir=await fixture(t),store=new LocalArchive(dir),session=summary();const acc=new ObservationAccumulator();acc.record(metric);session.totals=acc.snapshot();store.record(session,projectRecent(metric));
 for(let i=1;i<=105;i++)store.save(summary(i));store.close();
 const reopened=new LocalArchive(dir);assert.equal(reopened.recent().length,1);assert.equal(reopened.recent()[0]?.requestBytes,42);reopened.close();
});
