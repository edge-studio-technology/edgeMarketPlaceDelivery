import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { runAgent } from '../src/agent.js';
import { createPublisher } from '../src/publisher.js';
import { createRelay } from '../src/relay.js';
import { memorySource, type Batch } from '../src/stream.js';
import { fakeMarketplace, readEvents, serve, until, fetch, cancelUnread, withIds } from './helpers.js';

// The relay path for sellers behind NAT (Decision D-01, X-01 #1350): the seller's machine connects OUT to the
// relay; buyers connect to the relay; data passes through the relay's memory only. Local runs over real
// connections; the NAT-Lab run with a real Pi behind a router is still outstanding.

const dir = mkdtempSync(join(tmpdir(), 'relay-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cleanup: (() => unknown)[] = [];
afterEach(async () => { await cancelUnread(); for (const c of cleanup.splice(0).reverse()) await c(); });
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const as = (token: string, extra: Record<string, string> = {}) => ({ headers: { Authorization: `Bearer ${token}`, ...extra } });
const batch = (n: number): Batch => ({ batchId: n, from: 'a', to: 'b', records: [{ record_id: `r${n}`, timestamp_utc: '2026-11-16T12:00:00Z', n }] });
const SECRET = 'publisher-pa-relay-secret';

// A seller (publisher service, reachable only locally) + its agent + the relay, sharing one stand-in marketplace.
async function setup(files: Record<string, string>, opts: { startAgent?: boolean; recheckMs?: number } = {}) {
  const m = fakeMarketplace();
  const stream = memorySource('SRC-V');
  const pub = await serve(createPublisher({ marketplace: m.api, relaySecret: 'local-relay-secret', recheckMs: opts.recheckMs, file: (id) => files[id] ? { path: files[id], fingerprint: 'f'.repeat(64) } : null, stream: (id) => id === 'L-STREAM' ? stream : null }));
  const relayApp = createRelay({ marketplace: m.api, publishers: { PA: SECRET }, recheckMs: opts.recheckMs, pollMs: 300, jobTimeoutMs: 1500 });
  const relay = await serve(relayApp);
  cleanup.push(pub.close, relay.close);
  const startAgent = () => {
    const stop = new AbortController();
    void runAgent({ relayUrl: relay.origin, publisherId: 'PA', secret: SECRET, localOrigin: pub.origin, localSecret: 'local-relay-secret', signal: stop.signal });
    cleanup.push(() => stop.abort());
    return () => stop.abort();
  };
  const stopAgent = opts.startAgent === false ? () => {} : startAgent();
  if (opts.startAgent !== false) await until(() => relayApp.online('PA'));
  return { m, stream, pub, relay, relayApp, startAgent, stopAgent, via: (path: string) => `${relay.origin}/p/PA${path}` };
}

describe('X-01 #1350 relay for publishers behind NAT', () => {
  it('TC-X01-01 Direct transfer from public seller: buyer downloads and streams directly', async () => {
    const file = join(dir, 'direct.bin'); const bytes = randomBytes(100_000); writeFileSync(file, bytes);
    const s = await setup({ 'L-FILE': file }, { startAgent: false });
    const res = await fetch(`${s.pub.origin}/files/L-FILE`, as('token-A'));
    expect([res.status, sha256(new Uint8Array(await res.arrayBuffer()))]).toEqual([200, sha256(bytes)]);
    const live = await fetch(`${s.pub.origin}/streams/L-STREAM`, as('token-A'));
    s.stream.push(batch(1));
    expect(withIds(await readEvents(live, (e) => withIds(e).length === 1)).map((e) => e.id)).toEqual(['1']);
    expect(s.relayApp.stats().jobs).toBe(0); // the relay was not involved
  });

  it('TC-X01-04 Relay enforces entitlement: unentitled buyer via relay -> denied', async () => {
    const file = join(dir, 'x4.bin'); const bytes = randomBytes(50_000); writeFileSync(file, bytes);
    const s = await setup({ 'L-FILE': file });
    const none = await fetch(s.via('/files/L-FILE'));
    expect(none.status).toBe(401);
    const b = await fetch(s.via('/files/L-FILE'), as('token-B'));
    expect([b.status, await b.json()]).toEqual([403, { error: 'access_denied', reason: 'not_entitled' }]);
    expect((await fetch(s.via('/streams/L-STREAM'), as('token-B'))).status).toBe(403);
    // Denied at the relay itself: the request never travelled to the seller's machine.
    expect(s.relayApp.stats().jobs).toBe(0);
    // The entitled buyer is served through the relay, and the seller's own check ran as well (two boundaries).
    const a = await fetch(s.via('/files/L-FILE'), as('token-A'));
    expect([a.status, sha256(new Uint8Array(await a.arrayBuffer())), a.headers.get('x-content-sha3-256')]).toEqual([200, sha256(bytes), 'f'.repeat(64)]);
    expect(s.m.checks.filter((c) => c.token === 'token-A')).toHaveLength(2);
    // If the marketplace cannot be asked, the relay lets nobody through. Only known paths are relayed.
    s.m.down = true;
    expect((await fetch(s.via('/files/L-FILE'), as('token-A'))).status).toBe(503);
    s.m.down = false;
    expect((await fetch(s.via('/health'), as('token-A'))).status).toBe(404);
    // Only the seller's own agent may collect requests.
    expect((await fetch(`${s.relay.origin}/agent/poll`, { headers: { Authorization: 'Bearer wrong', 'X-Publisher': 'PA' } })).status).toBe(401);
    expect((await fetch(`${s.relay.origin}/agent/poll`, { headers: { Authorization: `Bearer ${SECRET}`, 'X-Publisher': 'PB' } })).status).toBe(401);
  });

  it('TC-X01-03 Relay does not persist payload: transfer 1GB -> no payload on relay disk after transfer', async () => {
    // A seller-side source of 1 GB (generated, so the test itself keeps nothing): 1,024 chunks of 1 MiB with a marker.
    const MIB = 1024 * 1024, TOTAL = 1024 * MIB;
    const chunk = Buffer.alloc(MIB, 'PAYLOAD-MARKER-7f3a ');
    const m = fakeMarketplace();
    let sent = 0; // bytes the seller has produced so far
    const seller = await serve((req: any, res: any) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(TOTAL) });
      const more = () => { while (sent < TOTAL) { sent += MIB; if (!res.write(chunk)) return res.once('drain', more); } res.end(); };
      more();
    });
    const workdir = mkdtempSync(join(dir, 'relay-cwd-'));
    const cwd = process.cwd();
    process.chdir(workdir); // anything the relay wrote "to disk" by a relative path would land here
    const logs: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); }));
    try {
      const relayApp = createRelay({ marketplace: m.api, publishers: { PA: SECRET }, pollMs: 300 });
      const relay = await serve(relayApp);
      const stop = new AbortController();
      void runAgent({ relayUrl: relay.origin, publisherId: 'PA', secret: SECRET, localOrigin: seller.origin, signal: stop.signal });
      cleanup.push(() => stop.abort(), relay.close, seller.close);
      await until(() => relayApp.online('PA'));
      const res = await fetch(`${relay.origin}/p/PA/files/L-BIG`, as('token-A'));
      // The buyer reads slowly at first. With back-pressure the seller is slowed down too, so the amount "in
      // flight" (produced by the seller, not yet read by the buyer) stays small: it is all that any buffer on the
      // way, the relay's included, can be holding.
      let received = 0, peakInFlight = 0;
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        received += part.length;
        if (received < 8 * MIB) await new Promise((r) => setTimeout(r, 15));
        peakInFlight = Math.max(peakInFlight, sent - received);
      }
      expect([res.status, received]).toEqual([200, TOTAL]);
      // Nothing on disk in the relay's working folder. (The relay's code has no file-writing call at all; see the
      // source check in test/review.test.ts.)
      expect(readdirSync(workdir)).toEqual([]);
      // Only short-lived memory buffers: of the 1 GB, never more than a few dozen MiB were in flight at once.
      expect(peakInFlight).toBeLessThan(64 * MIB);
      expect(relayApp.stats().peakBufferedBytes).toBeLessThan(8 * MIB); // the relay's own outgoing buffer, at its fullest
      // Nothing of the payload in any log line, and the relay holds no job once the transfer is over.
      expect(logs.join('\n')).not.toContain('PAYLOAD-MARKER');
      await until(() => relayApp.stats().open === 0);
      expect(relayApp.stats()).toMatchObject({ open: 0, jobs: 1 });
    } finally {
      spies.forEach((s) => s.mockRestore());
      process.chdir(cwd);
    }
  }, 120_000);
});

describe('FR-16 #945 / FR-17 #946 / FR-18 #942 through the relay', () => {
  it('TC-FR16-10 Relay stores no payload: only short-lived memory buffers; no disk spool, payload cache, message-body logs or backups; offline publisher not shown available via relay', async () => {
    const file = join(dir, 'marked.bin'); const bytes = Buffer.concat([Buffer.from('MARKED-PAYLOAD-51c2'), randomBytes(200_000)]); writeFileSync(file, bytes);
    const logs: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')); }));
    try {
      const s = await setup({ 'L-FILE': file });
      for (let i = 0; i < 2; i++) { // the same file twice: the second transfer is fetched from the seller again, not from a cache
        const res = await fetch(s.via('/files/L-FILE'), as('token-A'));
        expect(sha256(new Uint8Array(await res.arrayBuffer()))).toBe(sha256(bytes));
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      await until(() => s.relayApp.stats().open === 0);
      expect(s.relayApp.stats()).toMatchObject({ jobs: 2, open: 0, buffered: 0 });
      // The relay's whole state after the transfers holds no payload: it is counters and connection records only.
      expect(JSON.stringify(s.relayApp.stats())).not.toContain('MARKED');
      expect(logs.join('\n')).not.toContain('MARKED-PAYLOAD');
      // The seller goes offline: the relay says so at once instead of accepting the request and hanging.
      s.stopAgent();
      await until(() => !s.relayApp.online('PA'), 3000);
      const off = await fetch(s.via('/files/L-FILE'), as('token-A'));
      expect([off.status, await off.json()]).toEqual([503, { error: 'publisher_offline' }]);
      expect((await fetch(`${s.relay.origin}/p/NOBODY/files/L-FILE`, as('token-A'))).status).toBe(403); // not that seller's listing
      // Strangers are not told which sellers are connected: without an entitlement the answer is a plain refusal.
      expect((await fetch(s.via('/files/L-FILE'), as('token-B'))).status).toBe(403);
      // Back online: served again, with nobody having to do anything at the relay.
      s.startAgent();
      await until(() => s.relayApp.online('PA'));
      expect((await fetch(s.via('/files/L-FILE'), as('token-A'))).status).toBe(200);
    } finally { spies.forEach((x) => x.mockRestore()); }
  });

  it('TC-FR16-07 Interrupted download resume/retry (relayed): the second half is fetched with a Range request through the relay', async () => {
    const file = join(dir, 'resume.bin'); const bytes = randomBytes(120_000); writeFileSync(file, bytes);
    const s = await setup({ 'L-FILE': file });
    // Each body is read before the next request: Node's fetch (undici 24.22) hits an internal assertion when the
    // server closes a connection whose unread body is paused for back-pressure. A real client reads as it goes.
    const first = await fetch(s.via('/files/L-FILE'), as('token-A', { Range: 'bytes=0-59999' }));
    const firstBytes = new Uint8Array(await first.arrayBuffer());
    const rest = await fetch(s.via('/files/L-FILE'), as('token-A', { Range: 'bytes=60000-' }));
    expect([first.status, rest.status, rest.headers.get('content-range')]).toEqual([206, 206, 'bytes 60000-119999/120000']);
    expect(sha256(Buffer.concat([firstBytes, new Uint8Array(await rest.arrayBuffer())]))).toBe(sha256(bytes));
  });

  it('TC-FR17-06 Expiry/revocation disconnects (relayed): a relayed stream ends within the re-check interval and new requests are refused at the relay', async () => {
    const s = await setup({}, { recheckMs: 25 });
    const res = await fetch(s.via('/streams/L-STREAM'), as('token-A'));
    expect(res.status).toBe(200);
    s.stream.push(batch(1));
    const reading = readEvents(res, () => false, 2000); // read until the connection ends
    await until(() => s.m.checks.length >= 4);
    s.m.entitled.delete('token-A');
    const events = await reading;
    expect(withIds(events)[0]).toMatchObject({ event: 'record', id: '1' });
    expect([events.at(-1)!.event, JSON.parse(events.at(-1)!.data)]).toEqual(['end', { reason: 'not_entitled' }]); // told why, not just cut
    expect((await fetch(s.via('/streams/L-STREAM'), as('token-A'))).status).toBe(403);
    await until(() => s.relayApp.stats().open === 0);
    expect(s.relayApp.stats().open).toBe(0);
  });

  it('TC-FR18-05 Concurrency many buyers: 5 simultaneous downloads and 20 stream connections, direct and relayed -> all entitled served; no cross-buyer data; results per path', async () => {
    // Five buyers, each entitled to their own file only.
    const files: Record<string, string> = {}; const want: Record<string, string> = {};
    const s0 = fakeMarketplace(); void s0;
    for (let i = 1; i <= 5; i++) { const f = join(dir, `c${i}.bin`); const b = randomBytes(400_000 + i); writeFileSync(f, b); files[`L${i}`] = f; want[`L${i}`] = sha256(b); }
    const s = await setup(files);
    for (let i = 1; i <= 5; i++) { s.m.entitled.add(`buyer-${i}`); s.m.only[`buyer-${i}`] = `L${i}`; }
    for (let i = 1; i <= 20; i++) { s.m.entitled.add(`sub-${i}`); s.m.only[`sub-${i}`] = 'L-STREAM'; }
    const base = (path: 'direct' | 'relayed') => path === 'direct' ? s.pub.origin : `${s.relay.origin}/p/PA`;

    const results: Record<string, { ok: number; wrong: number }> = { 'direct file': { ok: 0, wrong: 0 }, 'relayed file': { ok: 0, wrong: 0 }, 'direct stream': { ok: 0, wrong: 0 }, 'relayed stream': { ok: 0, wrong: 0 } };
    // 20 stream connections (10 direct, 10 relayed) are opened first and stay open during the downloads.
    const streams = await Promise.all(Array.from({ length: 20 }, (_, i) => fetch(`${base(i % 2 ? 'relayed' : 'direct')}/streams/L-STREAM`, as(`sub-${i + 1}`))));
    expect(streams.map((r) => r.status)).toEqual(Array(20).fill(200));
    const reads = streams.map((r) => readEvents(r, (e) => withIds(e).length === 2, 5000));
    // 5 simultaneous downloads on each path.
    const downloads = await Promise.all((['direct', 'relayed'] as const).flatMap((path) => [1, 2, 3, 4, 5].map(async (i) => {
      const res = await fetch(`${base(path)}/files/L${i}`, as(`buyer-${i}`));
      const got = sha256(new Uint8Array(await res.arrayBuffer()));
      results[`${path} file`][res.status === 200 && got === want[`L${i}`] ? 'ok' : 'wrong']++;
    })));
    void downloads;
    s.stream.push(batch(1));
    s.stream.push(batch(2));
    (await Promise.all(reads)).forEach((events, i) => {
      results[`${i % 2 ? 'relayed' : 'direct'} stream`][withIds(events).map((e) => e.id).join() === '1,2' ? 'ok' : 'wrong']++;
    });
    expect(results).toEqual({ 'direct file': { ok: 5, wrong: 0 }, 'relayed file': { ok: 5, wrong: 0 }, 'direct stream': { ok: 10, wrong: 0 }, 'relayed stream': { ok: 10, wrong: 0 } });
    // No cross-buyer data: a buyer's credential does not open another buyer's file, on either path.
    for (const path of ['direct', 'relayed'] as const) {
      const cross = await fetch(`${base(path)}/files/L2`, as('buyer-1'));
      expect([path, cross.status, (await cross.json()).reason]).toEqual([path, 403, 'wrong_listing']);
    }
  }, 30_000);
});

// Live finding 2026-12-02 (#1350): with a wrong relay secret the agent retried the 401 silently and the
// publisher's health said "ok", so the seller could not see why buyers got "publisher_offline".
describe('X-01 #1350 relay agent reports its connection state', () => {
  it('reports "refused" once when the relay rejects its secret, then "connected" after a working start', async () => {
    const s = await setup({}, { startAgent: false });
    const states: string[] = [];
    const wrong = new AbortController();
    cleanup.push(() => wrong.abort());
    void runAgent({ relayUrl: s.relay.origin, publisherId: 'PA', secret: 'not-the-relay-secret', localOrigin: s.pub.origin, signal: wrong.signal, onState: (st) => states.push(st) });
    await until(() => states.length > 0);
    await new Promise((r) => setTimeout(r, 1200)); // at least one retry: it must not report "refused" again
    wrong.abort();
    expect(states).toEqual(['refused']);
    expect(s.relayApp.online('PA')).toBe(false);

    const ok: string[] = [];
    const right = new AbortController();
    cleanup.push(() => right.abort());
    void runAgent({ relayUrl: s.relay.origin, publisherId: 'PA', secret: SECRET, localOrigin: s.pub.origin, signal: right.signal, onState: (st) => ok.push(st) });
    await until(() => ok.length > 0);
    expect(ok).toEqual(['connected']);
  });

  it('reports "unreachable" when the relay cannot be reached', async () => {
    const states: string[] = [];
    const stop = new AbortController();
    cleanup.push(() => stop.abort());
    void runAgent({ relayUrl: 'http://127.0.0.1:9', publisherId: 'PA', secret: SECRET, localOrigin: 'http://127.0.0.1:9', signal: stop.signal, onState: (st) => states.push(st) });
    await until(() => states.length > 0);
    expect(states).toEqual(['unreachable']);
  });

  it('the publisher health shows the relay state next to its own status', async () => {
    const m = fakeMarketplace();
    let relay = 'refused';
    const pub = await serve(createPublisher({ marketplace: m.api, file: () => null, stream: () => null, relayState: () => relay }));
    cleanup.push(pub.close);
    expect(await (await fetch(`${pub.origin}/health`)).json()).toEqual({ status: 'ok', relay: 'refused' });
    relay = 'connected';
    expect(await (await fetch(`${pub.origin}/health`)).json()).toEqual({ status: 'ok', relay: 'connected' });
    const plain = await serve(createPublisher({ marketplace: m.api, file: () => null, stream: () => null }));
    cleanup.push(plain.close);
    expect(await (await fetch(`${plain.origin}/health`)).json()).toEqual({ status: 'ok' }); // no relay path configured
  });
});

// Edge Studio ADR 0046: the relay can check publishers through a function (the marketplace) instead of a fixed list.
describe('X-01 #1350 relay with checked publisher credentials', () => {
  it('accepts an agent whose credential the check confirms, refuses others, and answers 503 when the check fails', async () => {
    const m = fakeMarketplace();
    let fail = false;
    const relayApp = createRelay({ marketplace: m.api, checkPublisher: async (id, secret) => { if (fail) throw new Error('marketplace down'); return id === 'PA' && secret === SECRET; }, pollMs: 200 });
    const relay = await serve(relayApp);
    cleanup.push(relay.close);
    const poll = (id: string, secret: string) => fetch(`${relay.origin}/agent/poll`, { headers: { Authorization: `Bearer ${secret}`, 'X-Publisher': id } });
    expect((await poll('PA', SECRET)).status).toBe(204);
    expect((await poll('PA', 'wrong-secret-wrong-secret-wrong')).status).toBe(401);
    expect((await poll('PB', SECRET)).status).toBe(401);
    fail = true;
    expect((await poll('PA', SECRET)).status).toBe(503);
  });
});

describe('A21 a bought file is saved under the name in the buyer\'s link', () => {
  it('names the download on the direct path and through the relay, and drops a name that is not safe', async () => {
    const file = join(dir, 'named.bin'); writeFileSync(file, randomBytes(1_000));
    const s = await setup({ 'L-FILE': file });
    const named = '?name=Home%20data%20reading.json';
    const direct = await fetch(`${s.pub.origin}/files/L-FILE${named}`, as('token-A'));
    expect([direct.status, direct.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="Home data reading.json"']);
    await direct.arrayBuffer();
    const relayed = await fetch(s.via(`/files/L-FILE${named}`), as('token-A'));
    expect([relayed.status, relayed.headers.get('content-disposition')]).toEqual([200, 'attachment; filename="Home data reading.json"']);
    await relayed.arrayBuffer();
    // Quotes, slashes, line breaks or a leading dot never reach the header: the file is still saved, unnamed.
    for (const bad of ['a%22b.csv', '..%2Fx.csv', 'x%0D%0ASet-Cookie%3A%20a.csv', '.hidden', 'x'.repeat(101)]) {
      for (const url of [`${s.pub.origin}/files/L-FILE?name=${bad}`, s.via(`/files/L-FILE?name=${bad}`)]) {
        const res = await fetch(url, as('token-A'));
        expect([res.status, res.headers.get('content-disposition')], `${url}`).toEqual([200, 'attachment']);
        await res.arrayBuffer();
      }
    }
  });
});
