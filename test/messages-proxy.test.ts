import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { createInlayServer } from "../src/app.ts";
import { MetricsStore } from "../src/metrics.ts";
import { ResponsesStreamObserver } from "../src/observation.ts";

async function listen(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP address.");
  return address.port;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  server.close();
  await once(server, "close");
}

async function waitFor(condition: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for proxy metric.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"PRIVATE_ID","content":[],"usage":{"input_tokens":12,"cache_creation_input_tokens":300,"cache_read_input_tokens":4000,"output_tokens":1}}}\n\n',
  "event: ping\ndata: {\"type\": \"ping\"}\n\n",
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"PRIVATE_TEXT"}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":25}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
];

interface Seen { url?: string; headers?: IncomingHttpHeaders; body?: string }

async function startUpstream(seen: Seen, respond: (response: import("node:http").ServerResponse) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(async (request, response) => {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    seen.url = request.url; seen.headers = request.headers; seen.body = Buffer.concat(parts).toString("utf8");
    respond(response);
  });
  return { server, port: await listen(server) };
}

test("forwards Claude Code Messages requests with query, auth and anthropic headers intact", async (t) => {
  const seen: Seen = {};
  const upstream = await startUpstream(seen, (response) => {
    response.writeHead(200, { "content-type": "text/event-stream", "request-id": "upstream-req" });
    for (const event of SSE) response.write(event);
    response.end();
  });
  const metrics = new MetricsStore();
  const inlay = createInlayServer({
    host: "127.0.0.1", port: 0, maxBodyBytes: 1024 * 1024, upstreamTimeoutMs: 5_000, observationMode: "structural",
    anthropicUpstreamBaseUrl: new URL(`http://127.0.0.1:${upstream.port}`),
  }, metrics);
  const port = await listen(inlay);
  t.after(async () => { await close(inlay); await close(upstream.server); });

  const requestBody = JSON.stringify({ model: "claude-test", stream: true, messages: [{ role: "user", content: "PRIVATE_PROMPT" }] });
  const response = await fetch(`http://127.0.0.1:${port}/v1/messages?beta=true`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer PRIVATE_OAUTH",
      "anthropic-version": "2023-06-01",
      "anthropic-beta": "oauth-2025-04-20,fine-grained-tool-streaming-2025-05-14",
      "accept-encoding": "gzip, br",
    },
    body: requestBody,
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("request-id"), "upstream-req");
  assert.equal(await response.text(), SSE.join(""), "SSE bytes, including pings, are forwarded unchanged");

  assert.equal(seen.url, "/v1/messages?beta=true");
  assert.equal(seen.body, requestBody);
  assert.equal(seen.headers?.authorization, "Bearer PRIVATE_OAUTH");
  assert.equal(seen.headers?.["anthropic-version"], "2023-06-01");
  assert.equal(seen.headers?.["anthropic-beta"], "oauth-2025-04-20,fine-grained-tool-streaming-2025-05-14");
  assert.equal(seen.headers?.["accept-encoding"], "identity", "fetch-decoded compression is not requested upstream");

  await waitFor(() => (metrics.snapshot() as { totalRequests: number }).totalRequests === 1);
  const snapshot = metrics.snapshot() as { recent: Record<string, unknown>[] };
  const metric = snapshot.recent[0]!;
  assert.equal(metric.route, "/v1/messages");
  assert.equal(metric.terminalEventObserved, true);
  assert.equal(metric.completed, true);
  assert.equal(metric.requestStructure, undefined, "request structure is Responses-only");
  assert.deepEqual(metric.usage, {
    inputTokens: 4312, outputTokens: 25, totalTokens: 4337, cachedInputTokens: 4000, cacheCreationInputTokens: 300,
  });
  assert(!JSON.stringify(snapshot).includes("PRIVATE_"), "no content, IDs or credentials in metrics");
});

test("forwards count_tokens and upstream errors without requiring the Responses upstream", async (t) => {
  const seen: Seen = {};
  let status = 200;
  const upstream = await startUpstream(seen, (response) => {
    if (status === 200) { response.writeHead(200, { "content-type": "application/json" }); response.end('{"input_tokens":42}'); }
    else { response.writeHead(429, { "content-type": "application/json", "retry-after": "3" }); response.end('{"type":"error","error":{"type":"rate_limit_error"}}'); }
  });
  const inlay = createInlayServer({
    host: "127.0.0.1", port: 0, maxBodyBytes: 1024 * 1024, upstreamTimeoutMs: 5_000, observationMode: "off",
    anthropicUpstreamBaseUrl: new URL(`http://127.0.0.1:${upstream.port}`),
  });
  const port = await listen(inlay);
  t.after(async () => { await close(inlay); await close(upstream.server); });

  const counted = await fetch(`http://127.0.0.1:${port}/v1/messages/count_tokens?beta=true`, { method: "POST", body: "{}" });
  assert.equal(counted.status, 200);
  assert.equal(await counted.text(), '{"input_tokens":42}');
  assert.equal(seen.url, "/v1/messages/count_tokens?beta=true");

  status = 429;
  const limited = await fetch(`http://127.0.0.1:${port}/v1/messages`, { method: "POST", body: "{}" });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "3");
  assert.equal(await limited.text(), '{"type":"error","error":{"type":"rate_limit_error"}}');

  const unknown = await fetch(`http://127.0.0.1:${port}/v1/messages/other`, { method: "POST", body: "{}" });
  assert.equal(unknown.status, 404);
});

test("a compressed upstream response reaches the client decoded with consistent headers", async (t) => {
  const { gzipSync } = await import("node:zlib");
  const upstream = await startUpstream({}, (response) => {
    response.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    response.end(gzipSync('{"input_tokens":7}'));
  });
  const inlay = createInlayServer({
    host: "127.0.0.1", port: 0, maxBodyBytes: 1024 * 1024, upstreamTimeoutMs: 5_000, observationMode: "off",
    anthropicUpstreamBaseUrl: new URL(`http://127.0.0.1:${upstream.port}`),
  });
  const port = await listen(inlay);
  t.after(async () => { await close(inlay); await close(upstream.server); });
  const { request } = await import("node:http");
  const raw = await new Promise<{ headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path: "/v1/messages/count_tokens", method: "POST" }, (incoming) => {
      const parts: Buffer[] = [];
      incoming.on("data", (part: Buffer) => parts.push(part));
      incoming.on("end", () => resolve({ headers: incoming.headers, body: Buffer.concat(parts).toString("utf8") }));
    });
    outgoing.on("error", reject);
    outgoing.end("{}");
  });
  assert.equal(raw.headers["content-encoding"], undefined);
  assert.equal(raw.body, '{"input_tokens":7}');
});

test("Messages usage normalizes input to total prompt tokens across chunk boundaries", () => {
  const stream = Buffer.from(SSE.join(""));
  const whole = new ResponsesStreamObserver("messages");
  whole.observe(stream, 1);
  whole.finish();
  const split = new ResponsesStreamObserver("messages");
  for (let index = 0; index < stream.length; index += 7) split.observe(stream.subarray(index, index + 7), 1);
  split.finish();
  assert.deepEqual(split.snapshot(), whole.snapshot());
  assert.equal(whole.snapshot().terminalEventObserved, true);
  assert.equal(whole.snapshot().usage?.inputTokens, 12 + 300 + 4000);

  const responsesObserver = new ResponsesStreamObserver();
  responsesObserver.observe(stream, 1);
  assert.equal(responsesObserver.snapshot().terminalEventObserved, false, "Responses observer ignores message_stop");
});
