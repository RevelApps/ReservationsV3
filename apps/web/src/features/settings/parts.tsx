import type { LocationSettings, UpdateLocationSettingsRequest } from '@guestit/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { type Inherited, Stepper } from './controls';
import { useLocationSettings } from './queries';
import { draftOf } from './useLocationDraft';

/**
 * The prototype's master–detail settings screens (FEAT-024 P8; `SCR.general`,
 * `SCR.rules`): a list of parts with what is set now, and the chosen part's
 * editor beside it. The part is in the address (`?part=`), so another screen
 * can link straight to it, as the prototype's `S.genSel='book';go('general')`.
 */
export interface Part<K extends string> {
  key: K;
  name: string;
  sub: string;
  summary: string;
}

export function usePart<K extends string>(keys: readonly K[]): [K, (key: K) => void] {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('part') as K | null;
  const part = wanted && keys.includes(wanted) ? wanted : keys[0]!;
  return [
    part,
    (key) =>
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          next.set('part', key);
          return next;
        },
        { replace: true },
      ),
  ];
}

export function PartsScreen<K extends string>({
  title,
  sub,
  guide,
  parts,
  selected,
  onSelect,
  children,
}: {
  title: string;
  sub: string;
  guide?: string;
  parts: Part<K>[];
  selected: K;
  onSelect: (key: K) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{title}</h1>
          <p className="sub">{sub}</p>
        </div>
      </div>
      {guide ? <div className="secguide">{guide}</div> : null}
      <div className="modegrid">
        <div className="card flush listscroll">
          <table className="tbl">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col">{t('settings.parts.part')}</th>
                <th scope="col">{t('settings.parts.now')}</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.key} className={p.key === selected ? 'on' : undefined} onClick={() => onSelect(p.key)}>
                  <td>
                    <button
                      type="button"
                      className="rowlink"
                      aria-current={p.key === selected ? 'true' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(p.key);
                      }}
                    >
                      <b>{p.name}</b>
                    </button>
                    <div className="t-sm ink3">{p.sub}</div>
                  </td>
                  <td className="ink2 t-sm">{p.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="edwrap">{children}</div>
      </div>
    </>
  );
}

/** The editor card of one part: "All changes saved", the title with its summary, and the sections. */
export function PartCard({
  title,
  meta,
  saving,
  problem,
  foot,
  children,
}: {
  title: string;
  meta: string;
  saving: boolean;
  problem: string[];
  foot: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="edcard" role="region" aria-label={title}>
      <div className="edbar">
        <span className="saved" aria-live="polite">
          {saving ? t('settings.autosave.saving') : t('settings.hours2.allSaved')}
        </span>
      </div>
      <div className="edtitle">
        <h2>{title}</h2>
        <p className="meta">{meta}</p>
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
        {children}
      </div>
      <div className="pfoot">{foot}</div>
    </div>
  );
}

/** A setting row: what it is on the left, the control on the right (the prototype's `grow`). */
export function Row({
  title,
  hint,
  first,
  children,
}: {
  title: string;
  hint?: ReactNode;
  first?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="linkrow" style={first ? { borderTop: 'none' } : undefined}>
      <span className="tx" style={{ maxWidth: '44ch' }}>
        <b>{title}</b>
        {hint ? <span>{hint}</span> : null}
      </span>
      <span className="rowflex" style={{ flex: 'none' }}>
        {children}
      </span>
    </div>
  );
}

/** A setting the prototype shows but this version does not have yet: visible, honest, inert (DR-161 u). */
export function NotYet() {
  const { t } = useTranslation();
  return <span className="pill neu">{t('settings.parts.notYet')}</span>;
}

/** A select of fixed choices; a stored value outside them stays selectable. */
export function Choice<V extends string | number>({
  label,
  value,
  options,
  disabled,
  onChange,
  format,
}: {
  label: string;
  value: V;
  options: readonly V[];
  disabled?: boolean;
  onChange: (value: V) => void;
  format: (value: V) => string;
}) {
  const all = options.includes(value) ? options : [...options, value];
  return (
    <select
      className="selin"
      aria-label={label}
      value={String(value)}
      disabled={disabled}
      onChange={(e) => {
        const raw = e.target.value;
        const found = all.find((o) => String(o) === raw);
        if (found !== undefined) onChange(found);
      }}
    >
      {all.map((o) => (
        <option key={String(o)} value={String(o)}>
          {format(o)}
        </option>
      ))}
    </select>
  );
}

/** The location's settings, saved one change at a time with the version (DR-161 b). */
export function useLocationAutosave() {
  const scope = useScope();
  const query = useLocationSettings();
  const auto = useAutosave(query.data ?? null);
  const settings: LocationSettings | undefined = auto.latest.current ?? query.data;
  const store = (change: (body: UpdateLocationSettingsRequest) => Partial<UpdateLocationSettingsRequest>) =>
    auto.save((current) => {
      const body = draftOf(current);
      return api.updateLocationSettings(scope, { ...body, ...change(body), version: current.version });
    });
  const override = (patch: Partial<UpdateLocationSettingsRequest['overrides']>) =>
    store((body) => ({ overrides: { ...body.overrides, ...patch } }));
  return { query, settings, store, override, saving: auto.saving, problem: auto.problem };
}

/**
 * An inheritable value as a stepper (HQ-003; DR-72): HQ's value with "From
 * HQ" until the location sets its own — a step makes it the location's own —
 * and "Use HQ's value" removes the override.
 */
export function InheritedStepper({
  title,
  hint,
  inherited,
  step,
  min,
  max,
  unit,
  disabled,
  first,
  onOverride,
}: {
  title: string;
  hint?: string;
  inherited: Inherited<number>;
  step: number;
  min: number;
  max: number;
  unit: (value: number) => string;
  disabled: boolean;
  first?: boolean;
  onOverride: (value: number | null) => void;
}) {
  const { t } = useTranslation();
  const own = inherited.source === 'location';
  return (
    <div className="linkrow" style={first ? { borderTop: 'none' } : undefined}>
      <span className="tx" style={{ maxWidth: '44ch' }}>
        <b>{title}</b>
        <span>
          {hint}
          {hint ? ' ' : null}
          <span className={`pill ${own ? 'vio' : 'neu'} srcpill`}>
            {own ? t('settings.inherit.own') : t('settings.inherit.fromHq')}
          </span>
          {own ? (
            <span className="ink3"> {t('settings.inherit.hqIs', { value: unit(inherited.organisation) })}</span>
          ) : null}
        </span>
      </span>
      <span className="rowflex" style={{ flex: 'none', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
        <Stepper
          label={title}
          value={inherited.value}
          unit={unit(inherited.value)}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(v) => onOverride(v)}
        />
        {disabled ? null : own ? (
          <button type="button" className="btn-link" onClick={() => onOverride(null)}>
            {t('settings.inherit.revert')}
          </button>
        ) : (
          <button type="button" className="btn-link" onClick={() => onOverride(inherited.organisation)}>
            {t('settings.inherit.override')}
          </button>
        )}
      </span>
    </div>
  );
}
