import {
  type CountryCode,
  getCountries,
  getCountryCallingCode,
  getExampleNumber,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/mobile/examples';
import { type Ref, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

/** Shown first in the country list; the rest follows alphabetically. */
const PREFERRED: CountryCode[] = ['NL', 'BE', 'DE', 'GB', 'FR', 'ES', 'IT', 'MK'];

/** The flag emoji of an ISO 3166-1 alpha-2 code (regional indicator symbols). */
export function flagOf(country: string): string {
  return String.fromCodePoint(...[...country.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

/** The split of a stored number into its country and the national part, for editing. */
export function splitPhone(value: string, fallback: CountryCode): { country: CountryCode; national: string } {
  const parsed = value.trim().startsWith('+') ? parsePhoneNumberFromString(value.trim()) : undefined;
  if (parsed?.country) return { country: parsed.country, national: parsed.formatNational() };
  return { country: fallback, national: value };
}

/**
 * The number to send: international (E.164) when it can be read in the chosen
 * country, otherwise as typed with the country's calling code in front. The
 * server decides validity (packages/backend `normalisePhone`); empty stays empty.
 */
export function joinPhone(country: CountryCode, national: string): string {
  const typed = national.trim();
  if (!typed) return '';
  if (typed.startsWith('+') || typed.startsWith('00')) return typed.replace(/^00/, '+');
  const parsed = parsePhoneNumberFromString(typed, country);
  if (parsed) return parsed.number;
  return `+${getCountryCallingCode(country)}${typed.replace(/\D/g, '').replace(/^0/, '')}`;
}

export type PhoneState = 'empty' | 'valid' | 'invalid';

/**
 * Whether a number is valid for its country, with the full metadata — the same
 * rule as the server's `normalisePhone`, so the field and the API agree. Advisory
 * only: the server still decides.
 */
export function phoneState(country: CountryCode, national: string): PhoneState {
  const joined = joinPhone(country, national);
  if (!joined) return 'empty';
  return parsePhoneNumberFromString(joined)?.isValid() ? 'valid' : 'invalid';
}

interface PhoneFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The country of a number typed without a code: the location's, else NL. */
  defaultCountry?: string;
  required?: boolean;
  autoComplete?: string;
  hint?: string;
  /** Already-translated error messages. */
  errors?: string[];
  /** Marks the field invalid without a message of its own (a form that lists problems elsewhere). */
  invalid?: boolean;
  disabled?: boolean;
  /** The label stays for screen readers only (a compact form with placeholders). */
  hideLabel?: boolean;
  /** The number input itself, for a form that moves focus to it. */
  inputRef?: Ref<HTMLInputElement>;
}

/** A phone number with a country code picker (flag and calling code) in front. */
export function PhoneField({
  label,
  value,
  onChange,
  defaultCountry,
  required,
  autoComplete = 'off',
  hint,
  errors = [],
  invalid = false,
  disabled = false,
  hideLabel = false,
  inputRef,
}: PhoneFieldProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const all = useMemo(() => new Set(getCountries() as string[]), []);
  const fallback = (defaultCountry && all.has(defaultCountry) ? defaultCountry : 'NL') as CountryCode;
  const [initial] = useState(() => splitPhone(value, fallback));
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [national, setNational] = useState(initial.national);
  // The state shows once the field was left (or held a number from the start); after that it follows every keystroke.
  const [touched, setTouched] = useState(() => Boolean(value.trim()));
  // The last value this field sent (or adopted). A different value from outside — a chosen guest,
  // a reset form — replaces what the field shows, in the same render.
  const [synced, setSynced] = useState(value);
  const emit = (next: string) => {
    setSynced(next);
    onChange(next);
  };
  if (value !== synced) {
    setSynced(value);
    const next = splitPhone(value, fallback);
    setCountry(next.country);
    setNational(next.national);
    setTouched(Boolean(value.trim()));
  }

  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([i18n.resolvedLanguage ?? 'nl'], { type: 'region' });
    const name = (c: CountryCode) => names.of(c) ?? c;
    const rest = getCountries()
      .filter((c) => !PREFERRED.includes(c))
      .sort((a, b) => name(a).localeCompare(name(b), i18n.resolvedLanguage ?? 'nl'));
    return [...PREFERRED, ...rest].map((c) => ({ code: c, name: name(c), dial: getCountryCallingCode(c) }));
  }, [i18n.resolvedLanguage]);

  const state = phoneState(country, national);
  const shownInvalid = errors.length === 0 && state === 'invalid' && (touched || invalid);
  const countryName = countries.find((c) => c.code === country)?.name ?? country;
  const example = getExampleNumber(country, examples)?.formatNational();
  const bad = errors.length > 0 || invalid || shownInvalid;

  const describedBy =
    [hint ? `${id}-hint` : null, errors.length || shownInvalid ? `${id}-error` : null].filter(Boolean).join(' ') ||
    undefined;

  const typeNumber = (next: string) => {
    setNational(next);
    // A pasted international number picks its own country.
    const parsed = next.trim().startsWith('+') ? parsePhoneNumberFromString(next.trim()) : undefined;
    if (parsed?.country) {
      setCountry(parsed.country);
      setNational(parsed.formatNational());
      emit(parsed.number);
      return;
    }
    emit(joinPhone(country, next));
  };

  return (
    <div className={`field${bad ? ' field-invalid' : ''}`}>
      <label htmlFor={`${id}-number`} className={hideLabel ? 'sr-only' : undefined}>
        {label}
      </label>
      <div className={`phonefield${state === 'valid' && !bad ? ' phone-ok' : ''}`}>
        <span className="phone-cc">
          <span aria-hidden="true">
            <span className="phone-flag">{flagOf(country)}</span> +{getCountryCallingCode(country)}
          </span>
          <select
            aria-label={t('phone.country')}
            disabled={disabled}
            value={country}
            onChange={(e) => {
              const next = e.target.value as CountryCode;
              setCountry(next);
              emit(joinPhone(next, national));
            }}
          >
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {flagOf(c.code)} {c.name} (+{c.dial})
              </option>
            ))}
          </select>
        </span>
        <input
          ref={inputRef}
          id={`${id}-number`}
          type="tel"
          inputMode="tel"
          autoComplete={autoComplete === 'tel' ? 'tel-national' : autoComplete}
          required={required}
          disabled={disabled}
          maxLength={32}
          value={national}
          placeholder={hideLabel ? (example ? `${label} · ${example}` : label) : example}
          aria-invalid={bad || undefined}
          aria-describedby={describedBy}
          onChange={(e) => typeNumber(e.target.value)}
          onBlur={() => setTouched(true)}
        />
        {state === 'valid' && !bad ? (
          <span className="phone-state" role="img" aria-label={t('phone.valid')}>
            <Icon name="check" />
          </span>
        ) : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
      {errors.length || shownInvalid ? (
        <ul id={`${id}-error`} className="field-error">
          {(errors.length ? errors : [t('phone.invalid', { country: countryName })]).map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
