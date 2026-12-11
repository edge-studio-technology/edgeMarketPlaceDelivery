// Starts the relay:  npm run build && npm run start:relay
// Settings (environment):
//   MARKETPLACE_URL     the marketplace, https
//   RELAY_SERVICE_TOKEN the relay's token for checking publishers' credentials with the marketplace (Edge Studio
//                       ADR 0046; src/relay-auth.ts)
//   RELAY_PUBLISHERS    optional fallback: path of a JSON file { "<publisherId>": "<secret of at least 32 characters>" }
//                       At least one of the two is required.
//   PORT                default 8444. The relay listens on this machine only (127.0.0.1); a TLS proxy on the same
//                       machine sits in front. Configure that proxy NOT to log query strings: a download link
//                       may carry the buyer's credential as ?token=.
// The relay writes nothing but this start line: no access log, no payload, nothing to disk (TC-FR16-10).

import { readFileSync } from 'node:fs';
import { marketplaceClient } from './marketplace.js';
import { createRelay } from './relay.js';
import { marketplacePublisherCheck } from './relay-auth.js';

const need = (key: string) => process.env[key]?.trim() || (() => { throw new Error(`Configuration: ${key} is required`); })();
const marketplaceUrl = need('MARKETPLACE_URL');
if (!marketplaceUrl.startsWith('https://')) throw new Error('Configuration: MARKETPLACE_URL must be https');
const serviceToken = process.env.RELAY_SERVICE_TOKEN?.trim() || null;
const publishersFile = process.env.RELAY_PUBLISHERS?.trim() || null;
if (!serviceToken && !publishersFile) throw new Error('Configuration: RELAY_SERVICE_TOKEN or RELAY_PUBLISHERS is required');
const publishers = publishersFile ? JSON.parse(readFileSync(publishersFile, 'utf8')) as Record<string, string> : {};
for (const [id, secret] of Object.entries(publishers)) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error(`Configuration: the relay secret of publisher ${id} must be at least 32 characters`);
}
const port = Number(process.env.PORT ?? 8444);
// Containers set HOST=0.0.0.0 so their TLS proxy can reach this process. A direct source run keeps the safer
// loopback default described above.
const host = process.env.HOST?.trim() || '127.0.0.1';
const checkPublisher = serviceToken ? marketplacePublisherCheck(marketplaceUrl, serviceToken) : undefined;
const server = createRelay({ marketplace: marketplaceClient(marketplaceUrl), publishers, checkPublisher }).listen(port, host, () =>
  console.log(`Relay on ${host}:${port}; ${Object.keys(publishers).length} listed publisher(s)${checkPublisher ? '; others checked with the marketplace' : ''}`));
// Node ends any request that takes longer than five minutes to arrive. A seller's upload of a stream or a slow
// file legitimately takes longer; the relay's own idle limit (no data for 60 s) is the bound instead.
server.requestTimeout = 0;
