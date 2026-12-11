import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { type AiMappingRequest, ImportExceptions, ImportJob, type ResolveDecision } from '@guestit/contracts';
import { analyzeImport, type Database, dryRunImport, type ImportAiProvider, type ObjectStore } from '@guestit/backend';
import type { Client } from 'pg';
import { createLogger } from '@guestit/observability/node';
import type request from 'supertest';
import { expect } from 'vitest';
import type { Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';

// Block B23 — shared set-up of the import suites (AIMIG-001..004; DR-101).

type Browser = Restaurant['admin'];

/** A synthetic fixture of packages/backend (DR-101 b: no real export files yet, DR-24). */
export function fixture(name: string): Buffer {
  return readFileSync(require.resolve(`../../../../packages/backend/src/imports/fixtures/${name}`));
}

export function uploadFile(
  who: Browser,
  r: Restaurant,
  bytes: Buffer,
  options: { filename?: string; type?: string; key?: Record<string, string> } = {},
): Promise<request.Response> {
  const query = options.filename === undefined ? '' : `?filename=${encodeURIComponent(options.filename)}`;
  return who.send('post', r.path(`/imports${query}`), bytes, {
    headers: { ...(options.key ?? idempotency()), 'Content-Type': options.type ?? 'application/octet-stream' },
  });
}

export async function uploaded(r: Restaurant, name: string, bytes = fixture(name)): Promise<ImportJob> {
  const res = await uploadFile(r.admin, r, bytes, { filename: name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ImportJob.parse(res.body);
}

export async function requestAnalysis(r: Restaurant, job: ImportJob, who: Browser = r.admin): Promise<ImportJob> {
  const res = await who.send(
    'post',
    r.path(`/imports/${job.id}/analyze`),
    { version: job.version },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return ImportJob.parse(res.body);
}

export async function getJob(r: Restaurant, id: string): Promise<ImportJob> {
  const res = await r.admin.send('get', r.path(`/imports/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ImportJob.parse(res.body);
}

/** An AI provider double: answers `answer` (or throws) and records every request it receives. */
export function fixtureAi(
  answer: unknown | ((request: AiMappingRequest) => unknown),
): ImportAiProvider & { requests: AiMappingRequest[] } {
  const requests: AiMappingRequest[] = [];
  return {
    name: 'fixture',
    modelVersion: 'fixture-1',
    requests,
    propose(req) {
      requests.push(structuredClone(req));
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(typeof answer === 'function' ? (answer as (r: AiMappingRequest) => unknown)(req) : answer);
    },
  };
}

export function workerLogger(lines: string[]) {
  return createLogger({
    service: 'worker',
    level: 'trace',
    destination: new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    }),
  });
}

/** Runs the worker's analysis for one job in-process, as the worker would. */
export function runAnalysis(
  deps: {
    db: Database;
    store: ObjectStore;
    ai: ImportAiProvider | null;
    logs?: string[];
    now?: () => Date;
    documents?: boolean;
  },
  r: Restaurant,
  id: string,
) {
  return analyzeImport(
    {
      db: deps.db,
      store: deps.store,
      ai: deps.ai,
      logger: workerLogger(deps.logs ?? []),
      now: deps.now ?? (() => new Date()),
      documents: deps.documents,
    },
    r.scope,
    id,
  );
}

/** Upload, request the analysis and run it. */
export async function analysed(
  deps: Parameters<typeof runAnalysis>[0],
  r: Restaurant,
  name: string,
  bytes?: Buffer,
): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, name, bytes));
  await runAnalysis(deps, r, job.id);
  return getJob(r, job.id);
}

// ---------------------------------------------------------------------------
// Block B24 — the dry run (AIMIG-005..009; DR-102).

/** The column → field mapping of fixtures/resolution.csv, with its status value mappings. */
export const RESOLUTION_MAPPING = {
  mappings: [
    { sourceColumn: 'Nummer', targetField: 'reservation.externalId' },
    { sourceColumn: 'Datum', targetField: 'reservation.date' },
    { sourceColumn: 'Tijd', targetField: 'reservation.time' },
    { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
    { sourceColumn: 'Naam', targetField: 'guest.name' },
    { sourceColumn: 'E-mail', targetField: 'guest.email' },
    { sourceColumn: 'Telefoon', targetField: 'guest.phone' },
    { sourceColumn: 'Status', targetField: 'reservation.status' },
    { sourceColumn: 'Tafel', targetField: 'reservation.areaOrTable' },
    { sourceColumn: 'Dieet', targetField: 'guest.dietary' },
  ],
  valueMappings: [
    { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
    { sourceColumn: 'Status', sourceValue: 'Aanvraag', targetValue: 'request' },
    { sourceColumn: 'Status', sourceValue: 'Geannuleerd', targetValue: 'cancelled' },
  ],
};

export async function saveMapping(
  r: Restaurant,
  job: ImportJob,
  body: { mappings: { sourceColumn: string; targetField: string | null }[]; valueMappings?: unknown[] },
  who: Browser = r.admin,
): Promise<ImportJob> {
  const res = await who.send(
    'post',
    r.path(`/imports/${job.id}/map`),
    { version: job.version, valueMappings: [], ...body },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ImportJob.parse(res.body);
}

export function sendDryRun(r: Restaurant, job: ImportJob, body: object = {}, who: Browser = r.admin) {
  return who.send(
    'post',
    r.path(`/imports/${job.id}/dry-run`),
    { version: job.version, ...body },
    {
      headers: idempotency(),
    },
  );
}

export async function requestDryRun(r: Restaurant, job: ImportJob, body: object = {}, who: Browser = r.admin) {
  const res = await sendDryRun(r, job, body, who);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return ImportJob.parse(res.body);
}

/** Runs the worker's dry run for one job in-process, as the worker would. */
export function runDryRun(
  deps: { db: Database; store: ObjectStore; logs?: string[]; now?: () => Date; threshold?: number },
  r: Restaurant,
  id: string,
) {
  return dryRunImport(
    {
      db: deps.db,
      store: deps.store,
      logger: workerLogger(deps.logs ?? []),
      now: deps.now ?? (() => new Date()),
      sharedPhoneThreshold: deps.threshold ?? 3,
    },
    r.scope,
    id,
  );
}

export async function exceptionsOf(r: Restaurant, id: string, query = '', who: Browser = r.admin) {
  const res = await who.send('get', r.path(`/imports/${id}/exceptions${query}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ImportExceptions.parse(res.body);
}

export function sendResolve(
  r: Restaurant,
  job: ImportJob,
  decisions: ResolveDecision[] | object[],
  who: Browser = r.admin,
) {
  return who.send(
    'post',
    r.path(`/imports/${job.id}/resolve`),
    { version: job.version, decisions },
    {
      headers: idempotency(),
    },
  );
}

/**
 * The existing profiles fixtures/resolution.csv meets: Anna (email and phone
 * match), Chloé (her phone with another email), Dirk and Eva (one row's email
 * and phone point at both), and two guests sharing one phone (ambiguous).
 */
export async function seedResolutionGuests(owner: Client, r: Restaurant) {
  const add = async (name: string, email: string | null, phone: string | null) => {
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO guest (organisation_id, name, email, phone) VALUES ($1, $2, $3, $4) RETURNING id`,
      [r.scope.organisationId, name, email, phone],
    );
    return rows[0]!.id;
  };
  return {
    anna: await add('Anna de Vries', 'anna@example.test', '+31612345678'),
    chloe: await add('Chloé Martin', 'chloe@old.example.test', '+31623456789'),
    dirk: await add('Dirk Visser', 'dirk@example.test', null),
    eva: await add('Eva Visser', null, '+31634567890'),
    smit1: await add('Jan Smit', null, '+31645678901'),
    smit2: await add('Els Smit', null, '+31645678901'),
  };
}

// ---------------------------------------------------------------------------
// Block B25 — the commit, the rollback and the report (AIMIG-010..013; DR-103).

/** Map, dry run and decide fixtures/resolution.csv until it is ready to commit. */
export async function readyJob(
  deps: { db: Database; store: ObjectStore; now?: () => Date },
  r: Restaurant,
  guests: Awaited<ReturnType<typeof seedResolutionGuests>>,
  options: { dietary?: boolean; occupancy?: 'without_table' | 'skip'; bytes?: Buffer } = {},
): Promise<ImportJob> {
  const uploadedJob = await requestAnalysis(r, await uploaded(r, 'resolution.csv', options.bytes));
  await runAnalysis({ ...deps, ai: null }, r, uploadedJob.id);
  const mapped = await saveMapping(r, await getJob(r, uploadedJob.id), RESOLUTION_MAPPING);
  const requested = await requestDryRun(r, mapped, {
    ...(options.dietary ? { dietary: { lawfulBasis: 'consent' } } : {}),
    ...(options.occupancy ? { occupancy: options.occupancy } : {}),
  });
  expect(await runDryRun(deps, r, requested.id)).toBe('validated');
  let job = await getJob(r, requested.id);
  const exceptions = await exceptionsOf(r, job.id);
  const item = (row: number) => exceptions.items.find((i) => i.rowNumber === row);
  const decisions: object[] = [];
  if (item(4)?.group)
    decisions.push({ kind: 'identity', group: item(4)!.group, resolution: 'link', guestId: guests.chloe });
  if (item(5)?.group) {
    decisions.push({
      kind: 'identity',
      group: item(5)!.group,
      resolution: 'merge',
      guestId: guests.dirk,
      mergeGuestId: guests.eva,
    });
  }
  if (item(6)?.group) decisions.push({ kind: 'identity', group: item(6)!.group, resolution: 'new' });
  const night = exceptions.items.find((i) => i.rowNumber === 7 && i.cause === 'ambiguous_time');
  if (night) decisions.push({ kind: 'time', recordId: night.recordId, occurrence: 'second' });
  if (decisions.length > 0) {
    const res = await sendResolve(r, job, decisions);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    job = ImportJob.parse(res.body);
  }
  return job;
}

export function sendCommit(r: Restaurant, job: ImportJob, body: object = {}, who: Browser = r.admin) {
  return who.send(
    'post',
    r.path(`/imports/${job.id}/commit`),
    { version: job.version, ...body },
    { headers: idempotency() },
  );
}

export function sendResume(r: Restaurant, job: ImportJob, who: Browser = r.admin) {
  return who.send('post', r.path(`/imports/${job.id}/resume`), { version: job.version }, { headers: idempotency() });
}

export function sendRollback(r: Restaurant, job: ImportJob, reason = 'Wrong file imported', who: Browser = r.admin) {
  return who.send(
    'post',
    r.path(`/imports/${job.id}/rollback`),
    { version: job.version, reason },
    { headers: idempotency() },
  );
}

export async function requestCommit(r: Restaurant, job: ImportJob, body: object = {}): Promise<ImportJob> {
  const res = await sendCommit(r, job, body);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  return ImportJob.parse(res.body);
}
