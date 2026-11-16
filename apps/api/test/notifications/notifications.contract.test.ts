import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  LocationSettings,
  NotificationLog,
  NotificationTemplate,
  NotificationTemplateList,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22b contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

function check(res: request.Response, method: string, template: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[template]?.[method]?.responses ?? {});
  expect(declared, `${method} ${template} declares ${res.status}`).toContain(String(res.status));
  if (res.status === 204) return;
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${template} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const L = '/orgs/{orgId}/locations/{locationId}';
const O = '/orgs/{orgId}';
const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const send = (method: 'get' | 'put' | 'delete', path: string, body: object = {}) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, body, { headers: idempotency() });
const text = { subject: 'Onderwerp {restaurant}', body: 'Beste {name}', version: 0 };

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'notify-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('notification endpoints match the contract', () => {
  it('HQ texts', async () => {
    const T = `${O}/notification-templates/{key}/{locale}`;
    check(
      await send('get', org('/notification-templates')),
      'get',
      `${O}/notification-templates`,
      NotificationTemplateList,
    );
    check(await send('put', org('/notification-templates/reminder/nl'), text), 'put', T, NotificationTemplate);
    check(await send('put', org('/notification-templates/reminder/nl'), text), 'put', T, NotificationTemplate); // 409
    check(
      await send('put', org('/notification-templates/reminder/nl'), { ...text, body: '{x}', version: 1 }),
      'put',
      T,
      NotificationTemplate,
    ); // 422
    check(await send('delete', org('/notification-templates/reminder/nl')), 'delete', T, NotificationTemplate);
  });

  it('location texts', async () => {
    const T = `${L}/notification-templates/{key}/{locale}`;
    check(
      await send('get', r.path('/notification-templates')),
      'get',
      `${L}/notification-templates`,
      NotificationTemplateList,
    );
    check(await send('put', r.path('/notification-templates/cancellation/en'), text), 'put', T, NotificationTemplate);
    check(await send('delete', r.path('/notification-templates/cancellation/en')), 'delete', T, NotificationTemplate);
    check(await send('delete', r.path('/notification-templates/nope/en')), 'delete', T, NotificationTemplate); // 404
  });

  it('the log and the message settings', async () => {
    check(await send('get', r.path('/notifications?limit=10')), 'get', `${L}/notifications`, NotificationLog);
    check(await send('get', r.path('/notifications?limit=0')), 'get', `${L}/notifications`, NotificationLog); // 400
    const settings = LocationSettings.parse((await send('get', r.path('/settings'))).body);
    expect(settings).toMatchObject({ smsEnabled: false, reminderEnabled: true, reminderMinDays: 2 });
  });
});
