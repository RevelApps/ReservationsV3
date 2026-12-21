import type { INestApplication } from '@nestjs/common';
import { Guest, GuestPage, MergeResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B08 acceptance 8: a guest of organisation A is never visible to
// organisation B — through every route (404, as if it did not exist) and in
// the database itself (row-level security). Within one organisation, location
// data shows only for the locations the caller reaches (HQ-005).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let secondLocationA: string;
let adminA: Awaited<ReturnType<typeof signIn>>;
let adminB: Awaited<ReturnType<typeof signIn>>;
let hostA: Awaited<ReturnType<typeof signIn>>;
let guestA: Guest;
let otherA: Guest;
let guestB: Guest;
let mergeA: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  const { onboarding, locations } = services(app);
  orgA = await onboarding.createOrganisation(onboardingCommand('guests-iso-a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('guests-iso-b'));
  secondLocationA = (
    await locations.create(
      { organisationId: orgA.organisationId },
      { ...onboardingCommand('guests-iso-a2').firstLocation, slug: 'second', publicSlug: 'guests-iso-second' },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const a = await createStaff(app);
  const b = await createStaff(app);
  const host = await createStaff(app);
  await grant(app, a.id, { organisationId: orgA.organisationId }, 'organisation_admin');
  await grant(app, b.id, { organisationId: orgB.organisationId }, 'organisation_admin');
  await grant(app, host.id, orgA, 'host');
  adminA = await signIn(app, a.email);
  adminB = await signIn(app, b.email);
  hostA = await signIn(app, host.email);

  const create = async (browser: typeof adminA, organisationId: string, body: object) =>
    Guest.parse((await browser.send('post', `/orgs/${organisationId}/guests`, body, { headers: idempotency() })).body);
  guestA = await create(adminA, orgA.organisationId, {
    name: 'Alleen In A',
    email: 'alleen-a@example.test',
    phone: '0612000001',
  });
  otherA = await create(adminA, orgA.organisationId, { name: 'Ook In A' });
  // The same email and phone may exist in another organisation: uniqueness is per organisation.
  guestB = await create(adminB, orgB.organisationId, {
    name: 'In B',
    email: 'alleen-a@example.test',
    phone: '0612000001',
  });

  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  for (const [locationId, notes] of [
    [orgA.locationId, 'Notitie eerste zaak'],
    [secondLocationA, 'Notitie tweede zaak'],
  ]) {
    await owner.query(
      `INSERT INTO guest_location_data (guest_id, organisation_id, location_id, notes, visits) VALUES ($1, $2, $3, $4, 1)`,
      [guestA.id, orgA.organisationId, locationId, notes],
    );
  }
  await owner.query(
    `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
     VALUES ($1, $2, 'marketing', true, 'staff', now(), (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
    [orgA.organisationId, guestA.id],
  );
  mergeA = MergeResult.parse(
    (
      await adminA.send(
        'post',
        `/orgs/${orgA.organisationId}/guests/${guestA.id}/merge`,
        { sourceGuestId: otherA.id, version: 1, sourceVersion: 1, reason: 'Dubbel in A' },
        { headers: idempotency() },
      )
    ).body,
  ).mergeId;
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('another organisation sees nothing (acceptance 8)', () => {
  it("B's admin asking for A's guest — under A's path or B's own — gets 404", async () => {
    for (const organisationId of [orgA.organisationId, orgB.organisationId]) {
      const res = await adminB.send('get', `/orgs/${organisationId}/guests/${guestA.id}`);
      expect(res.status, organisationId).toBe(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    }
  });

  it("B's search never returns A's guests; A's search route is out of B's scope", async () => {
    const own = GuestPage.parse((await adminB.send('get', `/orgs/${orgB.organisationId}/guests`)).body);
    expect(own.items.map((g) => g.id)).toEqual([guestB.id]);
    const theirs = await adminB.send('get', `/orgs/${orgA.organisationId}/guests?q=alleen`);
    expect(theirs.status).toBe(404);
  });

  it("B cannot change, merge, undo, export or record consent for A's guests", async () => {
    const b = `/orgs/${orgB.organisationId}`;
    const attempts = [
      adminB.send('put', `${b}/guests/${guestA.id}`, { name: 'Overgenomen', version: 2 }, { headers: idempotency() }),
      adminB.send(
        'post',
        `${b}/guests/${guestB.id}/merge`,
        { sourceGuestId: guestA.id, version: 1, sourceVersion: 2, reason: 'Kapen' },
        { headers: idempotency() },
      ),
      adminB.send('post', `${b}/guest-merges/${mergeA}/undo`, { reason: 'Kapen' }, { headers: idempotency() }),
      adminB.send('post', `${b}/guests/${guestA.id}/export`, { reason: 'Kapen' }, { headers: idempotency() }),
      adminB.send(
        'post',
        `${b}/guests/${guestA.id}/consent-events`,
        { kind: 'marketing', granted: false },
        { headers: idempotency() },
      ),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status, JSON.stringify(res.body)).toBe(404);
    const unchanged = Guest.parse((await adminA.send('get', `/orgs/${orgA.organisationId}/guests/${guestA.id}`)).body);
    expect(unchanged).toMatchObject({ name: 'Alleen In A', status: 'live' });
    expect(unchanged.consent.find((c) => c.kind === 'marketing')!.granted).toBe(true);
  });

  it("row-level security hides A's guest rows from B's tenant context and from no context at all", async () => {
    const client = await appClient(tdb);
    try {
      for (const context of [orgB.organisationId, null]) {
        await client.query('BEGIN');
        if (context) await client.query("SELECT set_config('app.organisation_id', $1, true)", [context]);
        for (const table of ['guest', 'guest_location_data', 'consent_event', 'guest_merge']) {
          const { rows } = await client.query(`SELECT organisation_id FROM ${table} WHERE organisation_id = $1`, [
            orgA.organisationId,
          ]);
          expect(rows, `${table} in context ${context}`).toEqual([]);
        }
        await client.query('ROLLBACK');
      }
      // Writing a guest into A from B's context is refused by the policy.
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.organisation_id', $1, true)", [orgB.organisationId]);
      await expect(
        client.query("INSERT INTO guest (organisation_id, name) VALUES ($1, 'Ingeschoven')", [orgA.organisationId]),
      ).rejects.toThrow(/row-level security/);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});

describe('location data follows the caller’s reach (HQ-005)', () => {
  it('the organisation admin sees the data of both locations; a host of one location sees only theirs', async () => {
    const all = Guest.parse((await adminA.send('get', `/orgs/${orgA.organisationId}/guests/${guestA.id}`)).body);
    expect(all.locations.map((l) => l.locationId).sort()).toEqual([orgA.locationId, secondLocationA].sort());
    const host = Guest.parse((await hostA.send('get', `/orgs/${orgA.organisationId}/guests/${guestA.id}`)).body);
    expect(host.locations).toEqual([
      expect.objectContaining({ locationId: orgA.locationId, notes: 'Notitie eerste zaak' }),
    ]);
    expect(JSON.stringify(host)).not.toContain('Notitie tweede zaak');
  });
});
