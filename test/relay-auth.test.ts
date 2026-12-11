import { describe, expect, it } from 'vitest';
import { marketplacePublisherCheck } from '../src/relay-auth.js';

// Edge Studio ADR 0046: the relay asks the marketplace whether a publisher's relay credential is valid, instead of
// reading a hand-edited file. Valid answers are trusted for a minute (a short marketplace outage does not cut sellers
// off; a revocation takes effect within that minute); invalid answers are never cached.
function fake() {
  const state = { now: 0, valid: new Set(['PA:good-secret']), down: false, calls: [] as unknown[] };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    state.calls.push({ url, auth: (init?.headers as Record<string, string>).Authorization, body: JSON.parse(String(init?.body)) });
    if (state.down) throw new TypeError('fetch failed');
    const { publisherId, secret } = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ valid: state.valid.has(`${publisherId}:${secret}`) }), { status: 200 });
  }) as typeof fetch;
  const check = marketplacePublisherCheck('https://market.test/', 'service-token', { fetchImpl, now: () => state.now, ttlMs: 60_000 });
  return { state, check };
}

describe('ADR 0046 relay credential check against the marketplace', () => {
  it('asks the marketplace with the service token, and trusts a valid answer for a minute', async () => {
    const { state, check } = fake();
    expect(await check('PA', 'good-secret')).toBe(true);
    expect(state.calls).toEqual([{ url: 'https://market.test/api/delivery/relay-auth', auth: 'Bearer service-token', body: { publisherId: 'PA', secret: 'good-secret' } }]);
    state.now = 59_000;
    expect(await check('PA', 'good-secret')).toBe(true);
    expect(state.calls).toHaveLength(1); // answered from the cache
    state.valid.clear(); // revoked in the marketplace
    state.now = 61_000;
    expect(await check('PA', 'good-secret')).toBe(false);
  });

  it('never caches a refusal, and a wrong secret is not answered from another secret\'s cache', async () => {
    const { state, check } = fake();
    expect(await check('PA', 'wrong')).toBe(false);
    state.valid.add('PA:wrong');
    expect(await check('PA', 'wrong')).toBe(true);
    expect(await check('PA', 'good-secret')).toBe(true);
    expect(state.calls).toHaveLength(3);
  });

  it('while the marketplace is unreachable: a credential checked within the minute is accepted, anything else fails', async () => {
    const { state, check } = fake();
    expect(await check('PA', 'good-secret')).toBe(true);
    state.down = true;
    state.now = 30_000;
    expect(await check('PA', 'good-secret')).toBe(true);
    await expect(check('PB', 'other')).rejects.toThrow();
    state.now = 61_000;
    await expect(check('PA', 'good-secret')).rejects.toThrow();
  });
});
