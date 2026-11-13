import { sql } from 'kysely';
import type { Logger } from '@guestit/observability/node';
import type { Database } from '../database/database.ts';

/**
 * Auto-checkout (block B09 base; FEATURE-INVENTORY SVC; register DR-54).
 * A seated reservation is checked out automatically once its planned end plus
 * the location's margin (`location_service_settings.auto_checkout_minutes`,
 * 0 = off) has passed. Planned ends are UTC instants, so a stay that runs past
 * midnight or across a summer-time change needs no calendar logic: the check
 * is one comparison of instants, never the server's clock zone (ADR 0016).
 *
 * Reservations arrive in block B13, which wires the update (status, left-at =
 * planned end, one audit event, idempotent on re-runs) into
 * `checkOutDue`. Until then the job finds the switched-on locations and checks
 * out nothing.
 */

/** Due when now is at or after the planned end plus the margin; a margin of 0 means off. */
export function autoCheckoutDue(plannedEnd: Date, marginMinutes: number, now: Date): boolean {
  if (marginMinutes <= 0) return false;
  return now.getTime() >= plannedEnd.getTime() + marginMinutes * 60_000;
}

/** Planned ends at or before this instant are due. */
export function autoCheckoutCutoff(now: Date, marginMinutes: number): Date {
  return new Date(now.getTime() - marginMinutes * 60_000);
}

export interface AutoCheckoutLocation {
  organisationId: string;
  locationId: string;
  timeZone: string;
  marginMinutes: number;
}

export interface AutoCheckoutLine extends AutoCheckoutLocation {
  cutoff: Date;
  checkedOut: number;
}

/** Checks out the due reservations of one location; block B13 supplies the implementation. */
export type CheckOutDue = (db: Database, location: AutoCheckoutLocation, cutoff: Date, now: Date) => Promise<number>;

const nothingYet: CheckOutDue = async () => 0;

export async function autoCheckout(
  db: Database,
  now: Date,
  logger: Logger,
  checkOutDue: CheckOutDue = nothingYet,
): Promise<AutoCheckoutLine[]> {
  const { rows } = await sql<{
    organisation_id: string;
    location_id: string;
    timezone: string;
    auto_checkout_minutes: number;
  }>`SELECT organisation_id, location_id, timezone, auto_checkout_minutes FROM app_auto_checkout_locations()`.execute(
    db,
  );
  const lines: AutoCheckoutLine[] = [];
  for (const row of rows) {
    const location: AutoCheckoutLocation = {
      organisationId: row.organisation_id,
      locationId: row.location_id,
      timeZone: row.timezone,
      marginMinutes: row.auto_checkout_minutes,
    };
    const cutoff = autoCheckoutCutoff(now, location.marginMinutes);
    const checkedOut = await checkOutDue(db, location, cutoff, now);
    if (checkedOut > 0) {
      logger.info('auto-checkout', {
        operation: 'services.auto_checkout',
        outcome: 'checked_out',
        organisationId: location.organisationId,
        locationId: location.locationId,
        checkedOut,
      });
    }
    lines.push({ ...location, cutoff, checkedOut });
  }
  return lines;
}
