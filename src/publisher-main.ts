// Starts the publisher delivery service on the seller's machine:  npm run build && npm run start:publisher
// Settings (environment):
//   MARKETPLACE_URL   the marketplace, https. Required for standalone use; when managed by Edge Studio, the marketplace
//                     Edge Studio is connected to (set in its app) wins, and this is only the fallback
//   DELIVERY_CONFIG   standalone use: path of a JSON file: { "sources": ["<Edge Studio source id>", ...],
//                     "files": { "<listingId>": { "path": "...", "fingerprint": "<sha3-256 hex>" } },
//                     "streams": { "<listingId>": "<Edge Studio source id>" } }
//                     An accepted quest delivery is a file entry named "quest-<submission id>" (#1376).
//                     A stream listing delivers its source's readings, read from Edge Studio (src/feed.ts).
//   EDGE_STUDIO_URL, EDGE_STUDIO_DELIVERY_SECRET   Edge Studio's backend and the secret shared with it: this service
//                     registers its address and sends heartbeats there, and Edge Studio forwards them with the
//                     marketplace key (#1346, #1348; src/report.ts). Without them the marketplace shows it offline.
//   PUBLIC_URL        this service's public https origin, if buyers can reach it directly; unset = relay only
//   PORT              default 8443. The service listens on this machine only (127.0.0.1): a TLS proxy on the same
//                     machine, or the relay agent, sits in front. It believes "the connection was TLS" only from there.
//   RELAY_URL, PUBLISHER_ID, RELAY_SECRET   standalone use, optional: also serve buyers through the relay
//   Without DELIVERY_CONFIG the service is managed by Edge Studio (Edge Studio ADR 0046): it reads its files, streams,
//   sources and relay credential from EDGE_STUDIO_URL (src/managed-config.ts) and follows changes every minute.
// Plain HTTP from outside is always refused (requireTls); the TLS proxy reports the original scheme.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runAgent } from './agent.js';
import { marketplaceAt, marketplaceClient } from './marketplace.js';
import type { Marketplace } from './guard.js';
import { createPublisher, fileProblem, type PublishedFile } from './publisher.js';
import { startReporting } from './report.js';
import { startFeed, wireStreams } from './feed.js';
import { questDeliveryFile } from './quest-deliveries.js';
import { managedDelivery, type ManagedConfig } from './managed-config.js';
import type { StreamSource } from './stream.js';

const need = (key: string) => process.env[key]?.trim() || (() => { throw new Error(`Configuration: ${key} is required`); })();
const envMarketplaceUrl = process.env.MARKETPLACE_URL?.trim() || null;
if (envMarketplaceUrl && !envMarketplaceUrl.startsWith('https://')) throw new Error('Configuration: MARKETPLACE_URL must be https');
const edgeStudioUrl = process.env.EDGE_STUDIO_URL?.trim() || null;
const configPath = process.env.DELIVERY_CONFIG?.trim() || null;
if (!configPath && !edgeStudioUrl) throw new Error('Configuration: DELIVERY_CONFIG or EDGE_STUDIO_URL is required');
const port = Number(process.env.PORT ?? 8443);
// Containers set HOST=0.0.0.0 so their TLS proxy can reach this process. A direct source run keeps the safer
// loopback default described above.
const host = process.env.HOST?.trim() || '127.0.0.1';
// Known only to this process: lets the delivery service recognise its own relay agent.
const relaySecret = randomBytes(32).toString('hex');
// Edge Studio's folder of accepted quest deliveries, mounted read-only (src/quest-deliveries.ts); optional.
const questDir = process.env.QUEST_DELIVERIES_DIR?.trim() || null;
const questFile = (id: string) => (questDir ? questDeliveryFile(questDir, id) : null);

// ---- The relay agent: one at a time, restarted when its credential changes (managed mode).
let relayState = 'off';
let agent: AbortController | null = null;
const messages = {
  connected: 'Relay agent: connected to the relay',
  refused: 'Relay agent: the relay refused this publisher. Its id and secret do not match what the relay accepts',
  unreachable: 'Relay agent: cannot reach the relay; retrying',
};
function startRelayAgent(relay: { url: string; publisherId: string; secret: string } | null) {
  agent?.abort();
  agent = null;
  if (!relay) { relayState = 'off'; return; }
  if (!relay.url.startsWith('https://')) throw new Error('Configuration: the relay address must be https');
  agent = new AbortController();
  relayState = 'starting';
  void runAgent({ relayUrl: relay.url.replace(/\/$/, ''), publisherId: relay.publisherId, secret: relay.secret, localOrigin: `http://127.0.0.1:${port}`, localSecret: relaySecret, signal: agent.signal,
    onState: (state) => { relayState = state; (state === 'connected' ? console.log : console.warn)(messages[state]); } });
  console.log('Relay agent started');
}

let file: (id: string) => PublishedFile | null;
let stream: (id: string) => StreamSource | null;
let sources: string[] | (() => string[]);
let lastDataAt: (sourceId: string) => Date | null;
let marketplace: Marketplace;

if (configPath) {
  // Standalone: everything from DELIVERY_CONFIG and the environment.
  marketplace = marketplaceClient(envMarketplaceUrl ?? need('MARKETPLACE_URL'));
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as { files?: Record<string, PublishedFile>; sources?: string[]; streams?: Record<string, string> };
  const files = config.files ?? {};
  // A file that is missing or over 100 MB stops the start: better now than when a buyer has paid (TC-FR16-08).
  for (const [listingId, f] of Object.entries(files)) {
    const problem = fileProblem(f.path);
    if (problem) throw new Error(`Configuration: file for listing ${listingId} is ${problem === 'too_large' ? 'larger than 100 MB' : problem}`);
    if (!/^[0-9a-f]{64}$/i.test(f.fingerprint)) throw new Error(`Configuration: fingerprint for listing ${listingId} must be 64 hex characters`);
  }
  // FR-17: each stream listing delivers its Edge Studio source's readings, polled from Edge Studio (src/feed.ts).
  const streamConfig = config.streams ?? {};
  if (Object.keys(streamConfig).length && !edgeStudioUrl) throw new Error('Configuration: "streams" need EDGE_STUDIO_URL (the readings come from Edge Studio)');
  const wired = wireStreams(streamConfig, (sourceId, s) => startFeed({ edgeStudioUrl: edgeStudioUrl!, secret: need('EDGE_STUDIO_DELIVERY_SECRET'), sourceId, stream: s }));
  file = (id) => (Object.hasOwn(files, id) ? files[id] : questFile(id));
  stream = (id) => wired.streams.get(id) ?? null;
  sources = config.sources ?? [];
  lastDataAt = (sourceId) => wired.feeds.get(sourceId)?.lastDataAt() ?? null;
  if (process.env.RELAY_URL) startRelayAgent({ url: process.env.RELAY_URL, publisherId: need('PUBLISHER_ID'), secret: need('RELAY_SECRET') });
  console.log(`Standalone configuration: ${Object.keys(files).length} file listing(s), ${wired.streams.size} stream listing(s)`);
} else {
  // Managed by Edge Studio (ADR 0046): read the configuration now and every minute; keep the last one on failure.
  const secret = need('EDGE_STUDIO_DELIVERY_SECRET');
  const managed = managedDelivery({
    load: async () => {
      const res = await fetch(`${edgeStudioUrl!.replace(/\/$/, '')}/api/marketplace/delivery/publisher-config`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`Edge Studio answered ${res.status} for the publisher configuration`); }
      return (await res.json()) as ManagedConfig;
    },
    startFeed: (sourceId, s, signal) => startFeed({ edgeStudioUrl: edgeStudioUrl!, secret, sourceId, stream: s, signal }),
    onRelay: startRelayAgent,
  });
  file = (id) => managed.file(id) ?? questFile(id);
  stream = managed.stream;
  sources = managed.sources;
  // Until Edge Studio is connected (and with no fallback address), every access check fails, so nobody is served.
  marketplace = marketplaceAt(() => managed.marketplaceUrl() ?? envMarketplaceUrl);
  lastDataAt = managed.lastDataAt;
  const refresh = () => managed.refresh().then(() => true, (e: Error) => { console.warn(`Publisher configuration: ${e.message}; keeping the last one`); return false; });
  void (async () => {
    while (!(await refresh())) await new Promise((r) => setTimeout(r, 10_000)); // first configuration: retry until Edge Studio answers
    console.log('Publisher configuration loaded from Edge Studio');
    setInterval(() => void refresh(), 60_000);
  })();
}

const app = createPublisher({ marketplace, requireTls: true, relaySecret, relayState: () => relayState, file: (id) => file(id), stream: (id) => stream(id) });
app.listen(port, host, () => console.log(`Publisher delivery service on ${host}:${port}`));

if (!edgeStudioUrl && process.env.PUBLIC_URL) console.warn('PUBLIC_URL is set but EDGE_STUDIO_URL is not: the address is never registered, and the marketplace shows this seller offline');
if (edgeStudioUrl) {
  startReporting({ edgeStudioUrl, secret: need('EDGE_STUDIO_DELIVERY_SECRET'), sources, publicUrl: process.env.PUBLIC_URL?.trim() || null, lastDataAt });
  console.log('Reporting sources to the marketplace through Edge Studio');
}
