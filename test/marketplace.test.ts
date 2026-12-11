import { describe, expect, it } from 'vitest';
import { marketplaceAt, marketplaceClient } from '../src/marketplace.js';

// Own tests: what the client sends to the marketplace and how it reads the answers (fake transport).
function fake(answer: (path: string) => { status?: number; json: object }) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const a = answer(new URL(url).pathname);
    return { ok: (a.status ?? 200) < 300, status: a.status ?? 200, json: async () => a.json };
  }) as unknown as typeof fetch;
  return { calls, client: marketplaceClient('https://market.test/', fetchImpl) };
}

describe('marketplace client', () => {
  it('check: sends the credential and the listing; only a clear ALLOW allows', async () => {
    const allow = fake(() => ({ json: { decision: 'ALLOW', reason: 'ok' } }));
    expect(await allow.client.check({ token: 't', listingId: 'L' })).toEqual({ decision: 'ALLOW', reason: 'ok' });
    expect(allow.calls).toEqual([{ url: 'https://market.test/api/delivery/check', body: { token: 't', listingId: 'L' } }]);
    for (const json of [{ decision: 'DENY', reason: 'revoked' }, { decision: 'allow' }, {}, { decision: true }]) {
      expect((await fake(() => ({ json })).client.check({ token: 't', listingId: 'L' })).decision).toBe('DENY');
    }
    await expect(fake(() => ({ status: 500, json: {} })).client.check({ token: 't', listingId: 'L' })).rejects.toThrow('500');
  });

  it('confirm and reportError: post to the marketplace routes', async () => {
    const f = fake(() => ({ json: {} }));
    await f.client.confirm('t');
    await f.client.reportError('t', 'interrupted');
    expect(f.calls).toEqual([
      { url: 'https://market.test/api/delivery/confirm', body: { token: 't' } },
      { url: 'https://market.test/api/delivery/errors', body: { token: 't', reason: 'interrupted' } },
    ]);
  });
});

describe('marketplace client whose address Edge Studio gives (managed publisher)', () => {
  it('uses the current address for every call, and lets nobody in while there is none', async () => {
    let address: string | null = null;
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => { calls.push(url); return { ok: true, status: 200, json: async () => ({ decision: 'ALLOW', reason: 'ok' }) }; }) as unknown as typeof fetch;
    const client = marketplaceAt(() => address, fetchImpl);
    await expect(client.check({ token: 't', listingId: 'L' })).rejects.toThrow('not connected');
    await expect(client.confirm('t')).rejects.toThrow('not connected');
    await expect(client.reportError('t', 'x')).rejects.toThrow('not connected');
    expect(calls).toEqual([]);
    address = 'https://market.test';
    expect((await client.check({ token: 't', listingId: 'L' })).decision).toBe('ALLOW');
    address = 'https://other.test/';
    await client.confirm('t');
    expect(calls).toEqual(['https://market.test/api/delivery/check', 'https://other.test/api/delivery/confirm']);
  });
});
