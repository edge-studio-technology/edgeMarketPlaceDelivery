// Reporting to the marketplace, through Edge Studio (answers to #1346 and #1348 in the marketplace repository's
// docs/ANSWERS-2026-11.md). Only Edge Studio's backend holds the marketplace installation key, so this service
// talks to Edge Studio's local endpoints, which add the key and forward:
//   PUT  <EDGE_STUDIO_URL>/api/marketplace/delivery/sources/<id>/address    { address: "https://host[:port]" | null }
//   POST <EDGE_STUDIO_URL>/api/marketplace/delivery/sources/<id>/heartbeat  { lastDataAt?: ISO time }
// with "Authorization: Bearer <EDGE_STUDIO_DELIVERY_SECRET>". The address is registered once (null: this machine
// cannot be reached directly, so buyers are sent to the relay), retried until accepted; a heartbeat goes every 30 s
// and the marketplace shows the seller offline when none has arrived for 90 s.
// Every beat sends all sources at once, at a fixed rate, so one slow source never delays the others (review
// 2026-11-18). A failing call is logged when its outcome changes, with its status and never the secret.

const HEARTBEAT_MS = 30_000; // #1348: heartbeat every 30 s
const CALL_TIMEOUT_MS = 10_000;

export function startReporting(opts: {
  edgeStudioUrl: string; // Edge Studio's backend: https, or plain http only on this machine
  secret: string; // shared with Edge Studio for these local calls
  sources: string[] | (() => string[]); // the Edge Studio sources this service delivers for (a getter when they change)
  publicUrl: string | null; // this service's public https origin, or null when it is reachable only through the relay
  lastDataAt?: (sourceId: string) => Date | null; // streams: when data last arrived from the source
  intervalMs?: number; // tests only; 30 s otherwise
  callTimeoutMs?: number; // tests only; 10 s otherwise
  log?: (message: string) => void; // default console.error
  signal?: AbortSignal; // stops reporting
}) {
  if (typeof opts.sources !== 'function' && (!Array.isArray(opts.sources) || opts.sources.some((s) => typeof s !== 'string' || !s))) throw new Error('Configuration: "sources" must be a list of Edge Studio source ids');
  const currentSources = typeof opts.sources === 'function' ? opts.sources : () => opts.sources as string[];
  const es = new URL(opts.edgeStudioUrl);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(es.hostname);
  if (es.protocol !== 'https:' && !(es.protocol === 'http:' && local)) throw new Error('Configuration: EDGE_STUDIO_URL must be https, or plain http only on this machine');
  if (es.username || es.password) throw new Error('Configuration: EDGE_STUDIO_URL must not contain credentials');
  if (opts.publicUrl !== null) {
    let u: URL | null = null;
    try { u = new URL(opts.publicUrl); } catch { /* refused below */ }
    if (!u || u.protocol !== 'https:' || u.username || u.password || opts.publicUrl !== u.origin) throw new Error('Configuration: PUBLIC_URL must be a plain https origin, e.g. https://data.example.org');
  }
  const log = opts.log ?? ((m: string) => console.error(m));
  const base = opts.edgeStudioUrl.replace(/\/$/, '');
  const failing = new Set<string>(); // "<method> <what> <source>" currently failing: logged once when it starts

  const send = async (method: string, sourceId: string, what: string, body: object) => {
    const key = `${method} ${what} for ${sourceId}`;
    let problem: string | null;
    try {
      const res = await fetch(`${base}/api/marketplace/delivery/sources/${encodeURIComponent(sourceId)}/${what}`, {
        method, headers: { Authorization: `Bearer ${opts.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.any([AbortSignal.timeout(opts.callTimeoutMs ?? CALL_TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])]),
      });
      await res.body?.cancel().catch(() => {}); // never leave a body unread (see src/agent.ts)
      problem = res.ok ? null : `HTTP ${res.status}`;
    } catch (e) {
      problem = e instanceof Error && e.name === 'TimeoutError' ? 'no answer' : 'unreachable';
    }
    if (problem && !failing.has(key)) { failing.add(key); log(`marketplace report ${key} failed: ${problem}`); }
    if (!problem && failing.delete(key)) log(`marketplace report ${key} works again`);
    return problem === null;
  };

  const registered = new Set<string>();
  const beatOnce = (id: string) => {
    let last: Date | null = null;
    try { last = opts.lastDataAt?.(id) ?? null; } catch { last = null; }
    const at = last && !Number.isNaN(last.getTime()) ? { lastDataAt: last.toISOString() } : {};
    return send('POST', id, 'heartbeat', at);
  };
  const busy = new Set<string>(); // a source whose previous beat is still waiting is skipped, not doubled
  const forSource = async (id: string) => {
    if (busy.has(id)) return;
    busy.add(id);
    try {
      if (!registered.has(id) && await send('PUT', id, 'address', { address: opts.publicUrl })) registered.add(id);
      await beatOnce(id);
    } finally { busy.delete(id); }
  };

  // Fixed rate: each beat starts every interval, whatever the previous one is still waiting for.
  const every = opts.intervalMs ?? HEARTBEAT_MS;
  const tick = () => { if (!opts.signal?.aborted) void Promise.allSettled(currentSources().map(forSource)); };
  tick();
  const timer = setInterval(tick, every);
  opts.signal?.addEventListener('abort', () => clearInterval(timer), { once: true });
}
