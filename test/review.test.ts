import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { runAgent } from '../src/agent.js';
import { recheckInterval } from '../src/guard.js';
import { createPublisher } from '../src/publisher.js';
import { createRelay } from '../src/relay.js';
import { memorySource, type Batch } from '../src/stream.js';
import { fakeMarketplace, readEvents, serve, until, fetch, cancelUnread, withIds } from './helpers.js';

// Own tests from the security review of this repository (2026-11-17). Each one fails if its fix is removed.

const dir = mkdtempSync(join(tmpdir(), 'delivery-review-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cleanup: (() => unknown)[] = [];
afterEach(async () => { await cancelUnread(); for (const c of cleanup.splice(0).reverse()) await c(); });
const as = (token: string, extra: Record<string, string> = {}) => ({ headers: { Authorization: `Bearer ${token}`, ...extra } });
const batch = (n: number, size = 1): Batch => ({ batchId: n, from: 'a', to: 'b', records: [{ record_id: `r${n}`, timestamp_utc: '2026-11-16T12:00:00Z', n, pad: 'x'.repeat(size) }] });
const FILE = join(dir, 'f.bin'); const BYTES = randomBytes(300_000); writeFileSync(FILE, BYTES);
const SECRET = { PA: 'relay-secret-of-publisher-pa-0001', PB: 'relay-secret-of-publisher-pb-0002' };
const LOCAL = 'local-relay-secret';
const quiet = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function seller(m = fakeMarketplace(), opts: { recheckMs?: number; maxStreams?: number; files?: Record<string, string> } = {}) {
  const stream = memorySource('SRC-V');
  const files: Record<string, string> = opts.files ?? { 'L-FILE': FILE };
  const pub = await serve(createPublisher({ marketplace: m.api, relaySecret: LOCAL, recheckMs: opts.recheckMs, maxStreamsPerCredential: opts.maxStreams,
    file: (id) => files[id] ? { path: files[id], fingerprint: 'f'.repeat(64) } : null, stream: (id) => id === 'L-STREAM' ? stream : null }));
  cleanup.push(pub.close);
  return { m, stream, origin: pub.origin };
}
async function relayFor(m: ReturnType<typeof fakeMarketplace>, agents: Partial<Record<'PA' | 'PB', string>>, opts: { recheckMs?: number; jobTimeoutMs?: number; maxOpen?: number } = {}) {
  const app = createRelay({ marketplace: m.api, publishers: SECRET, pollMs: 300, jobTimeoutMs: opts.jobTimeoutMs ?? 1500, recheckMs: opts.recheckMs, maxOpenPerCredential: opts.maxOpen });
  const relay = await serve(app);
  cleanup.push(relay.close);
  for (const [id, localOrigin] of Object.entries(agents)) {
    const stop = new AbortController();
    void runAgent({ relayUrl: relay.origin, publisherId: id, secret: SECRET[id as 'PA'], localOrigin: localOrigin!, localSecret: LOCAL, signal: stop.signal });
    cleanup.push(() => stop.abort());
    await until(() => app.online(id));
  }
  return { app, origin: relay.origin };
}

describe('review: when a file counts as delivered', () => {
  it('not on HEAD, not on a part; only when the ranges received add up to the whole file, and then once', async () => {
    const s = await seller();
    const size = BYTES.length;
    const head = await fetch(`${s.origin}/files/L-FILE`, { method: 'HEAD', ...as('token-A') });
    expect([head.status, head.headers.get('content-length')]).toEqual([200, String(size)]);
    await (await fetch(`${s.origin}/files/L-FILE`, as('token-A', { Range: 'bytes=-1' }))).arrayBuffer(); // only the last byte
    await (await fetch(`${s.origin}/files/L-FILE`, as('token-A', { Range: `bytes=0-${size - 3}` }))).arrayBuffer(); // all but two bytes
    await quiet(50);
    expect(s.m.confirmed).toEqual([]);
    await (await fetch(`${s.origin}/files/L-FILE`, as('token-A', { Range: `bytes=${size - 2}-${size - 2}` }))).arrayBuffer(); // the missing byte
    await until(() => s.m.confirmed.length === 1);
    expect(s.m.confirmed).toEqual(['token-A']);
    // Another credential's parts do not count towards this one.
    s.m.entitled.add('token-C');
    await (await fetch(`${s.origin}/files/L-FILE`, as('token-C', { Range: 'bytes=0-9' }))).arrayBuffer();
    await quiet(50);
    expect(s.m.confirmed).toEqual(['token-A']);
    expect(head.headers.get('content-disposition')).toBe('attachment');
  });

  it('through the relay: counted only after the relay confirms the buyer got all of it; a buyer who leaves gets no "delivered"', async () => {
    const s = await seller();
    const r = await relayFor(s.m, { PA: s.origin });
    const ok = await fetch(`${r.origin}/p/PA/files/L-FILE`, as('token-A'));
    expect((await ok.arrayBuffer()).byteLength).toBe(BYTES.length);
    await until(() => s.m.confirmed.length === 1);
    expect(s.m.confirmed).toEqual(['token-A']);
    // The buyer disconnects part-way through a large file: the seller's agent may have read all of it locally,
    // but the buyer does not have it, so it is not a delivery.
    const big = join(dir, 'big-relay.bin'); writeFileSync(big, randomBytes(40 * 1024 * 1024));
    const s2 = await seller(s.m, { files: { 'L-BIG': big } });
    const r2 = await relayFor(s.m, { PA: s2.origin });
    s.m.entitled.add('token-D');
    const ctl = new AbortController();
    const part = await fetch(`${r2.origin}/p/PA/files/L-BIG`, { ...as('token-D'), signal: ctl.signal });
    await part.body!.getReader().read(); // the first piece arrives, then the buyer is gone
    ctl.abort();
    await until(() => r2.app.stats().open === 0, 5000);
    await quiet(300);
    expect(s.m.confirmed).toEqual(['token-A']);
    await until(() => r.app.stats().open === 0);
    expect(r.app.stats().open).toBe(0);
    // Nobody but the seller's own agent can claim a relayed delivery.
    expect((await fetch(`${s.origin}/relay-ack/whatever`, { method: 'POST' })).status).toBe(403);
    expect((await fetch(`${s.origin}/relay-ack/whatever`, { method: 'POST', headers: { 'X-Relay-Secret': 'guess' } })).status).toBe(403);
  });
});

describe('second review: holes left by the first round of fixes', () => {
  // A raw HTTP exchange that keeps the connection open, as curl or a link previewer does.
  const raw = async (origin: string, request: string, waitMs = 400) => {
    const { connect } = await import('node:net');
    return new Promise<string>((resolve) => {
      let got = '';
      const socket = connect(Number(new URL(origin).port), '127.0.0.1', () => socket.write(request));
      socket.on('data', (d) => { got += d.toString('latin1'); });
      socket.on('error', () => {});
      setTimeout(() => { socket.destroy(); resolve(got); }, waitMs);
    });
  };

  it('HEAD through the relay delivers nothing and confirms nothing, even when the client keeps the connection open', async () => {
    const s = await seller();
    const r = await relayFor(s.m, { PA: s.origin });
    const wire = await raw(r.origin, 'HEAD /p/PA/files/L-FILE HTTP/1.1\r\nHost: relay\r\nAuthorization: Bearer token-A\r\n\r\n');
    expect(wire).toContain('HTTP/1.1 405');
    await quiet(200);
    expect([s.m.confirmed, r.app.stats().jobs]).toEqual([[], 0]);
    expect((await fetch(`${r.origin}/p/PA/files/L-FILE`, { method: 'POST', ...as('token-A') })).status).toBe(404);
  });

  it('a reconnect with a large backlog works, and a dropped slow reader does not use up the credential\'s places', async () => {
    const s = await seller(undefined, { maxStreams: 3 });
    for (let n = 1; n <= 6; n++) s.stream.push(batch(n, 1024 * 1024)); // 6 MiB held for replay
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A', { 'Last-Event-ID': '0' }));
      expect(res.status, `attempt ${attempt}`).toBe(200);
      const events = withIds(await readEvents(res, (e) => withIds(e).length === 6, 5000));
      expect(events.map((e) => e.id), `attempt ${attempt}`).toEqual(['1', '2', '3', '4', '5', '6']);
    }
    await until(() => s.stream.subscribers() === 0);
    // A reader who then stops reading is still dropped, and their place is given back.
    const stuck = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'));
    await until(() => s.stream.subscribers() === 1);
    for (let n = 7; n <= 46; n++) s.stream.push(batch(n, 1024 * 1024));
    await until(() => s.stream.subscribers() === 0);
    await stuck.body?.cancel().catch(() => {});
    expect((await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'))).status).toBe(200);
  }, 30_000);

  it('the relay\'s per-credential limit holds when many requests arrive while the marketplace is still being asked', async () => {
    const m = fakeMarketplace();
    const s = await seller(m);
    const r = await relayFor(m, { PA: s.origin }, { maxOpen: 2 });
    m.delayMs = 100;
    const all = await Promise.all(Array.from({ length: 12 }, () => fetch(`${r.origin}/p/PA/streams/L-STREAM`, as('token-A'))));
    expect(all.filter((x) => x.status === 200)).toHaveLength(2);
    expect(all.filter((x) => x.status === 429)).toHaveLength(10);
    await Promise.all(all.map((x) => x.body?.cancel().catch(() => {})));
    await until(() => r.app.stats().open === 0);
    // Refused and finished requests give their place back.
    m.delayMs = 0;
    expect((await fetch(`${r.origin}/p/PA/files/L-FILE`, as('token-A'))).status).toBe(200);
  });

  it('a quiet relayed stream is kept open by keep-alive lines instead of being cut as idle', async () => {
    const m = fakeMarketplace();
    const stream = memorySource('SRC-V');
    const pub = await serve(createPublisher({ marketplace: m.api, keepaliveMs: 100, file: () => null, stream: () => stream }));
    const app = createRelay({ marketplace: m.api, publishers: SECRET, pollMs: 300, idleMs: 400 });
    const relay = await serve(app);
    const stop = new AbortController();
    void runAgent({ relayUrl: relay.origin, publisherId: 'PA', secret: SECRET.PA, localOrigin: pub.origin, signal: stop.signal });
    cleanup.push(() => stop.abort(), relay.close, pub.close);
    await until(() => app.online('PA'));
    const res = await fetch(`${relay.origin}/p/PA/streams/L-STREAM`, as('token-A'));
    const reading = readEvents(res, (e) => withIds(e).length === 1, 3000);
    await quiet(1200); // three times the idle limit, with no batch at all
    stream.push(batch(1));
    expect((await reading).map((e) => [e.event, e.id])).toEqual([['manifest', null], ['record', '1']]);
  });

  it('a download resumed with a fresh link for the same purchase still adds up; a shrunken or empty file is handled', async () => {
    const m = fakeMarketplace();
    // Two links of the same purchase, shaped like the marketplace's (payload.signature); a third from another purchase.
    const link = (entitlementId: string, n: number) => `${Buffer.from(JSON.stringify({ entitlementId, n })).toString('base64url')}.${'s'.repeat(40)}${n}`;
    const [first, fresh, other] = [link('ent-1', 1), link('ent-1', 2), link('ent-2', 3)];
    for (const t of [first, fresh, other]) m.entitled.add(t);
    const s = await seller(m);
    const half = BYTES.length / 2;
    await (await fetch(`${s.origin}/files/L-FILE`, as(first, { Range: `bytes=0-${half - 1}` }))).arrayBuffer();
    await (await fetch(`${s.origin}/files/L-FILE`, as(other, { Range: `bytes=${half}-` }))).arrayBuffer(); // another purchase: does not count
    await quiet(50);
    expect(m.confirmed).toEqual([]);
    await (await fetch(`${s.origin}/files/L-FILE`, as(fresh, { Range: `bytes=${half}-` }))).arrayBuffer();
    await until(() => m.confirmed.length === 1);
    expect(m.confirmed).toEqual([fresh]); // confirmed with the link that is still valid
    // An empty file cannot be offered.
    const empty = join(dir, 'empty.bin'); writeFileSync(empty, '');
    const { fileProblem } = await import('../src/publisher.js');
    expect(fileProblem(empty)).toBe('empty');
    // An empty relay secret is no secret.
    const open = await serve(createPublisher({ marketplace: m.api, relaySecret: '', file: () => null, stream: () => null }));
    cleanup.push(open.close);
    expect((await fetch(`${open.origin}/relay-ack/x`, { method: 'POST', headers: { 'X-Relay-Secret': '' } })).status).toBe(403);
  });
});

describe('third review', () => {
  it('a download made of very many pieces is either refused up front or counted: bytes already sent are never forgotten', async () => {
    const f = join(dir, 'pieces.bin'); const bytes = randomBytes(13_000); writeFileSync(f, bytes);
    const s = await seller(undefined, { files: { 'L-P': f } });
    const got = Buffer.alloc(13_000);
    let refused = 0;
    // 130 pieces of 100 bytes: the even-numbered ones first (65 separate pieces), then the odd ones.
    for (const parity of [0, 1]) for (let i = parity; i < 130; i += 2) {
      const res = await fetch(`${s.origin}/files/L-P`, as('token-A', { Range: `bytes=${i * 100}-${i * 100 + 99}` }));
      if (res.status === 206) Buffer.from(await res.arrayBuffer()).copy(got, i * 100); else { refused++; expect([res.status, await res.json()]).toEqual([429, { error: 'too_many_ranges' }]); }
    }
    // The 65th separate piece was refused, so this buyer does not hold the whole file through that route...
    expect(refused).toBeGreaterThan(0);
    expect(got.equals(bytes)).toBe(false);
    expect(s.m.confirmed).toEqual([]);
    // ...and what was sent is still on record: fetching the refused piece in a way that joins its neighbours completes it.
    const rest = await fetch(`${s.origin}/files/L-P`, as('token-A'));
    expect(rest.status).toBe(200);
    await rest.arrayBuffer();
    await until(() => s.m.confirmed.length === 1);
    expect(s.m.confirmed).toEqual(['token-A']);
  });

  it('a relay cut that lands in the middle of a batch still delivers the "end" notice as its own event', async () => {
    const m = fakeMarketplace();
    // A seller-side service that writes half an event and then stalls.
    const half = await serve((_req: any, res: any) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(': connected\n\nid: 2\nevent: batch\ndata: {"manifest":{"batchId":2},"records":[{"n":2,"pad":"xxxx');
    });
    cleanup.push(half.close);
    const r = await relayFor(m, { PA: half.origin }, { recheckMs: 25 });
    const res = await fetch(`${r.origin}/p/PA/streams/L-STREAM`, as('token-A'));
    const reading = readEvents(res, (e) => e.some((x) => x.event === 'end'), 3000);
    await quiet(100);
    m.entitled.delete('token-A');
    const events = await reading;
    expect([events.at(-1)!.event, JSON.parse(events.at(-1)!.data)]).toEqual(['end', { reason: 'not_entitled' }]);
  });

  it('a replaced file starts afresh: old parts never complete the new file, and never lock the buyer out', async () => {
    const m = fakeMarketplace();
    const f = join(dir, 'v.bin'); writeFileSync(f, randomBytes(10_000));
    let fingerprint = 'a'.repeat(64);
    const pub = await serve(createPublisher({ marketplace: m.api, file: () => ({ path: f, fingerprint }), stream: () => null }));
    cleanup.push(pub.close);
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: 'bytes=0-4999' }))).arrayBuffer(); // first half of version 1
    // The seller republishes a file of the same size (a new fingerprint). The second half of it does not make a delivery.
    writeFileSync(f, randomBytes(10_000)); fingerprint = 'b'.repeat(64);
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: 'bytes=5000-9999' }))).arrayBuffer();
    await quiet(50);
    expect(m.confirmed).toEqual([]);
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: 'bytes=0-4999' }))).arrayBuffer();
    await until(() => m.confirmed.length === 1);
    expect(m.confirmed).toEqual(['token-A']);
    // 64 scattered pieces of a big file, then the file is replaced by a smaller one: the buyer is not refused.
    writeFileSync(f, randomBytes(20_000)); fingerprint = 'c'.repeat(64);
    for (let i = 0; i < 64; i++) await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: `bytes=${10_000 + i * 100}-${10_000 + i * 100 + 49}` }))).arrayBuffer();
    writeFileSync(f, randomBytes(5_000)); fingerprint = 'd'.repeat(64);
    const whole = await fetch(`${pub.origin}/files/L`, as('token-A'));
    expect([whole.status, (await whole.arrayBuffer()).byteLength]).toEqual([200, 5_000]);
    await until(() => m.confirmed.length === 2);
    expect(m.confirmed).toHaveLength(2);
  });

  it('a late acknowledgement for a piece of the old file does not wipe progress on the new one', async () => {
    const m = fakeMarketplace();
    const f = join(dir, 'late.bin'); writeFileSync(f, randomBytes(10_000));
    let fingerprint = 'a'.repeat(64);
    const pub = await serve(createPublisher({ marketplace: m.api, relaySecret: LOCAL, file: () => ({ path: f, fingerprint }), stream: () => null }));
    cleanup.push(pub.close);
    const relayed = { 'X-Relay-Secret': LOCAL, 'X-Relay-Job': '11111111-1111-1111-1111-111111111111' };
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { ...relayed, Range: 'bytes=0-99' }))).arrayBuffer(); // a piece of version 1, not yet acknowledged
    writeFileSync(f, randomBytes(10_000)); fingerprint = 'b'.repeat(64); // replaced, same size
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: 'bytes=0-4999' }))).arrayBuffer();
    expect((await fetch(`${pub.origin}/relay-ack/11111111-1111-1111-1111-111111111111`, { method: 'POST', headers: { 'X-Relay-Secret': LOCAL } })).status).toBe(200);
    await (await fetch(`${pub.origin}/files/L`, as('token-A', { Range: 'bytes=5000-9999' }))).arrayBuffer();
    await until(() => m.confirmed.length === 1);
    expect(m.confirmed).toEqual(['token-A']);
  });

  it('stream connection places are counted per purchase, not per link', async () => {
    const m = fakeMarketplace();
    const link = (n: number) => `${Buffer.from(JSON.stringify({ entitlementId: 'ent-9', n })).toString('base64url')}.${'s'.repeat(40)}${n}`;
    for (let n = 1; n <= 3; n++) m.entitled.add(link(n));
    const s = await seller(m, { maxStreams: 2 });
    const open = [await fetch(`${s.origin}/streams/L-STREAM`, as(link(1))), await fetch(`${s.origin}/streams/L-STREAM`, as(link(2)))];
    expect([...open.map((x) => x.status), (await fetch(`${s.origin}/streams/L-STREAM`, as(link(3)))).status]).toEqual([200, 200, 429]);
  });
});

describe('review: the relay never hands a credential to the wrong seller', () => {
  it('a listing of seller PB requested through seller PA is refused at the relay; PA\'s agent never sees the credential', async () => {
    const m = fakeMarketplace();
    m.sellerOf['L-OF-PB'] = 'PB';
    m.entitled.add('buyer-of-pb');
    const pbFile = join(dir, 'pb.bin'); writeFileSync(pbFile, randomBytes(1000));
    const pa = await seller(m);
    const pb = await seller(m, { files: { 'L-OF-PB': pbFile } });
    const r = await relayFor(m, { PA: pa.origin, PB: pb.origin });
    const wrong = await fetch(`${r.origin}/p/PA/files/L-OF-PB`, as('buyer-of-pb'));
    expect([wrong.status, await wrong.json()]).toEqual([403, { error: 'access_denied', reason: 'wrong_seller' }]);
    expect(r.app.stats().jobs).toBe(0); // nothing was handed to PA
    const right = await fetch(`${r.origin}/p/PB/files/L-OF-PB`, as('buyer-of-pb'));
    expect([right.status, (await right.arrayBuffer()).byteLength]).toEqual([200, 1000]);
    // One seller's agent cannot answer another seller's job.
    m.delayMs = 0;
    const pending = fetch(`${r.origin}/p/PB/files/L-OF-PB`, as('buyer-of-pb', { Range: 'bytes=0-0' }));
    await (await pending).arrayBuffer();
    const steal = await fetch(`${r.origin}/agent/respond/00000000-0000-0000-0000-000000000000`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET.PA}`, 'X-Publisher': 'PA', 'X-Relay-Status': '200' }, body: 'x' });
    expect(steal.status).toBe(404);
    // A seller's own service refuses a listing it does not offer before using the credential for anything.
    const before = m.checks.length;
    expect((await fetch(`${pa.origin}/files/L-OF-PB`, as('buyer-of-pb'))).status).toBe(404);
    expect((await fetch(`${pa.origin}/streams/L-OF-PB`, as('buyer-of-pb'))).status).toBe(404);
    expect(m.checks.length).toBe(before);
    for (const name of ['constructor', '__proto__']) expect((await fetch(`${r.origin}/agent/poll`, { headers: { Authorization: 'Bearer x', 'X-Publisher': name } })).status, name).toBe(401);
  });
});

describe('review: what a seller\'s agent sends is boxed in', () => {
  // A hand-driven agent: takes the next job and answers it with whatever the test says.
  async function rogue(relayOrigin: string, answer: (jobId: string) => { headers: Record<string, string>; body: string }) {
    const auth = { Authorization: `Bearer ${SECRET.PA}`, 'X-Publisher': 'PA' };
    const job = await (await fetch(`${relayOrigin}/agent/poll`, { headers: auth })).json() as { id: string };
    const a = answer(job.id);
    return fetch(`${relayOrigin}/agent/respond/${job.id}`, { method: 'POST', headers: { ...auth, ...a.headers }, body: a.body });
  }
  const start = async () => {
    const m = fakeMarketplace();
    const app = createRelay({ marketplace: m.api, publishers: SECRET, pollMs: 2000, jobTimeoutMs: 1500 });
    const relay = await serve(app);
    cleanup.push(relay.close);
    return { m, app, origin: relay.origin };
  };

  it('more bytes than announced never reach the buyer, and each relayed response closes its connection', async () => {
    const r = await start();
    const agent = rogue(r.origin, () => ({ headers: { 'X-Relay-Status': '200', 'X-Relay-Headers': JSON.stringify({ 'content-length': '5', 'content-type': 'text/html' }) }, body: 'helloHTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nFORGED' })).catch(() => null); // the relay drops this upload
    // The buyer's side is read as raw bytes off the connection, the way a proxy in front would see it.
    const { connect } = await import('node:net');
    const { port } = new URL(r.origin);
    const wire = await new Promise<string>((resolve) => {
      let got = '';
      const socket = connect(Number(port), '127.0.0.1', () => socket.write('GET /p/PA/files/L-FILE HTTP/1.1\r\nHost: relay\r\nAuthorization: Bearer token-A\r\n\r\n'));
      socket.on('data', (d) => { got += d.toString('latin1'); });
      socket.on('close', () => resolve(got));
      socket.on('error', () => resolve(got));
    });
    expect(wire).toContain('HTTP/1.1 200');
    expect(wire).not.toContain('FORGED'); // nothing beyond the announced five bytes was put on the buyer's connection
    expect(wire.toLowerCase()).toContain('connection: close');
    expect(wire.toLowerCase()).toContain('x-content-type-options: nosniff');
    expect(wire.toLowerCase()).toContain('content-disposition: attachment');
    await agent;
  });

  it('a malformed response description gives the buyer a prompt 502, not a hang', async () => {
    for (const bad of [{ 'X-Relay-Status': '200', 'X-Relay-Headers': JSON.stringify({ 'content-type': 'a\r\nSet-Cookie: x=1' }) }, { 'X-Relay-Status': '200', 'X-Relay-Headers': JSON.stringify({ 'content-length': 'many' }) }, { 'X-Relay-Status': '99', 'X-Relay-Headers': 'null' }]) {
      const r = await start();
      const agent = rogue(r.origin, () => ({ headers: bad, body: 'x' }));
      const t0 = Date.now();
      const res = await fetch(`${r.origin}/p/PA/files/L-FILE`, as('token-A'));
      expect([res.status, await res.json(), Date.now() - t0 < 1000]).toEqual([502, { error: 'bad_publisher_response' }, true]);
      expect((await agent).status).toBe(400);
      expect(r.app.stats().open).toBe(0);
    }
  });

  it('errors are answered without stack traces or paths', async () => {
    const s = await seller();
    const r = await start();
    for (const url of [`${s.origin}/files/%E0%A4%A`, `${r.origin}/p/PA/files/%E0%A4%A`]) {
      const res = await fetch(url, as('token-A'));
      const text = await res.text();
      expect([res.status, text]).toEqual([400, '{"error":"bad_request"}']);
    }
  });
});

describe('review: nothing is left behind, and nobody can make a machine hold their backlog', () => {
  it('a buyer who leaves while the marketplace is being asked leaves no subscription, timer or job', async () => {
    const m = fakeMarketplace();
    m.delayMs = 120;
    const s = await seller(m, { recheckMs: 20 });
    const r = await relayFor(m, { PA: s.origin }, { recheckMs: 20 });
    for (const url of [`${s.origin}/streams/L-STREAM`, `${r.origin}/p/PA/streams/L-STREAM`, `${r.origin}/p/PA/files/L-FILE`]) {
      const ctl = new AbortController();
      const req = fetch(url, { ...as('token-A'), signal: ctl.signal }).catch(() => null);
      await quiet(30);
      ctl.abort();
      await req;
    }
    await quiet(400);
    const checksAfter = m.checks.length;
    await quiet(300);
    expect([s.stream.subscribers(), r.app.stats().open, m.checks.length]).toEqual([0, 0, checksAfter]); // and no timer keeps asking
  });

  it('a stream subscriber who does not read is disconnected instead of being buffered for; ended streams release their subscription', async () => {
    const s = await seller(undefined, { recheckMs: 25 });
    const res = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'));
    await until(() => s.stream.subscribers() === 1);
    for (let n = 1; n <= 40; n++) s.stream.push(batch(n, 1024 * 1024)); // 40 MiB while the buyer reads nothing
    await until(() => s.stream.subscribers() === 0);
    expect(s.stream.subscribers()).toBe(0);
    await res.body?.cancel().catch(() => {});
    // A revoked stream releases its subscription too: later batches go nowhere.
    const again = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'));
    const reading = readEvents(again, (e) => e.some((x) => x.event === 'end'));
    await until(() => s.stream.subscribers() === 1);
    s.m.entitled.delete('token-A');
    await reading;
    expect(s.stream.subscribers()).toBe(0);
  });

  // The marketplace's rules (docs/IMPLEMENTATION-RULES-FINAL.md §3 there): at most 3 concurrent connections per
  // subscription, by default.
  it('a subscription holds at most 3 stream connections at once by default', async () => {
    const s = await seller();
    const open = [];
    for (let i = 0; i < 3; i++) open.push(await fetch(`${s.origin}/streams/L-STREAM`, as('token-A')));
    const fourth = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'));
    expect([open.map((r) => r.status), fourth.status, await fourth.json()]).toEqual([[200, 200, 200], 429, { error: 'too_many_streams' }]);
    for (const r of open) await r.body!.cancel();
  });

  it('one credential cannot open stream connections or relay requests without limit', async () => {
    const s = await seller(undefined, { maxStreams: 2 });
    const open = [await fetch(`${s.origin}/streams/L-STREAM`, as('token-A')), await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'))];
    const third = await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'));
    expect([open.map((r) => r.status), third.status, await third.json()]).toEqual([[200, 200], 429, { error: 'too_many_streams' }]);
    await open[0].body!.cancel();
    await until(() => s.stream.subscribers() === 1);
    expect((await fetch(`${s.origin}/streams/L-STREAM`, as('token-A'))).status).toBe(200); // a closed one frees its place
    // The relay has its own limit per credential.
    const other = await seller();
    const r = await relayFor(other.m, { PA: other.origin }, { maxOpen: 1 });
    const first = await fetch(`${r.origin}/p/PA/streams/L-STREAM`, as('token-A'));
    const second = await fetch(`${r.origin}/p/PA/files/L-FILE`, as('token-A'));
    expect([first.status, second.status, await second.json()]).toEqual([200, 429, { error: 'too_many_requests' }]);
    await first.body!.cancel();
  });
});

describe('review: revocation at the relay itself, and the 30-second ceiling', () => {
  it('the relay cuts a relayed stream on its own re-check, even if the seller\'s service keeps sending', async () => {
    const m = fakeMarketplace();
    // A seller-side service that never checks anything again and never stops.
    const lax = await serve((_req: any, res: any) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(': connected\n\n');
      const t = setInterval(() => res.write('id: 1\nevent: batch\ndata: {}\n\n'), 20);
      res.on('close', () => clearInterval(t));
    });
    cleanup.push(lax.close);
    const r = await relayFor(m, { PA: lax.origin }, { recheckMs: 25 });
    const res = await fetch(`${r.origin}/p/PA/streams/L-STREAM`, as('token-A'));
    const reading = readEvents(res, (e) => e.some((x) => x.event === 'end'), 3000);
    await quiet(120);
    m.entitled.delete('token-A');
    const events = await reading;
    expect([events.at(-1)!.event, JSON.parse(events.at(-1)!.data)]).toEqual(['end', { reason: 'not_entitled' }]);
    await until(() => r.app.stats().open === 0);
    // Revoked before the seller has answered at all: a plain refusal, not an empty success.
    const slow = await serve(() => { /* never answers */ });
    cleanup.push(slow.close);
    const m2 = fakeMarketplace();
    const r2 = await relayFor(m2, { PA: slow.origin }, { recheckMs: 25, jobTimeoutMs: 5000 });
    const p = fetch(`${r2.origin}/p/PA/streams/L-STREAM`, as('token-A'));
    await until(() => r2.app.stats().jobs === 1);
    m2.entitled.delete('token-A');
    const refused = await p;
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'access_denied', reason: 'not_entitled' }]);
  });

  it('the re-check interval can be shortened but never set above 30 s', () => {
    expect([recheckInterval(), recheckInterval(10 * 60_000), recheckInterval(30_001), recheckInterval(5_000), recheckInterval(0), recheckInterval(-5)]).toEqual([30_000, 30_000, 30_000, 5_000, 30_000, 30_000]);
  });

  it('TLS can be claimed only by a proxy on this machine; the relay has no code that writes to disk', () => {
    const none = { marketplace: fakeMarketplace().api, file: () => null, stream: () => null };
    expect(createPublisher(none).get('trust proxy')).toBe('loopback');
    expect(createRelay({ marketplace: none.marketplace, publishers: {} }).get('trust proxy')).toBe('loopback');
    for (const f of ['src/relay.ts', 'src/agent.ts']) expect(readFileSync(f, 'utf8'), f).not.toMatch(/node:fs|writeFile|createWriteStream|appendFile|console\.(log|info|debug)/);
  });
});
