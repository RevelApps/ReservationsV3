import { buttonTextColour, type PublicLocation, type WidgetDesign } from '@guestit/contracts';
import { type CSSProperties, type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { API_BASE } from '../../lib/api/client';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { Wordmark } from '../../ui/Wordmark';
import { type EditSlot, useWidgetImages } from './widget-images';

interface Props {
  /** The restaurant, once known: its name heads the page and its widget styling applies (SET-003). */
  location?: Pick<PublicLocation, 'name' | 'town'> & {
    widget?: PublicLocation['widget'];
    design?: WidgetDesign;
    /** FEAT-024 P9 (DR-161 ab): the published menu cards, as buttons under the name. */
    menus?: PublicLocation['menus'];
  };
  /** FEAT-021: the widget editor's preview — the language choice stays inside it, and the page says nothing is booked. */
  preview?: boolean;
  /** FEAT-021 part (b): /embed/<slug>, framed by the restaurant's site — it tells the frame its height. */
  embed?: boolean;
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
  vars['--pub-top-h'] = `${design.top.height}px`;
  // An image logo keeps a transparent background unless the restaurant chose one.
  if (design.logo.background) vars['--pub-logo-img-bg'] = design.logo.background;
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
export function PublicShell({ location, preview = false, embed = false, children }: Props) {
  const { t } = useTranslation();
  // The booking and embed routes carry the slug; the editor's preview has none and shows no menu links.
  const { slug } = useParams();
  const images = useWidgetImages();
  const design = location?.design;
  useEmbedHeight(embed);
  // Part (b): the logo image and the top photo, when the design has them and they can be shown.
  const logoUrl = images.url(design?.logo.image);
  const variant = design?.top.variant ?? 'logo';
  const photoUrl = variant === 'logo' ? null : images.url(design?.top.photo);
  // In the editor's preview a top variant with a photo but none chosen yet shows a place to add one.
  const showBand = Boolean(photoUrl) || (variant !== 'logo' && Boolean(images.edit));
  const editable = (slot: EditSlot, node: ReactNode, label: string) =>
    images.edit ? (
      <button
        type="button"
        className="pub-edit"
        data-slot={slot}
        aria-label={label}
        onClick={() => images.edit?.(slot)}
      >
        {node}
      </button>
    ) : (
      node
    );
  const band =
    design && showBand
      ? editable(
          'top',
          <div className="pub-top" data-empty={photoUrl ? undefined : true}>
            {photoUrl ? (
              <img
                src={photoUrl}
                alt=""
                style={{
                  objectPosition: `${design.top.x}% ${design.top.y}%`,
                  transformOrigin: `${design.top.x}% ${design.top.y}%`,
                  transform: design.top.zoom > 100 ? `scale(${design.top.zoom / 100})` : undefined,
                }}
              />
            ) : (
              <span>{t('pub.preview.addPhoto')}</span>
            )}
          </div>,
          t('pub.preview.editPhoto'),
        )
      : null;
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
        'data-top': showBand ? variant : undefined,
        'data-logo-image': logoUrl ? true : undefined,
      }
    : {};
  return (
    <div
      className={`pub${preview ? ' pub-preview' : ''}${embed ? ' pub-embed' : ''}`}
      style={style}
      data-headings={design ? undefined : (widget?.headings ?? 'sans')}
      {...data}
    >
      {preview ? (
        <p className="pub-preview-note" role="note">
          {t('pub.preview.note')}
        </p>
      ) : null}
      {variant === 'photo_above_logo' || variant === 'photo' || variant === 'logo_on_edge' ? band : null}
      <header className="pub-head">
        {location ? (
          <div className="pub-brand">
            {showBand && variant === 'photo'
              ? null
              : editable(
                  'logo',
                  <span className="pub-logo" aria-hidden="true">
                    {logoUrl ? <img src={logoUrl} alt="" /> : location.name.slice(0, 1).toUpperCase()}
                  </span>,
                  t('pub.preview.editLogo'),
                )}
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
      {location?.menus?.length && slug ? (
        <nav className="pub-menus" aria-label={t('pub.menus')}>
          {location.menus.map((menu) => (
            <a
              key={menu.id}
              className="pub-menu"
              href={`${API_BASE}/public/book/${encodeURIComponent(slug)}/menus/${menu.id}`}
              target="_blank"
              rel="noopener noreferrer"
              title={menu.description ?? undefined}
            >
              {menu.name}
            </a>
          ))}
        </nav>
      ) : null}
      {variant === 'logo_above_photo' ? band : null}
      {design?.layout === 'banner' && location && !photoUrl ? (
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

/**
 * In /embed/<slug> the page tells the restaurant's site how tall it is, so an
 * embedded widget needs no scroll bar of its own, and that Escape was pressed,
 * so a panel closes (embed.js; DR-158). Nothing else is sent.
 */
function useEmbedHeight(embed: boolean): void {
  useEffect(() => {
    if (!embed || window.parent === window) return;
    const root = document.querySelector<HTMLElement>('.pub');
    if (!root) return;
    // The page's own height (not the frame's), so the frame can also shrink.
    const send = () => window.parent.postMessage({ type: 'guestit:height', height: root.offsetHeight }, '*');
    send();
    // Escape inside the widget closes the panel it opened in (embed.js).
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') window.parent.postMessage({ type: 'guestit:close' }, '*');
    };
    document.addEventListener('keydown', onKey);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(send);
    observer?.observe(root);
    return () => {
      document.removeEventListener('keydown', onKey);
      observer?.disconnect();
    };
  }, [embed]);
}
