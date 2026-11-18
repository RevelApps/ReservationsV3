import { Table, Zone } from '@guestit/contracts';
import { expect } from 'vitest';
import { idempotency } from '../support/authz';
import type { Restaurant } from '../capacity/capacity-setup';

/** A second location of the restaurant's organisation (block B04 route): dinner every day and one table of 6. */
export async function secondLocation(r: Restaurant, slug: string) {
  const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
  const created = await r.admin.send(
    'post',
    org('/locations'),
    {
      name: 'Amersfoort',
      slug,
      publicSlug: `pub-${slug}`,
      timezone: 'Europe/Amsterdam',
      address: { town: 'Amersfoort', country: 'NL' },
    },
    { headers: idempotency() },
  );
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as string;
  const path = (suffix: string) => org(`/locations/${id}${suffix}`);
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const res = await r.admin.send(
      'post',
      path('/services'),
      { weekday, name: 'Diner', startTime: '17:00', endTime: '22:00' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  const zone = Zone.parse(
    (await r.admin.send('post', path('/zones'), { name: 'Zaal' }, { headers: idempotency() })).body,
  );
  const table = Table.parse(
    (
      await r.admin.send(
        'post',
        path('/tables'),
        { zoneId: zone.id, label: 'A1', seats: 6 },
        { headers: idempotency() },
      )
    ).body,
  );
  return { id, path, table };
}
