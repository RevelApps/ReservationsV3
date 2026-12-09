import type { ArrivalWindow, CapacitySettings, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Stepper, Switch, WEEKDAYS } from './controls';
import { useSettingsKey } from './queries';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const byTime = (a: ArrivalWindow, b: ArrivalWindow) => a.weekday - b.weekday || a.from.localeCompare(b.from);
const CAP_DEFAULT = 120;

const bodyOf = (s: CapacitySettings): UpdateCapacitySettingsRequest => {
  const { locationId: _l, ...rest } = s;
  return rest;
};

/** A window by its weekday and its place on that day (sorted by time). */
interface Pick {
  weekday: number;
  index: number;
}

/**
 * Arrival management as in the prototype v48 (FEAT-024 P8; `SCR.arrival`,
 * `amIntro`, `amEditor`): the upper limit for the whole service on top, the
 * week grid of arrival windows per day with the day total (red when over the
 * limit) and "+ Window", and the window editor in the docked pane — times,
 * guests, the other windows of the day, copy to other days, delete with
 * Undo. Every change saves the whole record with the version (DR-161 b).
 */
export function ArrivalPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const query = useQuery({ queryKey: useSettingsKey('capacity-settings'), queryFn: () => api.capacitySettings(scope) });
  const auto = useAutosave(query.data ?? null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [lastCap, setLastCap] = useState(CAP_DEFAULT);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const s = auto.latest.current ?? query.data;
  const windows = [...s.arrivalWindows].sort(byTime);
  const ofDay = (weekday: number) => windows.filter((w) => w.weekday === weekday);
  const total = (weekday: number) => ofDay(weekday).reduce((n, w) => n + w.maxGuests, 0);
  const capOn = s.serviceCap !== null;
  const over = (weekday: number) => capOn && ofDay(weekday).length > 0 && total(weekday) > s.serviceCap!;
  const dayName = (d: number) => t(`settings.days.long.${d}`);
  const store = (change: (current: CapacitySettings) => Partial<UpdateCapacitySettingsRequest>) =>
    auto.save((current) =>
      api.updateCapacitySettings(scope, { ...bodyOf(current), ...change(current), version: current.version }),
    );
  /** Replaces the windows of the record, sorted, so a window keeps its place. */
  const storeWindows = (next: (current: ArrivalWindow[]) => ArrivalWindow[]) =>
    store((current) => ({ arrivalWindows: next([...current.arrivalWindows].sort(byTime)).sort(byTime) }));
  const selected = pick ? ofDay(pick.weekday)[pick.index] : undefined;
  const daysWithWindows = WEEKDAYS.filter((d) => ofDay(d).length > 0);
  const overDays = WEEKDAYS.filter(over);

  const add = async (weekday: number) => {
    const list = ofDay(weekday);
    const last = list.at(-1);
    const start = last ? toMin(last.to) + 1 : 17 * 60 + 30;
    if (start + 29 > 23 * 60 + 59) {
      toast.show(t('settings.arrival2.dayFull'));
      return;
    }
    const window: ArrivalWindow = {
      weekday,
      from: hhmm(start),
      to: hhmm(start + 29),
      maxGuests: last ? last.maxGuests : 88,
    };
    const saved = await storeWindows((current) => [...current, window]);
    if (saved) setPick({ weekday, index: list.length });
  };

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.arrival2.title')}</h1>
          <p className="sub">{t('settings.arrival2.sub', { count: windows.length, days: daysWithWindows.length })}</p>
        </div>
      </div>
      <DockedLayout id="set-arrival" empty={{ title: t('settings.arrival2.title'), body: t('settings.arrival2.pick') }}>
        <div className="modegrid">
          <div className="stack">
            {auto.problem.length && !selected ? (
              <div className="vwrap" role="alert">
                {auto.problem.map((message) => (
                  <div key={message} className="vmsg fout">
                    <Icon name="x" />
                    <span>{message}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="card pad14">
              <div className="spread">
                <div className="rowflex" style={{ minWidth: 0 }}>
                  <Switch
                    label={t('settings.arrival2.capActive')}
                    checked={capOn}
                    disabled={readOnly}
                    onChange={(on) => {
                      if (!on && s.serviceCap !== null) setLastCap(s.serviceCap);
                      void store(() => ({ serviceCap: on ? lastCap : null }));
                    }}
                  />
                  <span style={{ maxWidth: '52ch' }}>
                    <b className="t-sm">{t('settings.arrival2.cap')}</b>
                    <br />
                    <span className="t-sm ink3">{t('settings.arrival2.capHint')}</span>
                  </span>
                </div>
                {capOn ? (
                  <Stepper
                    label={t('settings.arrival2.cap')}
                    value={s.serviceCap!}
                    unit={t('settings.units.guests', { count: s.serviceCap! })}
                    min={1}
                    max={100000}
                    step={10}
                    disabled={readOnly}
                    onChange={(v) => void store(() => ({ serviceCap: v }))}
                  />
                ) : null}
              </div>
            </div>
            <div className="amwrap">
              <div className="amgrid">
                {WEEKDAYS.map((d) => {
                  const list = ofDay(d);
                  return (
                    <div className="amcol" key={d} role="group" aria-label={dayName(d)}>
                      <div className="amday">
                        {dayName(d)}
                        <small>
                          {list.length
                            ? t('settings.arrival2.dayTotal', { guests: total(d), count: list.length })
                            : t('settings.arrival2.noLimit')}
                        </small>
                      </div>
                      <div className="ambody">
                        {list.map((w, i) => (
                          <button
                            type="button"
                            key={`${w.from}${i}`}
                            className={`amslot${pick?.weekday === d && pick.index === i ? ' on' : ''}${over(d) ? ' vol' : ''}`}
                            aria-pressed={pick?.weekday === d && pick.index === i}
                            onClick={() => setPick({ weekday: d, index: i })}
                          >
                            <b>
                              {w.from} – {w.to}
                            </b>
                            <span>{t('settings.units.guests', { count: w.maxGuests })}</span>
                          </button>
                        ))}
                        {readOnly ? null : (
                          <button
                            type="button"
                            className="amadd"
                            aria-label={t('settings.arrival2.addTo', { day: dayName(d) })}
                            onClick={() => void add(d)}
                          >
                            <Icon name="plus" /> {t('settings.arrival2.window')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            {overDays.length ? (
              <div
                className="secguide"
                style={{
                  margin: 0,
                  background: 'var(--caution-soft)',
                  borderColor: 'color-mix(in srgb,var(--caution) 30%,var(--hairline))',
                }}
              >
                {t('settings.arrival2.overWarning', {
                  days: overDays.map((d) => dayName(d).toLowerCase()).join(` ${t('settings.arrival2.and')} `),
                  cap: s.serviceCap,
                })}
              </div>
            ) : null}
          </div>
          {selected ? null : (
            <div className="introwrap">
              <ArrivalIntro count={windows.length} cap={s.serviceCap} perSlot={s.arrivalMaxPerSlot} />
            </div>
          )}
        </div>
        {selected && pick ? (
          <SlideOver label={t('settings.arrival2.title')} onClose={() => setPick(null)}>
            <WindowEditor
              key={`${pick.weekday}-${pick.index}`}
              window={selected}
              index={pick.index}
              day={ofDay(pick.weekday)}
              cap={s.serviceCap}
              readOnly={readOnly}
              saving={auto.saving}
              problem={auto.problem}
              onPick={(index) => setPick({ weekday: pick.weekday, index })}
              onClose={() => setPick(null)}
              onChange={(next) =>
                void storeWindows((current) =>
                  current.map((w) => (w.weekday === selected.weekday && w.from === selected.from ? next : w)),
                )
              }
              onCopy={async (weekday) => {
                const copy = { ...selected, weekday };
                const clash = ofDay(weekday).some(
                  (o) => toMin(o.from) <= toMin(copy.to) && toMin(copy.from) <= toMin(o.to),
                );
                if (clash) {
                  toast.show(t('settings.arrival2.copyClash', { day: dayName(weekday).toLowerCase() }));
                  return;
                }
                const saved = await storeWindows((current) => [...current, copy]);
                if (saved)
                  toast.show(
                    t('settings.arrival2.copied', {
                      window: `${copy.from}–${copy.to}`,
                      day: dayName(weekday).toLowerCase(),
                    }),
                  );
              }}
              onRemove={async () => {
                const gone = selected;
                const saved = await storeWindows((current) =>
                  current.filter((w) => !(w.weekday === gone.weekday && w.from === gone.from)),
                );
                if (!saved) return;
                setPick(null);
                toast.show(t('settings.arrival2.removed'), {
                  label: t('settings.zones.remove.undo'),
                  run: () => void storeWindows((current) => [...current, gone]),
                });
              }}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function ArrivalIntro({ count, cap, perSlot }: { count: number; cap: number | null; perSlot: number | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const go = (path: string) => navigate(`/l/${location.id}/${path}`);
  const steps = ['1', '2', '3', '4'] as const;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.stay2.explain')}</span>
        <button type="button" className="btn-secondary" onClick={() => go('floor')}>
          {t('settings.arrival2.seeFloor')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.arrival2.introTitle')}</h2>
        <p className="meta">
          {cap === null
            ? t('settings.arrival2.introMeta', { count })
            : t('settings.arrival2.introMetaCap', { count, cap })}
        </p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.arrival2.i1')}</h3>
          <p className="sub">{t('settings.arrival2.i1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.arrival2.i1Body')}
          </p>
        </div>
        <div className="edsec">
          <h3>{t('settings.arrival2.i2')}</h3>
          <p className="sub">{t('settings.arrival2.i2Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.stay2.spread')}</b>
              <span>
                {perSlot ? t('settings.arrival2.spreadBody', { count: perSlot }) : t('settings.stay2.spreadNone')}
              </span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('settings/rules')}>
              {t('settings.arrival2.rules')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.arrival2.windows')}</b>
              <span>{t('settings.arrival2.windowsBody')}</span>
            </span>
            <span className="pill sig">{t('settings.arrival2.thisScreen')}</span>
          </div>
          <p className="t-sm ink3" style={{ marginTop: 10 }}>
            {t('settings.arrival2.wins')}
          </p>
        </div>
        <div className="edsec">
          <h3>{t('settings.arrival2.i3')}</h3>
          <p className="sub">{t('settings.arrival2.i3Sub')}</p>
          {steps.map((n, i) => (
            <div className="linkrow" key={n} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="hmnum q" style={{ width: 26, height: 26, fontSize: 12 }}>
                {n}
              </span>
              <span className="tx">
                <b>{t(`settings.arrival2.step${n}`)}</b>
                <span>{t(`settings.arrival2.step${n}Body`)}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.arrival2.i4')}</h3>
          <p className="sub">{t('settings.arrival2.i4Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.arrival2.onPage')}</b>
              <span>{t('settings.arrival2.onPageBody')}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('settings/widget')}>
              {t('settings.arrival2.view')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.arrival2.team')}</b>
              <span>{t('settings.arrival2.teamBody')}</span>
            </span>
            <span className="pill neu">{t('settings.arrival2.noBlock')}</span>
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.arrival2.pick')}</span>
      </div>
    </div>
  );
}

function WindowEditor({
  window: w,
  index,
  day,
  cap,
  readOnly,
  saving,
  problem,
  onPick,
  onClose,
  onChange,
  onCopy,
  onRemove,
}: {
  window: ArrivalWindow;
  index: number;
  day: ArrivalWindow[];
  cap: number | null;
  readOnly: boolean;
  saving: boolean;
  problem: string[];
  onPick: (index: number) => void;
  onClose: () => void;
  onChange: (next: ArrivalWindow) => void;
  onCopy: (weekday: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [from, setFrom] = useState(w.from);
  const [to, setTo] = useState(w.to);
  const dayName = t(`settings.days.long.${w.weekday}`);
  const total = day.reduce((n, x) => n + x.maxGuests, 0);
  const over = cap !== null && total > cap;
  const bad = TIME.test(from) && TIME.test(to) && toMin(to) <= toMin(from);
  const commit = (nextFrom: string, nextTo: string) => {
    if (nextFrom === w.from && nextTo === w.to) return;
    if (!TIME.test(nextFrom) || !TIME.test(nextTo)) {
      toast.show(t('settings.hours2.badTime'));
      setFrom(w.from);
      setTo(w.to);
      return;
    }
    if (toMin(nextTo) <= toMin(nextFrom)) return;
    onChange({ ...w, from: nextFrom, to: nextTo });
  };
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">
          {bad ? (
            <span className="err">{t('settings.arrival2.endAfterStart')}</span>
          ) : saving ? (
            t('settings.autosave.saving')
          ) : (
            t('settings.hours2.allSaved')
          )}
        </span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>
              {w.from} – {w.to}
            </h2>
            <p className="meta">{t('settings.arrival2.meta', { day: dayName, n: index + 1, count: day.length })}</p>
          </div>
          <span className={`pill ${over ? 'cau' : 'pos'}`}>{t('settings.units.guests', { count: w.maxGuests })}</span>
        </div>
      </div>
      <div className="pbody">
        {problem.length ? (
          <div className="vwrap" role="alert">
            {problem.map((message) => (
              <div key={message} className="vmsg fout">
                <Icon name="x" />
                <span>{message}</span>
              </div>
            ))}
          </div>
        ) : null}
        <div className="edsec">
          <h3>{t('settings.arrival2.e1')}</h3>
          <p className="sub">{t('settings.arrival2.e1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.arrival2.e1Body', { from: w.from, to: w.to, day: dayName.toLowerCase(), count: w.maxGuests })}
          </p>
        </div>
        <div className="edsec">
          <h3>
            {t('settings.arrival2.e2')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.arrival2.e2Sub')}</p>
          <div className="fgrid2">
            <div className="field">
              <label htmlFor="am-from">
                {t('settings.hours2.firstArrival')}
                <span className="req">*</span>
              </label>
              <input
                id="am-from"
                type="text"
                className={bad ? 'bad' : undefined}
                value={from}
                disabled={readOnly}
                onChange={(e) => setFrom(e.target.value)}
                onBlur={() => commit(from.trim(), to.trim())}
              />
            </div>
            <div className="field">
              <label htmlFor="am-to">
                {t('settings.hours2.lastArrival')}
                <span className="req">*</span>
              </label>
              <input
                id="am-to"
                type="text"
                className={bad ? 'bad' : undefined}
                value={to}
                disabled={readOnly}
                onChange={(e) => setTo(e.target.value)}
                onBlur={() => commit(from.trim(), to.trim())}
              />
            </div>
          </div>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.arrival2.maxGuests')}</b>
              <span>{t('settings.arrival2.maxGuestsBody')}</span>
            </span>
            <Stepper
              label={t('settings.arrival2.maxGuests')}
              value={w.maxGuests}
              unit={t('settings.units.guests', { count: w.maxGuests })}
              min={1}
              max={10000}
              step={4}
              disabled={readOnly}
              onChange={(v) => onChange({ ...w, maxGuests: v })}
            />
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.arrival2.e3')}</h3>
          <p className="sub">{t('settings.arrival2.e3Sub', { day: dayName.toLowerCase() })}</p>
          {day.map((x, i) => (
            <div className="linkrow" key={`${x.from}${i}`} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>
                  {x.from} – {x.to}
                  {i === index ? (
                    <>
                      {' '}
                      <span className="pill sig">{t('settings.arrival2.thisWindow')}</span>
                    </>
                  ) : null}
                </b>
                <span>{t('settings.units.guests', { count: x.maxGuests })}</span>
              </span>
              {i === index ? null : (
                <button type="button" className="btn-text" onClick={() => onPick(i)}>
                  {t('settings.zones.intro2.open')}
                </button>
              )}
            </div>
          ))}
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.arrival2.together', { day: dayName.toLowerCase() })}</b>
              <span>{cap === null ? t('settings.arrival2.noCap') : t('settings.arrival2.capIs', { count: cap })}</span>
            </span>
            <b className={`mono${over ? ' cau' : ''}`}>{total}</b>
          </div>
          {over ? (
            <div
              className="secguide"
              style={{
                margin: '12px 0 0',
                background: 'var(--caution-soft)',
                borderColor: 'color-mix(in srgb,var(--caution) 30%,var(--hairline))',
              }}
            >
              {t('settings.arrival2.overDay', { total, cap })}
            </div>
          ) : null}
        </div>
        {readOnly ? null : (
          <div className="edsec">
            <h3>{t('settings.arrival2.e4')}</h3>
            <p className="sub">{t('settings.arrival2.e4Sub')}</p>
            <div className="rowflex" style={{ flexWrap: 'wrap' }}>
              {WEEKDAYS.filter((d) => d !== w.weekday).map((d) => (
                <button
                  type="button"
                  className="chip"
                  key={d}
                  aria-label={t('settings.arrival2.copyTo', { day: t(`settings.days.long.${d}`) })}
                  onClick={() => onCopy(d)}
                >
                  {t(`settings.days.long.${d}`)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="pfoot">
        {readOnly ? (
          <span />
        ) : (
          <button type="button" className="btn-danger" onClick={onRemove}>
            <Icon name="trash" /> {t('settings.arrival2.remove')}
          </button>
        )}
        <span className="mtd">{dayName}</span>
      </div>
    </div>
  );
}
