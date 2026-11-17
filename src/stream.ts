// Stream batches and their manifest (FR-17, Decision D-02).
// A stream is delivered as batches. Every batch travels with a manifest saying which source it is from, its
// id, the time range it covers, the SHA3-256 fingerprint of the exact bytes delivered, and the Integritas proof
// reference once the batch is attested. The buyer verifies on the bytes they received (TC-FR17-03, TC-FR17-05).
// Used by the publisher service (to build manifests) and by buyers' clients (to verify).

import { sha3_256 } from '@noble/hashes/sha3';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

export interface Batch {
  batchId: number; // counts up by one; a jump tells the buyer that batches are missing
  from: string; // time range covered, ISO
  to: string;
  records: unknown[];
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

// The bytes of a batch as delivered: one line of JSON. The fingerprint is taken over exactly this text.
export const batchBytes = (b: Batch) => JSON.stringify(b.records);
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
  subscribe(after: number | null, onBatch: (b: Batch) => void): () => void;
  subscribers(): number; // how many connections are listening right now
}

// A stream source kept in memory: the publisher pushes batches in; the last `keep` are held so a subscriber who
// reconnects can catch up (TC-FR17-08). This is the publisher's own data on the publisher's own machine.
export function memorySource(source: string, keep = 100) {
  const held: Batch[] = [];
  const listeners = new Set<(b: Batch) => void>();
  return {
    source,
    oldest: () => held[0]?.batchId ?? null,
    subscribers: () => listeners.size,
    push(b: Batch) {
      held.push(b);
      if (held.length > keep) held.shift();
      for (const l of [...listeners]) l(b);
    },
    // Records the proof for a batch that was delivered before it was attested.
    attest(batchId: number, proofRef: string) { const b = held.find((x) => x.batchId === batchId); if (b) b.proofRef = proofRef; },
    subscribe(after: number | null, onBatch: (b: Batch) => void) {
      if (after !== null) for (const b of held) if (b.batchId > after) onBatch(b);
      listeners.add(onBatch);
      return () => { listeners.delete(onBatch); };
    },
  } satisfies StreamSource & { push(b: Batch): void; attest(batchId: number, proofRef: string): void };
}
