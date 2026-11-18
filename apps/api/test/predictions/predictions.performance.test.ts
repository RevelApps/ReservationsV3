import type { INestApplication } from '@nestjs/common';
import { OptimizerKpis, Predictions } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { seedYear, YEAR_FROM, YEAR_TO } from '../reporting/year-of-data';

// Block B21b acceptance 6: a prediction answers within 200 ms and the
// optimizer KPIs within 1 s (p95) on a year of data (year-of-data.ts: 54,750
// reservations, with recorded predictions and decision-log rows), through the
// whole HTTP pipeline. The predictions read the last 90 days of history.

const PREDICTION_BUDGET_MS = 200;
const KPI_BUDGET_MS = 1_000;
let tdb: TestDatabase;
let app: INestApplication;
let path: (suffix: string) => string;
let admin: Awaited<ReturnType<typeof seedYear>>['admin'];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock: new FakeClock(new Date('2026-09-24T10:00:00.000Z')),
  });
  ({ path, admin } = await seedYear(app, tdb, 'pred-perf', { predictions: true }));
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

describe('prediction and KPI performance (acceptance 6)', () => {
  it(`a day's predictions within ${PREDICTION_BUDGET_MS} ms and a year of KPIs within ${KPI_BUDGET_MS} ms (p95)`, async () => {
    // The day itself has 150 live and cancelled reservations; warm the connection pool once.
    await admin.send('get', path(`/predictions?date=${YEAR_TO}`));
    const predictions = await measure(path(`/predictions?date=${YEAR_TO}`), 20, Predictions);
    const kpis = await measure(path(`/reports/optimizer?from=${YEAR_FROM}&to=${YEAR_TO}`), 10, OptimizerKpis);
    console.warn(
      `predictions (90 days of history, 150 reservations): p95 ${predictions.toFixed(1)} ms; ` +
        `optimizer KPIs over 365 days: p95 ${kpis.toFixed(1)} ms`,
    );
    expect(predictions).toBeLessThan(PREDICTION_BUDGET_MS);
    expect(kpis).toBeLessThan(KPI_BUDGET_MS);
  }, 180_000);
});
