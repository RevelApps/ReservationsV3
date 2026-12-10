import type { Locale } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '../../lib/api/client';
import { useScope } from '../reservations/queries';

/**
 * The editor's e-mail preview (FEAT-022): the confirmation e-mail of the
 * saved draft, made on the server by the same renderer as a sent one, with
 * sample booking details. It is its own page (no script runs in it), and it
 * is reloaded whenever the draft is saved (`version`) or the language changes.
 */
export function WidgetEmailPreview({ language, version }: { language: Locale; version: number }) {
  const { t } = useTranslation();
  const scope = useScope();
  const src =
    `${API_BASE}/orgs/${scope.organisationId}/locations/${scope.locationId}` +
    `/widget-design/email-preview/page?language=${language}`;
  return (
    <div className="wde-stage wde-mailstage wed-vp">
      <iframe
        key={`${version}-${language}`}
        className="wde-mail"
        src={src}
        title={t('settings.widgetEditor.email.previewTitle')}
      />
    </div>
  );
}
