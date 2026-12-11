// The relay's check of a publisher's relay credential with the marketplace (Edge Studio ADR 0046). The marketplace
// issues each installation its credential and answers POST /api/delivery/relay-auth { publisherId, secret } with
// { valid } for the relay's service token. A valid answer is trusted for ttlMs (default one minute): a short
// marketplace outage does not cut sellers off, and a revoked installation loses relay access within that time.
// Refusals are never cached. Secrets are kept only as hashes.
import { createHash } from 'node:crypto';

export function marketplacePublisherCheck(baseUrl: string, serviceToken: string, opts: { fetchImpl?: typeof fetch; now?: () => number; ttlMs?: number } = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 60_000;
  const url = `${baseUrl.replace(/\/$/, '')}/api/delivery/relay-auth`;
  const validUntil = new Map<string, number>();
  const keyOf = (id: string, secret: string) => createHash('sha256').update(`${id}\n${secret}`).digest('hex');

  return async function checkPublisher(publisherId: string, secret: string): Promise<boolean> {
    const key = keyOf(publisherId, secret);
    const cached = validUntil.get(key);
    if (cached !== undefined && now() < cached) return true;
    validUntil.delete(key);
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${serviceToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publisherId, secret }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`Marketplace answered ${res.status} for the relay credential check`); }
    const valid = ((await res.json()) as { valid?: unknown }).valid === true;
    if (valid) validUntil.set(key, now() + ttlMs);
    return valid;
  };
}
