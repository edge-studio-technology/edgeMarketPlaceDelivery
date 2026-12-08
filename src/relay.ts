// The relay (Decision D-01, X-01): the fallback path for a seller whose machine cannot be reached from the
// internet (NAT, firewall, no port forwarding). Nothing is opened on the seller's router:
//   1. The seller's agent (src/agent.ts) connects OUT to the relay and waits:    GET  /agent/poll
//   2. A buyer asks the relay for a file or stream:                              GET  /p/<publisher>/files/<listing>
//   3. The relay checks the buyer's entitlement with the marketplace ITSELF (TC-X01-04), naming the seller it
//      would hand the request to; the marketplace refuses if the listing is another seller's. Only then is the
//      request (with the buyer's credential) handed to that seller's waiting agent.
//   4. The agent fetches it from the seller's own delivery service and sends it up: POST /agent/respond/<job>
//   5. The relay pipes that upload straight into the buyer's download, and tells the agent whether the buyer
//      received all of it.
// PAYLOAD RULE (TC-FR16-10, TC-X01-03): data passes through memory only, a chunk at a time, with back-pressure
// (a slow buyer slows the seller's upload instead of filling memory). Nothing is written to disk, nothing is
// cached, bodies are never logged. An offline seller is reported as offline; the relay never pretends.
// A seller's agent is trusted only for its own listings: it cannot answer another seller's jobs, and what it
// sends is boxed in (announced length enforced, connection closed after each response, never shown as a page).

import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import express from 'express';
import { attachmentFor, credentialOf, recheckInterval, type Marketplace } from './guard.js';

const MAX_RELAY_BUFFER = 8 * 1024 * 1024; // rules §6: in-memory buffer per connection, at most 8 MB

export interface RelayDeps {
  marketplace: Pick<Marketplace, 'check'>;
  publishers?: Record<string, string>; // publisher (seller) id -> the secret its agent presents (hand-kept list)
  // Edge Studio ADR 0046: asks the marketplace instead (src/relay-auth.ts). Tried when the list does not know the id.
  checkPublisher?: (publisherId: string, secret: string) => Promise<boolean>;
  pollMs?: number; // how long an agent's poll waits for work before it is answered empty (default 10 s)
  jobTimeoutMs?: number; // how long a buyer waits for the seller to start answering (default 30 s)
  recheckMs?: number; // how often a relayed stream's entitlement is asked about again; at most 30 s
  idleMs?: number; // a seller's upload that sends nothing for this long is cut (default 60 s)
  maxOpenPerCredential?: number; // requests in progress one credential may have (default 8)
  maxQueuedPerPublisher?: number; // requests waiting for one seller's agent (default 200)
}

// A buyer's request on its way to a seller. It holds connections and headers, never payload.
interface Job {
  id: string; publisherId: string; kind: 'files' | 'streams'; path: string; token: string; headers: Record<string, string>;
  disposition: string; // from the buyer's link, never from the seller's response
  res: ServerResponse; timer: NodeJS.Timeout; recheck?: NodeJS.Timeout; upstream?: IncomingMessage; started: boolean;
}
// What is passed on of the seller's response headers; everything else is dropped.
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'x-content-sha3-256'];

export function createRelay(deps: RelayDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  const pollMs = deps.pollMs ?? 10_000;
  const jobTimeoutMs = deps.jobTimeoutMs ?? 30_000;
  const recheckMs = recheckInterval(deps.recheckMs);
  const idleMs = deps.idleMs ?? 60_000;
  const maxOpen = deps.maxOpenPerCredential ?? 8;
  const maxQueued = deps.maxQueuedPerPublisher ?? 200;

  // Per publisher: agent polls that are waiting for work, requests waiting for an agent, and when it last polled.
  const waiting = new Map<string, { res: express.Response; timer: NodeJS.Timeout }[]>();
  const queued = new Map<string, Job[]>();
  const lastPoll = new Map<string, number>();
  const jobs = new Map<string, Job>(); // handed out or queued, not yet finished
  const openByToken = new Map<string, number>();
  let jobCount = 0; // total ever accepted (a counter for monitoring and tests)
  let peakBufferedBytes = 0; // the most payload ever waiting in the relay's memory for one buyer, in bytes

  // A seller counts as online while an agent poll is waiting, or one ended only moments ago (it is reconnecting).
  const online = (publisherId: string) => (waiting.get(publisherId)?.length ?? 0) > 0 || Date.now() - (lastPoll.get(publisherId) ?? 0) < 2_000;
  // State for monitoring. `buffered` is always 0: there is no payload store to count.
  const stats = () => ({ jobs: jobCount, open: jobs.size, waitingAgents: [...waiting.values()].reduce((n, w) => n + w.length, 0), buffered: 0, peakBufferedBytes });

  // Releases everything a job holds, exactly once.
  function finish(job: Job) {
    if (!jobs.delete(job.id)) return;
    clearTimeout(job.timer);
    clearInterval(job.recheck);
    queued.set(job.publisherId, (queued.get(job.publisherId) ?? []).filter((j) => j !== job));
  }

  // ---- Seller's agent. It proves who it is with the publisher's secret (compared in constant time).
  const agentOnly: express.RequestHandler = (req, res, next) => {
    const id = String(req.headers['x-publisher'] ?? '');
    const secret = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const listed = deps.publishers && Object.hasOwn(deps.publishers, id) && typeof deps.publishers[id] === 'string' ? deps.publishers[id] : null;
    const accept = () => { res.locals.publisherId = id; next(); };
    if (listed !== null) {
      const given = Buffer.from(secret), expected = Buffer.from(listed);
      return expected.length && given.length === expected.length && timingSafeEqual(given, expected) ? accept() : res.status(401).json({ error: 'unauthorised' });
    }
    if (!deps.checkPublisher || !id || !secret) return res.status(401).json({ error: 'unauthorised' });
    // The marketplace decides. If it cannot be asked, the agent is told to retry (503), not that it is refused.
    deps.checkPublisher(id, secret).then((ok) => (ok ? accept() : res.status(401).json({ error: 'unauthorised' })), () => res.status(503).json({ error: 'cannot_check_publisher' }));
  };
  const describe = (job: Job) => ({ id: job.id, path: job.path, token: job.token, headers: job.headers });

  // The agent waits here for work. Answered with a job, or with 204 after pollMs (the agent then asks again).
  app.get('/agent/poll', agentOnly, (req, res) => {
    const id = res.locals.publisherId as string;
    lastPoll.set(id, Date.now());
    const next = queued.get(id)?.shift();
    if (next) return res.json(describe(next));
    const entry = { res, timer: setTimeout(() => { remove(); res.status(204).end(); }, pollMs) };
    const remove = () => { lastPoll.set(id, Date.now()); waiting.set(id, (waiting.get(id) ?? []).filter((w) => w !== entry)); };
    waiting.set(id, [...(waiting.get(id) ?? []), entry]);
    res.on('close', () => { clearTimeout(entry.timer); remove(); });
  });

  // The agent sends the seller's response for a job. The request body IS the payload: it is piped into the
  // buyer's response and never read into a variable. The agent is answered when the buyer's download is over:
  // { relayed: true } only if the buyer received all of it.
  app.post('/agent/respond/:jobId', agentOnly, (req: IncomingMessage & express.Request, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job || job.publisherId !== res.locals.publisherId || job.started) return res.status(404).json({ error: 'unknown_job' });
    job.started = true;
    const buyer = job.res;
    // What the agent says about the response is checked before anything reaches the buyer.
    const status = Number(req.headers['x-relay-status']);
    let headers: Record<string, unknown> = {};
    try { const h = JSON.parse(String(req.headers['x-relay-headers'] ?? '{}')); if (h && typeof h === 'object') headers = h; } catch { /* none */ }
    const clean = (v: unknown) => typeof v === 'string' && /^[\x20-\x7e]*$/.test(v); // printable, no line breaks
    const length = headers['content-length'];
    const bad = !Number.isInteger(status) || status < 200 || status > 599
      || PASS_HEADERS.some((h) => headers[h] !== undefined && !clean(headers[h]))
      || (length !== undefined && !/^\d{1,15}$/.test(String(length)));
    if (bad) {
      finish(job);
      buyer.statusCode = 502;
      buyer.setHeader('content-type', 'application/json');
      buyer.end(JSON.stringify({ error: 'bad_publisher_response' }));
      req.resume();
      return res.status(400).json({ error: 'bad_response_description' });
    }
    buyer.statusCode = status;
    for (const h of PASS_HEADERS) if (headers[h] !== undefined) buyer.setHeader(h, headers[h] as string);
    buyer.setHeader('cache-control', 'no-store');
    buyer.setHeader('x-content-type-options', 'nosniff');
    if (job.kind === 'files') buyer.setHeader('content-disposition', job.disposition); // saved, never shown as a page
    // One response per connection: whatever a seller's agent sends can never spill into another buyer's response.
    buyer.setHeader('connection', 'close');
    clearTimeout(job.timer);
    job.upstream = req;
    buyer.flushHeaders(); // a stream's buyer sees the connection open before the first batch

    // The announced length is enforced: more is cut off and the connection dropped; less is not a full delivery.
    const announced = length === undefined ? null : Number(length);
    let passed = 0;
    req.on('data', (chunk: Buffer) => {
      passed += chunk.length;
      if (announced !== null && passed > announced) { req.unpipe(buyer); req.destroy(); return buyer.destroy(); }
      peakBufferedBytes = Math.max(peakBufferedBytes, buyer.writableLength);
      // The marketplace's rules §6: the relay holds at most 8 MB per connection in memory. Back-pressure keeps it far
      // below that; should a buyer's side still pile up beyond it, the connection is dropped rather than held.
      if (buyer.writableLength > MAX_RELAY_BUFFER) { req.unpipe(buyer); req.destroy(); buyer.destroy(); }
    });
    req.setTimeout(idleMs, () => { req.destroy(); buyer.destroy(); }); // a seller that stops sending does not hold the buyer forever
    req.pipe(buyer); // memory only, chunk by chunk, with back-pressure
    req.on('error', () => buyer.destroy());
    buyer.on('finish', () => { if (!res.headersSent) res.json({ relayed: announced === null || passed === announced }); });
    buyer.on('close', () => {
      finish(job);
      if (!req.complete) req.destroy(); // the buyer left: stop the seller's upload
      if (!res.headersSent && !res.destroyed) res.status(410).json({ relayed: false });
    });
  });

  // ---- Buyers. Only file and stream paths are relayed.
  app.get('/p/:publisherId/:kind(files|streams)/:listingId', (req, res) => {
    // GET only. A HEAD (link previewers, mail scanners) would be turned into a real fetch at the seller and end
    // as a "delivery" of nothing.
    if (req.method !== 'GET') return res.status(405).set('Allow', 'GET').json({ error: 'method_not_allowed' });
    const { publisherId, listingId } = req.params;
    const kind = req.params.kind as 'files' | 'streams';
    const token = credentialOf(req);
    if (!token) return res.status(401).json({ error: 'credential_required' });
    if ((openByToken.get(token) ?? 0) >= maxOpen) return res.status(429).json({ error: 'too_many_requests' });
    // Counted from this moment, before the marketplace is asked, so a burst cannot slip past the limit; given
    // back on every way out (release is safe to call more than once).
    openByToken.set(token, (openByToken.get(token) ?? 0) + 1);
    let held = true;
    const release = () => { if (!held) return; held = false; const n = (openByToken.get(token) ?? 1) - 1; if (n > 0) openByToken.set(token, n); else openByToken.delete(token); };
    res.on('close', release);
    // The marketplace is told which seller would receive this request, and refuses a listing of another seller:
    // a buyer's credential is never handed to the wrong seller's machine.
    deps.marketplace.check({ token, listingId, sellerId: publisherId }).then((r) => {
      if (res.destroyed || req.socket.destroyed) return release(); // the buyer left while the marketplace was being asked
      if (r.decision !== 'ALLOW') return res.status(403).json({ error: 'access_denied', reason: r.reason });
      // Said only to an entitled buyer, so the relay does not tell strangers which sellers are connected.
      if (!online(publisherId)) return res.status(503).json({ error: 'publisher_offline' });
      if ((queued.get(publisherId)?.length ?? 0) >= maxQueued) return res.status(503).json({ error: 'publisher_busy' });
      const headers: Record<string, string> = {};
      for (const h of ['range', 'last-event-id']) if (typeof req.headers[h] === 'string') headers[h] = req.headers[h] as string;
      const job: Job = {
        id: randomUUID(), publisherId, kind, token, headers, res, started: false, path: `/${kind}/${encodeURIComponent(listingId)}`,
        disposition: attachmentFor(req.query.name),
        // The seller did not start answering in time: the buyer is told, and the job is dropped.
        timer: setTimeout(() => { finish(job); if (!res.headersSent) res.status(504).json({ error: 'publisher_timeout' }); }, jobTimeoutMs),
      };
      // Ends a relayed stream from the relay's side: the seller's upload is detached and stopped, and the buyer
      // gets a final "end" event with the reason (or a plain refusal, if nothing had been sent yet).
      const cut = (reason: string) => {
        clearInterval(job.recheck);
        job.upstream?.unpipe(res);
        job.upstream?.destroy();
        if (!res.headersSent) { finish(job); return res.status(403).json({ error: 'access_denied', reason }); }
        // The blank lines first: if the cut lands in the middle of a batch, they close that half-sent event, so
        // the notice arrives as its own event. (The half batch fails the buyer's fingerprint check.)
        if (!res.writableEnded) res.end(`\n\nevent: end\ndata: ${JSON.stringify({ reason })}\n\n`);
      };
      // A relayed stream is asked about again on a timer here too, so revocation also cuts it at the relay.
      if (kind === 'streams') {
        job.recheck = setInterval(() => {
          deps.marketplace.check({ token, listingId, sellerId: publisherId }).then((again) => { if (again.decision !== 'ALLOW') cut(again.reason); }, () => cut('cannot_verify_access'));
        }, recheckMs);
      }
      jobs.set(job.id, job);
      jobCount++;
      res.on('close', () => { if (!job.started) finish(job); });
      const agent = waiting.get(publisherId)?.shift();
      if (agent) { clearTimeout(agent.timer); lastPoll.set(publisherId, Date.now()); agent.res.json(describe(job)); }
      else queued.set(publisherId, [...(queued.get(publisherId) ?? []), job]);
    }, () => { release(); if (!res.destroyed) res.status(503).json({ error: 'cannot_verify_access' }); });
  });

  // Anything unexpected is answered without details (no stack traces, no file paths).
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return res.destroy();
    res.status(err.status === 400 ? 400 : 500).json({ error: err.status === 400 ? 'bad_request' : 'internal' });
  });
  return Object.assign(app, { online, stats });
}
