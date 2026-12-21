import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  LocationSettings,
  PublicLocation,
  ReservationType,
  type WidgetDesign,
  WidgetDesignState,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-021 part (a) — the widget editor's draft, Publish and Restore against
// the real api and database (register DR-146, DR-157): a saved draft
// survives a reload and guests do not see it (AC-1, AC-2); Publish makes it
// what the booking page shows; Restore puts the published design back
// (AC-3); both are audited with the design before and after (AC-8); a stale
// version is refused; floor staff and another location get nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const SLUG = 'pub-wd-a';
let ips = 0;

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const state = (res: request.Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return WidgetDesignState.parse(res.body);
};
const load = async (target = r) => state(await target.admin.send('get', target.path('/widget-design')));
const save = (version: number, design: WidgetDesign, client = r.admin) =>
  client.send('put', r.path('/widget-design/draft'), { version, design }, { headers: idempotency() });
const act = (action: 'publish' | 'restore', version: number, client = r.admin) =>
  client.send('post', r.path(`/widget-design/${action}`), { version }, { headers: idempotency() });
const page = async (slug = SLUG) => {
  const res = await request(app.getHttpServer())
    .get(`/public/book/${slug}`)
    .set('X-Forwarded-For', `198.51.100.${(ips += 1)}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PublicLocation.parse(res.body);
};

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'wd-a');
  other = await restaurant(app, 'wd-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the widget design (FEAT-021)', () => {
  it('starts from the widget look settings, and guests see that default until the first Publish', async () => {
    const first = await load();
    expect(first).toMatchObject({ everPublished: false, changed: false, version: 0, draftSavedAt: null });
    expect(first.draft).toEqual(first.published);
    expect(first.draft.layout).toBe('compact');
    expect((await page()).design).toEqual(first.published);
  });

  it('saves a draft that survives a reload, without changing the booking page (AC-1, AC-2)', async () => {
    const start = await load();
    const draft: WidgetDesign = {
      ...start.draft,
      layout: 'cards',
      palette: { ...start.draft.palette, button: '#1E3A5F', page: '#FAF7F2' },
      buttonText: 'auto',
      font: 'modern_serif',
      texts: { en: { title: 'Book a table' } },
    };
    const saved = state(await save(start.version, draft));
    expect(saved).toMatchObject({ version: 1, changed: true, everPublished: false });
    expect(saved.draftSavedAt).not.toBeNull();
    const reloaded = await load();
    expect(reloaded.draft).toEqual(draft);
    expect((await page()).design).toEqual(start.published);

    // A save with the old version is refused, and changes nothing.
    const stale = await save(start.version, { ...draft, layout: 'banner' });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    expect((await load()).draft.layout).toBe('cards');
  });

  it('refuses a design that is not one: a bad colour, an unknown field, corners out of range', async () => {
    const { draft, version } = await load();
    const bad = [
      { ...draft, palette: { ...draft.palette, button: 'red' } },
      { ...draft, extra: true },
      { ...draft, corners: 40 },
    ];
    for (const design of bad) {
      expect((await save(version, design as WidgetDesign)).status).toBe(422);
    }
  });

  it('Publish makes the draft what guests see, audited with before and after (AC-2, AC-8)', async () => {
    const before = await load();
    const published = state(await act('publish', before.version));
    expect(published).toMatchObject({ everPublished: true, changed: false });
    expect(published.published).toEqual(before.draft);
    expect(published.publishedAt).not.toBeNull();
    expect(published.publishedBy).toBeTruthy();
    expect((await page()).design.layout).toBe('cards');
    const { rows } = await owner.query<{ before: { design: WidgetDesign }; after: { design: WidgetDesign } }>(
      `SELECT before_json AS before, after_json AS after FROM audit_event
        WHERE action = 'widget.published' AND location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after.design.layout).toBe('cards');
    expect(rows[0]!.before.design.layout).toBe('compact');
    // A second editor still on the old version cannot publish over it.
    expect((await act('publish', before.version)).status).toBe(409);
  });

  it('Restore puts the published design back into the draft, audited (AC-3, AC-8)', async () => {
    const start = await load();
    const changed = state(await save(start.version, { ...start.draft, layout: 'banner', corners: 0 }));
    expect(changed.changed).toBe(true);
    expect((await page()).design.layout).toBe('cards');
    const restored = state(await act('restore', changed.version));
    expect(restored.changed).toBe(false);
    expect(restored.draft).toEqual(start.published);
    const { rows } = await owner.query<{ before: { design: WidgetDesign } }>(
      `SELECT before_json AS before FROM audit_event WHERE action = 'widget.restored' AND location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows.at(-1)!.before.design.layout).toBe('banner');
  });

  it('shows package details only for the types the page offers', async () => {
    const created = await r.admin.send(
      'post',
      r.path('/reservation-types'),
      { name: 'Lunch', colour: '#a8761f', active: true },
      { headers: idempotency() },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const lunch = ReservationType.parse(created.body);
    const { draft, version } = await load();
    const items = {
      // ZC item 9: the price says what it is for, and is kept as saved.
      [lunch.id]: {
        description: { nl: 'Drie gangen', en: 'Three courses' },
        priceCents: 3950,
        priceBasis: 'per_person' as const,
        photo: null,
      },
      '0190a000-0000-7000-8000-0000000000ff': { description: {}, priceCents: 100, priceBasis: null, photo: null },
    };
    const saved = state(await save(version, { ...draft, packages: { columns: 2, photo: 'none', items } }));
    state(await act('publish', saved.version));
    // The location does not ask for a type yet: no package shows.
    expect((await page()).design.packages.items).toEqual({});

    const {
      locationId: _l,
      inherited,
      ...local
    } = LocationSettings.parse((await r.admin.send('get', r.path('/settings'))).body);
    const overrides = Object.fromEntries(
      Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
    );
    const asked = await r.admin.send(
      'put',
      r.path('/settings'),
      { ...local, overrides, widgetAskReservationType: true },
      { headers: idempotency() },
    );
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const shown = await page();
    expect(shown.design.packages.columns).toBe(2);
    expect(shown.design.packages.items).toEqual({ [lunch.id]: items[lunch.id] });
  });

  it('needs settings.modify, and another location sees and changes nothing', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    const { draft, version } = await load();
    expect((await floor.send('get', r.path('/widget-design'))).status).toBe(403);
    expect((await save(version, draft, floor)).status).toBe(403);
    expect((await act('publish', version, floor)).status).toBe(403);

    const outside = `/orgs/${other.scope.organisationId}/locations/${r.scope.locationId}/widget-design`;
    expect((await other.admin.send('get', outside)).status).toBe(404);
    expect((await other.admin.send('get', r.path('/widget-design'))).status).toBe(404);
    const theirs = await load(other);
    expect(theirs.everPublished).toBe(false);
  });

  it('stores no welcome key unless there is text, so the previous release still reads it (ZC item 10, Codex 1)', async () => {
    const stored = async (status: 'draft' | 'published') => {
      const { rows } = await owner.query<{ design: Record<string, unknown> }>(
        'SELECT design FROM widget_design WHERE location_id = $1 AND status = $2',
        [other.scope.locationId, status],
      );
      return rows[0]!.design;
    };
    const saveOther = (version: number, design: WidgetDesign) =>
      other.admin.send('put', other.path('/widget-design/draft'), { version, design }, { headers: idempotency() });
    // Publish a design that was never saved: neither row gets a welcome key.
    const first = await load(other);
    const published = state(
      await other.admin.send(
        'post',
        other.path('/widget-design/publish'),
        { version: first.version },
        { headers: idempotency() },
      ),
    );
    expect('welcome' in (await stored('published'))).toBe(false);
    expect('welcome' in (await stored('draft'))).toBe(false);

    // Written, the text is kept; an empty language is left out.
    const written = state(
      await saveOther(published.version, { ...published.draft, welcome: { nl: 'Welkom', en: ' ' } }),
    );
    expect(written.draft.welcome).toEqual({ nl: 'Welkom' });
    expect(written.changed).toBe(true);
    expect((await stored('draft')).welcome).toEqual({ nl: 'Welkom' });

    // Cleared again, the key is gone and the draft equals the published design.
    const cleared = state(await saveOther(written.version, { ...written.draft, welcome: { nl: '' } }));
    expect('welcome' in cleared.draft).toBe(false);
    expect('welcome' in (await stored('draft'))).toBe(false);
    expect(cleared.changed).toBe(false);

    // A stored design with a top-level field this release does not know still reads (no fall back to the start).
    await owner.query(
      `UPDATE widget_design SET design = design || '{"later": true, "layout": "banner"}'::jsonb
        WHERE location_id = $1 AND status = 'draft'`,
      [other.scope.locationId],
    );
    expect((await load(other)).draft.layout).toBe('banner');
  });

  it('a row stored with an empty welcome by an earlier build restores without a false change (ZC item 10, Codex 2)', async () => {
    // Its own location, so it depends on no other test.
    const own = await restaurant(app, 'wd-lw');
    const send = (method: 'get' | 'put' | 'post', path: string, body?: object) =>
      method === 'get'
        ? own.admin.send('get', own.path(path))
        : own.admin.send(method, own.path(path), body ?? {}, { headers: idempotency() });
    const start = state(await send('get', '/widget-design'));
    const published = state(await send('post', '/widget-design/publish', { version: start.version }));
    // Both rows as an earlier build stored them: with an empty welcome.
    for (const status of ['draft', 'published'] as const) {
      const updated = await owner.query(
        `UPDATE widget_design SET design = design || '{"welcome": {}}'::jsonb WHERE location_id = $1 AND status = $2`,
        [own.scope.locationId, status],
      );
      expect(updated.rowCount).toBe(1);
    }
    expect(state(await send('get', '/widget-design')).changed).toBe(false);

    // A change, then Restore: the draft is stored without the empty welcome, and is not a change.
    const changed = state(
      await send('put', '/widget-design/draft', {
        version: published.version,
        design: { ...published.draft, layout: 'banner' },
      }),
    );
    expect(changed.changed).toBe(true);
    const restored = state(await send('post', '/widget-design/restore', { version: changed.version }));
    expect(restored.changed).toBe(false);
    expect(state(await send('get', '/widget-design')).changed).toBe(false);
  });

  it('stores no price basis unless one is chosen, so the previous release still reads it (ZC item 9)', async () => {
    const stored = async (status: 'draft' | 'published') => {
      const { rows } = await owner.query<{ design: WidgetDesign }>(
        'SELECT design FROM widget_design WHERE location_id = $1 AND status = $2',
        [other.scope.locationId, status],
      );
      return rows[0]!.design;
    };
    // The starting design, published without a save: no basis anywhere in either row.
    const first = await load(other);
    const published = state(
      await other.admin.send(
        'post',
        other.path('/widget-design/publish'),
        { version: first.version },
        { headers: idempotency() },
      ),
    );
    expect(JSON.stringify(await stored('published'))).not.toContain('priceBasis');
    expect(JSON.stringify(await stored('draft'))).not.toContain('priceBasis');

    // Saved packages: one without the field, one with none chosen (null), one per reservation.
    const [NONE, NULL, PER] = [
      '0190a000-0000-7000-8000-0000000009a1',
      '0190a000-0000-7000-8000-0000000009a2',
      '0190a000-0000-7000-8000-0000000009a3',
    ];
    const item = { description: {}, priceCents: 2500, photo: null };
    const saved = state(
      await other.admin.send(
        'put',
        other.path('/widget-design/draft'),
        {
          version: published.version,
          design: {
            ...published.draft,
            packages: {
              ...published.draft.packages,
              items: {
                [NONE]: item,
                [NULL]: { ...item, priceBasis: null },
                [PER]: { ...item, priceBasis: 'per_reservation' },
              },
            },
          },
        },
        { headers: idempotency() },
      ),
    );
    const items = (await stored('draft')).packages.items;
    expect(items[NONE]).toEqual(item);
    expect(items[NULL]).toEqual(item);
    expect(items[PER]).toEqual({ ...item, priceBasis: 'per_reservation' });
    // Read back, a package without a basis has no key: the pages show the amount alone.
    expect(saved.draft.packages.items[NULL]).toEqual(item);
    expect((await load(other)).draft.packages.items).toEqual({
      [NONE]: item,
      [NULL]: item,
      [PER]: { ...item, priceBasis: 'per_reservation' },
    });
  });

  it('a row stored with a null price basis by an earlier build restores without a false change (ZC item 9, Codex 2)', async () => {
    // Its own location, with a real active type the page offers, so it depends on no other test.
    const own = await restaurant(app, 'wd-lp');
    const send = (method: 'get' | 'put' | 'post', path: string, body?: object) =>
      method === 'get'
        ? own.admin.send('get', own.path(path))
        : own.admin.send(method, own.path(path), body ?? {}, { headers: idempotency() });
    const created = await send('post', '/reservation-types', { name: 'Diner', colour: '#a8761f', active: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const dinner = ReservationType.parse(created.body);
    const { locationId: _l, inherited, ...local } = LocationSettings.parse((await send('get', '/settings')).body);
    const overrides = Object.fromEntries(
      Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
    );
    const asked = await send('put', '/settings', { ...local, overrides, widgetAskReservationType: true });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const item = { description: { nl: 'Drie gangen' }, priceCents: 3950, photo: null };
    const start = state(await send('get', '/widget-design'));
    const saved = state(
      await send('put', '/widget-design/draft', {
        version: start.version,
        design: { ...start.draft, packages: { columns: 2, photo: 'none', items: { [dinner.id]: item } } },
      }),
    );
    const published = state(await send('post', '/widget-design/publish', { version: saved.version }));
    // Both rows as an earlier build stored them: with a null price basis.
    for (const status of ['draft', 'published'] as const) {
      const updated = await owner.query(
        `UPDATE widget_design SET design = jsonb_set(design, ARRAY['packages', 'items', $1::text, 'priceBasis'], 'null'::jsonb)
          WHERE location_id = $2 AND status = $3`,
        [dinner.id, own.scope.locationId, status],
      );
      expect(updated.rowCount).toBe(1);
    }
    expect(state(await send('get', '/widget-design')).changed).toBe(false);
    // Guests still see the package, with the amount alone.
    const shown = (await page('pub-wd-lp')).design.packages.items[dinner.id];
    expect(shown).toMatchObject(item);
    expect(shown?.priceBasis ?? null).toBeNull();

    // A change, then Restore: the draft is stored without the null basis, and is not a change.
    const changed = state(
      await send('put', '/widget-design/draft', {
        version: published.version,
        design: { ...published.draft, layout: 'banner' },
      }),
    );
    expect(changed.changed).toBe(true);
    const restored = state(await send('post', '/widget-design/restore', { version: changed.version }));
    expect(restored.changed).toBe(false);
    expect(state(await send('get', '/widget-design')).changed).toBe(false);
  });

  it('reads a stored design with fields of a later release, at any depth, back intact (ZC tolerant read)', async () => {
    // Its own location and data, so it depends on no other test.
    const own = await restaurant(app, 'wd-tr');
    const send = (method: 'get' | 'put' | 'post', path: string, body?: object) =>
      method === 'get'
        ? own.admin.send('get', own.path(path))
        : own.admin.send(method, own.path(path), body ?? {}, { headers: idempotency() });
    // A real active type that the page offers, so the package reaches guests and its survival is checked.
    const created = await send('post', '/reservation-types', { name: 'Diner', colour: '#a8761f', active: true });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const dinner = ReservationType.parse(created.body);
    const { locationId: _l, inherited, ...local } = LocationSettings.parse((await send('get', '/settings')).body);
    const overrides = Object.fromEntries(
      Object.entries(inherited).map(([key, v]) => [key, v.source === 'location' ? v.value : null]),
    );
    const asked = await send('put', '/settings', { ...local, overrides, widgetAskReservationType: true });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const item = { description: { nl: 'Drie gangen' }, priceCents: 3950, photo: null };
    const start = state(await send('get', '/widget-design'));
    const design: WidgetDesign = {
      ...start.draft,
      layout: 'cards',
      font: 'modern_serif',
      palette: { ...start.draft.palette, button: '#1E3A5F', page: '#FAF7F2' },
      texts: { nl: { title: 'Reserveer bij ons' } },
      packages: {
        columns: 2,
        photo: 'none',
        items: { [dinner.id]: item },
      },
      email: { ...start.draft.email, heading: { nl: 'Tot snel!' } },
    };
    const saved = state(await send('put', '/widget-design/draft', { version: start.version, design }));
    const published = state(await send('post', '/widget-design/publish', { version: saved.version }));
    expect(published.published).toEqual(design);
    const shown = await page('pub-wd-tr');
    expect(shown.design.layout).toBe('cards');
    expect(shown.design.packages.items).toEqual({ [dinner.id]: item });

    // Both stored rows get fields this release does not know, at several depths.
    const later = (stored: WidgetDesign) => ({
      ...stored,
      later: { anything: 1 },
      logo: { ...stored.logo, shadow: true },
      packages: {
        ...stored.packages,
        items: Object.fromEntries(
          Object.entries(stored.packages.items).map(([id, item]) => [id, { ...item, deposit: 1000 }]),
        ),
      },
      texts: { ...stored.texts, nl: { ...stored.texts.nl, subtitle: 'Welkom' } },
      email: { ...stored.email, promotion: { ...stored.email.promotion, colour: '#000000' } },
    });
    for (const status of ['draft', 'published'] as const) {
      const updated = await owner.query(
        'UPDATE widget_design SET design = $1::jsonb WHERE location_id = $2 AND status = $3',
        [JSON.stringify(later(design)), own.scope.locationId, status],
      );
      expect(updated.rowCount).toBe(1);
    }
    const after = state(await send('get', '/widget-design'));
    // Not the starting design: every known value is kept, only the unknown fields are left out.
    expect(after.draft).toEqual(design);
    expect(after.published).toEqual(design);
    const again = await page('pub-wd-tr');
    expect(again.design).toEqual(shown.design);
    expect(again.design.packages.items).toEqual({ [dinner.id]: item });
  });

  it('needs an Idempotency-Key on every change', async () => {
    const { draft, version } = await load();
    expect((await r.admin.send('put', r.path('/widget-design/draft'), { version, design: draft })).status).toBe(400);
  });
});
