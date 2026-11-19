import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  IssuedPosSecret,
  PosConnectionList,
  PosEventList,
  PosEventResult,
  PosWalkInEvent,
} from '@guestit/contracts';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { deliver, posEnv, posRestaurant, walkIn } from './pos-setup';

// Block B35 — the POS routes answer as the generated OpenAPI document says:
// every status is declared and every body parses with its contract schema
// (T5: re-pointed at the real POS's sandbox once DR-03 is verified).

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let restore: () => void;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  restore = posEnv();
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  restore();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the POS walk-in import matches the contract', () => {
  it('the document declares the schemas, the signed intake without session and the connection fields', () => {
    for (const name of ['PosEventResult', 'PosEventList', 'IssuedPosSecret', 'PosWalkInEventBody']) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.PosConnection?.required).toContain('secretIssuedAt');
    const intake = doc.paths['/integrations/pos/{posConnectionId}/events']?.post as { security?: unknown[] };
    expect(intake.security).toEqual([]);
    // The documented body is what the server's model accepts.
    expect(
      PosWalkInEvent.safeParse({ eventId: 'E', type: 'walk_in', occurredAt: '2026-09-24T17:30:00Z', partySize: 2 })
        .success,
    ).toBe(true);
  });

  it('every answer of the POS routes is declared and parses', async () => {
    const p = await posRestaurant(app, owner, 'pos-contract');
    const intake = '/integrations/pos/{posConnectionId}/events';
    for (const event of [
      walkIn(clock, { tableRef: 'K1' }),
      walkIn(clock, { tableRef: 'K1' }),
      walkIn(clock, { partySize: 9 }),
      walkIn(clock, {}, 200),
      walkIn(clock, { partySize: 0 }),
    ]) {
      check(await deliver(app, clock, p.connection.id, p.secret, event), 'post', intake, PosEventResult);
    }
    check(await deliver(app, clock, p.connection.id, 'gpos_wrong', walkIn(clock)), 'post', intake, PosEventResult);
    check(await deliver(app, clock, p.connection.id, p.secret, { type: 'walk_in' }), 'post', intake, PosEventResult);
    check(
      await deliver(app, clock, '0192f0a0-0000-7000-8000-0000000000ff', p.secret, walkIn(clock)),
      'post',
      intake,
      PosEventResult,
    );
    check(
      await p.manager.send('get', p.r.path('/pos-events')),
      'get',
      '/orgs/{orgId}/locations/{locationId}/pos-events',
      PosEventList,
    );
    check(
      await p.manager.send('get', p.r.path('/pos-connections')),
      'get',
      '/orgs/{orgId}/locations/{locationId}/pos-connections',
      PosConnectionList,
    );
    const secretPath = '/orgs/{orgId}/locations/{locationId}/pos-connections/{posConnectionId}/secret';
    const current = PosConnectionList.parse((await p.manager.send('get', p.r.path('/pos-connections'))).body).items[0]!;
    check(
      await p.manager.send(
        'post',
        p.r.path(`/pos-connections/${current.id}/secret`),
        { version: current.version },
        { headers: idempotency() },
      ),
      'post',
      secretPath,
      IssuedPosSecret,
    );
    check(
      await p.manager.send(
        'post',
        p.r.path(`/pos-connections/${current.id}/secret`),
        { version: current.version },
        { headers: idempotency() },
      ),
      'post',
      secretPath,
      IssuedPosSecret,
    );
  });
});
