import {
  NotificationLocale,
  type NotificationTemplate,
  NotificationTemplateKey,
  TEMPLATE_PLACEHOLDERS,
} from '@guestit/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import { defaultTemplate, type MessageText } from './render.ts';

/**
 * Which text a message uses (block B22b; DR-74 g), resolved in one place for
 * the screens and the worker: the location's own text, else HQ's text for
 * the organisation, else the built-in default.
 */

interface Row {
  location_id: string | null;
  key: string;
  locale: string;
  subject: string;
  body: string;
  version: number;
}

async function rows(trx: Transaction<DB>, organisationId: string, locationId: string | null): Promise<Row[]> {
  let query = trx
    .selectFrom('notification_template')
    .select(['location_id', 'key', 'locale', 'subject', 'body', 'version'])
    .where('organisation_id', '=', organisationId);
  query = locationId
    ? query.where((eb) => eb.or([eb('location_id', 'is', null), eb('location_id', '=', locationId)]))
    : query.where('location_id', 'is', null);
  return query.execute();
}

/** The text a message uses at this location now. */
export async function effectiveTemplate(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string,
  key: NotificationTemplateKey,
  locale: NotificationLocale,
): Promise<MessageText> {
  const found = (await rows(trx, organisationId, locationId)).filter((r) => r.key === key && r.locale === locale);
  const own = found.find((r) => r.location_id === locationId) ?? found.find((r) => r.location_id === null);
  return own ? { subject: own.subject, body: own.body } : defaultTemplate(locale, key);
}

/** Every message in both languages as it applies at HQ (locationId null) or at one location. */
export async function listTemplates(
  trx: Transaction<DB>,
  organisationId: string,
  locationId: string | null,
): Promise<NotificationTemplate[]> {
  const all = await rows(trx, organisationId, locationId);
  const items: NotificationTemplate[] = [];
  for (const key of NotificationTemplateKey.options) {
    for (const locale of NotificationLocale.options) {
      const match = all.filter((r) => r.key === key && r.locale === locale);
      const hq = match.find((r) => r.location_id === null);
      const local = locationId ? match.find((r) => r.location_id === locationId) : undefined;
      const fallback = defaultTemplate(locale, key);
      const inherited = locationId && hq ? { subject: hq.subject, body: hq.body } : fallback;
      const own = locationId ? local : hq;
      items.push({
        key,
        locale,
        subject: own?.subject ?? inherited.subject,
        body: own?.body ?? inherited.body,
        source: own ? (locationId ? 'location' : 'organisation') : locationId && hq ? 'organisation' : 'default',
        inherited: { subject: inherited.subject, body: inherited.body },
        placeholders: [...TEMPLATE_PLACEHOLDERS[key]],
        version: own?.version ?? 0,
      });
    }
  }
  return items;
}
