import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { managedDelivery, type ManagedConfig } from '../src/managed-config.js';

// Edge Studio ADR 0046: the publisher shipped with Edge Studio reads what to serve, and its relay credential, from
// Edge Studio (GET /api/marketplace/delivery/publisher-config) instead of a hand-written DELIVERY_CONFIG.
const dir = mkdtempSync(join(tmpdir(), 'managed-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FILE = join(dir, 'readings.json');
writeFileSync(FILE, '{"t":1}\n');
const FP = 'a'.repeat(64);
const RELAY = { url: 'https://relay.test', publisherId: 'seller-1', secret: 's'.repeat(40) };

function setup(first: ManagedConfig) {
  const state = { config: first as ManagedConfig | Error, feeds: [] as { sourceId: string; stopped: boolean }[], relays: [] as (typeof RELAY | null)[] };
  const managed = managedDelivery({
    load: async () => { if (state.config instanceof Error) throw state.config; return state.config; },
    startFeed: (sourceId, _stream, signal) => {
      const feed = { sourceId, stopped: false };
      signal.addEventListener('abort', () => { feed.stopped = true; });
      state.feeds.push(feed);
      return { lastDataAt: () => null };
    },
    onRelay: (relay) => state.relays.push(relay),
    log: () => {},
  });
  return { state, managed };
}

describe('ADR 0046 publisher configuration from Edge Studio', () => {
  it('serves the files, streams and sources Edge Studio names, and starts the relay with its credential', async () => {
    const { state, managed } = setup({ relay: RELAY, sources: ['SRC-1'], streams: { 'L-S1': 'SRC-1', 'L-S2': 'SRC-1' }, files: { 'L-F': { path: FILE, fingerprint: FP } } });
    await managed.refresh();
    expect(managed.file('L-F')).toEqual({ path: FILE, fingerprint: FP });
    expect(managed.stream('L-S1')).not.toBeNull();
    expect(managed.stream('L-S1')).toBe(managed.stream('L-S2')); // one stream per source, shared by its listings
    expect(managed.sources()).toEqual(['SRC-1']);
    expect(state.feeds.map((f) => f.sourceId)).toEqual(['SRC-1']);
    expect(state.relays).toEqual([RELAY]);
  });

  it('follows changes: new listings appear, removed ones go and their feed stops, the relay restarts only when its credential changes', async () => {
    const { state, managed } = setup({ relay: RELAY, sources: ['SRC-1'], streams: { 'L-S1': 'SRC-1' }, files: {} });
    await managed.refresh();
    state.config = { relay: RELAY, sources: ['SRC-1', 'SRC-2'], streams: { 'L-S2': 'SRC-2' }, files: {} };
    await managed.refresh();
    expect(managed.stream('L-S1')).toBeNull();
    expect(managed.stream('L-S2')).not.toBeNull();
    expect(state.feeds).toEqual([{ sourceId: 'SRC-1', stopped: true }, { sourceId: 'SRC-2', stopped: false }]);
    expect(state.relays).toHaveLength(1); // same credential: the agent keeps running
    state.config = { relay: { ...RELAY, secret: 't'.repeat(40) }, sources: ['SRC-2'], streams: { 'L-S2': 'SRC-2' }, files: {} };
    await managed.refresh();
    expect(state.relays).toHaveLength(2);
  });

  it('keeps the last configuration when Edge Studio cannot be reached, and skips a file it cannot serve', async () => {
    const { state, managed } = setup({ relay: null, sources: ['SRC-1'], streams: {}, files: { 'L-F': { path: FILE, fingerprint: FP }, 'L-MISSING': { path: join(dir, 'gone.json'), fingerprint: FP }, 'L-BADFP': { path: FILE, fingerprint: 'nope' } } });
    await managed.refresh();
    expect(managed.file('L-MISSING')).toBeNull();
    expect(managed.file('L-BADFP')).toBeNull();
    state.config = new Error('Edge Studio unreachable');
    await expect(managed.refresh()).rejects.toThrow();
    expect(managed.file('L-F')).toEqual({ path: FILE, fingerprint: FP });
    expect(state.relays).toEqual([null]);
  });
});

describe('Edge Studio connected in the app: the marketplace address comes from Edge Studio', () => {
  it('takes an https address from the configuration, follows a change, and has none while Edge Studio is not connected', async () => {
    const { state, managed } = setup({ relay: null, sources: [], streams: {}, files: {} });
    await managed.refresh();
    expect(managed.marketplaceUrl()).toBeNull(); // an Edge Studio that is not connected names no marketplace
    state.config = { relay: null, sources: [], streams: {}, files: {}, marketplaceUrl: 'https://market.test' };
    await managed.refresh();
    expect(managed.marketplaceUrl()).toBe('https://market.test');
    state.config = { relay: null, sources: [], streams: {}, files: {}, marketplaceUrl: 'http://market.test' };
    await managed.refresh();
    expect(managed.marketplaceUrl()).toBeNull(); // never plain http
    state.config = { relay: null, sources: [], streams: {}, files: {}, marketplaceUrl: 'https://market.test' };
    await managed.refresh();
    state.config = new Error('Edge Studio restarting');
    await expect(managed.refresh()).rejects.toThrow();
    expect(managed.marketplaceUrl()).toBe('https://market.test'); // the last configuration stays in force
  });
});
