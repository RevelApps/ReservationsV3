import {
  type CountryCode,
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/min';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
}: PhoneFieldProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const all = useMemo(() => new Set(getCountries() as string[]), []);
  const fallback = (defaultCountry && all.has(defaultCountry) ? defaultCountry : 'NL') as CountryCode;
  const [initial] = useState(() => splitPhone(value, fallback));
  const [country, setCountry] = useState<CountryCode>(initial.country);
  const [national, setNational] = useState(initial.national);

  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([i18n.resolvedLanguage ?? 'nl'], { type: 'region' });
    const name = (c: CountryCode) => names.of(c) ?? c;
    const rest = getCountries()
      .filter((c) => !PREFERRED.includes(c))
      .sort((a, b) => name(a).localeCompare(name(b), i18n.resolvedLanguage ?? 'nl'));
    return [...PREFERRED, ...rest].map((c) => ({ code: c, name: name(c), dial: getCountryCallingCode(c) }));
  }, [i18n.resolvedLanguage]);

  const describedBy =
    [hint ? `${id}-hint` : null, errors.length ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;

  const typeNumber = (next: string) => {
    setNational(next);
    // A pasted international number picks its own country.
    const parsed = next.trim().startsWith('+') ? parsePhoneNumberFromString(next.trim()) : undefined;
    if (parsed?.country) {
      setCountry(parsed.country);
      setNational(parsed.formatNational());
      onChange(parsed.number);
      return;
    }
    onChange(joinPhone(country, next));
  };

  return (
    <div className={`field${errors.length || invalid ? ' field-invalid' : ''}`}>
      <label htmlFor={`${id}-number`}>{label}</label>
      <div className="phonefield">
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
              onChange(joinPhone(next, national));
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
          id={`${id}-number`}
          type="tel"
          inputMode="tel"
          autoComplete={autoComplete === 'tel' ? 'tel-national' : autoComplete}
          required={required}
          disabled={disabled}
          maxLength={32}
          value={national}
          aria-invalid={errors.length > 0 || invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => typeNumber(e.target.value)}
        />
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
      {errors.length ? (
        <ul id={`${id}-error`} className="field-error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
