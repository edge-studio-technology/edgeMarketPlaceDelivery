// The publisher's delivery service: serves a seller's files and live streams to entitled buyers, from the
// seller's own machine (Decision D-01: delivery is direct from the publisher; the marketplace never holds data).
//   GET /files/<listingId>     a file, with resume (HTTP Range)            FR-16
//   GET /streams/<listingId>   a live stream as Server-Sent Events          FR-17
//   GET /health                for monitoring
// Every data request passes the guard (src/guard.ts), which asks the marketplace. A running stream is asked
// about again at least every 30 s, so a revoked or expired buyer is cut off within 60 seconds (TC-FR17-06,
// D-04), not at the end of their 15-minute token.
//
// WHEN A FILE COUNTS AS DELIVERED (the sale then becomes "earned" at the marketplace): when the byte ranges
// actually sent to one credential add up to the whole file. Not on a HEAD request, not on a part, not when the
// file turned out shorter than announced. On the relay path the bytes go to the seller's own agent first, so
// they count only once the relay has confirmed that the buyer's download finished (POST /relay-ack/<job>).

import { createReadStream, statSync } from 'node:fs';
import express from 'express';
import { deliveryGuard, recheckInterval, type GuardedRequest, type Marketplace } from './guard.js';
import { batchBytes, manifestOf, type StreamSource } from './stream.js';

export const MAX_FILE_BYTES = 100 * 1024 * 1024; // approved limit: 100 MB per file (TC-FR16-08)
const MAX_STREAM_BUFFER = 4 * 1024 * 1024; // a buyer who does not read falls this far behind, then is disconnected
const PENDING_ACK_MS = 10 * 60_000; // how long a relayed delivery waits for the relay's confirmation

export interface PublishedFile { path: string; fingerprint: string } // fingerprint: SHA3-256 hex, as attested
export interface PublisherDeps {
  marketplace: Marketplace;
  file: (listingId: string) => PublishedFile | null; // which file a listing delivers
  stream: (listingId: string) => StreamSource | null; // which stream a listing delivers
  requireTls?: boolean; // on in every deployment: plain-HTTP requests are refused (TC-FR16-05, TC-FR17-07)
  recheckMs?: number; // how often a running stream's entitlement is asked about again; at most 30 s
  keepaliveMs?: number; // a quiet stream sends a comment line this often, so nothing on the way cuts it as idle (default 15 s)
  maxStreamsPerCredential?: number; // open stream connections one credential may hold (default 5)
  // Shared with this seller's relay agent (src/agent.ts): marks a request as coming through the relay and
  // authorises the agent's "the buyer got it" confirmation. Absent: no relay path.
  relaySecret?: string;
}

// Why a file cannot be offered, or null. Checked when a seller configures a file and again before serving.
export function fileProblem(path: string): 'missing' | 'too_large' | 'empty' | null {
  let size: number;
  try { size = statSync(path).size; } catch { return 'missing'; }
  return size > MAX_FILE_BYTES ? 'too_large' : size === 0 ? 'empty' : null; // nothing to deliver is not a product
}

export function createPublisher(deps: PublisherDeps) {
  const app = express();
  app.disable('x-powered-by');
  // Only a proxy on this machine is believed when it says the buyer's connection was TLS. A client connecting
  // directly cannot claim it with a header.
  app.set('trust proxy', 'loopback');
  const recheckMs = recheckInterval(deps.recheckMs);
  const maxStreams = deps.maxStreamsPerCredential ?? 5;

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  // Nothing below is served over plain HTTP.
  app.use((req, res, next) => {
    if (deps.requireTls && !req.secure) return res.status(400).json({ error: 'tls_required' });
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); // no intermediary may keep a copy
    next();
  });
  const guard = deliveryGuard({ marketplace: deps.marketplace, listingId: (req) => req.params.listingId });
  // Reports go to the marketplace on a best-effort basis: a failed report must not break the delivery itself.
  const report = (p: Promise<void>) => { p.catch(() => {}); };
  const fromRelay = (req: express.Request) => !!deps.relaySecret && req.headers['x-relay-secret'] === deps.relaySecret; // an empty secret is no secret

  // A listing this seller does not offer is refused before the buyer's credential is used for anything: a
  // credential that arrived here by mistake (or by a misrouted relay request) is never sent on.
  const known = (kind: 'file' | 'stream'): express.RequestHandler => (req, res, next) =>
    (kind === 'file' ? deps.file(req.params.listingId) : deps.stream(req.params.listingId)) ? next() : res.status(404).json({ error: `${kind}_unavailable` });

  // ---- Which parts of a file each purchase has received. Ranges are merged; when one range covers the whole
  // file, the delivery is confirmed to the marketplace, once.
  // A buyer who resumes later does so with a fresh link (links live five minutes), so parts are added up per
  // purchase, not per link. The purchase id is read from the link's first part (base64url JSON, the
  // marketplace's format). This is only a label for adding up: the marketplace has already verified the link.
  const purchaseOf = (token: string) => {
    try { const id = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')).entitlementId; if (typeof id === 'string' && id) return `purchase:${id}`; } catch { /* not that format */ }
    return `link:${token}`;
  };
  const received = new Map<string, { ranges: [number, number][]; at: number }>();
  function delivered(token: string, listingId: string, start: number, end: number, size: number) {
    const key = `${listingId}\n${purchaseOf(token)}`;
    const now = Date.now();
    if (received.size > 1000) for (const [k, v] of received) if (now - v.at > 60 * 60_000) received.delete(k); // credentials live minutes
    const merged: [number, number][] = [];
    let [s, e] = [start, end];
    for (const [a, b] of (received.get(key)?.ranges ?? []).sort((x, y) => x[0] - y[0])) {
      if (b + 1 < s || a > e + 1) merged.push([a, b]); else { s = Math.min(s, a); e = Math.max(e, b); }
    }
    merged.push([s, e]);
    // >= : if the file has become shorter since an earlier part, what was received still covers all of it.
    if (s === 0 && e >= size - 1) { received.delete(key); report(deps.marketplace.confirm(token)); }
    // Far more separate pieces than any real download makes: forget them rather than keep growing.
    else if (merged.length > 64) received.delete(key);
    else received.set(key, { ranges: merged, at: now });
  }
  // Relayed deliveries that have left this machine but are not yet confirmed by the relay, by relay job id.
  const awaitingAck = new Map<string, { done: () => void; timer: NodeJS.Timeout }>();

  // ---- Files. Range requests let an interrupted download continue where it stopped (TC-FR16-07).
  app.get('/files/:listingId', known('file'), guard, (req: GuardedRequest, res) => {
    const token = req.credential!;
    const { listingId } = req.params;
    const file = deps.file(listingId)!;
    let size: number;
    try { size = statSync(file.path).size; } catch { size = -1; }
    if (size <= 0 || size > MAX_FILE_BYTES) {
      const error = size <= 0 ? 'file_unavailable' : 'file_too_large';
      report(deps.marketplace.reportError(token, error));
      return res.status(size <= 0 ? 404 : 413).json({ error });
    }
    // "bytes=<start>-<end>", either end optional. Anything else is answered with the whole file.
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0, end = size - 1;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); }
      else start = Math.max(size - Number(m[2]), 0); // "bytes=-500": the last 500 bytes
      if (start > end || start >= size) return res.status(416).set('Content-Range', `bytes */${size}`).end();
      res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    const expected = end - start + 1;
    res.set({
      'Content-Type': 'application/octet-stream', 'Content-Length': String(expected), 'Accept-Ranges': 'bytes',
      'Content-Disposition': 'attachment', // a file is saved, never shown as a page
      'X-Content-SHA3-256': file.fingerprint, // the attested fingerprint of the whole file, so the buyer can verify it
    });
    // HEAD asks for the headers only (link previewers and mail scanners do this): nothing is delivered.
    if (req.method === 'HEAD') return res.end();

    let sent = 0;
    const body = createReadStream(file.path, { start, end });
    body.on('data', (chunk) => { sent += chunk.length; });
    body.on('error', () => { report(deps.marketplace.reportError(token, 'read_failed')); res.destroy(); });
    // The file ended before the announced length (it was changed while being served): not a delivery.
    body.on('end', () => { if (sent !== expected) { report(deps.marketplace.reportError(token, 'read_failed')); res.destroy(); } });
    res.on('finish', () => {
      if (sent !== expected) return;
      const done = () => delivered(token, listingId, start, end, size);
      const job = req.headers['x-relay-job'];
      if (!fromRelay(req) || typeof job !== 'string') return done(); // direct: the buyer's connection took every byte
      // Through the relay: these bytes went to the seller's own agent. They count when the relay says the
      // buyer's download finished; if that never comes, they are forgotten.
      clearTimeout(awaitingAck.get(job)?.timer);
      awaitingAck.set(job, { done, timer: setTimeout(() => awaitingAck.delete(job), PENDING_ACK_MS).unref() });
    });
    res.on('close', () => { if (!res.writableFinished) { body.destroy(); report(deps.marketplace.reportError(token, 'interrupted')); } });
    body.pipe(res);
  });

  // The seller's relay agent reports that the relay delivered a job's bytes to the buyer in full.
  app.post('/relay-ack/:jobId', (req, res) => {
    if (!fromRelay(req)) return res.status(403).json({ error: 'forbidden' });
    const pending = awaitingAck.get(req.params.jobId);
    if (!pending) return res.status(404).json({ error: 'unknown_job' });
    clearTimeout(pending.timer);
    awaitingAck.delete(req.params.jobId);
    pending.done();
    res.json({ recorded: true });
  });

  // ---- Streams, as Server-Sent Events. Each event is one batch: "id" is the batch id, "data" is one JSON line
  // { manifest, records } where manifest.fingerprint covers exactly the text of `records` (see src/stream.ts).
  // A client that reconnects sends Last-Event-ID and gets what it missed; if some of it is no longer held, a
  // "gap" event says which batches are missing (TC-FR17-08).
  const openStreams = new Map<string, number>(); // credential -> open stream connections
  app.get('/streams/:listingId', known('stream'), guard, (req: GuardedRequest, res) => {
    const token = req.credential!;
    const source = deps.stream(req.params.listingId)!;
    if ((openStreams.get(token) ?? 0) >= maxStreams) return res.status(429).json({ error: 'too_many_streams' });
    openStreams.set(token, (openStreams.get(token) ?? 0) + 1);

    res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
    res.flushHeaders();
    // A comment line straight away: the buyer (and the relay path) sees the stream is open before the first batch.
    res.write(': connected\n\n');
    let ended = false;
    let replaying = true; // while the batches a reconnecting buyer missed are being written in one go
    let stop: () => void = () => {};
    let timer: NodeJS.Timeout | undefined;
    let keepalive: NodeJS.Timeout | undefined;
    let backlog = 0; // bytes waiting right after the replay; only what piles up beyond that counts against the buyer
    const send = (event: string, id: number | null, data: string) => {
      if (ended) return;
      res.write(`${id === null ? '' : `id: ${id}\n`}event: ${event}\ndata: ${data}\n\n`);
      // A buyer who is not reading must not make this machine hold their backlog: they are disconnected and can
      // reconnect with Last-Event-ID. The replay itself (bounded by what the source holds) is not held against them.
      if (!replaying && res.writableLength > backlog + MAX_STREAM_BUFFER) { cleanup(); res.destroy(); }
    };

    const last = /^\d+$/.test(String(req.headers['last-event-id'] ?? '')) ? Number(req.headers['last-event-id']) : null;
    const oldest = source.oldest();
    if (last !== null && oldest !== null && oldest > last + 1) send('gap', null, JSON.stringify({ missingFrom: last + 1, missingTo: oldest - 1 }));
    stop = source.subscribe(last, (b) => {
      const records = batchBytes(b);
      // The records text is embedded unchanged, so the buyer can fingerprint exactly what was delivered.
      send('batch', b.batchId, `{"manifest":${JSON.stringify(manifestOf(source.source, b))},"records":${records}}`);
    });

    replaying = false;
    backlog = res.writableLength;
    res.on('drain', () => { backlog = 0; }); // the replay has gone out: from here the plain limit applies
    // A quiet stream still says something regularly, so no proxy or relay on the way cuts it as idle.
    keepalive = setInterval(() => { if (!ended) res.write(': keepalive\n\n'); }, deps.keepaliveMs ?? 15_000);
    // Asked again on a timer: the moment the marketplace says no (or cannot be asked), the stream ends.
    timer = setInterval(() => {
      deps.marketplace.check({ token, listingId: req.params.listingId }).then(
        (r) => { if (r.decision !== 'ALLOW') end(r.reason); },
        () => end('cannot_verify_access'),
      );
    }, recheckMs);
    // Everything this connection holds, released exactly once.
    function cleanup() {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      clearInterval(keepalive);
      stop();
      const n = (openStreams.get(token) ?? 1) - 1;
      if (n > 0) openStreams.set(token, n); else openStreams.delete(token);
    }
    function end(reason: string) {
      if (ended) return;
      res.write(`event: end\ndata: ${JSON.stringify({ reason })}\n\n`);
      cleanup();
      res.end();
      setTimeout(() => res.destroy(), 5000).unref(); // a client that never reads the goodbye is dropped anyway
    }
    res.on('close', cleanup);
  });

  // Anything unexpected is answered without details (no stack traces, no file paths).
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return res.destroy();
    res.status(err.status === 400 ? 400 : 500).json({ error: err.status === 400 ? 'bad_request' : 'internal' });
  });
  return app;
}
