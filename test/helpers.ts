import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type express from 'express';
import type { Marketplace } from '../src/guard.js';

// A stand-in for the marketplace: the test decides who is entitled, and sees every call made to it.
export function fakeMarketplace() {
  const state = {
    entitled: new Set<string>(['token-A']), // credentials the marketplace currently allows
    down: false, // true: the marketplace cannot be reached
    only: {} as Record<string, string>, // credential -> the one listing it is valid for
    sellerOf: {} as Record<string, string>, // listing -> its seller, where a test has more than one seller
    delayMs: 0, // how long a check takes
    checks: [] as { token: string; listingId: string }[],
    confirmed: [] as string[],
    errors: [] as { token: string; reason: string }[],
  };
  const api: Marketplace = {
    async check(body) {
      if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
      if (state.down) throw new Error('marketplace unreachable');
      state.checks.push({ token: body.token, listingId: body.listingId });
      // A relay names the seller it would route to; a listing of another seller is refused.
      if (body.sellerId !== undefined && (state.sellerOf[body.listingId] ?? 'PA') !== body.sellerId) return { decision: 'DENY', reason: 'wrong_seller' };
      // `only` narrows a credential to one listing (a real credential is bound to the product it was issued for).
      const bound = state.only[body.token];
      if (bound && bound !== body.listingId) return { decision: 'DENY', reason: 'wrong_listing' };
      return state.entitled.has(body.token) ? { decision: 'ALLOW', reason: 'ok' } : { decision: 'DENY', reason: body.token === 'token-expired' ? 'expired_token' : 'not_entitled' };
    },
    async confirm(token) { state.confirmed.push(token); },
    async reportError(token, reason) { state.errors.push({ token, reason }); },
  };
  return Object.assign(state, { api });
}

// Starts an app on a free local port; close() stops it.
export async function serve(app: express.Express | ((req: any, res: any) => void)) {
  const { createServer } = await import('node:http');
  const server: Server = createServer(app as any);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}

// Reads Server-Sent Events from a response until `until` says stop or the stream ends.
export interface SseEvent { id: string | null; event: string; data: string }
export async function readEvents(res: Response, until: (events: SseEvent[]) => boolean, timeoutMs = 3000): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const deadline = Date.now() + timeoutMs;
  while (!until(events)) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const chunk = await Promise.race([reader.read(), new Promise<{ done: true; value?: undefined }>((r) => setTimeout(() => r({ done: true }), left))]);
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut); buffer = buffer.slice(cut + 2);
      const field = (name: string) => block.split('\n').find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
      if (field('event') === null && field('data') === null) continue; // a comment line (": connected")
      events.push({ id: field('id'), event: field('event') ?? 'message', data: field('data') ?? '' });
    }
  }
  await reader.cancel().catch(() => {});
  return events;
}
// The stream protocol (marketplace rules §6): a batch is a manifest event, then one record event per NDJSON line; its
// last event carries the batch id. withIds: one event per finished batch. batchesOf: the batches rebuilt, each with
// its manifest, its record lines, the text the fingerprint covers, and whether it came as a replay.
export const withIds = (events: SseEvent[]) => events.filter((e) => e.id !== null);
export function batchesOf(events: SseEvent[]) {
  const out: { id: string; replay: boolean; manifest: Record<string, unknown>; lines: string[]; text: string }[] = [];
  let cur: { manifest: Record<string, unknown>; lines: string[]; replay: boolean } | null = null;
  for (const e of events) {
    if (e.event === 'manifest' || e.event === 'replay-manifest') cur = { manifest: JSON.parse(e.data), lines: [], replay: e.event === 'replay-manifest' };
    else if ((e.event === 'record' || e.event === 'replay-record') && cur) cur.lines.push(e.data);
    if (e.id !== null && cur) { out.push({ id: e.id, ...cur, text: cur.lines.map((l) => `${l}\n`).join('') }); cur = null; }
  }
  return out;
}
export const until = async (cond: () => boolean, ms = 2000) => { const end = Date.now() + ms; while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); };

// fetch for tests. Many tests look only at a response's status; a body nobody reads stays paused in Node's fetch,
// and when its connection closes later undici (seen on Node 24.22) crashes with an internal assertion. A real
// client reads what it asked for, so after each test every body that was not read is cancelled.
const responses: Response[] = [];
export async function fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const res = await globalThis.fetch(input, init);
  responses.push(res);
  return res;
}
// Called FIRST in each test file's cleanup, before its servers close their connections (review 2026-11-18:
// a hook registered here would run after the file's own hooks, i.e. too late).
export async function cancelUnread() {
  await Promise.all(responses.splice(0).map((r) => (r.bodyUsed ? undefined : r.body?.cancel().catch(() => {}))));
}
