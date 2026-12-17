import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '../../lib/session/session';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { consoleRights } from './model';
import { useSmsUsage } from './queries';

/**
 * Guestit Admin → SMS usage (block B36; SYS-005; decision T15; register
 * DR-100 c): per restaurant the messages and the provider-reported segments
 * of one UTC month, for manual invoicing. A month closes on the 5th of the
 * next month and never changes afterwards; a late report counts in the
 * current month. Read-only; `trial.convert` (platform_admin), the server
 * decides. FEAT-026 P2 (DR-176): the marketing SMS of campaigns are shown
 * apart, as part of the totals, so they can be invoiced on their own.
 */
export function SmsUsagePage() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const me = useMe();
  const rights = consoleRights(me.data);
  const [month, setMonth] = useState<string | undefined>(undefined);
  const usage = useSmsUsage(month, rights.usage);
  if (!rights.usage) return <EmptyState title={t('admin.sms.noAccess')} />;
  const number = new Intl.NumberFormat(i18n.language);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const report = usage.data;
  const closedAt = report?.items.find((x) => x.closedAt)?.closedAt;
  return (
    <div className="resscreen admpage">
      <div className="screenhead">
        <div>
          <h1>{t('admin.sms.title')}</h1>
          <p className="sub">{t('admin.sms.sub')}</p>
        </div>
      </div>
      <div className="setstack">
        <div className="edcard setcard">
          <div className="pbody">
            <div className="setgrid">
              <div className="field">
                <label htmlFor={`${id}-month`}>{t('admin.sms.month')}</label>
                <input
                  id={`${id}-month`}
                  type="month"
                  value={month ?? report?.month ?? ''}
                  onChange={(e) => setMonth(e.target.value || undefined)}
                />
              </div>
              {report ? (
                <div className="admsmsstatus">
                  <span
                    className={`pill ${report.status === 'closed' ? 'neu' : 'info'}`}
                    data-testid="sms-usage-status"
                  >
                    {t(`admin.sms.status.${report.status}`)}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
        {usage.isPending ? (
          <LoadingState />
        ) : usage.error || !report ? (
          <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />
        ) : (
          <>
            <div className="secguide" role="note">
              {report.status === 'closed' && closedAt
                ? t('admin.sms.closedNote', { at: date.format(new Date(closedAt)) })
                : t('admin.sms.openNote')}
            </div>
            <div className="edcard setcard admscroll">
              {report.items.length === 0 ? (
                <EmptyState title={t('admin.sms.empty')} />
              ) : (
                <table className="tbl admsms" aria-label={t('admin.sms.title')}>
                  <thead>
                    <tr>
                      <th>{t('admin.sms.restaurant')}</th>
                      <th className="num">{t('admin.sms.messages')}</th>
                      <th className="num">{t('admin.sms.segments')}</th>
                      <th className="num">{t('admin.sms.marketing')}</th>
                      <th className="admhide">{t('admin.sms.closedAt')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.items.map((line) => (
                      <tr key={line.locationId}>
                        <td>
                          <b>{line.organisationName}</b>
                          <div className="t-sm ink3">{line.locationName}</div>
                        </td>
                        <td className="num mono">{number.format(line.messages)}</td>
                        <td className="num mono">{number.format(line.segments)}</td>
                        <td className="num mono" data-marketing={line.locationId}>
                          {t('admin.sms.marketingLine', {
                            messages: number.format(line.marketingMessages),
                            segments: number.format(line.marketingSegments),
                          })}
                        </td>
                        <td className="t-sm admhide">{line.closedAt ? date.format(new Date(line.closedAt)) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">{t('admin.sms.total')}</th>
                      <td className="num mono" data-testid="sms-usage-total-messages">
                        <b>{number.format(report.totals.messages)}</b>
                      </td>
                      <td className="num mono" data-testid="sms-usage-total-segments">
                        <b>{number.format(report.totals.segments)}</b>
                      </td>
                      <td />
                      <td className="admhide" />
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
