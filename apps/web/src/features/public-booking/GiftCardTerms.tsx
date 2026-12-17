import { type GiftCardTermLine } from '@guestit/contracts';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * The terms of gift cards and packages (FEAT-025; register DR-174 e): the
 * lines the system generates from the products and settings
 * (`giftCardTerms` in `@guestit/contracts`), each a locale key with its
 * values, followed by the location's own text when it has one. Used by the
 * shop page, the voucher page and the preview in Settings › Gift cards &
 * packages, so all three say the same.
 */
export function GiftCardTerms({
  lines,
  extra,
  className = 'gc-terms',
}: {
  lines: GiftCardTermLine[];
  extra: string | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (lines.length === 0 && !extra) return null;
  return (
    <section className={className} aria-labelledby={`${id}-title`} data-testid="gc-terms">
      <h2 id={`${id}-title`} className="gc-terms-title">
        {t('giftCardTerms.title')}
      </h2>
      {lines.length ? (
        <ul className="gc-terms-list">
          {lines.map((line, index) => (
            <li key={`${line.key}-${index}`} data-term={line.key}>
              {t(`giftCardTerms.${line.key}`, line.params)}
            </li>
          ))}
        </ul>
      ) : null}
      {extra ? (
        <p className="gc-terms-extra" data-testid="gc-terms-extra">
          {extra}
        </p>
      ) : null}
    </section>
  );
}
