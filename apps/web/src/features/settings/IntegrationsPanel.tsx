import type { GoogleStatus } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { businessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { NotYet } from './parts';
import { useSettingsKey } from './queries';

const GOOGLE_TONE: Record<GoogleStatus, string> = {
  deactivated: 'neu',
  not_set_up: 'neu',
  sync_problem: 'neg',
  connected: 'pos',
  awaiting_google: 'cau',
  link_available: 'sig',
};

/** The location's current calendar month, first and last business date. */
export function monthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

/**
 * Settings → Integrations (FEAT-024 P10, prototype v48 `SCR.intg`; register
 * DR-161 ae): every channel that lands in the same agenda, each with its
 * real state. Google Reservations shows its status and opens its screen; the
 * website widget is connected once it is published; the POS row shows the
 * till connections that report walk-ins (inbound only, block B35). Instagram
 * & Facebook, TheFork and the payment providers are not built — they say so
 * instead of offering a switch that would do nothing (DR-161 d).
 */
export function IntegrationsPanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const scope = useScope();
  const can = useCan();
  const { location } = useCurrent();
  const go = (path: string) => void navigate(`/l/${location.id}/${path}`);
  const google = useQuery({ queryKey: useSettingsKey('google'), queryFn: () => api.googleIntegration(scope) });
  const widget = useQuery({
    queryKey: ['widget-design', scope.locationId],
    queryFn: () => api.widgetDesign(scope),
  });
  const mayPos = can('integration.manage');
  const pos = useQuery({
    queryKey: useSettingsKey('pos'),
    queryFn: () => api.posConnections(scope),
    enabled: mayPos,
  });
  const month = monthRange(businessDate(new Date(), location.timezone));
  const mayReport = can('report.read');
  const channel = useQuery({
    queryKey: ['reports', scope.locationId, 'google-channel', month.from, month.to],
    queryFn: () => api.googleChannelReport(scope, month.from, month.to),
    enabled: mayReport,
  });
  if (google.isPending) return <LoadingState />;
  if (google.error || !google.data) return <ErrorState error={google.error} onRetry={() => void google.refetch()} />;
  const g = google.data;
  const setUp = g.status === 'not_set_up' || g.status === 'link_available';
  const published = widget.data?.everPublished ?? false;
  const activePos = (pos.data?.items ?? []).filter((c) => c.status === 'active').length;
  const viaGoogle = channel.data ? channel.data.origins.reduce((n, o) => n + o.reservations, 0) : null;
  const viaLink = channel.data
    ? (channel.data.origins.find((o) => o.origin === 'link')?.reservations ?? 0)
    : g.evidence.thisMonth;

  const later = (logo: string, colour: string, key: 'social' | 'thefork' | 'payments', tag: string, tone: string) => (
    <div className="intg" key={key}>
      <span className="lg" style={{ background: colour }}>
        {logo}
      </span>
      <span className="tx">
        <b>{t(`settings.intg.${key}.name`)}</b>
        <span>{t(`settings.intg.${key}.desc`)}</span>
      </span>
      <span className={`pill ${tone}`}>{t(tag)}</span>
      <NotYet />
    </div>
  );

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.intg.title')}</h1>
          <p className="sub">{t('settings.intg.sub')}</p>
        </div>
      </div>
      <div className="secguide">{t('settings.intg.guide')}</div>
      <div className="hmgrid">
        <div className="card flush">
          <div className="intg" id="intg-google">
            <span className="lg" style={{ background: '#4285F4' }}>
              G
            </span>
            <span className="tx">
              <b>{t('settings.intg.google.name')}</b>
              <span>{t('settings.intg.google.desc')}</span>
            </span>
            <span className={`pill ${GOOGLE_TONE[g.status]}`}>{t(`settings.google.status.${g.status}`)}</span>
            <button type="button" className="btn-primary" onClick={() => go('settings/google')}>
              {t(setUp ? 'settings.intg.setUp' : 'settings.intg.manage')}
            </button>
          </div>
          <div className="intg">
            <span className="lg" style={{ background: '#7D7B57' }}>
              W
            </span>
            <span className="tx">
              <b>{t('settings.intg.widget.name')}</b>
              <span>{t('settings.intg.widget.desc')}</span>
            </span>
            <span className="pill pos">{t('settings.intg.free')}</span>
            <button
              type="button"
              className={published ? 'btn-secondary' : 'btn-primary'}
              onClick={() => go('settings/widget')}
            >
              {t(published ? 'settings.intg.connected' : 'settings.intg.connect')}
            </button>
          </div>
          {later('f', '#C13584', 'social', 'settings.intg.free', 'pos')}
          {later('F', '#00644B', 'thefork', 'settings.intg.commission', 'cau')}
          <div className="intg">
            <span className="lg" style={{ background: '#23231F' }}>
              K
            </span>
            <span className="tx">
              <b>{t('settings.intg.pos.name')}</b>
              <span>{t('settings.intg.pos.desc')}</span>
            </span>
            <span className="pill neu">{t('settings.intg.guestit')}</span>
            {mayPos ? (
              <button
                type="button"
                className={activePos ? 'btn-secondary' : 'btn-primary'}
                onClick={() => go('settings/pos')}
              >
                {activePos ? t('settings.intg.connected') : t('settings.intg.connect')}
              </button>
            ) : (
              <button type="button" className="btn-secondary" onClick={() => go('settings/more')}>
                {t('settings.intg.moreInfo')}
              </button>
            )}
          </div>
          {later('€', '#A8761F', 'payments', 'settings.intg.ownProvider', 'neu')}
        </div>
        <div className="hmside">
          <div className="card">
            <h3>{t('settings.intg.google.name')}</h3>
            <p className="t-sm ink2" style={{ margin: '6px 0 12px', lineHeight: 1.5 }}>
              {t('settings.intg.googleSide')}
            </p>
            {viaGoogle !== null ? (
              <div className="spread" style={{ padding: '8px 0', borderTop: '1px solid var(--divider)' }}>
                <span className="t-sm">{t('settings.intg.viaGoogle')}</span>
                <b className="mono">{viaGoogle}</b>
              </div>
            ) : null}
            <div className="spread" style={{ padding: '8px 0', borderTop: '1px solid var(--divider)' }}>
              <span className="t-sm">{t('settings.intg.viaLink')}</span>
              <b className="mono">{viaLink}</b>
            </div>
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 10 }}
              onClick={() => go('settings/google')}
            >
              {t('settings.intg.google.name')} <Icon name="right" />
            </button>
          </div>
          <div className="card dark">
            <h3>{t('settings.intg.posCardTitle')}</h3>
            <p className="t-sm" style={{ margin: '6px 0 14px', lineHeight: 1.5 }}>
              {t('settings.intg.posCard')}
            </p>
            <button type="button" className="ups-cta" onClick={() => go('settings/more')}>
              {t('settings.intg.moreInfo')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
