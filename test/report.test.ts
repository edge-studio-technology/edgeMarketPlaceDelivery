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
    expect(es.calls.slice(0, 2)).toEqual([
      { method: 'PUT', path: '/api/marketplace/delivery/sources/SRC-1/address', auth: 'Bearer local-secret', body: { address: 'https://pa.example.org' } },
      { method: 'PUT', path: '/api/marketplace/delivery/sources/SRC%2F2/address', auth: 'Bearer local-secret', body: { address: 'https://pa.example.org' } },
    ]);
    const beats = es.calls.filter((c) => c.path.endsWith('/heartbeat'));
    expect(beats[0]).toEqual({ method: 'POST', path: '/api/marketplace/delivery/sources/SRC-1/heartbeat', auth: 'Bearer local-secret', body: { lastDataAt: last.toISOString() } });
    expect(beats[1]).toMatchObject({ path: '/api/marketplace/delivery/sources/SRC%2F2/heartbeat', body: {} });
    await es.close();
  });

  it('own (#1346) no public address registers null (buyers are sent to the relay); a failed call is tried again on the next beat', async () => {
    const es = await fakeEdgeStudio(3);
    const stop = new AbortController();
    startReporting({ edgeStudioUrl: es.origin, secret: 's', sources: ['SRC-1'], publicUrl: null, intervalMs: 20, signal: stop.signal });
    await until(() => es.calls.filter((c) => c.path.endsWith('/address') && c.body && (c.body as { address: unknown }).address === null).length >= 2);
    stop.abort();
    expect(es.calls[0]).toMatchObject({ method: 'PUT', body: { address: null } });
    await es.close();
  });

  it('own refuses an unsafe configuration: Edge Studio over plain http off this machine, or a public address that is not a plain https origin', () => {
    const base = { secret: 's', sources: ['S'], intervalMs: 30_000 };
    expect(() => startReporting({ ...base, edgeStudioUrl: 'http://edge.example.org', publicUrl: null })).toThrow(/EDGE_STUDIO_URL/);
    for (const publicUrl of ['http://pa.example.org', 'https://pa.example.org/x', 'https://u:p@pa.example.org']) {
      expect(() => startReporting({ ...base, edgeStudioUrl: 'http://127.0.0.1:3001', publicUrl }), publicUrl).toThrow(/PUBLIC_URL/);
    }
  });
});
