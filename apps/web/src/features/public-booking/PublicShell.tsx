import type { PublicLocation } from '@guestit/contracts';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';

interface Props {
  /** The restaurant, once known: its name heads the page and its widget styling applies (SET-003). */
  location?: Pick<PublicLocation, 'name' | 'town'> & { widget?: PublicLocation['widget'] };
  children: ReactNode;
}

/**
 * The frame of every public page (block B37): the restaurant's name, the
 * language switch and one card, full width on a phone. The location's widget
 * settings (block B22a) set the accent colour, the corners and the heading
 * font. No pop-ups: everything happens inside the card.
 */
export function PublicShell({ location, children }: Props) {
  const { t } = useTranslation();
  const widget = location?.widget;
  const style = widget
    ? ({ '--pub-accent': widget.accent, '--pub-radius': `${widget.corners}px` } as CSSProperties)
    : undefined;
  return (
    <div className="pub" style={style} data-headings={widget?.headings ?? 'sans'}>
      <header className="pub-head">
        {location ? (
          <div className="pub-brand">
            <span className="pub-logo" aria-hidden="true">
              {location.name.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <span className="pub-name">{location.name}</span>
              <span className="pub-town">{location.town}</span>
            </span>
          </div>
        ) : (
          <span className="pub-name">{t('app.productName')}</span>
        )}
        <LanguageSwitch />
      </header>
      <main className="pub-card" id="main">
        {children}
      </main>
    </div>
  );
}
