import {
  type GoogleIntegration,
  type GoogleLocationData,
  type GoogleState,
  type GoogleStatus,
  type UpdateGoogleIntegrationRequest,
  localeTag,
  pickLocale,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { invalidFields, TextInput } from './controls';
import { useSettingsKey, useSettingsMutation } from './queries';

/** The status pill's colour (the prototype's G_STATUS). */
const TONE: Record<GoogleStatus, string> = {
  deactivated: 'neu',
  not_set_up: 'neu',
  sync_problem: 'neg',
  connected: 'pos',
  awaiting_google: 'cau',
  link_available: 'sig',
};

const LOCATION_FIELDS: { key: keyof GoogleLocationData; max: number }[] = [
  { key: 'matchName', max: 200 },
  { key: 'matchStreet', max: 200 },
  { key: 'matchPostcode', max: 20 },
  { key: 'matchLocality', max: 100 },
  { key: 'matchPhone', max: 32 },
  { key: 'mapsUrl', max: 500 },
  { key: 'placeId', max: 300 },
];

const STEPS = [1, 2, 3, 4, 5] as const;

/**
 * Settings → Integrations → Google Reservations (block B33; GGL-001;
 * FEAT-009 phase 1, P1–P4, P12; DR-96, DR-97). The status comes from the
 * server, derived from facts; this screen never claims a connection. The
 * link is pasted on Google by the owner — nothing is sent to Google. Partner
 * functions (Business Link, end-to-end) are shown as not yet available
 * (acceptance 13). Everything here needs settings.modify; the server checks it.
 */
export function GooglePanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useQuery({ queryKey: useSettingsKey('google'), queryFn: () => api.googleIntegration(scope) });
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const g = query.data;
  return (
    <div className="setstack gpage">
      <div className="screenhead">
        <div>
          {/* FEAT-024 P10: the prototype's crumb back to the Integrations overview. */}
          <p className="g-kruim">
            <Link className="btn-text" to="../intg">
              {t('settings.intg.title')}
            </Link>{' '}
            <span aria-hidden="true">›</span> {t('settings.google.title')}
          </p>
          <h1>{t('settings.google.title')}</h1>
          <p className="sub">{t('settings.google.sub')}</p>
        </div>
        {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : null}
      </div>
      <StatusCard g={g} />
      <LinkCard g={g} readOnly={readOnly} />
      <LevelsCard g={g} />
      <LocationCard key={g.version} g={g} readOnly={readOnly} />
      <ManageCard g={g} readOnly={readOnly} />
    </div>
  );
}

function useGoogleChange() {
  const scope = useScope();
  return useSettingsMutation((body: UpdateGoogleIntegrationRequest) => api.updateGoogleIntegration(scope, body));
}

function StatusCard({ g }: { g: GoogleIntegration }) {
  const { t, i18n } = useTranslation();
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const first = g.evidence.firstAt ? formatBusinessDate(g.evidence.firstAt.slice(0, 10), locale) : null;
  return (
    <section className="edcard setcard gstatus" aria-labelledby="g-status">
      <div className="edtitle">
        <h2 id="g-status">{t('settings.google.status.title')}</h2>
        <span className={`pill ${TONE[g.status]}`} data-testid="google-status">
          {t(`settings.google.status.${g.status}`)}
        </span>
      </div>
      <div className="pbody">
        <p>
          {g.status === 'deactivated'
            ? t(`settings.google.explain.deactivated_${g.state}`)
            : g.status === 'connected' && first
              ? t('settings.google.explain.connectedSince', { date: first })
              : t(`settings.google.explain.${g.status}`)}
        </p>
        {g.status === 'not_set_up' || g.status === 'sync_problem' ? (
          <ul className="gproblems">
            {g.check.problems.map((p) => (
              <li key={p}>{t(`settings.google.problem.${p}`)}</li>
            ))}
          </ul>
        ) : null}
        <p className="t-sm ink3">{t('settings.google.thisMonth', { count: g.evidence.thisMonth })}</p>
      </div>
    </section>
  );
}

function LinkCard({ g, readOnly }: { g: GoogleIntegration; readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const change = useGoogleChange();
  const check = useSettingsMutation(() => api.checkGoogleLink(scope), { saved: t('settings.google.link.checked') });
  const locale = pickLocale([i18n.language]) ?? 'nl';
  const plain = g.link.replace(/\?ref=google$/, '');
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.show(t('settings.google.link.copied'));
    } catch {
      toast.show(t('settings.google.link.copyFailed'));
    }
  };
  const urlBox = (value: string, label: string) => (
    <div className="gurl">
      <input className="mono" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" className="btn-secondary" onClick={() => void copy(value)}>
        {t('settings.google.link.copy')}
      </button>
      <a className="btn-text" href={value} target="_blank" rel="noopener noreferrer">
        {t('settings.google.link.open')}
      </a>
    </div>
  );
  return (
    <section className="edcard setcard" aria-labelledby="g-link">
      <div className="edtitle">
        <h2 id="g-link">{t('settings.google.link.title')}</h2>
        <p className="meta">{t('settings.google.link.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.google.link.page')}</h3>
          {urlBox(plain, t('settings.google.link.page'))}
          <h3>{t('settings.google.link.forGoogle')}</h3>
          {urlBox(g.link, t('settings.google.link.forGoogle'))}
          <p className="t-sm ink3">{t('settings.google.link.refNote')}</p>
          <div className="rowflex wrap gcheck">
            <span className={g.check.ok ? 'gok' : 'gfail'} data-testid="google-check">
              <Icon name={g.check.ok ? 'check' : 'x'} />{' '}
              {g.check.ok ? t('settings.google.link.ok') : t('settings.google.link.notOk')}
            </span>
            <span className="t-sm ink3">
              {g.check.checkedAt
                ? t('settings.google.link.checkedAt', {
                    when: new Date(g.check.checkedAt).toLocaleString(localeTag(locale), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }),
                  })
                : t('settings.google.link.neverChecked')}
            </span>
            {readOnly ? null : (
              <button
                type="button"
                className="btn-text"
                disabled={check.isPending}
                onClick={() => check.mutate(undefined)}
              >
                {t('settings.google.link.check')}
              </button>
            )}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.google.steps.title')}</h3>
          <ol className="gsteps">
            {STEPS.map((n) => (
              <li key={n}>{t(`settings.google.steps.s${n}`)}</li>
            ))}
          </ol>
          <div className="rowflex wrap">
            {g.linkAddedAt ? (
              <>
                <span className="t-sm">
                  <Icon name="check" />{' '}
                  {t('settings.google.added.since', { date: formatBusinessDate(g.linkAddedAt.slice(0, 10), locale) })}
                </span>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="btn-text"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ version: g.version, linkAdded: false })}
                  >
                    {t('settings.google.added.undo')}
                  </button>
                )}
              </>
            ) : readOnly ? null : (
              <button
                type="button"
                className="btn-secondary"
                disabled={change.isPending}
                onClick={() => change.mutate({ version: g.version, linkAdded: true })}
              >
                {t('settings.google.added.button')}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/** The three connection forms, honestly (P12; acceptance 13): only the link exists in phase 1. */
function LevelsCard({ g }: { g: GoogleIntegration }) {
  const { t } = useTranslation();
  const inUse = g.evidence.firstAt !== null;
  const row = (n: number, key: string, chip: string, tone: string) => (
    <li className="glevel">
      <span className="gnr">{n}</span>
      <span className="tx">
        <b>{t(`settings.google.levels.${key}.title`)}</b>
        <span className="t-sm ink3">{t(`settings.google.levels.${key}.text`)}</span>
      </span>
      <span className={`pill ${tone}`}>{chip}</span>
    </li>
  );
  return (
    <section className="edcard setcard" aria-labelledby="g-levels">
      <div className="edtitle">
        <h2 id="g-levels">{t('settings.google.levels.title')}</h2>
        <p className="meta">{t('settings.google.levels.meta')}</p>
      </div>
      <div className="pbody">
        <ul className="glevels">
          {row(
            1,
            'link',
            inUse ? t('settings.google.levels.inUse') : t('settings.google.levels.available'),
            inUse ? 'pos' : 'sig',
          )}
          {row(2, 'businessLink', t('settings.google.levels.notYet'), 'neu')}
          {row(3, 'e2e', t('settings.google.levels.notYet'), 'neu')}
        </ul>
      </div>
    </section>
  );
}

function LocationCard({ g, readOnly }: { g: GoogleIntegration; readOnly: boolean }) {
  const { t } = useTranslation();
  const change = useGoogleChange();
  const [draft, setDraft] = useState<Record<keyof GoogleLocationData, string>>(
    () =>
      Object.fromEntries(LOCATION_FIELDS.map(({ key }) => [key, g.location[key] ?? ''])) as Record<
        keyof GoogleLocationData,
        string
      >,
  );
  const invalid = invalidFields(change.error);
  const dirty = LOCATION_FIELDS.some(({ key }) => draft[key] !== (g.location[key] ?? ''));
  const save = () => {
    const location = Object.fromEntries(
      LOCATION_FIELDS.filter(({ key }) => draft[key] !== (g.location[key] ?? '')).map(({ key }) => [
        key,
        draft[key].trim() === '' ? null : draft[key].trim(),
      ]),
    ) as Partial<GoogleLocationData>;
    change.mutate({ version: g.version, location });
  };
  return (
    <section className="edcard setcard" aria-labelledby="g-location">
      <div className="edtitle">
        <h2 id="g-location">{t('settings.google.location.title')}</h2>
        <p className="meta">{t('settings.google.location.meta')}</p>
      </div>
      <div className="pbody">
        <div className="setgrid">
          {LOCATION_FIELDS.map(({ key, max }) => (
            <TextInput
              key={key}
              label={t(`settings.google.location.${key}`)}
              value={draft[key]}
              maxLength={max}
              disabled={readOnly}
              invalid={invalid.has(`location.${key}`)}
              onChange={(next) => setDraft((d) => ({ ...d, [key]: next }))}
            />
          ))}
        </div>
        {invalid.size ? (
          <p className="t-sm gfail" role="alert">
            {t('settings.google.location.invalid')}
          </p>
        ) : null}
        <p className="t-sm ink3">
          {t('settings.google.location.locationId')} <span className="mono">{g.locationId}</span>
        </p>
        {readOnly ? null : (
          <div className="rowflex">
            <button type="button" className="btn-primary" disabled={!dirty || change.isPending} onClick={save}>
              {t('settings.google.location.save')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Pause, switch off, re-enable (P4): only Google stops; the plain link keeps working. */
function ManageCard({ g, readOnly }: { g: GoogleIntegration; readOnly: boolean }) {
  const { t } = useTranslation();
  const change = useGoogleChange();
  const to = (state: GoogleState) => change.mutate({ version: g.version, state });
  return (
    <section className="edcard setcard" aria-labelledby="g-manage">
      <div className="edtitle">
        <h2 id="g-manage">{t('settings.google.manage.title')}</h2>
        <p className="meta">{t(`settings.google.manage.state.${g.state}`)}</p>
      </div>
      <div className="pbody">
        <p className="t-sm ink2">{t('settings.google.manage.explain')}</p>
        {readOnly ? null : (
          <div className="rowflex wrap">
            {g.state === 'active' ? (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={change.isPending}
                  onClick={() => to('paused')}
                >
                  {t('settings.google.manage.pause')}
                </button>
                <button type="button" className="btn-secondary" disabled={change.isPending} onClick={() => to('off')}>
                  {t('settings.google.manage.off')}
                </button>
              </>
            ) : (
              <button type="button" className="btn-primary" disabled={change.isPending} onClick={() => to('active')}>
                {t('settings.google.manage.on')}
              </button>
            )}
          </div>
        )}
        <p className="t-sm ink3">{t('settings.google.manage.partnerNote')}</p>
      </div>
    </section>
  );
}
