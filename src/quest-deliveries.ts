// Accepted quest deliveries, served as the file entries "quest-<submission id>" (#1376). Edge Studio keeps each
// delivery file and an index, quest-deliveries.json, in its marketplace-deliveries folder; this service mounts that
// folder read-only (QUEST_DELIVERIES_DIR) and reads the index on each request, so a new delivery needs no restart and
// no hand-copied configuration. The index names files, not paths: anything that could leave the folder is refused.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PublishedFile } from './publisher.js';

const ENTRY = /^quest-[0-9A-Za-z-]{1,64}$/;
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,254}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/i;

export function questDeliveryFile(dir: string, id: string): PublishedFile | null {
  if (!ENTRY.test(id)) return null;
  let index: unknown;
  try { index = JSON.parse(readFileSync(join(dir, 'quest-deliveries.json'), 'utf8')); } catch { return null; }
  if (!index || typeof index !== 'object' || !Object.hasOwn(index, id)) return null;
  const entry = (index as Record<string, { file?: unknown; fingerprint?: unknown }>)[id];
  if (typeof entry?.file !== 'string' || !FILE_NAME.test(entry.file) || entry.file.includes('..')) return null;
  if (typeof entry.fingerprint !== 'string' || !FINGERPRINT.test(entry.fingerprint)) return null;
  return { path: join(dir, entry.file), fingerprint: entry.fingerprint };
}
