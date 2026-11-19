// FR-17 live streams fed from Edge Studio: the delivery service polls a source's new readings and turns each
// poll's readings into one batch of the stream (src/feed.ts). Edge Studio is a stand-in here.
import express from 'express';
import { describe, expect, it } from 'vitest';
import { startFeed } from '../src/feed.js';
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
    expect(batches[0]).toMatchObject({ batchId: 1, from: '2026-11-19T10:00:00.000Z', to: '2026-11-19T10:00:05.000Z' });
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
});
