// Starts the publisher delivery service on the seller's machine:  npm run build && npm run start:publisher
// Settings (environment):
//   MARKETPLACE_URL   the marketplace, https
//   DELIVERY_CONFIG   path of a JSON file: { "files": { "<listingId>": { "path": "...", "fingerprint": "<sha3-256 hex>" } } }
//   PORT              default 8443. The service listens on this machine only (127.0.0.1): a TLS proxy on the same
//                     machine, or the relay agent, sits in front. It believes "the connection was TLS" only from there.
//   RELAY_URL, PUBLISHER_ID, RELAY_SECRET   optional: also serve buyers through the relay (seller behind NAT)
// Plain HTTP from outside is always refused (requireTls); the TLS proxy reports the original scheme.
// ponytail: live streams are not wired here yet. Where a listing's stream batches come from is Edge Studio's
// side (its data sources), defined with the Edge Studio module; until then every stream listing answers
// "stream_unavailable". Files are complete.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runAgent } from './agent.js';
import { marketplaceClient } from './marketplace.js';
import { createPublisher, fileProblem, type PublishedFile } from './publisher.js';

const need = (key: string) => process.env[key]?.trim() || (() => { throw new Error(`Configuration: ${key} is required`); })();
const marketplaceUrl = need('MARKETPLACE_URL');
if (!marketplaceUrl.startsWith('https://')) throw new Error('Configuration: MARKETPLACE_URL must be https');
const config = JSON.parse(readFileSync(need('DELIVERY_CONFIG'), 'utf8')) as { files?: Record<string, PublishedFile> };
const files = config.files ?? {};
// A file that is missing or over 100 MB stops the start: better now than when a buyer has paid (TC-FR16-08).
for (const [listingId, f] of Object.entries(files)) {
  const problem = fileProblem(f.path);
  if (problem) throw new Error(`Configuration: file for listing ${listingId} is ${problem === 'too_large' ? 'larger than 100 MB' : problem}`);
  if (!/^[0-9a-f]{64}$/i.test(f.fingerprint)) throw new Error(`Configuration: fingerprint for listing ${listingId} must be 64 hex characters`);
}

const port = Number(process.env.PORT ?? 8443);
const host = '127.0.0.1';
// Known only to this process: lets the delivery service recognise its own relay agent.
const relaySecret = randomBytes(32).toString('hex');
const app = createPublisher({ marketplace: marketplaceClient(marketplaceUrl), requireTls: true, relaySecret, file: (id) => (Object.hasOwn(files, id) ? files[id] : null), stream: () => null });
app.listen(port, host, () => console.log(`Publisher delivery service on ${host}:${port}; ${Object.keys(files).length} file listing(s)`));

if (process.env.RELAY_URL) {
  if (!process.env.RELAY_URL.startsWith('https://')) throw new Error('Configuration: RELAY_URL must be https');
  void runAgent({ relayUrl: process.env.RELAY_URL.replace(/\/$/, ''), publisherId: need('PUBLISHER_ID'), secret: need('RELAY_SECRET'), localOrigin: `http://127.0.0.1:${port}`, localSecret: relaySecret });
  console.log('Relay agent connected out to the relay');
}
