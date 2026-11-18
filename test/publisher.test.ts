import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createPublisher, fileProblem, MAX_FILE_BYTES } from '../src/publisher.js';
import { fingerprintOf, memorySource, verifyBatch, type Batch } from '../src/stream.js';
import { fakeMarketplace, readEvents, serve, until, fetch, cancelUnread } from './helpers.js';

// The publisher's delivery service against a stand-in marketplace, over real local HTTP connections.
// Contract cases of FR-16 (#1346), FR-17 (#1347) and FR-13 (#1340). Local runs; the Staging run with a real
// publisher machine, TLS and the real marketplace is still outstanding.

const dir = mkdtempSync(join(tmpdir(), 'delivery-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const servers: { close(): Promise<void> }[] = [];
afterEach(async () => { await cancelUnread(); await Promise.all(servers.splice(0).map((s) => s.close())); });

// A publisher with one file (L-FILE) and one stream (L-STREAM).
const FILE = join(dir, 'file-orig.bin');
const BYTES = randomBytes(300_000);
writeFileSync(FILE, BYTES);
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
async function publisher(opts: { recheckMs?: number; requireTls?: boolean; files?: Record<string, string> } = {}) {
  const m = fakeMarketplace();
  const stream = memorySource('SRC-V', 3);
  const files: Record<string, string> = { 'L-FILE': FILE, ...opts.files };
  const app = createPublisher({
    marketplace: m.api, recheckMs: opts.recheckMs, requireTls: opts.requireTls,
    file: (id) => files[id] ? { path: files[id], fingerprint: 'f'.repeat(64) } : null,
    stream: (id) => id === 'L-STREAM' ? stream : null,
  });
  const s = await serve(app);
  servers.push(s);
  return { m, stream, origin: s.origin };
}
const as = (token: string, extra: Record<string, string> = {}) => ({ headers: { Authorization: `Bearer ${token}`, ...extra } });
const batch = (n: number, proofRef?: string): Batch => ({ batchId: n, from: `2026-11-16T12:0${n}:00Z`, to: `2026-11-16T12:0${n}:59Z`, records: [{ t: n, vibration: 0.1 * n }, { t: n + 0.5, vibration: 0.2 }], proofRef });

describe('FR-16 file delivery at the seller boundary', () => {
  it('TC-FR16-03 Unentitled request denied at seller: seller boundary denies (401/403)', async () => {
    const p = await publisher();
    const none = await fetch(`${p.origin}/files/L-FILE`);
    expect([none.status, await none.json()]).toEqual([401, { error: 'credential_required' }]);
    const b = await fetch(`${p.origin}/files/L-FILE`, as('token-B'));
    expect([b.status, await b.json()]).toEqual([403, { error: 'access_denied', reason: 'not_entitled' }]);
    // The marketplace was asked about exactly this credential and this listing; the seller decided nothing itself.
    expect(p.m.checks).toEqual([{ token: 'token-B', listingId: 'L-FILE' }]);
    // If the marketplace cannot be asked, nobody gets in.
    p.m.down = true;
    expect((await fetch(`${p.origin}/files/L-FILE`, as('token-A'))).status).toBe(503);
    expect(p.m.confirmed).toEqual([]);
  });

  it('TC-FR16-04 Download link not shareable: a link works only while the marketplace allows it; expiry per D-04', async () => {
    const p = await publisher();
    // The emailed-style link form (?token=) is accepted too, and is checked the same way.
    const ok = await fetch(`${p.origin}/files/L-FILE?token=token-A`);
    expect(ok.status).toBe(200);
    await ok.arrayBuffer();
    const expired = await fetch(`${p.origin}/files/L-FILE?token=token-expired`);
    expect([expired.status, await expired.json()]).toEqual([403, { error: 'access_denied', reason: 'expired_token' }]);
    // A link is bound to one product: A's link for L-FILE does not open another listing of the same seller.
    const other = await publisher({ files: { 'L-OTHER': FILE } });
    other.m.only['token-A'] = 'L-FILE';
    const cross = await fetch(`${other.origin}/files/L-OTHER?token=token-A`);
    expect([cross.status, await cross.json()]).toEqual([403, { error: 'access_denied', reason: 'wrong_listing' }]);
    expect((await fetch(`${other.origin}/files/L-FILE?token=token-A`)).status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store'); // no proxy or browser may keep a copy to share
  });

  it('TC-FR16-05 Transport encrypted: plain HTTP is refused before the access check and carries no payload', async () => {
    const p = await publisher({ requireTls: true });
    const plain = await fetch(`${p.origin}/files/L-FILE`, as('token-A'));
    expect([plain.status, await plain.json()]).toEqual([400, { error: 'tls_required' }]);
    expect(p.m.checks).toEqual([]);
    // Behind the TLS proxy (which reports the original scheme) the same request is served.
    const tls = await fetch(`${p.origin}/files/L-FILE`, as('token-A', { 'X-Forwarded-Proto': 'https' }));
    expect(tls.status).toBe(200);
    await tls.arrayBuffer();
  });

  it('TC-FR16-07 Interrupted download resume/retry: completes; integrity verifiable', async () => {
    const p = await publisher();
    // The connection drops at 50%.
    const half = BYTES.length / 2;
    const first = await fetch(`${p.origin}/files/L-FILE`, as('token-A', { Range: `bytes=0-${half - 1}` }));
    expect([first.status, first.headers.get('content-range')]).toEqual([206, `bytes 0-${half - 1}/${BYTES.length}`]);
    const part1 = new Uint8Array(await first.arrayBuffer());
    expect(p.m.confirmed).toEqual([]); // half a file is not a delivery
    // The buyer continues from where it stopped.
    const rest = await fetch(`${p.origin}/files/L-FILE`, as('token-A', { Range: `bytes=${half}-` }));
    expect(rest.status).toBe(206);
    const part2 = new Uint8Array(await rest.arrayBuffer());
    const whole = Buffer.concat([part1, part2]);
    expect(sha256(whole)).toBe(sha256(BYTES));
    expect(rest.headers.get('x-content-sha3-256')).toBe('f'.repeat(64)); // the attested fingerprint to verify against
    await until(() => p.m.confirmed.length === 1);
    expect(p.m.confirmed).toEqual(['token-A']); // delivered once, when the last byte went out
    // A range outside the file is refused cleanly.
    expect((await fetch(`${p.origin}/files/L-FILE`, as('token-A', { Range: `bytes=${BYTES.length}-` }))).status).toBe(416);
    // A download the buyer abandons is reported as interrupted, never as delivered.
    const ctl = new AbortController();
    const big = join(dir, 'big.bin'); writeFileSync(big, ''); truncateSync(big, 50 * 1024 * 1024);
    const q = await publisher({ files: { 'L-BIG': big } });
    const cut = await fetch(`${q.origin}/files/L-BIG`, { ...as('token-A'), signal: ctl.signal });
    await cut.body!.getReader().read();
    ctl.abort();
    await until(() => q.m.errors.length === 1);
    expect([q.m.errors, q.m.confirmed]).toEqual([[{ token: 'token-A', reason: 'interrupted' }], []]);
  });

  it('TC-FR16-08 Large file: 100 MB downloads successfully; 101 MB rejected before publication', async () => {
    const ok = join(dir, '100mb.bin'), over = join(dir, '101mb.bin');
    writeFileSync(ok, ''); truncateSync(ok, 100 * 1024 * 1024);
    writeFileSync(over, ''); truncateSync(over, 101 * 1024 * 1024);
    // The check a seller's file goes through before it can be offered.
    expect([fileProblem(ok), fileProblem(over), fileProblem(join(dir, 'nope')), MAX_FILE_BYTES]).toEqual([null, 'too_large', 'missing', 104_857_600]);
    const p = await publisher({ files: { 'L-100': ok, 'L-101': over } });
    const res = await fetch(`${p.origin}/files/L-100`, as('token-A'));
    let received = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) received += chunk.length;
    expect([res.status, received]).toEqual([200, 104_857_600]);
    await until(() => p.m.confirmed.length === 1);
    expect(p.m.confirmed).toEqual(['token-A']);
    // Even if a too-large file were configured, it is not served, and the failure is reported.
    const refused = await fetch(`${p.origin}/files/L-101`, as('token-A'));
    expect([refused.status, await refused.json()]).toEqual([413, { error: 'file_too_large' }]);
    expect(p.m.errors).toEqual([{ token: 'token-A', reason: 'file_too_large' }]);
  }, 30_000);
});

describe('FR-17 stream delivery at the publisher boundary', () => {
  it('TC-FR17-02 Unentitled connection refused: refused at publisher boundary', async () => {
    const p = await publisher();
    expect((await fetch(`${p.origin}/streams/L-STREAM`)).status).toBe(401);
    const b = await fetch(`${p.origin}/streams/L-STREAM`, as('token-B'));
    expect([b.status, b.headers.get('content-type')]).toEqual([403, 'application/json; charset=utf-8']); // no stream was opened
    expect(p.m.checks).toEqual([{ token: 'token-B', listingId: 'L-STREAM' }]);
  });

  it('TC-FR17-03 Records map to proof refs: manifest per batch (source, batch id, covered time range); deterministic mapping to proof; verification on delivered bytes', async () => {
    const p = await publisher();
    const res = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'));
    expect([res.status, res.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8']);
    p.stream.push(batch(1, 'integritas:uid:batch-1'));
    p.stream.push(batch(2)); // delivered before it is attested
    p.stream.push(batch(3, 'integritas:uid:batch-3'));
    const events = await readEvents(res, (e) => e.length === 3);
    expect(events.map((e) => [e.event, e.id])).toEqual([['batch', '1'], ['batch', '2'], ['batch', '3']]);
    const received = events.map((e) => {
      const records = e.data.slice(e.data.indexOf(',"records":') + 11, -1); // the records text exactly as delivered
      return { manifest: JSON.parse(e.data).manifest, records };
    });
    expect(received.map((r) => r.manifest)).toEqual([
      { source: 'SRC-V', batchId: 1, from: '2026-11-16T12:01:00Z', to: '2026-11-16T12:01:59Z', fingerprint: fingerprintOf(received[0].records), status: 'verified', proofRef: 'integritas:uid:batch-1' },
      { source: 'SRC-V', batchId: 2, from: '2026-11-16T12:02:00Z', to: '2026-11-16T12:02:59Z', fingerprint: fingerprintOf(received[1].records), status: 'unverified', proofRef: null },
      { source: 'SRC-V', batchId: 3, from: '2026-11-16T12:03:00Z', to: '2026-11-16T12:03:59Z', fingerprint: fingerprintOf(received[2].records), status: 'verified', proofRef: 'integritas:uid:batch-3' },
    ]);
    // The buyer verifies each batch on the bytes received, and gets the same answer every time.
    for (const r of received) expect([verifyBatch(r.records, r.manifest), verifyBatch(r.records, r.manifest)]).toEqual(['match', 'match']);
    expect(JSON.parse(received[0].records)).toEqual(batch(1).records);
  });

  it('TC-FR17-05 Altered batch fails verification', async () => {
    const p = await publisher();
    const res = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'));
    p.stream.push(batch(1, 'integritas:uid:batch-1'));
    const [e] = await readEvents(res, (x) => x.length === 1);
    const manifest = JSON.parse(e.data).manifest;
    const records = e.data.slice(e.data.indexOf(',"records":') + 11, -1);
    expect(verifyBatch(records, manifest)).toBe('match');
    expect(verifyBatch(records.replace('0.1', '0.2'), manifest)).toBe('mismatch'); // one value changed
    expect(verifyBatch(`${records} `, manifest)).toBe('mismatch'); // one byte added
    expect(verifyBatch(records, { fingerprint: 'not-a-fingerprint' })).toBe('mismatch');
  });

  it('TC-FR17-06 Expiry/revocation disconnects: active stream terminated and new requests refused within 60 s at the publisher boundary', async () => {
    const p = await publisher({ recheckMs: 25 }); // a short interval so the test does not wait
    const res = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'));
    p.stream.push(batch(1));
    const reading = readEvents(res, (e) => e.some((x) => x.event === 'end'));
    await until(() => p.m.checks.length >= 3); // the running stream keeps being asked about
    p.m.entitled.delete('token-A'); // revoked (or expired) at the marketplace
    const events = await reading;
    expect(events.map((e) => e.event)).toEqual(['batch', 'end']);
    expect(JSON.parse(events[1].data)).toEqual({ reason: 'not_entitled' });
    expect(p.stream.subscribers()).toBe(0); // nothing more can reach the old connection
    expect((await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'))).status).toBe(403); // and a new one is refused
    // In a deployment the interval can be shortened but never set above 30 s, so the cut-off is within 60 s.
    const slow = await publisher({ recheckMs: 10 * 60_000 });
    const t0 = Date.now();
    void fetch(`${slow.origin}/streams/L-STREAM`, as('token-A'));
    await until(() => slow.m.checks.length >= 1);
    expect(slow.m.checks.length).toBe(1);
    expect(Date.now() - t0).toBeLessThan(1000);
    // If the marketplace cannot be asked, a running stream ends as well.
    const q = await publisher({ recheckMs: 25 });
    const r2 = await fetch(`${q.origin}/streams/L-STREAM`, as('token-A'));
    q.m.down = true;
    const ended = await readEvents(r2, (e) => e.some((x) => x.event === 'end'));
    expect(JSON.parse(ended.at(-1)!.data)).toEqual({ reason: 'cannot_verify_access' });
  });

  it('TC-FR17-07 Stream encrypted in transit: a stream is never opened over plain HTTP', async () => {
    const p = await publisher({ requireTls: true });
    const plain = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'));
    expect([plain.status, await plain.json()]).toEqual([400, { error: 'tls_required' }]);
    expect(p.m.checks).toEqual([]); // refused before the credential is even looked at
    p.stream.push(batch(1)); // nothing is listening
    // Behind the TLS proxy the stream opens.
    const tls = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A', { 'X-Forwarded-Proto': 'https' }));
    expect([tls.status, tls.headers.get('content-type')]).toEqual([200, 'text/event-stream; charset=utf-8']);
    p.stream.push(batch(2));
    expect((await readEvents(tls, (e) => e.length === 1)).map((e) => e.id)).toEqual(['2']);
  });

  it('TC-FR17-08 Reconnect after seller blip: reconnects with same credentials; gap visible', async () => {
    const p = await publisher();
    const res = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A'));
    p.stream.push(batch(1));
    p.stream.push(batch(2));
    const seen = await readEvents(res, (e) => e.length === 2); // then the connection is lost
    // While the buyer is away, more batches are produced; the service holds only the last three.
    for (const n of [3, 4, 5, 6, 7]) p.stream.push(batch(n));
    const again = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A', { 'Last-Event-ID': seen.at(-1)!.id! }));
    expect(again.status).toBe(200); // same credential
    const events = await readEvents(again, (e) => e.length === 4);
    expect(events.map((e) => [e.event, e.id])).toEqual([['gap', null], ['batch', '5'], ['batch', '6'], ['batch', '7']]);
    expect(JSON.parse(events[0].data)).toEqual({ missingFrom: 3, missingTo: 4 }); // the buyer is told what is missing
    // Nothing lost: a reconnect with everything still held shows no gap.
    const near = await fetch(`${p.origin}/streams/L-STREAM`, as('token-A', { 'Last-Event-ID': '6' }));
    expect((await readEvents(near, (e) => e.length === 1)).map((e) => [e.event, e.id])).toEqual([['batch', '7']]);
  });
});

describe('FR-13 entitlement enforced by the seller delivery agent', () => {
  it('TC-FR13-28 Seller delivery agent enforces entitlement end-to-end: allowed, then denied within 60 s (against a stand-in marketplace)', async () => {
    const p = await publisher();
    const before = await fetch(`${p.origin}/files/L-FILE`, as('token-A'));
    expect(before.status).toBe(200);
    expect(sha256(new Uint8Array(await before.arrayBuffer()))).toBe(sha256(BYTES));
    p.m.entitled.delete('token-A'); // the operator revokes BUYER-A
    const after = await fetch(`${p.origin}/files/L-FILE`, as('token-A'));
    expect([after.status, await after.json()]).toEqual([403, { error: 'access_denied', reason: 'not_entitled' }]); // at once: every request is checked
    expect(p.m.checks).toHaveLength(2);
  });
});
