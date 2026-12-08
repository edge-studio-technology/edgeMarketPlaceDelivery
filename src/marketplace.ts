// The real marketplace client: the three HTTPS calls a delivery service (or the relay) makes to the marketplace.
// Every call times out; a failed or slow `check` rejects, and the guard then lets nobody in (fail closed).

import type { Marketplace } from './guard.js';

export function marketplaceClient(baseUrl: string, fetchImpl: typeof fetch = fetch): Marketplace {
  const post = async (path: string, body: object) => {
    const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error(`Marketplace answered ${res.status} for ${path}`); } // never leave a body unread (see src/agent.ts)
    return res.json() as Promise<Record<string, unknown>>;
  };
  return {
    async check(body) {
      const r = await post('/api/delivery/check', body);
      // Anything that is not a clear ALLOW is a denial.
      return { decision: r.decision === 'ALLOW' ? 'ALLOW' : 'DENY', reason: typeof r.reason === 'string' ? r.reason : 'unknown' };
    },
    async confirm(token) { await post('/api/delivery/confirm', { token }); },
    async reportError(token, reason) { await post('/api/delivery/errors', { token, reason }); },
  };
}

// The managed publisher's client: the address is the one Edge Studio names now (it can be connected, changed or
// disconnected in Edge Studio while the publisher runs). Without one, every call fails, so the guard lets nobody in.
export function marketplaceAt(baseUrl: () => string | null, fetchImpl: typeof fetch = fetch): Marketplace {
  const current = () => {
    const url = baseUrl();
    if (!url) throw new Error('Edge Studio is not connected to a marketplace');
    return marketplaceClient(url, fetchImpl);
  };
  return {
    check: async (body) => current().check(body),
    confirm: async (token) => current().confirm(token),
    reportError: async (token, reason) => current().reportError(token, reason),
  };
}
