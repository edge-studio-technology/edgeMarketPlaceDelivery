// FR-17 live streams fed from Edge Studio: the delivery service polls a source's new readings and turns each
// poll's readings into one batch of the stream (src/feed.ts). Edge Studio is a stand-in here.
import express from 'express';
import { describe, expect, it } from 'vitest';
import { startFeed, wireStreams } from '../src/feed.js';
import { memorySource, type Batch } from '../src/stream.js';
import { serve, until } from './helpers.js';

async function fakeEdgeStudio(answers: (after: string | undefined) => { status?: number; body?: unknown }) {
  const calls: { path: string; after: string | undefined; auth: string | undefined }[] = [];
  const app = express();
  app.get('/api/marketplace/delivery/sources/:id/reads', (req, res) => {
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    calls.push({ path: req.path, after, auth: req.headers.authorization });
    const a = answers(after);
    res.status(a.status ?? 200).json(a.body ?? {});
  });
  return { calls, ...(await serve(app)) };
}

describe('Live streams fed from Edge Studio (FR-17)', () => {
  it('own: starts from now, then delivers each poll\'s new readings as one batch, with the attested hash and proof per reading', async () => {
    let step = 0;
    const es = await fakeEdgeStudio((after) => {
      if (after === undefined) return { body: { reads: [], cursor: 'r0' } };
      if (after === 'r0' && step++ === 0) return { body: { reads: [{ id: 'r1', createdAt: '2026-11-19T10:00:00.000Z', data: { t: 1 }, hash: 'h1', proof: 'integritas:uid:u1' }, { id: 'r2', createdAt: '2026-11-19T10:00:05.000Z', data: { t: 2 }, hash: 'h2', proof: null }], cursor: 'r2' } };
      return { body: { reads: [], cursor: after } };
    });
    const stream = memorySource('SRC-1');
    const batches: Batch[] = [];
    stream.subscribe(null, (b) => batches.push(b));
    const stop = new AbortController();
    const feed = startFeed({ edgeStudioUrl: es.origin, secret: 'local-secret', sourceId: 'SRC-1', stream, intervalMs: 10, signal: stop.signal });
    await until(() => es.calls.filter((c) => c.after === 'r2').length >= 2);
    stop.abort();
    expect(es.calls[0]).toMatchObject({ path: '/api/marketplace/delivery/sources/SRC-1/reads', after: undefined, auth: 'Bearer local-secret' });
    expect(batches).toHaveLength(1); // empty polls send nothing
    // Batch ids start from the clock, so after a restart they keep counting up and a reconnecting buyer sees the jump.
    expect(batches[0].batchId).toBeGreaterThan(1_700_000_000_000);
    expect(batches[0]).toMatchObject({ from: '2026-11-19T10:00:00.000Z', to: '2026-11-19T10:00:05.000Z' });
    expect(batches[0].records).toEqual([
      { record_id: 'r1', timestamp_utc: '2026-11-19T10:00:00.000Z', data: { t: 1 }, reading_hash: 'h1', reading_proof: 'integritas:uid:u1' },
      { record_id: 'r2', timestamp_utc: '2026-11-19T10:00:05.000Z', data: { t: 2 }, reading_hash: 'h2', reading_proof: null },
    ]);
    expect(feed.lastDataAt()?.toISOString()).toBe('2026-11-19T10:00:05.000Z');
  });

  it('own: a failing Edge Studio is logged once and retried; nothing is lost when it comes back', async () => {
    let down = 2;
    const es = await fakeEdgeStudio((after) => {
      if (down-- > 0) return { status: 503, body: { error: 'unavailable' } };
      if (after === undefined) return { body: { reads: [], cursor: '' } };
      if (after === '') return { body: { reads: [{ id: 'r1', createdAt: '2026-11-19T10:00:00.000Z', data: 1, hash: 'h1', proof: null }], cursor: 'r1' } };
      return { body: { reads: [], cursor: after } };
    });
    const stream = memorySource('SRC-2');
    const logs: string[] = [];
    const stop = new AbortController();
    startFeed({ edgeStudioUrl: es.origin, secret: 's', sourceId: 'SRC-2', stream, intervalMs: 10, log: (m) => logs.push(m), signal: stop.signal });
    await until(() => stream.newest() === 1);
    stop.abort();
    expect(logs.filter((l) => l.includes('SRC-2'))).toHaveLength(2); // failing, then recovered; never the secret
    expect(logs.join(' ')).not.toContain('Bearer');
  });

  it('own (review) a failure between two polls skips nothing: the cursor moves only after a batch is pushed', async () => {
    let failedOnce = false;
    const es = await fakeEdgeStudio((after) => {
      if (after === undefined) return { body: { reads: [], cursor: 'r0' } };
      if (after === 'r0' && !failedOnce) { failedOnce = true; return { status: 503 }; }
      if (after === 'r0') return { body: { reads: [{ id: 'r1', createdAt: '2026-11-19T10:00:00.000Z', data: 1, hash: 'h1', proof: null }], cursor: 'r1' } };
      return { body: { reads: [], cursor: after } };
    });
    const stream = memorySource('SRC-3');
    const seen: string[] = [];
    stream.subscribe(null, (b) => seen.push(...b.records.map((r) => r.record_id)));
    const stop = new AbortController();
    startFeed({ edgeStudioUrl: es.origin, secret: 's', sourceId: 'SRC-3', stream, intervalMs: 10, log: () => {}, signal: stop.signal });
    await until(() => es.calls.some((c) => c.after === 'r1'));
    stop.abort();
    expect(seen).toEqual(['r1']);
  });

  it('own (review) two stream listings of one source share one stream and one feed', () => {
    const started: string[] = [];
    const { streams } = wireStreams({ 'L-1': 'SRC-A', 'L-2': 'SRC-A', 'L-3': 'SRC-B' }, (sourceId) => { started.push(sourceId); return { lastDataAt: () => null }; });
    expect(streams.get('L-1')).toBe(streams.get('L-2'));
    expect(streams.get('L-3')).not.toBe(streams.get('L-1'));
    expect(started).toEqual(['SRC-A', 'SRC-B']);
  });

  it('own (review) when delivering a batch fails, the same readings are asked for again (the cursor waits for the push)', async () => {
    const es = await fakeEdgeStudio((after) => {
      if (after === undefined) return { body: { reads: [], cursor: 'r0' } };
      if (after === 'r0') return { body: { reads: [{ id: 'r1', createdAt: '2026-11-19T10:00:00.000Z', data: 1, hash: 'h1', proof: null }], cursor: 'r1' } };
      return { body: { reads: [], cursor: after } };
    });
    const pushed: string[] = [];
    let failNext = true;
    const stream = { newest: () => null, push(b: Batch) { if (failNext) { failNext = false; throw new Error('push failed'); } pushed.push(...b.records.map((r) => r.record_id)); } };
    const stop = new AbortController();
    startFeed({ edgeStudioUrl: es.origin, secret: 's', sourceId: 'SRC-4', stream, intervalMs: 10, log: () => {}, signal: stop.signal });
    await until(() => es.calls.some((c) => c.after === 'r1'));
    stop.abort();
    expect(es.calls.filter((c) => c.after === 'r0').length).toBeGreaterThanOrEqual(2); // asked again after the failed push
    expect(pushed).toEqual(['r1']);
  });
});
