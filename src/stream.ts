// Stream batches and their manifest (FR-17, Decision D-02), in the marketplace's stream protocol
// (docs/IMPLEMENTATION-RULES-FINAL.md §6 there): Server-Sent Events of NDJSON records. Each record carries
// record_id, timestamp_utc and batch_id. Every batch travels with a manifest event saying which source it is from,
// its id, the time range it covers, the SHA3-256 fingerprint of the exact bytes delivered (the batch's NDJSON
// lines), and the Integritas proof reference once the batch is attested. The buyer verifies on the bytes they
// received (TC-FR17-03, TC-FR17-05). Used by the publisher service and by buyers' clients.

import { sha3_256 } from '@noble/hashes/sha3';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

// One reading. record_id and timestamp_utc are required; any other fields are the reading itself.
export interface StreamRecord { record_id: string; timestamp_utc: string; [field: string]: unknown }
export interface Batch {
  batchId: number; // counts up by one; a jump tells the buyer that batches are missing
  from: string; // time range covered, ISO
  to: string;
  records: StreamRecord[];
  proofRef?: string; // Integritas reference, once the batch has been attested
}
export interface Manifest {
  source: string;
  batchId: number;
  from: string;
  to: string;
  fingerprint: string; // SHA3-256 (hex) of the delivered bytes
  // verified: an Integritas proof exists for exactly these bytes. Otherwise unverified (pending, failed or none).
  status: 'verified' | 'unverified';
  proofRef: string | null;
}

// The records of a batch as delivered: one JSON line each, starting with record_id, timestamp_utc and batch_id.
// A reading's own batch_id field never replaces the real one (stage review 2026-11-19).
export const recordLines = (b: Batch) => b.records.map(({ record_id, timestamp_utc, batch_id: _ignored, ...reading }) => JSON.stringify({ record_id, timestamp_utc, batch_id: b.batchId, ...reading }));
// The bytes of a batch as delivered: its NDJSON lines, each ending in a line feed. The fingerprint is taken over
// exactly this text; a buyer rebuilds it from the record events of the batch (batchText).
export const batchText = (lines: string[]) => lines.map((l) => `${l}\n`).join('');
export const batchBytes = (b: Batch) => batchText(recordLines(b));
export const fingerprintOf = (text: string) => bytesToHex(sha3_256(utf8ToBytes(text)));

export function manifestOf(source: string, b: Batch): Manifest {
  return { source, batchId: b.batchId, from: b.from, to: b.to, fingerprint: fingerprintOf(batchBytes(b)), status: b.proofRef ? 'verified' : 'unverified', proofRef: b.proofRef ?? null };
}

// For the buyer: do the bytes received match the manifest they came with? A changed byte fails (TC-FR17-05).
// "match" says the bytes are the ones the manifest describes; whether they are attested is manifest.status.
export function verifyBatch(receivedText: string, manifest: Pick<Manifest, 'fingerprint'>): 'match' | 'mismatch' {
  return /^[0-9a-f]{64}$/.test(manifest.fingerprint) && fingerprintOf(receivedText) === manifest.fingerprint ? 'match' : 'mismatch';
}

// Where the publisher service gets a stream's batches from. `after` is the last batch id the buyer already has
// (null: start with what comes next). `oldest` is the oldest batch still held for replay.
export interface StreamSource {
  source: string;
  oldest(): number | null;
  newest(): number | null; // the newest batch held at all (also when it is older than the replay window)
  subscribe(after: number | null, onBatch: (b: Batch) => void): () => void;
  subscribers(): number; // how many connections are listening right now
}

// A stream source kept in memory: the publisher pushes batches in, and those that ended within the replay window
// (10 minutes, rules §6; at most `keep`) are held, so a subscriber who reconnects can catch up (TC-FR17-08). This is
// the publisher's own data on the publisher's own machine.
export const REPLAY_WINDOW_MS = 10 * 60_000;
export function memorySource(source: string, keep = 100, now: () => Date = () => new Date()) {
  const held: Batch[] = [];
  const listeners = new Set<(b: Batch) => void>();
  // Still within the replay window (a batch whose end time cannot be read is kept until `keep` pushes it out).
  const recent = (b: Batch) => { const end = Date.parse(b.to); return Number.isNaN(end) || end >= now().getTime() - REPLAY_WINDOW_MS; };
  return {
    source,
    oldest: () => held.find(recent)?.batchId ?? null,
    newest: () => held.at(-1)?.batchId ?? null,
    subscribers: () => listeners.size,
    push(b: Batch) {
      // Rules §6: every record carries record_id and timestamp_utc; a batch without them is refused, never sent.
      for (const r of b.records) {
        if (typeof r.record_id !== 'string' || !r.record_id) throw new Error(`batch ${b.batchId}: a record has no record_id`);
        if (typeof r.timestamp_utc !== 'string' || !r.timestamp_utc) throw new Error(`batch ${b.batchId}: a record has no timestamp_utc`);
      }
      held.push(b);
      if (held.length > keep) held.shift();
      for (const l of [...listeners]) l(b);
    },
    // Records the proof for a batch that was delivered before it was attested.
    attest(batchId: number, proofRef: string) { const b = held.find((x) => x.batchId === batchId); if (b) b.proofRef = proofRef; },
    subscribe(after: number | null, onBatch: (b: Batch) => void) {
      if (after !== null) for (const b of held) if (b.batchId > after && recent(b)) onBatch(b);
      listeners.add(onBatch);
      return () => { listeners.delete(onBatch); };
    },
  } satisfies StreamSource & { push(b: Batch): void; attest(batchId: number, proofRef: string): void };
}
