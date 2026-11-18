import type { INestApplication } from '@nestjs/common';
import { LocationReport, OptimizerKpis, OrganisationReport, Predictions } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { seedYear, YEAR_FROM, YEAR_TO } from './year-of-data';

// Block B21a and B21b acceptance 6, through the whole HTTP pipeline on one
// year of data (year-of-data.ts: a large restaurant with 150 reservations a
// day for 365 days, 54,750, with recorded predictions and decision-log rows):
// a report and the optimizer KPIs answer within 1 s (p95), a day's
// predictions — reading the last 90 days of history — within 200 ms. One
// seeded year serves both blocks, so the performance suite does not seed two
// years at once.

const BUDGET_MS = 1_000;
const PREDICTION_BUDGET_MS = 200;
const FROM = YEAR_FROM;
const TO = YEAR_TO;
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let orgPath: string;
let admin: Awaited<ReturnType<typeof seedYear>>['admin'];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T20:00:00.000Z')),
  });
  ({ path, orgPath, admin } = await seedYear(app, tdb, 'reports-perf', { predictions: true }));
}, 900_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const p95 = (samples: number[]) => [...samples].sort((x, y) => x - y)[Math.ceil(samples.length * 0.95) - 1]!;

async function measure(url: string, runs: number, schema: { parse: (v: unknown) => unknown }) {
  const samples: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now();
    const res = await admin.send('get', url);
    samples.push(performance.now() - started);
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    schema.parse(res.body);
  }
  return p95(samples);
}

describe('report performance (acceptance 6)', () => {
  it(`a year of data answers within ${BUDGET_MS} ms (p95), the location and the organisation`, async () => {
    const location = await measure(path(`/reports/summary?from=${FROM}&to=${TO}`), 10, LocationReport);
    const organisation = await measure(`${orgPath}?from=${FROM}&to=${TO}`, 10, OrganisationReport);
    console.warn(
      `reports, 54,750 reservations over 365 days: location p95 ${location.toFixed(1)} ms, organisation p95 ${organisation.toFixed(1)} ms`,
    );
    expect(location).toBeLessThan(BUDGET_MS);
    expect(organisation).toBeLessThan(BUDGET_MS);
  }, 180_000);
});

describe('prediction and KPI performance (block B21b acceptance 6)', () => {
  it(`a day's predictions within ${PREDICTION_BUDGET_MS} ms and a year of KPIs within ${BUDGET_MS} ms (p95)`, async () => {
    // The day itself has 150 live and cancelled reservations; warm the connection pool once.
    await admin.send('get', path(`/predictions?date=${TO}`));
    const predictions = await measure(path(`/predictions?date=${TO}`), 20, Predictions);
    const kpis = await measure(path(`/reports/optimizer?from=${FROM}&to=${TO}`), 10, OptimizerKpis);
    console.warn(
      `predictions (90 days of history, 150 reservations): p95 ${predictions.toFixed(1)} ms; ` +
        `optimizer KPIs over 365 days: p95 ${kpis.toFixed(1)} ms`,
    );
    expect(predictions).toBeLessThan(PREDICTION_BUDGET_MS);
    expect(kpis).toBeLessThan(BUDGET_MS);
  }, 180_000);
});
