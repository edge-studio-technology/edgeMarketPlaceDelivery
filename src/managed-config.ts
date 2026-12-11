// The publisher's configuration when it ships with Edge Studio (Edge Studio ADR 0046). Edge Studio answers
// GET <EDGE_STUDIO_URL>/api/marketplace/delivery/publisher-config (delivery secret) with the relay credential the
// marketplace issued to this installation, the sources to report, the stream listings and the file listings. This
// module keeps the current answer, refreshes it, and turns changes into running state: one feed per stream source
// (stopped when no listing needs it), and a relay agent restarted only when the credential changes. If Edge Studio
// cannot be reached, the last configuration stays in force.
import { fileProblem, type PublishedFile } from './publisher.js';
import { memorySource, type StreamSource } from './stream.js';

export interface ManagedConfig {
  relay: { url: string; publisherId: string; secret: string } | null;
  sources: string[];
  streams: Record<string, string>; // listing id -> Edge Studio source id
  files: Record<string, PublishedFile>; // listing id -> file kept by Edge Studio
  // The marketplace Edge Studio is connected to; absent or null while it is not connected (set in Edge Studio's app).
  marketplaceUrl?: string | null;
}

type Stream = ReturnType<typeof memorySource>;
interface Feed { lastDataAt(): Date | null }

export function managedDelivery(opts: {
  load: () => Promise<ManagedConfig>;
  startFeed: (sourceId: string, stream: Stream, signal: AbortSignal) => Feed;
  onRelay: (relay: ManagedConfig['relay']) => void; // called on the first configuration and whenever the credential changes
  log?: (message: string) => void;
}) {
  const log = opts.log ?? ((m: string) => console.warn(m));
  let files: Record<string, PublishedFile> = {};
  let sources: string[] = [];
  const listingSource = new Map<string, string>();
  const bySource = new Map<string, { stream: Stream; feed: Feed; stop: AbortController }>();
  let relayKey: string | undefined; // undefined until the first configuration
  let marketplaceUrl: string | null = null;

  function apply(config: ManagedConfig) {
    // Files: only what can be served now. A missing file or a malformed fingerprint is skipped, never fatal.
    const nextFiles: Record<string, PublishedFile> = {};
    for (const [id, f] of Object.entries(config.files ?? {})) {
      const problem = typeof f?.path === 'string' ? fileProblem(f.path) : 'missing';
      if (problem || typeof f.fingerprint !== 'string' || !/^[0-9a-f]{64}$/i.test(f.fingerprint)) { log(`Publisher configuration: file for listing ${id} skipped (${problem ?? 'bad fingerprint'})`); continue; }
      nextFiles[id] = { path: f.path, fingerprint: f.fingerprint };
    }
    files = nextFiles;
    marketplaceUrl = typeof config.marketplaceUrl === 'string' && config.marketplaceUrl.startsWith('https://') ? config.marketplaceUrl : null;
    sources = (config.sources ?? []).filter((s) => typeof s === 'string' && s);

    // Streams: one feed per source, shared by its listings; a feed no listing needs any more is stopped.
    listingSource.clear();
    const wanted = new Set<string>();
    for (const [listingId, sourceId] of Object.entries(config.streams ?? {})) {
      if (typeof sourceId !== 'string' || !sourceId) continue;
      listingSource.set(listingId, sourceId);
      wanted.add(sourceId);
      if (!bySource.has(sourceId)) {
        const stream = memorySource(sourceId);
        const stop = new AbortController();
        bySource.set(sourceId, { stream, stop, feed: opts.startFeed(sourceId, stream, stop.signal) });
      }
    }
    for (const [sourceId, entry] of bySource) if (!wanted.has(sourceId)) { entry.stop.abort(); bySource.delete(sourceId); }

    const key = config.relay ? `${config.relay.url}\n${config.relay.publisherId}\n${config.relay.secret}` : '';
    if (key !== relayKey) { relayKey = key; opts.onRelay(config.relay ?? null); }
  }

  return {
    /** Loads the configuration from Edge Studio and applies it. Throws (keeping the last one) when it cannot. */
    async refresh() { apply(await opts.load()); },
    file: (id: string): PublishedFile | null => (Object.hasOwn(files, id) ? files[id] : null),
    stream: (id: string): StreamSource | null => { const s = listingSource.get(id); return s ? bySource.get(s)?.stream ?? null : null; },
    sources: () => sources,
    marketplaceUrl: () => marketplaceUrl,
    lastDataAt: (sourceId: string) => bySource.get(sourceId)?.feed.lastDataAt() ?? null,
  };
}
