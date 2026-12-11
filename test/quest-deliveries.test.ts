import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { questDeliveryFile } from '../src/quest-deliveries.js';

// Live finding 2026-12-03 (A16, #1376): accepted quest deliveries were never served, because Edge Studio's file
// entry had to be copied into this service's configuration by hand. Edge Studio now keeps quest-deliveries.json
// beside the files; this service mounts that folder read-only and looks entries up there.
const dir = mkdtempSync(join(tmpdir(), 'quest-deliveries-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FP = 'a'.repeat(64);
const index = (entries: unknown) => writeFileSync(join(dir, 'quest-deliveries.json'), JSON.stringify(entries));

describe('#1376 quest deliveries from Edge Studio', () => {
  it('finds an accepted delivery by its entry name, inside the mounted folder', () => {
    index({ 'quest-01a23be3-882b-75f1-8dca-02713c66e0c9': { file: 'quest-Q-slot-1-abc.ndjson', fingerprint: FP } });
    expect(questDeliveryFile(dir, 'quest-01a23be3-882b-75f1-8dca-02713c66e0c9')).toEqual({ path: join(dir, 'quest-Q-slot-1-abc.ndjson'), fingerprint: FP });
  });

  it('refuses names that could leave the folder, bad fingerprints, other ids and a broken index', () => {
    index({
      'quest-up': { file: '../secret.json', fingerprint: FP },
      'quest-abs': { file: '/etc/passwd', fingerprint: FP },
      'quest-dot': { file: '.hidden', fingerprint: FP },
      'quest-fp': { file: 'ok.ndjson', fingerprint: 'not-hex' },
      'listing-1': { file: 'ok.ndjson', fingerprint: FP },
    });
    for (const id of ['quest-up', 'quest-abs', 'quest-dot', 'quest-fp', 'listing-1', 'quest-missing', 'quest-../x', 'constructor', '__proto__']) {
      expect([id, questDeliveryFile(dir, id)]).toEqual([id, null]);
    }
    writeFileSync(join(dir, 'quest-deliveries.json'), '{ not json');
    expect(questDeliveryFile(dir, 'quest-up')).toBeNull();
  });

  it('answers nothing when the folder has no index', () => {
    expect(questDeliveryFile(join(dir, 'absent'), 'quest-x')).toBeNull();
  });
});
