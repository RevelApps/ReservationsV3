import { defaultWidgetDesign, designAssetIds, parseStoredWidgetDesign, type WidgetDesign } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import { loadWidgetSettings } from '../settings/settings-records';

/** The design a location starts from (FEAT-021): its widget look settings carried over. */
export async function startingDesign(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
): Promise<WidgetDesign> {
  const look = await loadWidgetSettings(trx, organisationId, locationId);
  return defaultWidgetDesign(look);
}

/**
 * A stored design, or null when it no longer reads as one (it then falls back
 * to the starting design). A top-level field of a later release is dropped
 * rather than losing the design (ZC item 10, Codex finding 1).
 */
export function parseDesign(value: unknown): WidgetDesign | null {
  return parseStoredWidgetDesign(value);
}

/**
 * What guests see (FEAT-021 AC-2): the published design, else the starting
 * design. Package entries are kept only for the reservation types offered;
 * an image that is not clean (yet) is left out (part (b); DR-146).
 */
export async function publishedDesign(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
  offeredTypeIds: string[],
): Promise<WidgetDesign> {
  const row = await trx
    .selectFrom('widget_design')
    .select('design')
    .where('location_id', '=', locationId)
    .where('status', '=', 'published')
    .executeTakeFirst();
  const design = (row && parseDesign(row.design)) || (await startingDesign(trx, organisationId, locationId));
  const offered = new Set(offeredTypeIds);
  const ids = designAssetIds(design);
  const clean = new Set(
    ids.length
      ? (
          await trx
            .selectFrom('widget_asset')
            .select('id')
            .where('location_id', '=', locationId)
            .where('organisation_id', '=', organisationId)
            .where('id', 'in', ids)
            .where('scan_status', '=', 'clean')
            .execute()
        ).map((row) => row.id)
      : [],
  );
  const image = (id: string | null) => (id && clean.has(id) ? id : null);
  const items = Object.fromEntries(
    Object.entries(design.packages.items)
      .filter(([id]) => offered.has(id))
      .map(([id, item]) => [id, { ...item, photo: image(item.photo) }]),
  );
  return {
    ...design,
    logo: { ...design.logo, image: image(design.logo.image) },
    top: { ...design.top, photo: image(design.top.photo) },
    packages: { ...design.packages, items },
  };
}

/** JSON with sorted keys: jsonb does not keep key order, so two equal designs compare equal. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
