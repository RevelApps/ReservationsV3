import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, guestRetention } from '@guestit/backend';
import { Guest, GuestExport, GuestPage, MergeResult, UndoMergeResult } from '@guestit/contracts';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../../src/database/database.module';
import { withTenantContext } from '../../src/database/tenant-context';
import { GuestMatcher } from '../../src/modules/guests/guest-matcher';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B08: guests, matching, merge and undo, consent, export and the
// retention job, against a real database with the production wiring (real
// sessions, memberships and permission check).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-11-13T10:00:00.000Z'));
let org: { organisationId: string; locationId: string };
let secondLocation: string;
let admin: Awaited<ReturnType<typeof signIn>>;
let adminId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  const { onboarding, locations } = services(app);
  org = await onboarding.createOrganisation(onboardingCommand('guests-a'));
  const second = await locations.create(
    { organisationId: org.organisationId },
    { ...onboardingCommand('guests-a2').firstLocation, slug: 'second', publicSlug: 'guests-a-second' },
    { actorType: 'system', actorId: null },
  );
  secondLocation = second.id;
  const user = await createStaff(app);
  adminId = user.id;
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const base = () => `/orgs/${org.organisationId}`;
let unique = 0;
const nextEmail = (label = 'guest') => `${label}-${(unique += 1)}@example.test`;

async function create(body: Record<string, unknown>): Promise<Guest> {
  const res = await admin.send('post', `${base()}/guests`, body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return Guest.parse(res.body);
}

async function fetchGuest(id: string): Promise<Guest> {
  const res = await admin.send('get', `${base()}/guests/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Guest.parse(res.body);
}

async function match(keys: { email?: string | null; phone?: string | null }) {
  return withTenantContext(app.get<Database>(DATABASE), { organisationId: org.organisationId }, (trx) =>
    app.get(GuestMatcher).match(trx, org.organisationId, keys),
  );
}

describe('creating and changing a guest (GUEST-001, GUEST-002)', () => {
  it('stores a normalised phone (organisation country NL) and the email as given; email unique ignoring case', async () => {
    const email = nextEmail('Anna');
    const guest = await create({ name: 'Anna de Vries', email, phone: '06 1234 5601', language: 'nl', tags: ['vip'] });
    expect(guest).toMatchObject({ name: 'Anna de Vries', email, phone: '+31612345601', status: 'live', version: 1 });
    expect(guest.consent).toEqual([
      { kind: 'marketing', granted: false, since: null },
      { kind: 'sms', granted: false, since: null },
    ]);
    const again = await admin.send(
      'post',
      `${base()}/guests`,
      { name: 'Someone Else', email: `  ${email.toUpperCase()}  `.trim() },
      { headers: idempotency() },
    );
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('GUEST_EMAIL_EXISTS');
  });

  it('refuses a phone number that is not valid, naming the field', async () => {
    const res = await admin.send(
      'post',
      `${base()}/guests`,
      { name: 'Bad Phone', phone: '0612' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual({ field: 'phone', code: 'invalid_phone' });
  });

  it('a guest with only a name is allowed (incomplete identity) and matches nothing', async () => {
    const guest = await create({ name: 'Walk-in Zonder Gegevens' });
    expect(guest).toMatchObject({ email: null, phone: null });
    expect(await match({})).toEqual({ kind: 'none', phoneShared: false });
  });

  it('updates with the version last read; a stale version is refused', async () => {
    const guest = await create({ name: 'Bram Bakker', email: nextEmail() });
    const put = (version: number, name: string) =>
      admin.send(
        'put',
        `${base()}/guests/${guest.id}`,
        { name, email: guest.email, phone: '0612345602', version },
        { headers: idempotency() },
      );
    const ok = await put(1, 'Bram Bakker-Jansen');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(Guest.parse(ok.body)).toMatchObject({ name: 'Bram Bakker-Jansen', phone: '+31612345602', version: 2 });
    const stale = await put(1, 'Too Late');
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    // The audit names the changed fields, not their values (DR-53).
    const { rows } = await owner.query<{ after_json: { fields: string[] } }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.updated'",
      [guest.id],
    );
    expect(rows[0]!.after_json).toEqual({ fields: ['name', 'phone'] });
    expect(JSON.stringify(rows)).not.toContain('Bakker');
  });
});

describe('salutation and name parts on the profile (DR-189)', () => {
  const put = (guest: Guest, body: Record<string, unknown>) =>
    admin.send(
      'put',
      `${base()}/guests/${guest.id}`,
      { name: guest.name, email: guest.email, version: guest.version, ...body },
      { headers: idempotency() },
    );
  const audits = async (id: string) =>
    (
      await owner.query<{ after_json: { fields: string[] } }>(
        "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action IN ('guest.created', 'guest.updated') ORDER BY occurred_at, id",
        [id],
      )
    ).rows.map((row) => row.after_json.fields);

  it('creates and edits them, audited by field name; an omitted field keeps its value, null clears it', async () => {
    const created = await create({
      name: 'Jan Janssen',
      email: nextEmail('jan'),
      salutation: 'mr',
      firstName: 'Jan',
      lastName: 'Janssen',
    });
    expect(created).toMatchObject({ salutation: 'mr', firstName: 'Jan', lastName: 'Janssen', companyName: null });

    const edited = await put(created, { salutation: 'company', companyName: 'Janssen BV' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const second = Guest.parse(edited.body);
    // An older client leaves the parts out: they stay.
    expect(second).toMatchObject({
      salutation: 'company',
      firstName: 'Jan',
      lastName: 'Janssen',
      companyName: 'Janssen BV',
    });

    const older = await put(second, { notes: 'Old client' });
    expect(older.status, JSON.stringify(older.body)).toBe(200);
    const third = Guest.parse(older.body);
    expect(third).toMatchObject({
      salutation: 'company',
      firstName: 'Jan',
      companyName: 'Janssen BV',
      notes: 'Old client',
    });

    const cleared = await put(third, { notes: 'Old client', salutation: null, companyName: null });
    expect(Guest.parse(cleared.body)).toMatchObject({ salutation: null, companyName: null, firstName: 'Jan' });

    expect(await audits(created.id)).toEqual([
      ['name', 'email', 'salutation', 'first_name', 'last_name'],
      ['salutation', 'company_name'],
      ['notes'],
      ['salutation', 'company_name'],
    ]);
    const { rows } = await owner.query('SELECT after_json FROM audit_event WHERE entity_id = $1', [created.id]);
    expect(JSON.stringify(rows)).not.toContain('Janssen BV');
  });

  it('refuses an unknown salutation and a name part with spaces around it', async () => {
    const res = await admin.send(
      'post',
      `${base()}/guests`,
      { name: 'Kim Kok', salutation: 'dr' },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    const spaces = await admin.send(
      'post',
      `${base()}/guests`,
      { name: 'Kim Kok', firstName: ' Kim' },
      { headers: idempotency() },
    );
    expect(spaces.status).toBe(422);
  });

  it('a merge keeps the survivor’s parts and fills its empty ones from the other profile; the undo restores both', async () => {
    const target = await create({ name: 'Lot Lammers', email: nextEmail('lot'), salutation: 'mrs', firstName: 'Lot' });
    const source = await create({
      name: 'L. Lammers',
      email: nextEmail('lot'),
      salutation: 'company',
      firstName: 'Lotte',
      lastName: 'Lammers',
      companyName: 'Lammers & Co',
    });
    const res = await admin.send(
      'post',
      `${base()}/guests/${target.id}/merge`,
      { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Zelfde persoon' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { mergeId, guest } = MergeResult.parse(res.body);
    expect(guest).toMatchObject({
      salutation: 'mrs',
      firstName: 'Lot',
      lastName: 'Lammers',
      companyName: 'Lammers & Co',
    });
    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${mergeId}/undo`,
      { reason: 'Toch twee mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    const restored = UndoMergeResult.parse(undo.body);
    expect(restored.guest).toMatchObject({ salutation: 'mrs', firstName: 'Lot', lastName: null, companyName: null });
    expect(restored.restored).toMatchObject({
      salutation: 'company',
      firstName: 'Lotte',
      lastName: 'Lammers',
      companyName: 'Lammers & Co',
    });
  });
});

describe('country and birthday on the profile (DR-189 part 2)', () => {
  it('shows and changes them; a birthday is day and month, never a year; omitted keeps, null clears', async () => {
    const guest = await create({
      name: 'Cor Claes',
      email: nextEmail('cor'),
      country: 'BE',
      birthday: { month: 2, day: 29 },
    });
    expect(guest).toMatchObject({ country: 'BE', birthday: { month: 2, day: 29 } });
    const put = (body: Record<string, unknown>, version: number) =>
      admin.send(
        'put',
        `${base()}/guests/${guest.id}`,
        { name: 'Cor Claes', email: guest.email, ...body, version },
        {
          headers: idempotency(),
        },
      );
    const kept = await put({}, 1);
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(Guest.parse(kept.body)).toMatchObject({ country: 'BE', birthday: { month: 2, day: 29 } });
    for (const bad of [{ birthday: { month: 2, day: 30 } }, { birthday: { month: 13, day: 1 } }, { country: 'be' }]) {
      const refused = await put(bad, 2);
      expect(refused.status, JSON.stringify(bad)).toBe(422);
    }
    const changed = await put({ country: 'NL', birthday: { month: 7, day: 14 } }, 2);
    expect(Guest.parse(changed.body)).toMatchObject({ country: 'NL', birthday: { month: 7, day: 14 } });
    const cleared = await put({ country: null, birthday: null }, 3);
    expect(Guest.parse(cleared.body)).toMatchObject({ country: null, birthday: null });
    // The audit names the fields, never the values.
    const { rows } = await owner.query<{ after_json: { fields: string[] } }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.updated' ORDER BY occurred_at",
      [guest.id],
    );
    expect(rows.map((row) => row.after_json.fields)).toEqual([
      [],
      ['country', 'birth_month', 'birth_day'],
      ['country', 'birth_month', 'birth_day'],
    ]);
    // The database refuses half a birthday and a day the month lacks.
    for (const [month, day] of [
      [4, null],
      [null, 3],
      [4, 31],
      [2, 30],
    ]) {
      await expect(
        owner.query('UPDATE guest SET birth_month = $2, birth_day = $3 WHERE id = $1', [guest.id, month, day]),
      ).rejects.toThrow(/guest_birthday_check/);
    }
    await expect(owner.query("UPDATE guest SET country = 'nl' WHERE id = $1", [guest.id])).rejects.toThrow(
      /guest_country_check/,
    );
  });

  it('a merge keeps the target’s own and fills what it lacks; the undo restores both', async () => {
    const target = await create({ name: 'Dirk Dam', email: nextEmail('dirk'), country: 'NL' });
    const source = await create({
      name: 'D. Dam',
      email: nextEmail('dirk'),
      country: 'DE',
      birthday: { month: 3, day: 9 },
    });
    const res = await admin.send(
      'post',
      `${base()}/guests/${target.id}/merge`,
      { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Zelfde persoon' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { mergeId, guest } = MergeResult.parse(res.body);
    expect(guest).toMatchObject({ country: 'NL', birthday: { month: 3, day: 9 } });
    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${mergeId}/undo`,
      { reason: 'Toch twee mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    const restored = UndoMergeResult.parse(undo.body);
    expect(restored.guest).toMatchObject({ country: 'NL', birthday: null });
    expect(restored.restored).toMatchObject({ country: 'DE', birthday: { month: 3, day: 9 } });
  });

  it('"Delete" clears country and birthday', async () => {
    const guest = await create({
      name: 'Els Eik',
      email: nextEmail('els'),
      country: 'FR',
      birthday: { month: 12, day: 31 },
    });
    const done = await admin.send(
      'post',
      `${base()}/guests/${guest.id}/anonymise`,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(done.status, JSON.stringify(done.body)).toBe(204);
    const { rows } = await owner.query('SELECT country, birth_month, birth_day FROM guest WHERE id = $1', [guest.id]);
    expect(rows[0]).toEqual({ country: null, birth_month: null, birth_day: null });
  });
});

describe('matching (GUEST-001; acceptances 1, 2, 3; DR-26)', () => {
  it('email links to its guest; email and phone of the same guest give both signals', async () => {
    const guest = await create({ name: 'Carla Claes', email: nextEmail(), phone: '0612345610' });
    expect(await match({ email: guest.email!.toLowerCase() })).toMatchObject({
      kind: 'match',
      guestId: guest.id,
      signals: ['email'],
    });
    expect(await match({ email: guest.email!.toLowerCase(), phone: '+31612345610' })).toMatchObject({
      kind: 'match',
      guestId: guest.id,
      signals: ['email', 'phone'],
    });
  });

  it('email → guest A while phone → guest B is a conflict, never a link (acceptance 2)', async () => {
    const a = await create({ name: 'Dirk A', email: nextEmail() });
    const b = await create({ name: 'Dirk B', phone: '0612345611' });
    const outcome = await match({ email: a.email!.toLowerCase(), phone: '+31612345611' });
    expect(outcome).toEqual({ kind: 'conflict', candidateIds: [a.id, b.id], reason: 'email_phone_disagree' });
  });

  it('a phone whose only guest has another email is a conflict; a phone alone links its single guest', async () => {
    const b = await create({ name: 'Eva Elshout', email: nextEmail(), phone: '0612345612' });
    expect(await match({ email: 'someone-new@example.test', phone: '+31612345612' })).toEqual({
      kind: 'conflict',
      candidateIds: [b.id],
      reason: 'email_differs',
    });
    expect(await match({ phone: '+31612345612' })).toMatchObject({ kind: 'match', guestId: b.id, signals: ['phone'] });
  });

  it('a family phone on two or three guests is ambiguous: a person chooses', async () => {
    const one = await create({ name: 'Fam Jansen 1', phone: '0612345613' });
    const two = await create({ name: 'Fam Jansen 2', phone: '0612345613' });
    expect(await match({ phone: '+31612345613' })).toEqual({ kind: 'ambiguous', candidateIds: [one.id, two.id] });
  });

  it('a switchboard number on more than 3 guests is shared, flagged, and links nothing (acceptance 3)', async () => {
    const staff: Guest[] = [];
    for (let i = 1; i <= 4; i += 1) {
      staff.push(await create({ name: `Bedrijf Medewerker ${i}`, email: nextEmail('bedrijf'), phone: '030 123 4567' }));
    }
    expect(await match({ phone: '+31301234567' })).toEqual({ kind: 'none', phoneShared: true });
    // With an email the email decides; the shared phone is no counter-evidence.
    expect(await match({ email: staff[2]!.email!.toLowerCase(), phone: '+31301234567' })).toMatchObject({
      kind: 'match',
      guestId: staff[2]!.id,
      signals: ['email'],
      phoneShared: true,
    });
    expect((await fetchGuest(staff[0]!.id)).phoneShared).toBe(true);
    const page = GuestPage.parse((await admin.send('get', `${base()}/guests?q=bedrijf`)).body);
    expect(page.items).toHaveLength(4);
    expect(page.items.every((item) => item.phoneShared)).toBe(true);
    // Three guests on a number is not shared yet.
    expect((await fetchGuest((await create({ name: 'Solo', phone: '0612345614' })).id)).phoneShared).toBe(false);
  });

  it('never matches on a name, and two existing profiles are never merged by matching (acceptance 1)', async () => {
    await create({ name: 'Gerrit Gelijk' });
    await create({ name: 'Gerrit Gelijk' });
    expect(await match({ email: 'gerrit-unknown@example.test' })).toEqual({ kind: 'none', phoneShared: false });
    const { rows } = await owner.query(
      'SELECT 1 FROM guest WHERE organisation_id = $1 AND merged_into_id IS NOT NULL',
      [org.organisationId],
    );
    expect(rows).toEqual([]);
  });
});

describe('consent (GUEST-004; acceptance 5)', () => {
  it('is recorded as events; the current state is the latest event', async () => {
    const guest = await create({ name: 'Hanna Hendriks', email: nextEmail() });
    const record = (kind: string, granted: boolean) =>
      admin.send('post', `${base()}/guests/${guest.id}/consent-events`, { kind, granted }, { headers: idempotency() });
    expect((await record('marketing', true)).status).toBe(201);
    clock.advance(60_000);
    const res = await record('marketing', false);
    expect(res.status).toBe(201);
    expect(Guest.parse(res.body).consent).toContainEqual({
      kind: 'marketing',
      granted: false,
      since: clock.now().toISOString(),
    });
    const { rows } = await owner.query<{ granted: boolean; source: string; recorded_by: string }>(
      'SELECT granted, source, recorded_by FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at',
      [guest.id],
    );
    expect(rows).toEqual([
      { granted: true, source: 'staff', recorded_by: adminId },
      { granted: false, source: 'staff', recorded_by: adminId },
    ]);
  });

  it('the application can never change or delete a consent event', async () => {
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query("SELECT set_config('app.organisation_id', $1, true)", [org.organisationId]);
      await expect(app_.query('UPDATE consent_event SET granted = true')).rejects.toThrow(/permission denied/);
      await app_.query('ROLLBACK');
      await app_.query('BEGIN');
      await app_.query("SELECT set_config('app.organisation_id', $1, true)", [org.organisationId]);
      await expect(app_.query('DELETE FROM consent_event')).rejects.toThrow(/permission denied/);
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });
});

describe('merge and undo (acceptances 1 and 4)', () => {
  async function seedLocationData(
    guestId: string,
    locationId: string,
    data: { notes: string; visits: number; lateCancellations?: number },
  ) {
    await owner.query(
      `INSERT INTO guest_location_data (guest_id, organisation_id, location_id, notes, tags, visits, no_shows,
         late_cancellations)
       VALUES ($1, $2, $3, $4, '{}', $5, 1, $6)`,
      [guestId, org.organisationId, locationId, data.notes, data.visits, data.lateCancellations ?? 0],
    );
  }

  it('merges transactionally, keeps both profiles in the audit, and the undo restores both', async () => {
    const target = await create({ name: 'Ivo Ilse', phone: '0612345620', tags: ['vip'], notes: 'Raam' });
    const source = await create({ name: 'I. Ilse', email: nextEmail('ivo'), tags: ['wijn'], language: 'en' });
    // ZC item 1 (Codex): the late-cancellation counters are summed and given back by the undo.
    await seedLocationData(target.id, org.locationId, { notes: 'Vaste tafel', visits: 3, lateCancellations: 2 });
    await seedLocationData(source.id, org.locationId, { notes: 'Notitie bron', visits: 2, lateCancellations: 3 });
    await seedLocationData(source.id, secondLocation, { notes: 'Tweede zaak', visits: 5 });
    await admin.send(
      'post',
      `${base()}/guests/${source.id}/consent-events`,
      { kind: 'marketing', granted: true },
      { headers: idempotency() },
    );

    const res = await admin.send(
      'post',
      `${base()}/guests/${target.id}/merge`,
      { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Zelfde persoon, bevestigd aan de telefoon' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { mergeId, guest } = MergeResult.parse(res.body);
    expect(guest).toMatchObject({
      name: 'Ivo Ilse',
      email: source.email,
      phone: '+31612345620',
      language: 'en',
      notes: 'Raam',
      status: 'live',
      version: 2,
    });
    expect(guest.tags.sort()).toEqual(['vip', 'wijn']);
    // The other profile's consent counts for the survivor.
    expect(guest.consent.find((c) => c.kind === 'marketing')!.granted).toBe(true);
    const byLocation = new Map(guest.locations.map((l) => [l.locationId, l]));
    expect(byLocation.get(org.locationId)).toMatchObject({
      visits: 5,
      noShows: 2,
      lateCancellations: 5,
      notes: 'Vaste tafel\n\nNotitie bron',
    });
    expect(byLocation.get(secondLocation)).toMatchObject({ visits: 5, notes: 'Tweede zaak' });
    expect(await fetchGuest(source.id)).toMatchObject({ status: 'merged', mergedIntoId: target.id });

    // The audit event holds both profiles before and after, with the reason.
    const { rows } = await owner.query<{
      before_json: Record<string, unknown>;
      after_json: Record<string, unknown>;
      reason: string;
    }>("SELECT before_json, after_json, reason FROM audit_event WHERE entity_id = $1 AND action = 'guest.merged'", [
      mergeId,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reason).toBe('Zelfde persoon, bevestigd aan de telefoon');
    expect(rows[0]!.before_json).toMatchObject({
      target: { id: target.id, email: null, mergedIntoId: null },
      source: { id: source.id, email: source.email, mergedIntoId: null },
    });
    expect(rows[0]!.after_json).toMatchObject({
      target: { id: target.id, email: source.email },
      source: { id: source.id, mergedIntoId: target.id },
    });

    // Undo restores both profiles and their location data.
    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${mergeId}/undo`,
      { reason: 'Toch twee verschillende mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    const restored = UndoMergeResult.parse(undo.body);
    expect(restored.guest).toMatchObject({ id: target.id, email: null, language: null, tags: ['vip'], status: 'live' });
    expect(restored.restored).toMatchObject({ id: source.id, email: source.email, status: 'live', mergedIntoId: null });
    expect(restored.guest.consent.find((c) => c.kind === 'marketing')!.granted).toBe(false);
    const targetData = new Map(restored.guest.locations.map((l) => [l.locationId, l]));
    expect(targetData.get(org.locationId)).toMatchObject({
      visits: 3,
      noShows: 1,
      lateCancellations: 2,
      notes: 'Vaste tafel',
    });
    expect(targetData.has(secondLocation)).toBe(false);
    const sourceData = new Map(restored.restored.locations.map((l) => [l.locationId, l]));
    expect(sourceData.get(org.locationId)).toMatchObject({ visits: 2, lateCancellations: 3, notes: 'Notitie bron' });
    expect(sourceData.get(secondLocation)).toMatchObject({ visits: 5, notes: 'Tweede zaak' });

    const again = await admin.send(
      'post',
      `${base()}/guest-merges/${mergeId}/undo`,
      { reason: 'Nog een keer' },
      { headers: idempotency() },
    );
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('MERGE_ALREADY_UNDONE');
  });

  it('refuses to undo a merge recorded without the late-cancellation counter (a legacy audit): 409 MERGE_UNDO_LEGACY', async () => {
    // ZC item 1 (Codex): main's merge audit has no lateCancellations. A late cancellation after such a
    // merge cannot be given back to the right guest, so the undo is refused and nothing changes.
    const target = await create({ name: 'Lot Legacy', email: nextEmail('lot') });
    const source = await create({ name: 'L. Legacy', phone: '0612345622' });
    await seedLocationData(target.id, org.locationId, { notes: 'Eigen zaak', visits: 3, lateCancellations: 2 });
    await seedLocationData(source.id, secondLocation, { notes: 'Andere zaak', visits: 1, lateCancellations: 3 });
    const merged = MergeResult.parse(
      (
        await admin.send(
          'post',
          `${base()}/guests/${target.id}/merge`,
          { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Dubbel profiel' },
          { headers: idempotency() },
        )
      ).body,
    );
    // The audit as main's code wrote it: location rows without the counter.
    const strip = (doc: string, field: string) =>
      `jsonb_set(${doc}, '{${field}}', (SELECT coalesce(jsonb_agg(e - 'lateCancellations'), '[]'::jsonb)
         FROM jsonb_array_elements(${doc}->'${field}') e))`;
    const updated = await owner.query(
      `UPDATE audit_event
          SET before_json = ${strip(strip('before_json', 'targetLocations'), 'sourceLocations')} - 'format',
              after_json = ${strip('after_json', 'targetLocations')}
        WHERE entity_id = $1 AND action = 'guest.merged'`,
      [merged.mergeId],
    );
    expect(updated.rowCount).toBe(1);
    const { rows } = await owner.query<{ after_json: { targetLocations: Record<string, unknown>[] } }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.merged'",
      [merged.mergeId],
    );
    expect(rows[0]!.after_json.targetLocations.some((l) => 'lateCancellations' in l)).toBe(false);

    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${merged.mergeId}/undo`,
      { reason: 'Twee mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(409);
    expect(errorOf(undo).code).toBe('MERGE_UNDO_LEGACY');
    // Nothing was restored: both profiles and the counters are as the merge left them.
    expect(await fetchGuest(source.id)).toMatchObject({ status: 'merged', mergedIntoId: target.id });
    const survivor = new Map((await fetchGuest(target.id)).locations.map((l) => [l.locationId, l]));
    expect(survivor.get(org.locationId)).toMatchObject({ lateCancellations: 2 });
    expect(survivor.get(secondLocation)).toMatchObject({ lateCancellations: 3 });
    const { rows: still } = await owner.query('SELECT undone_at FROM guest_merge WHERE id = $1', [merged.mergeId]);
    expect(still[0]!.undone_at).toBeNull();
  });

  it('refuses to undo a legacy merge with no location data at all (empty arrays): 409 MERGE_UNDO_LEGACY', async () => {
    // ZC item 1 (Codex): legacy is told by the audit's format marker, not by the location rows: main's
    // audit of two guests without location data has empty arrays and no counter key to miss.
    const target = await create({ name: 'Leeg Legacy', email: nextEmail('leeg') });
    const source = await create({ name: 'L. Leeg', phone: '0612345623' });
    const merged = MergeResult.parse(
      (
        await admin.send(
          'post',
          `${base()}/guests/${target.id}/merge`,
          { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Dubbel profiel' },
          { headers: idempotency() },
        )
      ).body,
    );
    const { rows } = await owner.query<{
      before_json: Record<string, unknown[]>;
      after_json: Record<string, unknown[]>;
    }>("SELECT before_json, after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.merged'", [
      merged.mergeId,
    ]);
    expect(rows[0]!.before_json.targetLocations).toEqual([]);
    expect(rows[0]!.before_json.sourceLocations).toEqual([]);
    expect(rows[0]!.after_json.targetLocations).toEqual([]);
    // The audit as main's code wrote it: no format marker.
    await owner.query(
      "UPDATE audit_event SET before_json = before_json - 'format' WHERE entity_id = $1 AND action = 'guest.merged'",
      [merged.mergeId],
    );
    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${merged.mergeId}/undo`,
      { reason: 'Twee mensen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(409);
    expect(errorOf(undo).code).toBe('MERGE_UNDO_LEGACY');
    expect(await fetchGuest(source.id)).toMatchObject({ status: 'merged', mergedIntoId: target.id });
  });

  it('an undo is refused once the surviving profile changed after the merge', async () => {
    const target = await create({ name: 'Jan Jonker', email: nextEmail() });
    const source = await create({ name: 'J. Jonker', phone: '0612345621' });
    const merged = MergeResult.parse(
      (
        await admin.send(
          'post',
          `${base()}/guests/${target.id}/merge`,
          { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Dubbel profiel' },
          { headers: idempotency() },
        )
      ).body,
    );
    const put = await admin.send(
      'put',
      `${base()}/guests/${target.id}`,
      { name: 'Jan Jonker', email: target.email, phone: '0612345621', notes: 'Nieuw', version: merged.guest.version },
      { headers: idempotency() },
    );
    expect(put.status).toBe(200);
    const undo = await admin.send(
      'post',
      `${base()}/guest-merges/${merged.mergeId}/undo`,
      { reason: 'Te laat' },
      { headers: idempotency() },
    );
    expect(undo.status).toBe(409);
    expect(errorOf(undo).code).toBe('MERGE_CHANGED_SINCE');
  });

  it('refuses stale versions, a merged profile, and merging a guest into itself', async () => {
    const a = await create({ name: 'Kees Kok' });
    const b = await create({ name: 'K. Kok' });
    const c = await create({ name: 'Kees K.' });
    const merge = (target: string, sourceGuestId: string, version = 1, sourceVersion = 1) =>
      admin.send(
        'post',
        `${base()}/guests/${target}/merge`,
        { sourceGuestId, version, sourceVersion, reason: 'Test merge' },
        { headers: idempotency() },
      );
    expect(errorOf(await merge(a.id, b.id, 1, 7)).code).toBe('STALE_VERSION');
    expect(errorOf(await merge(a.id, a.id)).code).toBe('GUEST_MERGE_SELF');
    expect((await merge(a.id, b.id)).status).toBe(200);
    // b is merged now: neither side of a new merge, and not editable.
    expect(errorOf(await merge(c.id, b.id, 1, 2)).code).toBe('GUEST_NOT_LIVE');
    const put = await admin.send(
      'put',
      `${base()}/guests/${b.id}`,
      { name: 'X', version: 2 },
      { headers: idempotency() },
    );
    expect(errorOf(put).code).toBe('GUEST_NOT_LIVE');
    // A merged profile never appears in search.
    const page = GuestPage.parse((await admin.send('get', `${base()}/guests?q=kok`)).body);
    expect(page.items.map((g) => g.id)).toEqual([a.id]);
  });
});

describe('search (GUEST-003)', () => {
  it('finds by part of the name, the start of the email and digits of the phone; pages with a cursor', async () => {
    const lisa = await create({ name: 'Lisa Lommerse', email: nextEmail('lisa.lommerse'), phone: '0687654321' });
    for (const q of ['ommers', 'lisa.lommerse', '87654321', 'LISA LOM']) {
      const page = GuestPage.parse((await admin.send('get', `${base()}/guests?q=${encodeURIComponent(q)}`)).body);
      expect(
        page.items.map((g) => g.id),
        q,
      ).toContain(lisa.id);
    }
    // Wildcards in the query are literal characters.
    const wild = GuestPage.parse((await admin.send('get', `${base()}/guests?q=${encodeURIComponent('%_')}`)).body);
    expect(wild.items).toEqual([]);

    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const res = await admin.send('get', `${base()}/guests?limit=7${cursor ? `&cursor=${cursor}` : ''}`);
      const page: GuestPage = GuestPage.parse(res.body);
      all.push(...page.items.map((g) => g.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(all).size).toBe(all.length);
    const { rows } = await owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM guest WHERE organisation_id = $1 AND merged_into_id IS NULL AND anonymised_at IS NULL',
      [org.organisationId],
    );
    expect(all).toHaveLength(rows[0]!.n);
  });

  it('refuses a bad cursor and a query that is too short', async () => {
    expect((await admin.send('get', `${base()}/guests?cursor=nonsense`)).status).toBe(422);
    expect((await admin.send('get', `${base()}/guests?q=a`)).status).toBe(422);
  });
});

describe('the guest list and profile as in the prototype (FEAT-024 P6)', () => {
  let zoneId: string;
  const book = async (guestId: string, date: string, visit: 'expected' | 'done', name = 'Profiel Gast') =>
    (
      await owner.query<{ id: string }>(
        `INSERT INTO reservation (organisation_id, location_id, guest_id, start_at, business_date, time_zone,
           duration_min, party_size, zone_id, booking_status, visit_status, channel, source, guest_name,
           arrived_at, seated_at, left_at)
         VALUES ($1, $2, $3, ($4 || 'T17:00:00Z')::timestamptz, $4::date, 'Europe/Amsterdam', 90, 2, $5, 'confirmed',
           $6, 'counter', 'phone', $7,
           CASE WHEN $6 = 'done' THEN ($4 || 'T17:00:00Z')::timestamptz END,
           CASE WHEN $6 = 'done' THEN ($4 || 'T17:05:00Z')::timestamptz END,
           CASE WHEN $6 = 'done' THEN ($4 || 'T18:30:00Z')::timestamptz END)
         RETURNING id`,
        [org.organisationId, org.locationId, guestId, date, zoneId, visit, name],
      )
    ).rows[0]!.id;

  beforeAll(async () => {
    zoneId = (
      await owner.query<{ id: string }>(
        `INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Profielzaal') RETURNING id`,
        [org.organisationId, org.locationId],
      )
    ).rows[0]!.id;
  });

  it('the list carries visits, no-shows and the last visit at the location, and the total', async () => {
    const guest = await create({ name: 'Zwaluw Profiel', email: nextEmail('zwaluw') });
    await book(guest.id, '2026-10-02', 'done');
    await book(guest.id, '2026-10-20', 'done');
    await book(guest.id, '2026-12-01', 'expected');
    await owner.query(
      `INSERT INTO guest_location_data (organisation_id, location_id, guest_id, visits, no_shows)
       VALUES ($1, $2, $3, 2, 1)
       ON CONFLICT (guest_id, location_id) DO UPDATE SET visits = 2, no_shows = 1`,
      [org.organisationId, org.locationId, guest.id],
    );
    const res = await admin.send('get', `${base()}/guests?q=zwaluw&locationId=${org.locationId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = GuestPage.parse(res.body);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ id: guest.id, here: { visits: 2, noShows: 1, lastVisit: '2026-10-20' } });
    // Without a location: no figures; the total still counts.
    const plain = GuestPage.parse((await admin.send('get', `${base()}/guests?q=zwaluw`)).body);
    expect(plain.items[0]!.here).toBeNull();
    expect(plain.total).toBe(1);
    // A location outside the organisation is out of reach.
    const foreign = await admin.send('get', `${base()}/guests?locationId=0192f0a0-0000-7000-8000-00000000beef`);
    expect(foreign.status).toBe(404);
  });

  it('the list narrows to the guests with one tag (FEAT-024 P9, the guest-tag usage list)', async () => {
    const tagged = await create({ name: 'Kenmerk Karin', email: nextEmail('kenmerk'), tags: ['Notenallergie P9'] });
    await create({ name: 'Kenmerk Kees', email: nextEmail('kenmerk2'), tags: ['Vaste gast P9'] });
    const res = await admin.send('get', `${base()}/guests?tag=${encodeURIComponent('Notenallergie P9')}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const page = GuestPage.parse(res.body);
    expect(page.items.map((g) => g.id)).toEqual([tagged.id]);
    expect(page.total).toBe(1);
    // Exact name, not a part of it.
    expect(GuestPage.parse((await admin.send('get', `${base()}/guests?tag=Noten`)).body).total).toBe(0);
  });

  it('the visit history lists the guest’s reservations here, newest first', async () => {
    const guest = await create({ name: 'Historie Henk', email: nextEmail('historie') });
    const first = await book(guest.id, '2026-09-01', 'done');
    const second = await book(guest.id, '2026-11-01', 'done');
    const res = await admin.send('get', `${base()}/locations/${org.locationId}/reservations/guest/${guest.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { items: { id: string }[] }).items.map((r) => r.id)).toEqual([second, first]);
  });

  it('"Delete" anonymises the profile and its bookings’ contact; needs the version and a reason; managers only', async () => {
    const guest = await create({
      name: 'Wis Wendy',
      email: nextEmail('wis'),
      phone: '+31612340077',
      notes: 'Rolstoel',
    });
    const booking = await book(guest.id, '2026-10-05', 'done', 'Wis Wendy');
    const url = `${base()}/guests/${guest.id}/anonymise`;
    expect((await admin.send('post', url, { version: guest.version }, { headers: idempotency() })).status).toBe(422);
    const stale = await admin.send(
      'post',
      url,
      { version: guest.version + 1, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(errorOf(stale).code).toBe('STALE_VERSION');
    // Floor staff may not.
    const user = await createStaff(app);
    await grant(app, user.id, { organisationId: org.organisationId, locationId: org.locationId }, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect(
      (
        await floor.send(
          'post',
          url,
          { version: guest.version, reason: 'Verzoek van de gast' },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);
    const done = await admin.send(
      'post',
      url,
      { version: guest.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(done.status, JSON.stringify(done.body)).toBe(204);
    const after = await fetchGuest(guest.id);
    expect(after).toMatchObject({ status: 'anonymised', name: null, email: null, phone: null, notes: null });
    expect(
      (await owner.query('SELECT guest_name, guest_email, guest_phone FROM reservation WHERE id = $1', [booking]))
        .rows[0],
    ).toEqual({ guest_name: null, guest_email: null, guest_phone: null });
    const audit = await owner.query<{ after_json: { reason: string } }>(
      "SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.anonymised'",
      [guest.id],
    );
    expect(audit.rows.map((row) => row.after_json.reason)).toEqual(['Verzoek van de gast']);
    // Gone from the list; a second time is refused.
    expect(GuestPage.parse((await admin.send('get', `${base()}/guests?q=wis wendy`)).body).total).toBe(0);
    const again = await admin.send(
      'post',
      url,
      { version: after.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(errorOf(again).code).toBe('GUEST_NOT_LIVE');
  });
});

describe('export (product owner 2026-11-13, DR-52)', () => {
  it('exports one guest with its merged profiles and consent history, audited with the reason', async () => {
    const target = await create({ name: 'Mila Mertens', email: nextEmail() });
    const source = await create({ name: 'M. Mertens', phone: '0612345630' });
    await admin.send(
      'post',
      `${base()}/guests/${source.id}/consent-events`,
      { kind: 'sms', granted: true },
      { headers: idempotency() },
    );
    await admin.send(
      'post',
      `${base()}/guests/${target.id}/merge`,
      { sourceGuestId: source.id, version: 1, sourceVersion: 1, reason: 'Dubbel' },
      { headers: idempotency() },
    );
    const res = await admin.send(
      'post',
      `${base()}/guests/${target.id}/export`,
      { reason: 'Inzageverzoek van de gast (AVG)' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const exported = GuestExport.parse(res.body);
    expect(exported.guest.id).toBe(target.id);
    expect(exported.mergedProfiles.map((g) => g.id)).toEqual([source.id]);
    expect(exported.consentHistory).toEqual([
      expect.objectContaining({ guestId: source.id, kind: 'sms', granted: true, source: 'staff' }),
    ]);
    const { rows } = await owner.query<{ reason: string; after_json: object }>(
      "SELECT reason, after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.exported'",
      [target.id],
    );
    expect(rows).toEqual([
      { reason: 'Inzageverzoek van de gast (AVG)', after_json: { profiles: 2, consentEvents: 1 } },
    ]);
  });

  it('needs a reason', async () => {
    const guest = await create({ name: 'Nina Noor' });
    const res = await admin.send('post', `${base()}/guests/${guest.id}/export`, {}, { headers: idempotency() });
    expect(res.status).toBe(422);
    expect(errorOf(res).details).toContainEqual(expect.objectContaining({ field: 'reason' }));
  });
});

describe('retention job (acceptance 6; decision B9; DR-09, DR-52)', () => {
  function logger() {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    return { lines, logger: createLogger({ service: 'worker', level: 'info', destination }) };
  }

  it('reports only while switched off; anonymises identifying fields when on; statistics stay; a rerun changes nothing', async () => {
    const { onboarding } = services(app);
    const own = await onboarding.createOrganisation(onboardingCommand('guests-retention'));
    const guests = await withTenantContext(
      app.get<Database>(DATABASE),
      { organisationId: own.organisationId },
      async (trx) =>
        trx
          .insertInto('guest')
          .values([
            {
              organisation_id: own.organisationId,
              name: 'Oud Gast',
              // FEAT-023: the name in parts is personal data too.
              salutation: 'company',
              first_name: 'Oud',
              last_name: 'Gast',
              company_name: 'Oud Bedrijf',
              email: 'oud@example.test',
              phone: '+31612345640',
              notes: 'Allergie noten',
              tags: ['vip'],
            },
            { organisation_id: own.organisationId, name: 'Recent Gast', email: 'recent@example.test' },
          ])
          .returning(['id', 'name'])
          .execute(),
    );
    const old = guests.find((g) => g.name === 'Oud Gast')!.id;
    const recent = guests.find((g) => g.name === 'Recent Gast')!.id;
    await owner.query("UPDATE guest SET last_activity_at = '2021-11-01T00:00:00Z' WHERE id = $1", [old]);
    await owner.query("UPDATE guest SET last_activity_at = '2026-10-01T00:00:00Z' WHERE id = $1", [recent]);
    await owner.query(
      `INSERT INTO guest_location_data (guest_id, organisation_id, location_id, notes, tags, visits, no_shows)
       VALUES ($1, $2, $3, 'Houdt van het raam', '{vaste-gast}', 12, 1)`,
      [old, own.organisationId, own.locationId],
    );
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'booking', '2021-10-01T00:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [own.organisationId, old],
    );
    // Block B15: a reservation carries the contact the guest gave and a note.
    const zone = await owner.query<{ id: string }>(
      `INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Zaal') RETURNING id`,
      [own.organisationId, own.locationId],
    );
    const booking = await owner.query<{ id: string }>(
      `INSERT INTO reservation (organisation_id, location_id, guest_id, start_at, business_date, time_zone, duration_min,
         party_size, zone_id, booking_status, channel, source, guest_name, guest_email, guest_phone, note,
         guest_salutation, guest_first_name, guest_last_name, guest_company_name)
       VALUES ($1, $2, $3, '2021-10-01T17:00:00Z', '2021-10-01', 'Europe/Amsterdam', 90, 2, $4, 'confirmed',
         'online', 'widget', 'Oud Gast', 'oud@example.test', '+31612345640', 'Allergie noten',
         'company', 'Oud', 'Gast', 'Oud Bedrijf')
       RETURNING id`,
      [own.organisationId, own.locationId, old, zone.rows[0]!.id],
    );

    // Block B30 (FEAT-005 P10): a screenshot on the old guest's booking, and one on a booking of nobody's.
    const other = await owner.query<{ id: string }>(
      `INSERT INTO reservation (organisation_id, location_id, start_at, business_date, time_zone, duration_min,
         party_size, zone_id, booking_status, channel, source)
       VALUES ($1, $2, '2021-10-02T17:00:00Z', '2021-10-02', 'Europe/Amsterdam', 90, 2, $3, 'confirmed', 'counter', 'manual')
       RETURNING id`,
      [own.organisationId, own.locationId, zone.rows[0]!.id],
    );
    for (const [reservationId, n] of [
      [booking.rows[0]!.id, 1],
      [other.rows[0]!.id, 2],
    ] as const) {
      await owner.query(
        `INSERT INTO reservation_attachment (organisation_id, location_id, reservation_id, filename, content_type,
           size_bytes, sha256, storage_key, scan_status, created_at)
         VALUES ($1, $2, $3, 'mail.png', 'image/png', 100, lpad(to_hex($4::int), 64, '0'), 'key-' || $4, 'clean', now())`,
        [own.organisationId, own.locationId, reservationId, n],
      );
    }
    // Block B31 (FEAT-006 P7): invoice details on both bookings, and saved on the old guest's profile.
    for (const reservationId of [booking.rows[0]!.id, other.rows[0]!.id]) {
      await owner.query(
        `INSERT INTO reservation_invoice_details (reservation_id, organisation_id, location_id, name, description, updated_at)
         VALUES ($1, $2, $3, 'Panningenevents', 'Kerstborrel Haton', now())`,
        [reservationId, own.organisationId, own.locationId],
      );
    }
    await owner.query(`UPDATE guest SET invoice_details = '{"name": "Panningenevents"}' WHERE id = $1`, [old]);
    // FEAT-024 P5 part 3: an agreement with free text on each booking; only the old guest's is cleared.
    for (const reservationId of [booking.rows[0]!.id, other.rows[0]!.id]) {
      await owner.query(
        `INSERT INTO reservation_agreement (organisation_id, location_id, reservation_id, kind, text, conditions, created_at)
         VALUES ($1, $2, $3, 'other', 'Taart voor Jan', 'Alleen zaterdag', now())`,
        [own.organisationId, own.locationId, reservationId],
      );
    }
    const agreementText = async (reservationId: string) =>
      (
        await owner.query<{ text: string | null; conditions: string | null; redacted: boolean }>(
          'SELECT text, conditions, redacted_at IS NOT NULL AS redacted FROM reservation_agreement WHERE reservation_id = $1',
          [reservationId],
        )
      ).rows[0];
    // FEAT-017 (DR-155 f): the old guest's text message is deleted with the anonymisation.
    await owner.query(
      `INSERT INTO guest_message (organisation_id, location_id, guest_id, reservation_id, direction, channel, body,
         address, provider, provider_event_id, occurred_at)
       VALUES ($1, $2, $3, $4, 'in', 'sms', 'Tafel bij het raam?', '+31612345640', 'simulated', 'ret-1',
         '2021-10-01T12:00:00Z')`,
      [own.organisationId, own.locationId, old, booking.rows[0]!.id],
    );
    const messages = async () =>
      (await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM guest_message WHERE guest_id = $1', [old]))
        .rows[0]!.n;
    const hasInvoice = async (reservationId: string) =>
      (await owner.query('SELECT 1 FROM reservation_invoice_details WHERE reservation_id = $1', [reservationId])).rows
        .length === 1;
    const attachmentDeleted = async (reservationId: string) =>
      (
        await owner.query<{ deleted: boolean }>(
          'SELECT deleted_at IS NOT NULL AS deleted FROM reservation_attachment WHERE reservation_id = $1',
          [reservationId],
        )
      ).rows[0]!.deleted;

    // A controlled clock: 2026-11-13 → cutoff 2021-11-13 (60 months).
    const now = new Date('2026-11-13T02:45:00.000Z');
    const db = createDatabase(tdb.appUrl, { maxConnections: 2 });
    try {
      const off = logger();
      const report = await guestRetention(
        db,
        { months: 60, start: 'last_activity', anonymise: false },
        now,
        off.logger,
      );
      expect(report.find((line) => line.organisationId === own.organisationId)).toMatchObject({
        guestsDue: 1,
        anonymised: 0,
        cutoff: new Date('2021-11-13T02:45:00.000Z'),
      });
      expect((await owner.query('SELECT name FROM guest WHERE id = $1', [old])).rows[0]).toEqual({ name: 'Oud Gast' });
      expect(await attachmentDeleted(booking.rows[0]!.id)).toBe(false);
      expect(await hasInvoice(booking.rows[0]!.id)).toBe(true);
      expect(await messages()).toBe(1);

      const on = logger();
      const done = await guestRetention(db, { months: 60, start: 'last_activity', anonymise: true }, now, on.logger);
      expect(done.find((line) => line.organisationId === own.organisationId)).toMatchObject({
        guestsDue: 1,
        anonymised: 1,
      });
      const { rows } = await owner.query(
        'SELECT name, email, phone, notes, tags, external_id, anonymised_at FROM guest WHERE id = $1',
        [old],
      );
      expect(rows[0]).toEqual({
        name: null,
        email: null,
        phone: null,
        notes: null,
        tags: [],
        external_id: null,
        anonymised_at: now,
      });
      const data = await owner.query(
        'SELECT notes, tags, visits, no_shows FROM guest_location_data WHERE guest_id = $1',
        [old],
      );
      expect(data.rows).toEqual([{ notes: null, tags: [], visits: 12, no_shows: 1 }]);
      expect((await owner.query('SELECT 1 FROM consent_event WHERE guest_id = $1', [old])).rows).toHaveLength(1);
      const kept = await owner.query(
        'SELECT guest_name, guest_email, guest_phone, note, party_size, guest_id FROM reservation WHERE id = $1',
        [booking.rows[0]!.id],
      );
      expect(kept.rows).toEqual([
        { guest_name: null, guest_email: null, guest_phone: null, note: null, party_size: 2, guest_id: old },
      ]);
      // FEAT-023: the name parts go with the name, on the profile and on the booking.
      expect(
        (await owner.query('SELECT salutation, first_name, last_name, company_name FROM guest WHERE id = $1', [old]))
          .rows[0],
      ).toEqual({ salutation: null, first_name: null, last_name: null, company_name: null });
      expect(
        (
          await owner.query(
            `SELECT guest_salutation, guest_first_name, guest_last_name, guest_company_name
               FROM reservation WHERE id = $1`,
            [booking.rows[0]!.id],
          )
        ).rows[0],
      ).toEqual({ guest_salutation: null, guest_first_name: null, guest_last_name: null, guest_company_name: null });
      // The attachment is deleted, not anonymised; its file goes with the attachment purge job.
      expect(await attachmentDeleted(booking.rows[0]!.id)).toBe(true);
      expect(await attachmentDeleted(other.rows[0]!.id)).toBe(false);
      // Invoice details are deleted with the anonymisation, on the booking and on the profile (block B31).
      expect(await hasInvoice(booking.rows[0]!.id)).toBe(false);
      expect(await hasInvoice(other.rows[0]!.id)).toBe(true);
      expect(await messages()).toBe(0);
      expect(await agreementText(booking.rows[0]!.id)).toEqual({ text: null, conditions: null, redacted: true });
      expect(await agreementText(other.rows[0]!.id)).toEqual({
        text: 'Taart voor Jan',
        conditions: 'Alleen zaterdag',
        redacted: false,
      });
      expect((await owner.query('SELECT invoice_details FROM guest WHERE id = $1', [old])).rows[0]).toEqual({
        invoice_details: null,
      });
      expect((await owner.query('SELECT name FROM guest WHERE id = $1', [recent])).rows[0]).toEqual({
        name: 'Recent Gast',
      });

      const rerun = await guestRetention(db, { months: 60, start: 'last_activity', anonymise: true }, now, on.logger);
      expect(rerun.find((line) => line.organisationId === own.organisationId)).toBeUndefined();
      // The log carries counts only.
      const log = [...off.lines, ...on.lines].join('\n');
      expect(log).toContain('"guestsDue":1');
      expect(log).not.toMatch(/Oud Gast|oud@example|612345640|Allergie/);
    } finally {
      await db.destroy();
    }
  });
});
