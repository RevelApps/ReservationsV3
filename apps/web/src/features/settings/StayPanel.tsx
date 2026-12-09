import type {
  Locale,
  ServiceSettings,
  StayCustomRule,
  StayPartyRule,
  UpdateServiceSettingsRequest,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Fragment, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { businessDate, localeTag } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Stepper, WEEKDAYS } from './controls';
import { useSettingsKey } from './queries';

/** The prototype's duration choices (`DUROPT`); a stored value outside them stays selectable. */
const DUROPT = [45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 210, 240];
const ROWS = 14;
const AUTO_CHECKOUT = [0, 15, 30, 60];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** "2 u", "1,5 u", "1:15 u" (the prototype's `durLbl`), in the chosen language. */
export function durationLabel(t: TFunction, locale: Locale, minutes: number) {
  const value =
    minutes % 30 === 0
      ? new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: 1 }).format(minutes / 60)
      : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  return t('settings.stay2.duration', { value });
}

const bodyOf = (s: ServiceSettings): UpdateServiceSettingsRequest => {
  const { locationId: _l, ...rest } = s;
  return rest;
};

/** The stay a booking gets (the maximum of its rule), as the engine's `stayRule` decides. */
function stayFor(s: ServiceSettings, partySize: number, weekday: number, minute: number) {
  let best: { rule: StayCustomRule; width: number } | null = null;
  for (const rule of s.customRules) {
    if (rule.partySize !== partySize) continue;
    if (rule.weekdays.length > 0 && !rule.weekdays.includes(weekday)) continue;
    let width = 1440;
    if (rule.from && rule.to) {
      const a = toMin(rule.from);
      let b = toMin(rule.to);
      if (b <= a) b += 1440;
      const m = minute < a ? minute + 1440 : minute;
      if (m < a || m >= b) continue;
      width = b - a;
    }
    if (!best || width < best.width) best = { rule, width };
  }
  if (best) return best.rule.maxMinutes;
  return s.partySizeRules.find((r) => r.partySize === partySize)?.maxMinutes ?? s.defaultStayMinutes;
}

/**
 * Length of stay as in the prototype v48 (FEAT-024 P8; `SCR.stay`,
 * `stayInfo`): a row per party size from 1 to 14 with its min–max stay, the
 * custom rules for a party size on chosen days and times under it, a bulk
 * change for several sizes, and the explanation with the turnover time.
 * Every ✓ saves the whole record with the version last read (DR-161 b).
 */
export function StayPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const scope = useScope();
  const { location } = useCurrent();
  const toast = useToast();
  const query = useQuery({ queryKey: useSettingsKey('service-settings'), queryFn: () => api.serviceSettings(scope) });
  const auto = useAutosave(query.data ?? null);
  const [rowEdit, setRowEdit] = useState<StayPartyRule | null>(null);
  const [custEdit, setCustEdit] = useState<{ index: number | null; rule: StayCustomRule } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState({ from: 2, to: 4, min: 90, max: 120 });
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const s = auto.latest.current ?? query.data;
  const dur = (m: number) => durationLabel(t, locale, m);
  const range = (a: number, b: number) =>
    a === b ? (
      <span className="mono">{dur(a)}</span>
    ) : (
      <>
        <span className="mono">{dur(a)}</span> <span className="ink3">–</span> <span className="mono">{dur(b)}</span>
      </>
    );
  /** Saves a change built on the newest copy. */
  const store = (change: (current: ServiceSettings) => Partial<UpdateServiceSettingsRequest>) =>
    auto.save((current) =>
      api.updateServiceSettings(scope, { ...bodyOf(current), ...change(current), version: current.version }),
    );
  const rowOf = (pax: number): StayPartyRule =>
    s.partySizeRules.find((r) => r.partySize === pax) ?? {
      partySize: pax,
      minMinutes: s.defaultStayMinutes,
      maxMinutes: s.defaultStayMinutes,
    };
  const withRow = (rules: StayPartyRule[], row: StayPartyRule) =>
    [...rules.filter((r) => r.partySize !== row.partySize), row].sort((a, b) => a.partySize - b.partySize);
  const rows = Array.from(
    { length: Math.max(ROWS, ...s.partySizeRules.map((r) => r.partySize), ...s.customRules.map((r) => r.partySize)) },
    (_, i) => i + 1,
  );

  const durSelect = (value: number, label: string, onChange: (v: number) => void) => (
    <select
      className="selin"
      style={{ maxWidth: 92, padding: '0 4px' }}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {(DUROPT.includes(value) ? DUROPT : [...DUROPT, value].sort((a, b) => a - b)).map((m) => (
        <option key={m} value={m}>
          {dur(m)}
        </option>
      ))}
    </select>
  );

  const saveRow = async () => {
    if (!rowEdit) return;
    const row = { ...rowEdit, maxMinutes: Math.max(rowEdit.minMinutes, rowEdit.maxMinutes) };
    const saved = await store((current) => ({ partySizeRules: withRow(current.partySizeRules, row) }));
    if (!saved) return;
    setRowEdit(null);
    toast.show(t('settings.stay2.rowSaved', { count: row.partySize }));
  };

  const addCustom = (pax: number) => {
    if (s.customRules.some((c) => c.partySize === pax)) {
      toast.show(t('settings.stay2.oneCustom', { count: pax }));
      return;
    }
    const row = rowOf(pax);
    setRowEdit(null);
    setCustEdit({
      index: null,
      rule: {
        partySize: pax,
        minMinutes: row.minMinutes,
        maxMinutes: row.maxMinutes,
        from: '12:00',
        to: '15:00',
        weekdays: [1, 2, 3, 4, 5],
      },
    });
  };

  const saveCustom = async () => {
    if (!custEdit) return;
    const c = { ...custEdit.rule, maxMinutes: Math.max(custEdit.rule.minMinutes, custEdit.rule.maxMinutes) };
    if (!c.from || !c.to || !TIME.test(c.from) || !TIME.test(c.to)) {
      toast.show(t('settings.hours2.badTime'));
      return;
    }
    const overlaps = s.customRules.some(
      (o, i) =>
        i !== custEdit.index &&
        o.partySize === c.partySize &&
        !(o.from && o.to && (o.to <= c.from! || o.from >= c.to!)),
    );
    if (overlaps) {
      toast.show(t('settings.stay2.overlap'));
      return;
    }
    if (!c.weekdays.length) {
      toast.show(t('settings.stay2.oneDay'));
      return;
    }
    const index = custEdit.index;
    const saved = await store((current) => ({
      customRules:
        index === null ? [...current.customRules, c] : current.customRules.map((o, i) => (i === index ? c : o)),
    }));
    if (!saved) return;
    setCustEdit(null);
    toast.show(t('settings.stay2.customSaved'));
  };

  const dropCustom = async (index: number) => {
    const rule = s.customRules[index]!;
    const saved = await store((current) => ({ customRules: current.customRules.filter((_, i) => i !== index) }));
    if (!saved) return;
    setCustEdit(null);
    toast.show(t('settings.stay2.customRemoved'), {
      label: t('settings.zones.remove.undo'),
      run: () => void store((current) => ({ customRules: [...current.customRules, rule] })),
    });
  };

  const applyBulk = async () => {
    const a = Math.min(bulk.from, bulk.to);
    const b = Math.max(bulk.from, bulk.to);
    const before = s.partySizeRules;
    const saved = await store((current) => {
      let next = current.partySizeRules;
      for (let pax = a; pax <= b; pax++) {
        next = withRow(next, { partySize: pax, minMinutes: bulk.min, maxMinutes: Math.max(bulk.min, bulk.max) });
      }
      return { partySizeRules: next };
    });
    if (!saved) return;
    toast.show(t('settings.stay2.bulkDone', { from: a, to: b }), {
      label: t('settings.zones.remove.undo'),
      run: () => void store(() => ({ partySizeRules: before })),
    });
  };

  const iconButton = (
    label: string,
    icon: Parameters<typeof Icon>[0]['name'],
    onClick: () => void,
    primary = false,
  ) => (
    <button
      type="button"
      className={`icbtn${icon === 'trash' ? ' warn' : ''}`}
      style={primary ? { background: 'var(--signal)', borderColor: 'var(--signal)', color: '#fff' } : undefined}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );

  const customRow = (c: StayCustomRule, index: number | null) => {
    const editing = custEdit !== null && custEdit.index === index && (index !== null || custEdit.rule === c);
    const rule = editing ? custEdit!.rule : c;
    const set = (patch: Partial<StayCustomRule>) =>
      setCustEdit((e) => (e ? { ...e, rule: { ...e.rule, ...patch } } : e));
    return (
      <tr className="stayrow cust" key={`c${index ?? 'new'}`}>
        <td style={{ fontWeight: 600 }}>
          {rule.partySize} <span className="ink3 t-sm">{t('settings.stay2.custom')}</span>
        </td>
        <td>
          {editing ? (
            <>
              {durSelect(rule.minMinutes, t('settings.stay2.minFor', { count: rule.partySize }), (v) =>
                set({ minMinutes: v, maxMinutes: Math.max(v, rule.maxMinutes) }),
              )}{' '}
              <span className="ink3">–</span>{' '}
              {durSelect(rule.maxMinutes, t('settings.stay2.maxFor', { count: rule.partySize }), (v) =>
                set({ maxMinutes: v }),
              )}
            </>
          ) : (
            range(rule.minMinutes, rule.maxMinutes)
          )}
        </td>
        <td>
          {editing ? (
            <>
              <input
                className="numin"
                style={{ width: 54, padding: '0 4px' }}
                aria-label={t('settings.stay2.windowFrom')}
                value={rule.from ?? ''}
                onChange={(e) => set({ from: e.target.value })}
              />{' '}
              <span className="ink3">–</span>{' '}
              <input
                className="numin"
                style={{ width: 54, padding: '0 4px' }}
                aria-label={t('settings.stay2.windowTo')}
                value={rule.to ?? ''}
                onChange={(e) => set({ to: e.target.value })}
              />
            </>
          ) : rule.from && rule.to ? (
            <span className="mono">
              {rule.from} – {rule.to}
            </span>
          ) : (
            <span className="ink3">{t('settings.stay2.allDay')}</span>
          )}
        </td>
        {WEEKDAYS.map((d) => {
          // Stored, no days means every day (the contract); while editing, the ticks are literal.
          const on = editing ? rule.weekdays.includes(d) : rule.weekdays.length === 0 || rule.weekdays.includes(d);
          return (
            <td className="dcol" key={d}>
              <button
                type="button"
                className={`daybox${on ? ' on' : ''}`}
                disabled={!editing}
                style={editing ? undefined : { opacity: 0.75 }}
                title={t(`settings.days.long.${d}`)}
                aria-label={t(`settings.days.long.${d}`)}
                aria-pressed={on}
                onClick={() =>
                  set({
                    weekdays: on ? rule.weekdays.filter((x) => x !== d) : [...rule.weekdays, d].sort(),
                  })
                }
              />
            </td>
          );
        })}
        <td style={{ textAlign: 'right' }}>
          {readOnly ? null : (
            <span className="acts">
              {editing ? (
                <>
                  {iconButton(t('common.cancel'), 'x', () => setCustEdit(null))}
                  {iconButton(t('settings.stay2.saveCustom'), 'check', () => void saveCustom(), true)}
                </>
              ) : index !== null ? (
                <>
                  {iconButton(t('settings.stay2.editCustom', { count: c.partySize }), 'pencil', () => {
                    setRowEdit(null);
                    setCustEdit({ index, rule: { ...c, weekdays: c.weekdays.length ? c.weekdays : [...WEEKDAYS] } });
                  })}
                  {iconButton(
                    t('settings.stay2.removeCustom', { count: c.partySize }),
                    'trash',
                    () => void dropCustom(index),
                  )}
                </>
              ) : null}
            </span>
          )}
        </td>
      </tr>
    );
  };

  const today = businessDate(new Date(), location.timezone);
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const weekday = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
  const example = [2, 4, 8, 12].map((p) => `${p}p → ${dur(stayFor(s, p, weekday, 19 * 60))}`).join(' · ');

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.stay2.title')}</h1>
          <p className="sub">
            {t('settings.stay2.sub', { duration: dur(s.defaultStayMinutes), count: s.customRules.length })}
          </p>
        </div>
        {readOnly ? null : (
          <button
            type="button"
            className="btn-primary"
            onClick={() => void auto.save(async (current) => current).then(() => toast.show(t('settings.stay2.saved')))}
          >
            <Icon name="check" /> {t('settings.save')}
          </button>
        )}
      </div>
      {auto.problem.length ? (
        <div className="vwrap" role="alert" style={{ marginBottom: 12 }}>
          {auto.problem.map((message) => (
            <div key={message} className="vmsg fout">
              <Icon name="x" />
              <span>{message}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="modegrid narrow">
        <div>
          {readOnly ? null : (
            <button
              type="button"
              className="btn-text"
              style={{ padding: '0 0 10px' }}
              aria-expanded={bulkOpen}
              onClick={() => setBulkOpen((o) => !o)}
            >
              {bulkOpen ? '▾' : '▸'} {t('settings.stay2.bulk')}
            </button>
          )}
          {bulkOpen && !readOnly ? (
            <div className="bulkbar">
              {(['from', 'to'] as const).map((k) => (
                <label className="bf" key={k}>
                  <span>{t(k === 'from' ? 'settings.stay2.bulkFrom' : 'settings.stay2.bulkTo')}</span>
                  <input
                    className="numin"
                    type="number"
                    min={1}
                    max={100}
                    value={bulk[k]}
                    onChange={(e) =>
                      setBulk((b) => ({ ...b, [k]: Math.min(100, Math.max(1, Number(e.target.value) || 1)) }))
                    }
                  />
                </label>
              ))}
              <div className="bf">
                <span>{t('settings.stay2.bulkMin')}</span>
                {durSelect(bulk.min, t('settings.stay2.bulkMin'), (v) => setBulk((b) => ({ ...b, min: v })))}
              </div>
              <div className="bf">
                <span>{t('settings.stay2.bulkMax')}</span>
                {durSelect(bulk.max, t('settings.stay2.bulkMax'), (v) => setBulk((b) => ({ ...b, max: v })))}
              </div>
              <button type="button" className="btn-primary" onClick={() => void applyBulk()}>
                {t('settings.stay2.bulkApply')}
              </button>
              <p className="t-sm ink3" style={{ flex: '1 1 100%', margin: 0 }}>
                {t('settings.stay2.bulkNote')}
              </p>
            </div>
          ) : null}
          <div className="card flush listscroll">
            <table className="tbl stay-tbl">
              <caption className="sr-only">{t('settings.stay2.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('settings.stay2.colGuests')}</th>
                  <th scope="col">{t('settings.stay2.colStay')}</th>
                  <th scope="col">{t('settings.stay2.colWindow')}</th>
                  {WEEKDAYS.map((d) => (
                    <th scope="col" className="dcol" key={d}>
                      {t(`settings.days.short.${d}`)}
                    </th>
                  ))}
                  <th scope="col" style={{ textAlign: 'right' }}>
                    {t('settings.stay2.colAction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((pax) => {
                  const row = rowOf(pax);
                  const editing = rowEdit?.partySize === pax;
                  return (
                    <Fragment key={pax}>
                      <tr className="stayrow">
                        <td style={{ fontWeight: 600 }}>{pax}</td>
                        <td>
                          {editing ? (
                            <>
                              {durSelect(rowEdit.minMinutes, t('settings.stay2.minFor', { count: pax }), (v) =>
                                setRowEdit({ ...rowEdit, minMinutes: v, maxMinutes: Math.max(v, rowEdit.maxMinutes) }),
                              )}{' '}
                              <span className="ink3">–</span>{' '}
                              {durSelect(rowEdit.maxMinutes, t('settings.stay2.maxFor', { count: pax }), (v) =>
                                setRowEdit({ ...rowEdit, maxMinutes: Math.max(v, rowEdit.minMinutes) }),
                              )}
                            </>
                          ) : (
                            range(row.minMinutes, row.maxMinutes)
                          )}
                        </td>
                        <td className="ink3">–</td>
                        {WEEKDAYS.map((d) => (
                          <td className="dcol" key={d}>
                            <span className="daybox fixed" aria-hidden="true">
                              ✓
                            </span>
                          </td>
                        ))}
                        <td style={{ textAlign: 'right' }}>
                          {readOnly ? null : (
                            <span className="acts">
                              {editing ? (
                                <>
                                  {iconButton(t('common.cancel'), 'x', () => setRowEdit(null))}
                                  {iconButton(
                                    t('settings.stay2.saveRow', { count: pax }),
                                    'check',
                                    () => void saveRow(),
                                    true,
                                  )}
                                </>
                              ) : (
                                <>
                                  {iconButton(t('settings.stay2.editRow', { count: pax }), 'pencil', () => {
                                    setCustEdit(null);
                                    setRowEdit(row);
                                  })}
                                  {iconButton(t('settings.stay2.addCustom', { count: pax }), 'plus', () =>
                                    addCustom(pax),
                                  )}
                                </>
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                      {s.customRules.map((c, i) => (c.partySize === pax ? customRow(c, i) : null))}
                      {custEdit && custEdit.index === null && custEdit.rule.partySize === pax
                        ? customRow(custEdit.rule, null)
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="t-sm ink3" style={{ marginTop: 10 }}>
            {t('settings.stay2.larger', { count: ROWS, duration: dur(s.defaultStayMinutes) })}
          </p>
        </div>
        <div className="edwrap">
          <StayInfo
            settings={s}
            example={example}
            readOnly={readOnly}
            dur={dur}
            durSelect={durSelect}
            onChange={(patch) => void store(() => patch)}
          />
        </div>
      </div>
    </>
  );
}

function StayInfo({
  settings: s,
  example,
  readOnly,
  dur,
  durSelect,
  onChange,
}: {
  settings: ServiceSettings;
  example: string;
  readOnly: boolean;
  dur: (m: number) => string;
  durSelect: (value: number, label: string, onChange: (v: number) => void) => ReactNode;
  onChange: (patch: Partial<UpdateServiceSettingsRequest>) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const scope = useScope();
  const capacity = useQuery({
    queryKey: useSettingsKey('capacity-settings'),
    queryFn: () => api.capacitySettings(scope),
  });
  const steps = ['1', '2', '3', '4'] as const;
  const perSlot = capacity.data?.arrivalMaxPerSlot;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.stay2.explain')}</span>
        <button type="button" className="btn-secondary" onClick={() => navigate(`/l/${location.id}/floor`)}>
          {t('settings.stay2.effect')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.stay2.howTitle')}</h2>
        <p className="meta">{example}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.stay2.i1')}</h3>
          <p className="sub">{t('settings.stay2.i1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.stay2.i1Body')}
          </p>
        </div>
        <div className="edsec">
          <h3>{t('settings.stay2.i2')}</h3>
          <p className="sub">{t('settings.stay2.i2Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.stay2.i2Body')}
          </p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.stay2.rule')}</b>
              <span>{t('settings.stay2.ruleBody')}</span>
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.stay2.default')}</b>
              <span>{t('settings.stay2.defaultBody')}</span>
            </span>
            {readOnly ? (
              <b className="mono">{dur(s.defaultStayMinutes)}</b>
            ) : (
              durSelect(s.defaultStayMinutes, t('settings.stay2.default'), (v) => onChange({ defaultStayMinutes: v }))
            )}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.stay2.i3')}</h3>
          <p className="sub">{t('settings.stay2.i3Sub')}</p>
          {steps.map((n, i) => (
            <div className="linkrow" key={n} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="hmnum q" style={{ width: 26, height: 26, fontSize: 12 }}>
                {n}
              </span>
              <span className="tx">
                <b>{t(`settings.stay2.step${n}`)}</b>
                <span>{t(`settings.stay2.step${n}Body`)}</span>
              </span>
            </div>
          ))}
          <div className="secguide" style={{ margin: '12px 0 0' }}>
            {t('settings.stay2.overlapGuide')}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.stay2.i4')}</h3>
          <p className="sub">{t('settings.stay2.i4Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.stay2.turn')}</b>
              <span>{t('settings.stay2.turnBody')}</span>
            </span>
            <Stepper
              label={t('settings.stay2.turn')}
              value={s.turnMinutes}
              unit={`${s.turnMinutes} ${t('settings.units.min')}`}
              min={0}
              max={240}
              step={5}
              disabled={readOnly}
              onChange={(v) => onChange({ turnMinutes: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.stay2.spread')}</b>
              <span>
                {perSlot ? t('settings.stay2.spreadBody', { count: perSlot }) : t('settings.stay2.spreadNone')}
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => navigate(`/l/${location.id}/settings/rules`)}
            >
              {t('settings.stay2.setUp')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.stay.autoCheckout')}</b>
              <span>{t('settings.stay.autoCheckoutHint')}</span>
            </span>
            <span className="seg" role="group" aria-label={t('settings.stay.autoCheckout')}>
              {(AUTO_CHECKOUT.includes(s.autoCheckoutMinutes)
                ? AUTO_CHECKOUT
                : [...AUTO_CHECKOUT, s.autoCheckoutMinutes].sort((a, b) => a - b)
              ).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={s.autoCheckoutMinutes === m}
                  className={s.autoCheckoutMinutes === m ? 'on' : undefined}
                  disabled={readOnly}
                  onClick={() => onChange({ autoCheckoutMinutes: m })}
                >
                  {m === 0 ? t('settings.stay.autoCheckoutOff') : `${m} ${t('settings.units.min')}`}
                </button>
              ))}
            </span>
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.stay2.footer')}</span>
      </div>
    </div>
  );
}
