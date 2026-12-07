import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import type { DB } from '../../database/db.generated';
import {
  type OfferBooking,
  offerCurrent,
  offerRefusal,
  type OfferRule,
  type OfferTranslations,
} from '@guestit/contracts';

/**
 * Offers as one location sees them (block B22a; SET-004; DR-73 c and
 * interpretation 2): its own offers and the organisation's, minus the
 * organisation offers it switched off. The reservation domain checks a
 * booking's offer here; the public booking page lists the current ones.
 */
export interface OfferRow extends OfferRule {
  id: string;
  locationId: string | null;
  name: string;
  description: string;
  /** FEAT-019 item 4. */
  translations: OfferTranslations;
  version: number;
}

const COLUMNS = [
  'o.id',
  'o.location_id',
  'o.name',
  'o.description',
  'o.translations',
  'o.weekdays',
  'o.from_time',
  'o.to_time',
  'o.min_party',
  'o.max_party',
  'o.valid_from',
  'o.valid_to',
  'o.active',
  'o.online',
  'o.archived',
  'o.version',
] as const;

type Raw = {
  id: string;
  location_id: string | null;
  name: string;
  description: string;
  translations: unknown;
  weekdays: number[];
  from_time: string | null;
  to_time: string | null;
  min_party: number;
  max_party: number | null;
  valid_from: string | Date | null;
  valid_to: string | Date | null;
  active: boolean;
  online: boolean;
  archived: boolean;
  version: number;
};

export function toOfferRow(row: Raw): OfferRow {
  return {
    id: row.id,
    locationId: row.location_id,
    name: row.name,
    description: row.description,
    translations: (row.translations ?? {}) as OfferTranslations,
    weekdays: row.weekdays.map(Number),
    fromTime: row.from_time === null ? null : row.from_time.slice(0, 5),
    toTime: row.to_time === null ? null : row.to_time.slice(0, 5),
    minParty: row.min_party,
    maxParty: row.max_party,
    validFrom: dateText(row.valid_from),
    validTo: dateText(row.valid_to),
    active: row.active,
    online: row.online,
    archived: row.archived,
    version: row.version,
  };
}

/** The offers that apply at the location (own and HQ's, minus those switched off here). */
export async function offersAt(trx: Transaction<DB>, organisationId: string, locationId: string): Promise<OfferRow[]> {
  const rows = await trx
    .selectFrom('offer as o')
    .select(COLUMNS)
    .where('o.organisation_id', '=', organisationId)
    .where((eb) => eb.or([eb('o.location_id', '=', locationId), eb('o.location_id', 'is', null)]))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('offer_location_off as off')
            .select('off.offer_id')
            .whereRef('off.offer_id', '=', 'o.id')
            .where('off.location_id', '=', locationId),
        ),
      ),
    )
    .orderBy('o.name')
    .execute();
  return rows.map((row) => toOfferRow(row as Raw));
}

/** The offers a guest can choose online from today on (the public booking page; block B37). */
export async function currentOnlineOffers(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
  today: string,
): Promise<OfferRow[]> {
  return (await offersAt(trx, organisationId, locationId)).filter((o) => o.online && offerCurrent(o, today));
}

/**
 * Checks the offer of a booking: it must apply at the location and to the
 * booking's local date, time, party and channel. 422 `offerId`/<reason>
 * otherwise (an unknown or switched-off offer reads as `unknown`).
 */
export async function checkOffer(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
  offerId: string,
  booking: OfferBooking,
): Promise<void> {
  const offer = (await offersAt(trx, organisationId, locationId)).find((o) => o.id === offerId);
  if (!offer) throw ApiError.validation([{ field: 'offerId', code: 'unknown' }]);
  const refusal = offerRefusal(offer, booking);
  if (refusal) throw ApiError.validation([{ field: 'offerId', code: refusal }]);
}

function dateText(value: string | Date | null): string | null {
  if (value === null) return null;
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}
