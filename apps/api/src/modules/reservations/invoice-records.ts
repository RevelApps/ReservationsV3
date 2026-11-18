import type { InvoiceDetails } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';

/**
 * The invoice details of one reservation (block B31; FEAT-006 P1, § 7). Only
 * the reservation write path calls this, inside its transaction, so the
 * details share the reservation's version and audit. A set without any value
 * is stored as no row: clearing all seven removes it.
 */
export async function saveInvoiceDetails(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  reservationId: string,
  details: InvoiceDetails | null,
  userId: string | null,
  now: Date,
): Promise<void> {
  if (details === null) {
    await trx
      .deleteFrom('reservation_invoice_details')
      .where('location_id', '=', scope.locationId)
      .where('reservation_id', '=', reservationId)
      .execute();
    return;
  }
  const columns = {
    name: details.name,
    address: details.address,
    email: details.email,
    attn: details.attn,
    vat_number: details.vatNumber,
    kvk_number: details.kvkNumber,
    description: details.description,
    updated_by: userId,
    updated_at: now,
  };
  await trx
    .insertInto('reservation_invoice_details')
    .values({
      reservation_id: reservationId,
      organisation_id: scope.organisationId,
      location_id: scope.locationId,
      ...columns,
    })
    .onConflict((oc) => oc.column('reservation_id').doUpdateSet(columns))
    .execute();
}
