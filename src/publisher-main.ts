// Starts the publisher delivery service on the seller's machine:  npm run build && npm run start:publisher
// Settings (environment):
//   MARKETPLACE_URL   the marketplace, https
//   DELIVERY_CONFIG   path of a JSON file: { "sources": ["<Edge Studio source id>", ...],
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
//   RELAY_URL, PUBLISHER_ID, RELAY_SECRET   optional: also serve buyers through the relay (seller behind NAT)
// Plain HTTP from outside is always refused (requireTls); the TLS proxy reports the original scheme.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runAgent } from './agent.js';
import { marketplaceClient } from './marketplace.js';
import { createPublisher, fileProblem, type PublishedFile } from './publisher.js';
import { startReporting } from './report.js';
import { startFeed, wireStreams } from './feed.js';
import { questDeliveryFile } from './quest-deliveries.js';

const need = (key: string) => process.env[key]?.trim() || (() => { throw new Error(`Configuration: ${key} is required`); })();
const marketplaceUrl = need('MARKETPLACE_URL');
if (!marketplaceUrl.startsWith('https://')) throw new Error('Configuration: MARKETPLACE_URL must be https');
const config = JSON.parse(readFileSync(need('DELIVERY_CONFIG'), 'utf8')) as { files?: Record<string, PublishedFile>; sources?: string[]; streams?: Record<string, string> };
const files = config.files ?? {};
// A file that is missing or over 100 MB stops the start: better now than when a buyer has paid (TC-FR16-08).
for (const [listingId, f] of Object.entries(files)) {
  const problem = fileProblem(f.path);
  if (problem) throw new Error(`Configuration: file for listing ${listingId} is ${problem === 'too_large' ? 'larger than 100 MB' : problem}`);
  if (!/^[0-9a-f]{64}$/i.test(f.fingerprint)) throw new Error(`Configuration: fingerprint for listing ${listingId} must be 64 hex characters`);
}

const port = Number(process.env.PORT ?? 8443);
// Containers set HOST=0.0.0.0 so their TLS proxy can reach this process. A direct source run keeps the safer
// loopback default described above.
const host = process.env.HOST?.trim() || '127.0.0.1';
// Known only to this process: lets the delivery service recognise its own relay agent.
const relaySecret = randomBytes(32).toString('hex');
// FR-17: each stream listing delivers its Edge Studio source's readings, polled from Edge Studio (src/feed.ts).
const streamConfig = config.streams ?? {};
if (Object.keys(streamConfig).length && !process.env.EDGE_STUDIO_URL) throw new Error('Configuration: "streams" need EDGE_STUDIO_URL (the readings come from Edge Studio)');
// One stream and one feed per source, shared by its listings; feeds: when each source's last reading arrived.
const { streams, feeds } = wireStreams(streamConfig, (sourceId, stream) =>
  startFeed({ edgeStudioUrl: process.env.EDGE_STUDIO_URL!.trim(), secret: need('EDGE_STUDIO_DELIVERY_SECRET'), sourceId, stream }));
// Edge Studio's folder of accepted quest deliveries, mounted read-only (src/quest-deliveries.ts); optional.
const questDir = process.env.QUEST_DELIVERIES_DIR?.trim() || null;
// The relay agent's last state, for /health. "starting" until its first poll answers.
let relayState = 'starting';
const app = createPublisher({ marketplace: marketplaceClient(marketplaceUrl), requireTls: true, relaySecret, relayState: process.env.RELAY_URL ? () => relayState : undefined, file: (id) => (Object.hasOwn(files, id) ? files[id] : questDir ? questDeliveryFile(questDir, id) : null), stream: (id) => streams.get(id) ?? null });
app.listen(port, host, () => console.log(`Publisher delivery service on ${host}:${port}; ${Object.keys(files).length} file listing(s), ${streams.size} stream listing(s)`));

if (process.env.RELAY_URL) {
  if (!process.env.RELAY_URL.startsWith('https://')) throw new Error('Configuration: RELAY_URL must be https');
  const messages = {
    connected: 'Relay agent: connected to the relay',
    refused: 'Relay agent: the relay refused this publisher. PUBLISHER_ID must equal the marketplace seller id and RELAY_SECRET must match the relay\'s publisher list',
    unreachable: 'Relay agent: cannot reach the relay; retrying',
  };
  void runAgent({ relayUrl: process.env.RELAY_URL.replace(/\/$/, ''), publisherId: need('PUBLISHER_ID'), secret: need('RELAY_SECRET'), localOrigin: `http://127.0.0.1:${port}`, localSecret: relaySecret,
    onState: (state) => { relayState = state; (state === 'connected' ? console.log : console.warn)(messages[state]); } });
  console.log('Relay agent started');
}

if (!process.env.EDGE_STUDIO_URL && process.env.PUBLIC_URL) console.warn('PUBLIC_URL is set but EDGE_STUDIO_URL is not: the address is never registered, and the marketplace shows this seller offline');
if (process.env.EDGE_STUDIO_URL && !(config.sources ?? []).length) console.warn('DELIVERY_CONFIG lists no "sources": nothing is reported, and the marketplace shows this seller offline');
if (process.env.EDGE_STUDIO_URL) {
  startReporting({ edgeStudioUrl: process.env.EDGE_STUDIO_URL.trim(), secret: need('EDGE_STUDIO_DELIVERY_SECRET'), sources: config.sources ?? [], publicUrl: process.env.PUBLIC_URL?.trim() || null,
    lastDataAt: (sourceId) => feeds.get(sourceId)?.lastDataAt() ?? null }); // streams: when the source's last reading arrived
  console.log(`Reporting ${(config.sources ?? []).length} source(s) to the marketplace through Edge Studio`);
}
