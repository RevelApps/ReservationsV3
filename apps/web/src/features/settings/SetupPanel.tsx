import type { ManualSetupStep, SetupStep, SetupStepKey } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { businessDate } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { Problems, settingsProblem } from './controls';
import { useSettingsKey, useSetupSteps } from './queries';

/** The prototype's steps: where each leads, its icon and its colour (`S.steps`). */
export const SETUP_STEP_LOOK: Record<SetupStepKey, { path: string; icon: IconName; colour: string }> = {
  zones: { path: 'settings/zones', icon: 'seat', colour: '#7D7B57' },
  hours: { path: 'settings/hours', icon: 'clock', colour: '#646246' },
  widget: { path: 'settings/widget', icon: 'monitor', colour: '#4D8A8C' },
  emails: { path: 'settings/emails', icon: 'mail', colour: '#A5A381' },
  users: { path: 'settings/staff', icon: 'users', colour: '#8A7B5A' },
};

/** Marks the widget or e-mail step on the server (DR-161 ad); the list refreshes from the answer. */
export function useMarkSetupStep() {
  const scope = useScope();
  const key = useSettingsKey('setup-steps');
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (step: ManualSetupStep) => api.markSetupStep(scope, step),
    onSuccess: (steps) => queryClient.setQueryData(key, steps),
  });
}

/**
 * Settings → Getting started (FEAT-024 P10, prototype v48 `SCR.setup`;
 * register DR-161 ad): the five steps in their order, the next one as the
 * hero, progress, quick actions. Tables, opening hours and staff are done
 * when the server sees them in the location's data; the widget and the
 * e-mails are marked by hand, and the mark is kept on the server.
 */
export function SetupPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { location } = useCurrent();
  const query = useSetupSteps();
  const mark = useMarkSetupStep();
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { items, done, total } = query.data;
  const pct = Math.round((done / total) * 100);
  const first = items.find((s) => !s.done) ?? items[0]!;
  const number = (step: SetupStep) => items.indexOf(step) + 1;
  const go = (path: string) => void navigate(`/l/${location.id}/${path}`);
  const today = businessDate(new Date(), location.timezone);

  const row = (step: SetupStep) => {
    const look = SETUP_STEP_LOOK[step.key];
    return (
      <div className="hmstep" key={step.key}>
        <span className="hmnum q">{number(step)}</span>
        <span className="hmtile" style={{ background: `${look.colour}1A`, color: look.colour }}>
          <Icon name={look.icon} />
        </span>
        <span className="hs-txt">
          <b>{t(`settings.setup.steps.${step.key}.title`)}</b>
          <span>{t(`settings.setup.steps.${step.key}.body`)}</span>
        </span>
        <button type="button" className="btn-secondary act" onClick={() => go(look.path)}>
          {t(`settings.setup.steps.${step.key}.button`)}
        </button>
        {step.done ? (
          <span className="pill pos st">
            <i className="dot" />
            {t('settings.setup.done')}
          </span>
        ) : step.manual && !readOnly ? (
          <button
            type="button"
            className="pill neu st"
            disabled={mark.isPending}
            aria-label={t('settings.setup.markNamed', { step: t(`settings.setup.steps.${step.key}.title`) })}
            onClick={() =>
              mark.mutate(step.key as ManualSetupStep, {
                onSuccess: (next) =>
                  toast.show(
                    next.done === next.total
                      ? t('settings.setup.allDone')
                      : t('settings.setup.toGo', { count: next.total - next.done }),
                  ),
              })
            }
          >
            {t('settings.setup.mark')}
          </button>
        ) : (
          <span className="pill neu st">{t('settings.setup.notYet')}</span>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.setup.title')}</h1>
          <p className="sub">{t('settings.setup.sub')}</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => go('reservations')}>
          {t('settings.setup.viewReservations')}
        </button>
      </div>
      <Problems messages={mark.error ? settingsProblem(mark.error, t) : []} />
      <div className="hmgrid">
        <div>
          <div className="hmhero">
            <div className="rowflex" style={{ marginBottom: 10 }}>
              <span className="hmnum">{number(first)}</span>
              <b className="t-h2" style={{ fontSize: 21 }}>
                {t(`settings.setup.steps.${first.key}.title`)}
              </b>
              <span className="pill vio">{t(done === 0 ? 'settings.setup.firstStep' : 'settings.setup.nextStep')}</span>
            </div>
            <p className="ink2" style={{ margin: '0 0 16px', maxWidth: '64ch' }}>
              {t(`settings.setup.steps.${first.key}.body`)}
            </p>
            <button type="button" className="btn-viol" onClick={() => go(SETUP_STEP_LOOK[first.key].path)}>
              {t(`settings.setup.steps.${first.key}.button`)}
            </button>
          </div>

          <h2 className="t-h1" style={{ fontSize: 21, margin: '24px 0 2px' }}>
            {t('settings.setup.order')}
          </h2>
          <p className="ink3 t-sm" style={{ marginBottom: 12 }}>
            {t('settings.setup.orderSub')}
          </p>
          <div className="hmsteps">{items.filter((s) => s !== first).map(row)}</div>

          <div className="hmgrow">
            <span className="em" aria-hidden="true">
              🚀
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b style={{ fontSize: 14.5 }}>{t('settings.setup.runsTitle')}</b>
              <p className="t-sm ink3" style={{ marginTop: 2 }}>
                {t('settings.setup.runs')}
              </p>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('reservations')}>
              {t('settings.setup.lookAround')}
            </button>
          </div>
        </div>

        <div className="hmside">
          <div className="card">
            <div className="spread">
              <h3>{t('settings.setup.progress')}</h3>
              <span className="t-sm ink3">{t('settings.setup.pct', { pct })}</span>
            </div>
            <div
              className="hmbar"
              style={{ margin: '12px 0 8px' }}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              aria-label={t('settings.setup.progress')}
            >
              <i style={{ width: `${pct}%` }} />
            </div>
            <p className="t-sm ink3">{t('settings.setup.count', { done, total })}</p>
          </div>

          <div className="card">
            <h3 style={{ marginBottom: 6 }}>{t('settings.setup.quick')}</h3>
            <button type="button" className="hmqa" onClick={() => go(`reservations?date=${today}&r=new`)}>
              <Icon name="cal" /> {t('settings.setup.qaReservation')}
            </button>
            <button type="button" className="hmqa" onClick={() => go('settings/zones')}>
              <Icon name="seat" /> {t('settings.setup.qaZone')}
            </button>
            <button type="button" className="hmqa" onClick={() => go('settings/avail')}>
              <Icon name="clock" /> {t('settings.setup.qaBookability')}
            </button>
            <button type="button" className="hmqa" onClick={() => go('settings/widget')}>
              <Icon name="monitor" /> {t('settings.setup.qaWidget')}
            </button>
          </div>

          <div className="card">
            <h3 style={{ marginBottom: 8 }}>{t('settings.setup.whyTitle')}</h3>
            <p className="t-sm ink2" style={{ lineHeight: 1.55 }}>
              {t('settings.setup.why')}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
