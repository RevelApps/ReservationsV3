import { Writable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import { AttachmentLink } from '@guestit/contracts';
import {
  clamdScanner,
  createDatabase,
  type Database,
  type MalwareScanner,
  type ObjectStore,
  s3ObjectStore,
  scanAttachment,
} from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eicar, jpegWithExif, pdf } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { attach, newReservation } from './attachments-setup';

// Block B30 against the real storage emulator and malware scanner of block
// B01 (decision T12; register DR-91 c): the S3 adapter on s3mock and the
// clamd adapter on ClamAV, then an upload that goes through quarantine, a
// real scan and the clean area to a download.
//
// The services come from TEST_OBJECT_STORAGE_ENDPOINT and
// TEST_MALWARE_SCANNER_URL (for example `docker compose up -d storage
// scanner`: http://localhost:9090 and tcp://localhost:3310), otherwise from
// Testcontainers. Without Docker this file fails: it is never skipped.
//
// ClamAV's EICAR signatures match the test string at the start of a file
// only, so a well-formed image or PDF cannot carry it to the real scanner:
// the infected case is checked on the adapter with the raw test file, and
// end to end with the scanner double (attachments.integration.test.ts).

const IMAGES = { storage: 'adobe/s3mock:5.2.3', scanner: 'clamav/clamav:1.5.3' };
const BUCKETS = { quarantine: 'guestit-quarantine', clean: 'guestit-clean' };

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
let r: Restaurant;
let store: ObjectStore;
let scanner: MalwareScanner;
const containers: StartedTestContainer[] = [];
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const silent = createLogger({
  service: 'worker',
  level: 'fatal',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

async function storageEndpoint(): Promise<string> {
  if (process.env.TEST_OBJECT_STORAGE_ENDPOINT) return process.env.TEST_OBJECT_STORAGE_ENDPOINT;
  const container = await new GenericContainer(IMAGES.storage)
    .withEnvironment({ COM_ADOBE_TESTING_S3MOCK_STORE_INITIAL_BUCKETS: `${BUCKETS.quarantine},${BUCKETS.clean}` })
    .withExposedPorts(9090)
    .withWaitStrategy(Wait.forHttp('/', 9090).forStatusCodeMatching((status) => status < 500))
    .start();
  containers.push(container);
  return `http://${container.getHost()}:${container.getMappedPort(9090)}`;
}

async function scannerUrl(): Promise<URL> {
  if (process.env.TEST_MALWARE_SCANNER_URL) return new URL(process.env.TEST_MALWARE_SCANNER_URL);
  // The image carries a signature snapshot; clamd reports healthy once it has loaded it.
  const container = await new GenericContainer(IMAGES.scanner)
    .withExposedPorts(3310)
    .withWaitStrategy(Wait.forHealthCheck())
    .withStartupTimeout(600_000)
    .start();
  containers.push(container);
  return new URL(`tcp://${container.getHost()}:${container.getMappedPort(3310)}`);
}

beforeAll(async () => {
  const [endpoint, clamd] = await Promise.all([storageEndpoint(), scannerUrl()]);
  store = s3ObjectStore({
    endpoint,
    region: 'eu-central-1',
    buckets: BUCKETS,
    accessKeyId: 'local',
    secretAccessKey: 'local',
  });
  scanner = clamdScanner(clamd, { timeoutMs: 30_000 });
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'storage-test-link-secret-of-32-chars!!' },
  });
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  r = await restaurant(app, 'files-real');
}, 900_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
  await Promise.all(containers.map((container) => container.stop()));
});

describe('the S3 adapter on the storage emulator', () => {
  it('puts, reads, copies between the areas and removes; a missing object reads as null', async () => {
    const key = 'org/o/loc/l/res/r/adapter-check';
    await store.put('quarantine', key, pdf(1), 'application/pdf');
    expect(await store.exists('quarantine', key)).toBe(true);
    expect((await store.get('quarantine', key))!.equals(pdf(1))).toBe(true);
    await store.copy('quarantine', 'clean', key);
    expect((await store.get('clean', key))!.equals(pdf(1))).toBe(true);
    await store.remove('quarantine', key);
    await store.remove('clean', key);
    expect(await store.get('clean', key)).toBeNull();
    expect(await store.exists('quarantine', key)).toBe(false);
    // Removing what is already gone is not an error (the purge job may run twice).
    await store.remove('clean', key);
  });
});

describe('the clamd adapter on ClamAV', () => {
  it('a clean file is clean; the EICAR test file is reported with its signature', async () => {
    expect(await scanner.scan(pdf(2))).toEqual({ clean: true });
    const verdict = await scanner.scan(eicar());
    expect(verdict.clean).toBe(false);
    expect(verdict.clean === false && verdict.signature).toMatch(/eicar/i);
  });
});

describe('an upload end to end', () => {
  it('quarantine → real scan → clean area → download of the stripped bytes', async () => {
    const id = await newReservation(r);
    const attachment = await attach(r, id, jpegWithExif({ orientation: 3, seed: 9 }));
    expect(attachment.scanStatus).toBe('quarantined');
    const outcome = await scanAttachment(
      { db: worker, store, scanner, logger: silent, now: () => clock.now() },
      r.scope,
      attachment.id,
      { number: 0, last: false },
    );
    expect(outcome).toBe('clean');
    const link = AttachmentLink.parse((await r.admin.send('get', r.path(`/attachments/${attachment.id}/link`))).body);
    const res = await r.admin.send('get', link.url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    const bytes = Buffer.from(res.body as Buffer);
    expect(bytes.length).toBe(attachment.sizeBytes);
    expect(bytes.includes('GPS-SECRET')).toBe(false);
  });
});
