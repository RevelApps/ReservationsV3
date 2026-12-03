import { SUPPORTED_LOCALES, type Locale } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';
import { TextInput } from './controls';
import { useSettingsKey } from './queries';

export type Translations<K extends string> = Partial<Record<Locale, Partial<Record<K, string>>>>;

/**
 * FEAT-019 item 4: what guests read when they book in another language. The
 * restaurant's own text is written in the location's default language; these
 * fields hold the other languages, and an empty one falls back to that text.
 * Nothing is translated automatically.
 */
export function TranslationFields<K extends string>({
  fields,
  value,
  readOnly,
  onChange,
}: {
  fields: { key: K; label: string; maxLength: number }[];
  value: Translations<K>;
  readOnly: boolean;
  onChange: (next: Translations<K>) => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const location = useQuery({
    queryKey: useSettingsKey('location-details'),
    queryFn: () => api.location(scope),
    enabled: Boolean(scope.locationId),
  });
  const own = location.data?.defaultLanguage ?? 'nl';
  return (
    <div className="edsec">
      <h3>{t('settings.translations.title')}</h3>
      <p className="sub">{t('settings.translations.sub')}</p>
      {SUPPORTED_LOCALES.filter((l) => l !== own).map((l) =>
        fields.map((field) => (
          <TextInput
            key={`${l}.${field.key}`}
            label={`${field.label} · ${t(`language.${l}`)}`}
            maxLength={field.maxLength}
            value={value[l]?.[field.key] ?? ''}
            disabled={readOnly}
            onChange={(v) => onChange({ ...value, [l]: { ...value[l], [field.key]: v } })}
          />
        )),
      )}
    </div>
  );
}
