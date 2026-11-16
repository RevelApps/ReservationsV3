import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { ErrorState, LoadingState } from '../../ui/States';
import { NotificationList } from '../notifications/NotificationList';
import { useScope } from '../reservations/queries';
import { SaveBar, SettingRow, Switch } from './controls';
import { useSettingsKey } from './queries';
import { TemplatesCard } from './TemplatesCard';
import { useLocationDraft } from './useLocationDraft';

const REMINDER_DAYS = [1, 2, 3, 7] as const;

/**
 * Messages to guests (block B22b; SYS-001, SYS-002, SET-005; register DR-74):
 * what Guestit sends by itself and the texts. The confirmation always goes;
 * the reminder (24 hours before, only for bookings made far enough ahead),
 * the cancellation and the waitlist e-mail can be switched off. SMS is off
 * for every new location; sending arrives in block B36, so no SMS is ever
 * sent before then. The server enforces every switch.
 */
export function EmailsPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const d = useLocationDraft();
  const templates = useQuery({
    queryKey: useSettingsKey('templates'),
    queryFn: () => api.notificationTemplates(scope),
  });
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.draft) return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const draft = d.draft;
  const toggle = (
    key: 'reminderEnabled' | 'cancellationEmailEnabled' | 'waitlistOfferEmailEnabled' | 'smsEnabled',
    first = false,
  ) => (
    <SettingRow first={first} title={t(`settings.emails.${key}.title`)} hint={t(`settings.emails.${key}.hint`)}>
      <Switch
        label={t(`settings.emails.${key}.title`)}
        checked={draft[key]}
        disabled={readOnly}
        onChange={(v) => d.update({ [key]: v })}
      />
    </SettingRow>
  );
  return (
    <div className="setstack">
      <div className="edcard setcard">
        <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
        <div className="edtitle">
          <h2>{t('settings.emails.title')}</h2>
          <p className="meta">{t('settings.emails.meta')}</p>
        </div>
        <div className="pbody">
          <div className="edsec">
            <h3>{t('settings.emails.confirm')}</h3>
            <p className="sub">{t('settings.emails.confirmSub')}</p>
          </div>
          <div className="edsec">
            <h3>{t('settings.emails.reminder')}</h3>
            <p className="sub">{t('settings.emails.reminderSub')}</p>
            {toggle('reminderEnabled', true)}
            <SettingRow title={t('settings.emails.reminderDays.title')} hint={t('settings.emails.reminderDays.hint')}>
              <span className="seg" role="group" aria-label={t('settings.emails.reminderDays.title')}>
                {REMINDER_DAYS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={draft.reminderMinDays === n}
                    disabled={readOnly || !draft.reminderEnabled}
                    onClick={() => d.update({ reminderMinDays: n })}
                  >
                    {t('settings.emails.days', { count: n })}
                  </button>
                ))}
              </span>
            </SettingRow>
          </div>
          <div className="edsec">
            <h3>{t('settings.emails.other')}</h3>
            <p className="sub">{t('settings.emails.otherSub')}</p>
            {toggle('cancellationEmailEnabled', true)}
            {toggle('waitlistOfferEmailEnabled')}
          </div>
          <div className="edsec">
            <h3>{t('settings.emails.sms')}</h3>
            <p className="sub">{t('settings.emails.smsSub')}</p>
            {toggle('smsEnabled', true)}
          </div>
        </div>
        <div className="pfoot">
          <span className="mtd">{t('settings.emails.foot')}</span>
        </div>
      </div>
      <TemplatesCard
        level="location"
        query={templates}
        readOnly={readOnly}
        save={(key, locale, body) => api.saveNotificationTemplate(scope, key, locale, body)}
        revert={(key, locale) => api.revertNotificationTemplate(scope, key, locale)}
      />
    </div>
  );
}

/** The message log of the location (block B22b; DR-74 f): readable with reservation.read. */
export function MessagesPanel() {
  const { t } = useTranslation();
  return (
    <div className="edcard setcard">
      <div className="edtitle">
        <h2>{t('notify.log.title')}</h2>
        <p className="meta">{t('notify.log.meta')}</p>
      </div>
      <div className="pbody">
        <NotificationList />
      </div>
    </div>
  );
}
