// The delivery service reports to the marketplace through Edge Studio (#1346, #1348 answers): it registers its
// public address per source at start (null: buyers use the relay) and sends a heartbeat every 30 s. Only Edge
// Studio holds the marketplace key, so these go to Edge Studio's local endpoints with a local shared secret.
import express from 'express';
import { describe, expect, it } from 'vitest';
import { startReporting } from '../src/report.js';
import { serve, until } from './helpers.js';

// A stand-in for Edge Studio's local endpoints, recording what arrives.
async function fakeEdgeStudio(failFirst = 0) {
  const calls: { method: string; path: string; auth: string | undefined; body: unknown }[] = [];
  let fail = failFirst;
  const app = express().use(express.json());
  app.use((req, res) => {
    calls.push({ method: req.method, path: req.path, auth: req.headers.authorization, body: req.body });
    if (fail-- > 0) return res.status(503).json({ error: 'marketplace_unavailable' });
    res.json({ ok: true });
  });
  return { calls, ...(await serve(app)) };
}

describe('Reporting to the marketplace through Edge Studio (#1346, #1348)', () => {
  it('own (#1346) registers the public address of every source at start, then heartbeats every interval with the last data time', async () => {
    const es = await fakeEdgeStudio();
    const stop = new AbortController();
    const last = new Date('2026-11-18T10:00:00Z');
    startReporting({ edgeStudioUrl: es.origin, secret: 'local-secret', sources: ['SRC-1', 'SRC/2'], publicUrl: 'https://pa.example.org', intervalMs: 20, lastDataAt: (id) => (id === 'SRC-1' ? last : null), signal: stop.signal });
    await until(() => es.calls.filter((c) => c.path.endsWith('/heartbeat')).length >= 4);
    stop.abort();
    // Each source: its address once (before its first heartbeat), never again.
    expect(es.calls.filter((c) => c.method === 'PUT').sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
      { method: 'PUT', path: '/api/marketplace/delivery/sources/SRC%2F2/address', auth: 'Bearer local-secret', body: { address: 'https://pa.example.org' } },
      { method: 'PUT', path: '/api/marketplace/delivery/sources/SRC-1/address', auth: 'Bearer local-secret', body: { address: 'https://pa.example.org' } },
    ]);
    for (const id of ['SRC-1', 'SRC%2F2']) expect(es.calls.findIndex((c) => c.path.includes(`/${id}/address`))).toBeLessThan(es.calls.findIndex((c) => c.path.includes(`/${id}/heartbeat`)));
    const beat = (id: string) => es.calls.find((c) => c.path === `/api/marketplace/delivery/sources/${id}/heartbeat`);
    expect(beat('SRC-1')).toEqual({ method: 'POST', path: '/api/marketplace/delivery/sources/SRC-1/heartbeat', auth: 'Bearer local-secret', body: { lastDataAt: last.toISOString() } });
    expect(beat('SRC%2F2')).toMatchObject({ body: {} });
    await es.close();
  });

  it('own (#1346) no public address registers null (buyers are sent to the relay); a failed call is tried again on the next beat', async () => {
    const es = await fakeEdgeStudio(3);
    const stop = new AbortController();
    startReporting({ edgeStudioUrl: es.origin, secret: 's', sources: ['SRC-1'], publicUrl: null, intervalMs: 20, signal: stop.signal });
    // The first 3 calls fail (address, heartbeat, address again); the next address is accepted and never sent again.
    await until(() => es.calls.filter((c) => c.path.endsWith('/heartbeat')).length >= 4);
    stop.abort();
    const puts = es.calls.map((c, i) => [c.method, i] as const).filter(([m]) => m === 'PUT').map(([, i]) => i);
    expect(es.calls[0]).toMatchObject({ method: 'PUT', body: { address: null } });
    // Calls 0 and 2 (both failed), then call 4 accepted; with at least four beats sent, no further PUT followed.
    expect(puts).toEqual([0, 2, 4]);
    await es.close();
  });

  it('own refuses an unsafe configuration: Edge Studio over plain http off this machine, or a public address that is not a plain https origin', () => {
    const base = { secret: 's', sources: ['S'], intervalMs: 30_000 };
    expect(() => startReporting({ ...base, edgeStudioUrl: 'http://edge.example.org', publicUrl: null })).toThrow(/EDGE_STUDIO_URL/);
    for (const publicUrl of ['http://pa.example.org', 'https://pa.example.org/x', 'https://u:p@pa.example.org']) {
      expect(() => startReporting({ ...base, edgeStudioUrl: 'http://127.0.0.1:3001', publicUrl }), publicUrl).toThrow(/PUBLIC_URL/);
    }
  });

  // Review 2026-11-18: one slow source must not delay the others' heartbeats past the 90 s offline limit.
  it('own (review) heartbeats for all sources go out together, at a fixed rate, even when one source hangs', async () => {
    const calls: string[] = [];
    const app = express().use(express.json());
    app.use((req, res) => { calls.push(req.path); if (req.path.includes('/SLOW/')) return; res.json({ ok: true }); }); // SLOW never answers
    const es = await serve(app);
    const stop = new AbortController();
    startReporting({ edgeStudioUrl: es.origin, secret: 's', sources: ['SLOW', 'A', 'B'], publicUrl: null, intervalMs: 40, callTimeoutMs: 400, signal: stop.signal });
    await until(() => calls.filter((p) => p.endsWith('/A/heartbeat')).length >= 3, 2_000);
    stop.abort();
    // Three beats for A arrived while SLOW's first calls were still hanging (400 ms): A was not held up by SLOW.
    expect(calls.filter((p) => p.endsWith('/A/heartbeat')).length).toBeGreaterThanOrEqual(3);
    await es.close();
  });

  it('own (review) a failing call is logged with its status, once per change, never with the secret', async () => {
    const es = await fakeEdgeStudio(1_000); // always 503
    const logs: string[] = [];
    const stop = new AbortController();
    startReporting({ edgeStudioUrl: es.origin, secret: 'top-secret-value', sources: ['SRC-1'], publicUrl: null, intervalMs: 10, signal: stop.signal, log: (m) => logs.push(m) });
    await until(() => es.calls.length >= 6);
    stop.abort();
    expect(logs).toEqual(['marketplace report PUT address for SRC-1 failed: HTTP 503', 'marketplace report POST heartbeat for SRC-1 failed: HTTP 503']);
    expect(logs.join(' ')).not.toContain('top-secret-value');
    await es.close();
  });

  it('own (review) the list of sources must be an array of names', () => {
    const base = { edgeStudioUrl: 'http://127.0.0.1:3001', secret: 's', publicUrl: null, intervalMs: 30_000 };
    for (const sources of ['SRC-1', [1], [''], null]) expect(() => startReporting({ ...base, sources: sources as never }), JSON.stringify(sources)).toThrow(/sources/);
  });
});

// Edge Studio ADR 0046: managed by Edge Studio, the sources can change while the service runs.
describe('Reporting sources that change (ADR 0046)', () => {
  it('reads the source list on every beat, so a source added later is reported without a restart', async () => {
    const es = await fakeEdgeStudio();
    const stop = new AbortController();
    let sources = ['SRC-1'];
    startReporting({ edgeStudioUrl: es.origin, secret: 's', sources: () => sources, publicUrl: null, intervalMs: 20, signal: stop.signal });
    await until(() => es.calls.some((c) => c.path.endsWith('/SRC-1/heartbeat')));
    sources = ['SRC-1', 'SRC-2'];
    await until(() => es.calls.some((c) => c.path.endsWith('/SRC-2/heartbeat')));
    stop.abort();
    expect(es.calls.some((c) => c.path.endsWith('/SRC-2/heartbeat'))).toBe(true);
    await es.close();
  });
});
