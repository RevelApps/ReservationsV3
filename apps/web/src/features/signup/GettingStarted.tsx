import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { useSettingsKey } from '../settings/queries';

const WIDGET_KEY = (locationId: string) => `guestit.checklist.widget.${locationId}`;
const DISMISS_KEY = (locationId: string) => `guestit.checklist.hidden.${locationId}`;

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeFlag(key: string) {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    // A private window without storage: the checklist simply shows again next visit.
  }
}

/**
 * The getting-started checklist (block B28a; FEAT-002 ONB-006; register
 * DR-81): tables and zones, opening hours, the booking widget. A restaurant
 * in its trial sees it on the location home until everything is done or it
 * hides the list. Tables and opening hours are read from the location; the
 * widget has no "done" state on the server, so the restaurant ticks it off
 * itself (remembered in this browser only).
 */
export function GettingStarted() {
  const { t } = useTranslation();
  const { me, location } = useCurrent();
  const scope = useScope();
  const can = useCan();
  const inTrial = me.trials?.some((item) => item.organisationId === location.organisationId) ?? false;
  const enabled = inTrial && can('settings.modify');
  const tables = useQuery({ queryKey: useSettingsKey('tables'), queryFn: () => api.tables(scope), enabled });
  const services = useQuery({ queryKey: useSettingsKey('services'), queryFn: () => api.services(scope), enabled });
  const [widget, setWidget] = useState(() => readFlag(WIDGET_KEY(location.id)));
  const [hidden, setHidden] = useState(() => readFlag(DISMISS_KEY(location.id)));
  if (!enabled || hidden || !tables.data || !services.data) return null;

  const base = `/l/${location.id}/settings`;
  const steps = [
    { key: 'tables', done: tables.data.items.length > 0, to: `${base}/zones` },
    { key: 'hours', done: services.data.items.length > 0, to: `${base}/hours` },
    { key: 'widget', done: widget, to: `${base}/widget` },
  ];
  if (steps.every((step) => step.done)) return null;
  const doneCount = steps.filter((step) => step.done).length;

  return (
    <section className="edcard setcard checklist" aria-labelledby="checklist-title">
      <div className="edtitle">
        <h2 id="checklist-title">{t('checklist.title')}</h2>
        <p className="meta">{t('checklist.progress', { done: doneCount, total: steps.length })}</p>
      </div>
      <div className="pbody">
        <ol className="checklist-steps">
          {steps.map((step) => (
            <li key={step.key} className={step.done ? 'done' : undefined}>
              <Icon name={step.done ? 'check' : 'right'} />
              <span className="checklist-text">
                <Link to={step.to}>{t(`checklist.${step.key}.title`)}</Link>
                <span className="t-sm ink3">{t(`checklist.${step.key}.body`)}</span>
              </span>
              {step.key === 'widget' && !step.done ? (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => {
                    writeFlag(WIDGET_KEY(location.id));
                    setWidget(true);
                  }}
                >
                  {t('checklist.widget.markDone')}
                </button>
              ) : step.done ? (
                <span className="sr-only">{t('checklist.done')}</span>
              ) : null}
            </li>
          ))}
        </ol>
      </div>
      <div className="pfoot">
        <button
          type="button"
          className="btn-link"
          onClick={() => {
            writeFlag(DISMISS_KEY(location.id));
            setHidden(true);
          }}
        >
          {t('checklist.hide')}
        </button>
      </div>
    </section>
  );
}
