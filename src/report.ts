// Reporting to the marketplace, through Edge Studio (answers to #1346 and #1348 in the marketplace repository's
// docs/ANSWERS-2026-11.md). Only Edge Studio's backend holds the marketplace installation key, so this service
// talks to Edge Studio's local endpoints, which add the key and forward:
//   PUT  <EDGE_STUDIO_URL>/api/marketplace/delivery/sources/<id>/address    { address: "https://host[:port]" | null }
//   POST <EDGE_STUDIO_URL>/api/marketplace/delivery/sources/<id>/heartbeat  { lastDataAt?: ISO time }
// with "Authorization: Bearer <EDGE_STUDIO_DELIVERY_SECRET>". The address is registered at start (null: this
// machine cannot be reached directly, so buyers are sent to the relay); a heartbeat goes every 30 s, and the
// marketplace shows the seller offline when none has arrived for 90 s. A failed call is simply sent again next time.

const HEARTBEAT_MS = 30_000; // #1348: heartbeat every 30 s

export function startReporting(opts: {
  edgeStudioUrl: string; // Edge Studio's backend: https, or plain http only on this machine
  secret: string; // shared with Edge Studio for these local calls
  sources: string[]; // the Edge Studio sources this service delivers for
  publicUrl: string | null; // this service's public https origin, or null when it is reachable only through the relay
  lastDataAt?: (sourceId: string) => Date | null; // streams: when data last arrived from the source
  intervalMs?: number; // tests only; 30 s otherwise
  signal?: AbortSignal; // stops reporting
}) {
  const es = new URL(opts.edgeStudioUrl);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(es.hostname);
  if (es.protocol !== 'https:' && !(es.protocol === 'http:' && local)) throw new Error('Configuration: EDGE_STUDIO_URL must be https, or plain http only on this machine');
  if (opts.publicUrl !== null) {
    let u: URL | null = null;
    try { u = new URL(opts.publicUrl); } catch { /* refused below */ }
    if (!u || u.protocol !== 'https:' || u.username || u.password || opts.publicUrl !== u.origin) throw new Error('Configuration: PUBLIC_URL must be a plain https origin, e.g. https://data.example.org');
  }
  const base = opts.edgeStudioUrl.replace(/\/$/, '');
  const send = (method: string, sourceId: string, what: string, body: object) =>
    fetch(`${base}/api/marketplace/delivery/sources/${encodeURIComponent(sourceId)}/${what}`, {
      method, headers: { Authorization: `Bearer ${opts.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    }).then(async (res) => {
      await res.body?.cancel().catch(() => {}); // never leave a body unread (see src/agent.ts)
      return res.ok;
    }).catch(() => false);

  const registered = new Set<string>();
  async function round() {
    // Addresses first (until Edge Studio has accepted each once), then a heartbeat per source.
    for (const id of opts.sources) if (!registered.has(id) && !opts.signal?.aborted && await send('PUT', id, 'address', { address: opts.publicUrl })) registered.add(id);
    for (const id of opts.sources) {
      if (opts.signal?.aborted) return;
      const last = opts.lastDataAt?.(id);
      await send('POST', id, 'heartbeat', last ? { lastDataAt: last.toISOString() } : {});
    }
  }
  const every = opts.intervalMs ?? HEARTBEAT_MS;
  void (async () => {
    while (!opts.signal?.aborted) {
      await round();
      await new Promise((r) => { const t = setTimeout(r, every); opts.signal?.addEventListener('abort', () => { clearTimeout(t); r(null); }, { once: true }); });
    }
  })();
}
