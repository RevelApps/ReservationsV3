import type { ReactNode } from 'react';
import { useId } from 'react';
import { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { Icon } from '../../ui/Icon';
import { describeProblem } from '../reservations/labels';

/** The prototype's switch (`.msw`): a button with role switch. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`msw${checked ? ' on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

/** One setting as a row: title and explanation left, the control right (the prototype's `.linkrow`). */
export function SettingRow({
  title,
  hint,
  children,
  first,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
  first?: boolean;
}) {
  return (
    <div className="linkrow setrow" style={first ? { borderTop: 'none' } : undefined}>
      <span className="tx">
        <b>{title}</b>
        {hint ? <span>{hint}</span> : null}
      </span>
      <span className="setctl">{children}</span>
    </div>
  );
}

/** A whole number with its unit; empty reads as null. */
export function NumberInput({
  value,
  onChange,
  label,
  min,
  max,
  unit,
  disabled,
  invalid,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  label: string;
  min?: number;
  max?: number;
  unit?: string;
  disabled?: boolean;
  invalid?: boolean;
}) {
  return (
    <span className="numin">
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        aria-invalid={invalid || undefined}
        className={`selin${invalid ? ' bad' : ''}`}
        value={value ?? ''}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? null : Math.trunc(Number(e.target.value)))}
      />
      {unit ? <span className="unit">{unit}</span> : null}
    </span>
  );
}

export interface Inherited<T> {
  value: T;
  source: 'organisation' | 'location';
  organisation: T;
}

/**
 * An inheritable value (HQ-003, acceptance 1): shows HQ's value with "from
 * HQ" until the location sets its own; "Use HQ's value" removes the override.
 * `override` is the draft: null = follow HQ.
 */
export function InheritedRow<T>({
  title,
  hint,
  inherited,
  override,
  onOverride,
  format,
  editor,
  disabled,
  first,
}: {
  title: string;
  hint?: ReactNode;
  inherited: Inherited<T>;
  override: T | null;
  onOverride: (next: T | null) => void;
  format: (value: T) => string;
  editor: (value: T, set: (next: T) => void) => ReactNode;
  disabled?: boolean;
  first?: boolean;
}) {
  const { t } = useTranslation();
  const own = override !== null;
  return (
    <SettingRow
      title={title}
      first={first}
      hint={
        <>
          {hint}
          {hint ? ' ' : null}
          <span className={`pill ${own ? 'vio' : 'neu'} srcpill`}>
            {own ? t('settings.inherit.own') : t('settings.inherit.fromHq')}
          </span>
          {own ? (
            <span className="ink3"> {t('settings.inherit.hqIs', { value: format(inherited.organisation) })}</span>
          ) : null}
        </>
      }
    >
      {own ? (
        <>
          {editor(override, (next) => onOverride(next))}
          {disabled ? null : (
            <button type="button" className="btn-link" onClick={() => onOverride(null)}>
              {t('settings.inherit.revert')}
            </button>
          )}
        </>
      ) : (
        <>
          <b className="mono">{format(inherited.organisation)}</b>
          {disabled ? null : (
            <button type="button" className="btn-link" onClick={() => onOverride(inherited.organisation)}>
              {t('settings.inherit.override')}
            </button>
          )}
        </>
      )}
    </SettingRow>
  );
}

/** The bar above a settings form: what is unsaved, and save or discard. */
export function SaveBar({
  dirty,
  saving,
  onSave,
  onReset,
  readOnly,
  error,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset: () => void;
  readOnly?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  if (readOnly) {
    return (
      <div className="edbar">
        <span className="saved">{t('settings.readOnly')}</span>
      </div>
    );
  }
  return (
    <div className="edbar">
      <span className="saved" role="status">
        {error ? <span className="err">{error}</span> : dirty ? t('settings.unsaved') : t('settings.allSaved')}
      </span>
      <span className="rowflex">
        <button type="button" className="btn-secondary" disabled={!dirty || saving} onClick={onReset}>
          {t('settings.discard')}
        </button>
        <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={onSave}>
          {saving ? t('settings.saving') : t('settings.save')}
        </button>
      </span>
    </div>
  );
}

/** A labelled text input in the prototype's `.field` style. */
export function TextInput({
  label,
  value,
  onChange,
  required,
  disabled,
  invalid,
  type = 'text',
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  type?: string;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>
        {label}
        {required ? <span className="req">*</span> : null}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        maxLength={maxLength}
        className={invalid ? 'bad' : undefined}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** The fields a 422 names (VALIDATION_FAILED details). */
export function invalidFields(error: unknown): Set<string> {
  return error instanceof ApiError && error.code === 'VALIDATION_FAILED'
    ? new Set(error.details.map((d) => d.field))
    : new Set();
}

/** The ISO weekdays, Monday first. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The prototype's − value + stepper; `step` per press, clamped to min and max. */
export function Stepper({
  label,
  value,
  unit,
  min,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button
        type="button"
        aria-label={t('settings.zones.less', { label })}
        disabled={disabled || value <= min}
        onClick={() => onChange(Math.max(min, value - step))}
      >
        −
      </button>
      <span className="val" aria-live="polite">
        {unit}
      </span>
      <button
        type="button"
        aria-label={t('settings.zones.more', { label })}
        disabled={disabled || value >= max}
        onClick={() => onChange(Math.min(max, value + step))}
      >
        +
      </button>
    </div>
  );
}

/** The editor bar's state: saving, saved, a new item, or why nothing is sent (FEAT-024 P8, DR-161 b). */
export function SavedState({ saving, error, creating }: { saving: boolean; error: string | null; creating: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="saved">
      {error ? (
        <span className="err">{error}</span>
      ) : saving ? (
        t('settings.autosave.saving')
      ) : creating ? (
        t('settings.autosave.new')
      ) : (
        t('settings.autosave.saved')
      )}
    </span>
  );
}

/** Refusals from the server, at the top of an editor. */
export function Problems({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return (
    <div className="vwrap" role="alert">
      {messages.map((message) => (
        <div key={message} className="vmsg fout">
          <Icon name="x" />
          <span>{message}</span>
        </div>
      ))}
    </div>
  );
}

/** What a refused settings change says: "in use" refusals have their own text (the inUse group). */
export function settingsProblem(error: unknown, t: TFunction): string[] {
  if (error instanceof ApiError && error.code.endsWith('_IN_USE')) {
    const text = t(`settings.inUse.${error.code}`, { defaultValue: '' });
    if (text) return [text];
  }
  return describeProblem(error, t).messages;
}
