import { buttonTextColour, type PublicLocation, type WidgetDesign } from '@guestit/contracts';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { Wordmark } from '../../ui/Wordmark';

interface Props {
  /** The restaurant, once known: its name heads the page and its widget styling applies (SET-003). */
  location?: Pick<PublicLocation, 'name' | 'town'> & {
    widget?: PublicLocation['widget'];
    design?: WidgetDesign;
  };
  /** FEAT-021: the widget editor's preview — the language choice stays inside it, and the page says nothing is booked. */
  preview?: boolean;
  children: ReactNode;
}

/** The CSS variables and data attributes of a widget design (FEAT-021); null colours keep the page theme. */
export function designStyle(design: WidgetDesign): CSSProperties {
  const ink = buttonTextColour(design);
  const logoBackground = design.logo.background ?? design.palette.button;
  const logoInk = buttonTextColour({ buttonText: 'auto', palette: { ...design.palette, button: logoBackground } });
  const vars: Record<string, string> = {
    '--pub-accent': design.palette.accent,
    '--pub-btn': design.palette.button,
    '--pub-btn-ink': ink,
    '--pub-radius': `${design.corners}px`,
    '--pub-logo-h': `${design.logo.height}px`,
    '--pub-logo-bg': logoBackground,
    '--pub-logo-ink': logoInk,
  };
  if (design.palette.page) vars['--pub-page'] = design.palette.page;
  if (design.palette.card) vars['--pub-surface'] = design.palette.card;
  if (design.palette.text) {
    vars['--pub-ink'] = design.palette.text;
    vars['--pub-ink-2'] = `color-mix(in srgb, ${design.palette.text} 75%, transparent)`;
  }
  if (design.palette.heading) vars['--pub-heading'] = design.palette.heading;
  return vars as CSSProperties;
}

/**
 * The frame of every public page (block B37): the restaurant's name, the
 * language switch and one card, full width on a phone. Since FEAT-021 the
 * location's published widget design sets the colours, corners, font, logo
 * and layout; before that the widget settings (block B22a) set the accent
 * colour, the corners and the heading font. No pop-ups: everything happens
 * inside the card.
 */
export function PublicShell({ location, preview = false, children }: Props) {
  const { t } = useTranslation();
  const design = location?.design;
  const widget = location?.widget;
  const style = design
    ? designStyle(design)
    : widget
      ? ({ '--pub-accent': widget.accent, '--pub-radius': `${widget.corners}px` } as CSSProperties)
      : undefined;
  const data = design
    ? {
        'data-layout': design.layout,
        'data-font': design.font,
        'data-logo-bar': design.logo.bar || undefined,
        'data-logo-centred': design.logo.centred || undefined,
      }
    : {};
  return (
    <div
      className={`pub${preview ? ' pub-preview' : ''}`}
      style={style}
      data-headings={design ? undefined : (widget?.headings ?? 'sans')}
      {...data}
    >
      {preview ? (
        <p className="pub-preview-note" role="note">
          {t('pub.preview.note')}
        </p>
      ) : null}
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
          <Wordmark />
        )}
        <LanguageSwitch codes remember={!preview} />
      </header>
      {design?.layout === 'banner' && location ? (
        <div className="pub-banner" aria-hidden="true">
          <span>{location.name}</span>
        </div>
      ) : null}
      <main className="pub-card" id={preview ? undefined : 'main'}>
        {children}
      </main>
    </div>
  );
}
