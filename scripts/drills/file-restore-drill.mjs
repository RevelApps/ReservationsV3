#!/usr/bin/env node
// File-restore drill (block B26 acceptance 3; runbook
// docs/operations/runbooks/file-restore.md; register DR-106 b).
//
// Rehearses the restore of attachments from the backup copy with the
// application's own S3 adapter, and times it: write drill objects under
// drill/<run>/ in the clean area, record their SHA-256, copy them to the backup
// bucket, lose the originals, restore from the backup, and verify every hash.
// It touches only its own drill/<run>/ keys and removes them afterwards.
//
//   node scripts/drills/file-restore-drill.mjs [--objects 50]
//
// Storage: OBJECT_STORAGE_* as for the worker, plus DRILL_BACKUP_BUCKET (the
// backup copy; default "<clean bucket>-backup"). Without OBJECT_STORAGE_* the
// drill starts the local storage double (apps/web/e2e/support/file-doubles.mjs)
// — the same S3 calls, no versioning. Restoring from the provider's object
// versions is rehearsed on staging as a launch step (GO-NO-GO.md).
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { objectStoreConfigFromEnv, s3ObjectStore } from '@guestit/backend';

const { values } = parseArgs({ options: { objects: { type: 'string', default: '50' } } });
const count = Math.max(1, Math.min(10_000, Number(values.objects) || 50));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

let double = null;
let config = objectStoreConfigFromEnv(process.env);
if (!config) {
  const port = 39_000 + Math.floor(Math.random() * 1_000);
  double = spawn(
    'node',
    [resolve(import.meta.dirname, '../../apps/web/e2e/support/file-doubles.mjs'), String(port), String(port + 1)],
    {
      stdio: 'ignore',
    },
  );
  await new Promise((done) => setTimeout(done, 500));
  config = {
    endpoint: `http://127.0.0.1:${port}`,
    region: 'eu-central-1',
    buckets: { quarantine: 'drill-quarantine', clean: 'drill-clean' },
    accessKeyId: 'drill',
    secretAccessKey: 'drill',
  };
}
const live = s3ObjectStore(config);
const backupBucket = process.env.DRILL_BACKUP_BUCKET || `${config.buckets.clean}-backup`;
const backup = s3ObjectStore({ ...config, buckets: { quarantine: backupBucket, clean: backupBucket } });

const run = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
const keys = Array.from({ length: count }, (_, i) => `drill/${run}/file-${String(i).padStart(5, '0')}`);
const expected = new Map();
const report = { run, storage: double ? 'local double' : (config.endpoint ?? 'provider default'), objects: count };
const timed = async (label, step) => {
  const started = performance.now();
  await step();
  report[label] = `${Math.round(performance.now() - started)} ms`;
};

const failures = [];
try {
  await timed('prepare', async () => {
    for (const key of keys) {
      const bytes = randomBytes(2_048 + Math.floor(Math.random() * 30_000));
      expected.set(key, sha(bytes));
      await live.put('clean', key, bytes, 'application/octet-stream');
      await backup.put('clean', key, bytes, 'application/octet-stream');
    }
  });
  await timed('loss', async () => {
    for (const key of keys) await live.remove('clean', key);
    const left = (await Promise.all(keys.map((key) => live.exists('clean', key)))).filter(Boolean).length;
    if (left) throw new Error(`${left} objects survived the simulated loss`);
  });
  await timed('restore', async () => {
    for (const key of keys) {
      const bytes = await backup.get('clean', key);
      if (!bytes) {
        failures.push(`${key}: missing in the backup`);
        continue;
      }
      if (sha(bytes) !== expected.get(key)) {
        failures.push(`${key}: backup copy does not match its hash; not restored`);
        continue;
      }
      await live.put('clean', key, bytes, 'application/octet-stream');
    }
  });
  await timed('verify', async () => {
    for (const key of keys) {
      const bytes = await live.get('clean', key);
      if (!bytes || sha(bytes) !== expected.get(key)) failures.push(`${key}: restored object wrong or missing`);
    }
  });
} catch (error) {
  failures.push(String(error.message ?? error));
} finally {
  for (const key of keys) {
    await live.remove('clean', key).catch(() => {});
    await backup.remove('clean', key).catch(() => {});
  }
  double?.kill();
}

report.outcome = failures.length ? 'FAIL' : 'PASS';
console.log(JSON.stringify(report, null, 2));
for (const failure of failures.slice(0, 20)) console.error(`  ${failure}`);
process.exit(failures.length ? 1 : 0);
