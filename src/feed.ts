// Live streams fed from Edge Studio (FR-17; the marketplace's rules §6). Edge Studio records every reading of a
// data source; this service asks it for the new readings of each stream's source every few seconds:
//   GET <EDGE_STUDIO_URL>/api/marketplace/delivery/sources/<id>/reads?after=<cursor>
// with "Authorization: Bearer <EDGE_STUDIO_DELIVERY_SECRET>" (the same local secret as src/report.ts). The first call
// has no cursor and starts from now. Each poll that brings readings becomes one batch of the stream, pushed into the
// in-memory source (src/stream.ts memorySource), which sends it to subscribed buyers and keeps 10 minutes for replay.
//
// A record is one reading: record_id (Edge Studio's read id), timestamp_utc (when it was recorded), data (the reading
// itself), and reading_hash and reading_proof: the SHA3-256 hash Edge Studio attested for that reading and its
// Integritas proof reference (null until stamped). The batch manifest's own status stays "unverified": no proof
// covers the batch bytes as a whole (TC-FR17-11 "others unverified"); the per-reading proofs travel in the records.

import { memorySource, type Batch, type StreamRecord, type StreamSource } from './stream.js';

const POLL_MS = 10_000; // one request per source every 10 s; Edge Studio limits these reads separately from heartbeats
const CALL_TIMEOUT_MS = 10_000;

type Reading = { id: string; createdAt: string; data: unknown; hash: string | null; proof: string | null };

export function startFeed(opts: {
  edgeStudioUrl: string;
  secret: string;
  sourceId: string;
  stream: { push(b: Batch): void; newest(): number | null };
  intervalMs?: number; // tests only
  log?: (message: string) => void; // default console.error
  signal?: AbortSignal; // stops the feed
}) {
  const url = `${opts.edgeStudioUrl.replace(/\/$/, '')}/api/marketplace/delivery/sources/${encodeURIComponent(opts.sourceId)}/reads`;
  const log = opts.log ?? ((m: string) => console.error(m));
  let cursor: string | undefined; // undefined until Edge Studio has said where "now" is
  // Batch ids continue from the clock (milliseconds), then count up by one: after a restart they are still higher
  // than any a buyer has seen, and the jump tells a reconnecting buyer that batches were missed (review 2026-11-19).
  let batchId = Math.max(opts.stream.newest() ?? 0, Date.now());
  let lastDataAt: Date | null = null;
  let failing = false;

  async function poll() {
    try {
      const res = await fetch(cursor === undefined ? url : `${url}?after=${encodeURIComponent(cursor)}`, {
        headers: { Authorization: `Bearer ${opts.secret}` },
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { reads?: Reading[]; cursor?: unknown };
      const reads = Array.isArray(body.reads) ? body.reads.filter((r) => typeof r?.id === 'string' && typeof r.createdAt === 'string') : [];
      if (reads.length) {
        const records: StreamRecord[] = reads.map((r) => ({ record_id: r.id, timestamp_utc: r.createdAt, data: r.data, reading_hash: r.hash, reading_proof: r.proof }));
        opts.stream.push({ batchId: ++batchId, from: reads[0].createdAt, to: reads.at(-1)!.createdAt, records });
        lastDataAt = new Date(reads.at(-1)!.createdAt);
      }
      // The cursor moves only after the batch was pushed, so a failure never skips readings.
      if (typeof body.cursor === 'string') cursor = body.cursor;
      if (failing) log(`Stream feed for source ${opts.sourceId} recovered`);
      failing = false;
    } catch (err) {
      if (!failing) log(`Stream feed for source ${opts.sourceId} is failing (${err instanceof Error ? err.message : 'error'}); retrying`);
      failing = true;
    }
  }

  // One poll at a time: the next waits for the previous one to finish.
  const loop = async () => {
    while (!opts.signal?.aborted) {
      await poll();
      await new Promise((r) => setTimeout(r, opts.intervalMs ?? POLL_MS).unref?.());
    }
  };
  void loop();

  return { lastDataAt: () => lastDataAt };
}

// The stream listings of DELIVERY_CONFIG "streams" (listing id -> Edge Studio source id): one stream and one feed per
// source, shared by every listing of that source (review 2026-11-19: a second listing used to get no data).
export function wireStreams(config: Record<string, string>, start: (sourceId: string, stream: ReturnType<typeof memorySource>) => { lastDataAt(): Date | null }) {
  const bySource = new Map<string, ReturnType<typeof memorySource>>();
  const feeds = new Map<string, { lastDataAt(): Date | null }>();
  const streams = new Map<string, StreamSource>();
  for (const [listingId, sourceId] of Object.entries(config)) {
    if (typeof sourceId !== 'string' || !sourceId) throw new Error(`Configuration: stream for listing ${listingId} must name an Edge Studio source id`);
    let stream = bySource.get(sourceId);
    if (!stream) {
      stream = memorySource(sourceId);
      bySource.set(sourceId, stream);
      feeds.set(sourceId, start(sourceId, stream));
    }
    streams.set(listingId, stream);
  }
  return { streams, feeds };
}
