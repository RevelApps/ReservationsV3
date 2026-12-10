import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { businessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon, type IconName } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { monthRange } from './IntegrationsPanel';
import { NotYet } from './parts';

/** The prototype's product rows: key, icon, colour. */
const PRODUCTS: [string, IconName, string][] = [
  ['pos', 'pos', '#7D7B57'],
  ['tablet', 'tablet', '#646246'],
  ['qr', 'grid', '#4D8A8C'],
  ['kds', 'cloche', '#A5A381'],
  ['handheld', 'mobile', '#8A7B5A'],
  ['ai', 'spark', '#4A5A4E'],
];

/**
 * Settings → More from Guestit (FEAT-024 P10, prototype v48 `SCR.more`;
 * register DR-161 ae): the other Guestit products and why linking the till
 * matters. The reservations this month are the location's real count
 * (report.read). Asking for advice or information, and what the restaurant
 * pays, need a sales channel and billing data this version does not have, so
 * they say "not available yet" instead of the prototype's simulated toasts
 * and its "€ 0,00" (the master plan has a paid subscription after the trial).
 */
export function MorePanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const scope = useScope();
  const can = useCan();
  const { location } = useCurrent();
  const month = monthRange(businessDate(new Date(), location.timezone));
  const report = useQuery({
    queryKey: ['reports', scope.locationId, 'summary', month.from, month.to],
    queryFn: () => api.locationReport(scope, month.from, month.to),
    enabled: can('report.read'),
  });
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.more.title')}</h1>
          <p className="sub">{t('settings.more.sub')}</p>
        </div>
        <span className="rowflex" style={{ gap: 8 }}>
          <span className="t-sm ink3">{t('settings.more.advice')}</span>
          <NotYet />
        </span>
      </div>
      <div className="hmgrid">
        <div>
          <div className="hmhero">
            <div className="rowflex" style={{ marginBottom: 10 }}>
              <span className="hmnum">
                <Icon name="spark" />
              </span>
              <b className="t-h2" style={{ fontSize: 21 }}>
                {t('settings.more.heroTitle')}
              </b>
            </div>
            <p className="ink2" style={{ margin: '0 0 6px', maxWidth: '64ch' }}>
              {t('settings.more.hero1')}
            </p>
            <p className="ink2" style={{ margin: '0 0 16px', maxWidth: '64ch' }}>
              {t('settings.more.hero2')}
            </p>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void navigate(`/l/${location.id}/settings/intg`)}
            >
              {t('settings.more.toIntegrations')} <Icon name="arrow" />
            </button>
          </div>
          <div className="hmsteps" style={{ marginTop: 16 }}>
            {PRODUCTS.map(([key, icon, colour]) => (
              <div className="hmstep" key={key}>
                <span className="hmtile" style={{ background: `${colour}1A`, color: colour }}>
                  <Icon name={icon} />
                </span>
                <span className="hs-txt">
                  <b>{t(`settings.more.products.${key}.name`)}</b>
                  <span>{t(`settings.more.products.${key}.desc`)}</span>
                </span>
                <span className="st">
                  <NotYet />
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="hmside">
          <div className="card">
            <h3>{t('settings.more.payTitle')}</h3>
            {report.data ? (
              <div className="spread" style={{ padding: '8px 0' }}>
                <span className="t-sm">{t('settings.more.thisMonth')}</span>
                <b className="mono">{report.data.figures.booked}</b>
              </div>
            ) : null}
            <div className="spread" style={{ padding: '8px 0', borderTop: '1px solid var(--divider)' }}>
              <span className="t-sm">{t('settings.more.costs')}</span>
              <NotYet />
            </div>
            <p className="t-sm ink3" style={{ marginTop: 10, lineHeight: 1.5 }}>
              {t('settings.more.payNote')}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
