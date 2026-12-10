import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { useCan } from '../../lib/session/permissions';
import { useSetupSteps } from '../settings/queries';

const LATER_KEY = (locationId: string) => `guestit.setup.later.${locationId}`;

function laterChosen(locationId: string): boolean {
  try {
    return window.sessionStorage.getItem(LATER_KEY(locationId)) === '1';
  } catch {
    return false;
  }
}

/**
 * The "almost there" banner on the location home (FEAT-024 P10, prototype
 * v48 `SCR.dash`; register DR-161 ad; it replaces the checklist of block
 * B28a, DR-81): how many of the five setup steps are still open, with
 * "Get started" to the steps and "Later" (for this browser session). The
 * steps are kept on the server. Shown to a restaurant in its trial that may
 * change settings, as the checklist was.
 */
export function GettingStarted() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { me, location } = useCurrent();
  const can = useCan();
  const inTrial = me.trials?.some((item) => item.organisationId === location.organisationId) ?? false;
  const enabled = inTrial && can('settings.modify');
  const steps = useSetupSteps(enabled);
  const [later, setLater] = useState(() => laterChosen(location.id));
  if (!enabled || later || !steps.data || steps.data.done >= steps.data.total) return null;
  const { done, total } = steps.data;
  return (
    <section className="hmgrow almost" aria-label={t('checklist.title')}>
      <span className="hmnum">{done + 1}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b style={{ fontSize: 14.5 }}>{t('checklist.almost', { open: total - done, total })}</b>
        <p className="t-sm ink2" style={{ marginTop: 2 }}>
          {t('checklist.almostSub')}
        </p>
      </span>
      <button type="button" className="btn-secondary" onClick={() => void navigate(`/l/${location.id}/settings/setup`)}>
        {t('checklist.title')}
      </button>
      <button
        type="button"
        className="btn-quiet"
        onClick={() => {
          try {
            window.sessionStorage.setItem(LATER_KEY(location.id), '1');
          } catch {
            // Without storage the banner simply shows again on the next page.
          }
          setLater(true);
        }}
      >
        {t('checklist.later')}
      </button>
    </section>
  );
}
