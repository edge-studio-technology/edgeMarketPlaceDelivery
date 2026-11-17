// Starts the relay:  npm run build && npm run start:relay
// Settings (environment):
//   MARKETPLACE_URL     the marketplace, https
//   RELAY_PUBLISHERS    path of a JSON file: { "<publisherId>": "<secret of at least 32 characters>" }
//   PORT                default 8444.   HOST default 127.0.0.1 (a TLS proxy sits in front)
// The relay writes nothing but this start line: no access log, no payload, nothing to disk (TC-FR16-10).

import { readFileSync } from 'node:fs';
import { marketplaceClient } from './marketplace.js';
import { createRelay } from './relay.js';

const need = (key: string) => process.env[key]?.trim() || (() => { throw new Error(`Configuration: ${key} is required`); })();
const marketplaceUrl = need('MARKETPLACE_URL');
if (!marketplaceUrl.startsWith('https://')) throw new Error('Configuration: MARKETPLACE_URL must be https');
const publishers = JSON.parse(readFileSync(need('RELAY_PUBLISHERS'), 'utf8')) as Record<string, string>;
for (const [id, secret] of Object.entries(publishers)) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error(`Configuration: the relay secret of publisher ${id} must be at least 32 characters`);
}
const port = Number(process.env.PORT ?? 8444);
const host = process.env.HOST?.trim() || '127.0.0.1';
createRelay({ marketplace: marketplaceClient(marketplaceUrl), publishers }).listen(port, host, () => console.log(`Relay on ${host}:${port}; ${Object.keys(publishers).length} publisher(s) known`));
