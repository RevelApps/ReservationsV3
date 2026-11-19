import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { type AiMappingRequest, ImportJob } from '@guestit/contracts';
import { analyzeImport, type Database, type ImportAiProvider, type ObjectStore } from '@guestit/backend';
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
  deps: { db: Database; store: ObjectStore; ai: ImportAiProvider | null; logs?: string[]; now?: () => Date },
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
