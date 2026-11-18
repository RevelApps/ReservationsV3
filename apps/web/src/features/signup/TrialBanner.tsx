import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { DownloadData } from '../hq/DownloadData';
import { trialNotice } from './model';

/**
 * The trial banner (block B28a; decision B5; register DR-81): a restaurant in
 * its 30-day trial sees how many days are left. It shows nothing for a
 * customer (`/me` lists only organisations that are not active). The server
 * decides the dates; the banner only counts them down. Block B28b adds the
 * download of the organisation's data (DR-83 c).
 */
export function TrialBanner({ now = new Date() }: { now?: Date }) {
  const { t } = useTranslation();
  const { me, location } = useCurrent();
  const trial = me.trials?.find((item) => item.organisationId === location.organisationId);
  if (!trial) return null;
  const notice = trialNotice(trial, now);
  return (
    <div className="trial-banner" role="status">
      <span className="pill cau">{t('trial.banner.label')}</span>
      <span>{t(notice.key, { count: notice.days })}</span>
      {/* Block B28b (DR-83 c): the data can be taken along at any time; in read-only the only open action. */}
      <DownloadData className="btn trial-download" />
    </div>
  );
}
