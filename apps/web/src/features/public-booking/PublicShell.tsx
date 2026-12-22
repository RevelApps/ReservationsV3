import { buttonTextColour, type PublicLocation, type WidgetDesign } from '@guestit/contracts';
import { type CSSProperties, type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { API_BASE } from '../../lib/api/client';
import { Icon } from '../../ui/Icon';
import { LanguageSwitch } from '../../ui/LanguageSwitch';
import { PublicWordmark } from '../../ui/PublicWordmark';
import { GuestitMark } from '../../../vendor/guestit-one/react/GuestitMark';
import { type EditSlot, useWidgetImages } from './widget-images';

/** Whether the page colour is dark, so the guestit. one mark in the footer takes its white version. */
function isDark(hex: string | null | undefined): boolean {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return false;
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) < 0.18;
}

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
  // FEAT-024 (DR-161 ao): the bar behind the logo takes the logo's background, else the Kopbalk colour (prototype `wedVlak`).
  const bar = design.logo.background ?? design.palette.bar;
  if (bar) {
    vars['--pub-bar'] = bar;
    vars['--pub-bar-ink'] = buttonTextColour({ buttonText: 'auto', palette: { ...design.palette, button: bar } });
  }
  return vars as CSSProperties;
}

/** The logo size that means "standard" (the editor's Standard size button). */
const STANDARD_LOGO_HEIGHT = 36;

/** The plate behind the logo on a bar or on the photo's edge: the logo's background, else Kopbalk (prototype `wedVlak`). */
function designPlate(design: WidgetDesign): CSSProperties {
  const background = design.logo.background ?? design.palette.bar ?? '#1F1F1E';
  return {
    background,
    color: buttonTextColour({ buttonText: 'auto', palette: { ...design.palette, button: background } }),
  };
}

/** Before the first Publish: the name and town as the page always showed them. */
function LegacyBrand({ name, town }: { name: string; town: string }) {
  return (
    <span className="pub-brand">
      <span className="pub-name">{name}</span>
      <span className="pub-town">{town}</span>
    </span>
  );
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
  const dark = isDark(design?.palette.page);
  useEmbedHeight(embed);
  // Part (b): the logo image and the top photo, when the design has them and they can be shown.
  const logoUrl = images.url(design?.logo.image);
  // FEAT-024 (DR-161 ao): the top as the prototype's `wedWidget` draws it. The variants are its `top` values:
  // logo (none), logo_above_photo (logofoto), photo_above_logo (foto), photo (fotologo, on the photo), logo_on_edge (rand).
  const variant = design?.top.variant ?? 'logo';
  const photoUrl = variant === 'logo' ? null : images.url(design?.top.photo);
  const showBand = Boolean(design) && variant !== 'logo';
  const bar = Boolean(design?.logo.bar);
  const name = design?.identity.name?.trim() || location?.name || '';
  const sub = design?.identity.sub?.trim() || location?.town || '';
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
  /** The prototype's `wedLogo`: the logo image instead of the name (the name is its text), the line under it. */
  const brand = (onPlate: boolean, onPhoto = false) => {
    if (!design) return null;
    const height = design.logo.height;
    // The standard size follows the prototype's defaults: a 54 px logo (110 px on the photo), the name at 28 px.
    const standard = height === STANDARD_LOGO_HEIGHT;
    const imageHeight = standard ? (onPhoto ? 110 : 54) : height;
    const own = design.logo.background && !onPlate ? design.logo.background : null;
    const style: CSSProperties | undefined = own
      ? {
          background: own,
          color: buttonTextColour({ buttonText: 'auto', palette: { ...design.palette, button: own } }),
        }
      : undefined;
    return editable(
      'logo',
      <span className={`pub-brand${own ? ' pub-brand-bg' : ''}`} style={style}>
        {logoUrl ? (
          <span className="pub-logo">
            <img
              src={logoUrl}
              alt={name}
              style={{ maxHeight: imageHeight, maxWidth: `min(92%, ${imageHeight * 5}px)` }}
            />
          </span>
        ) : (
          <span className="pub-name" style={standard ? undefined : { fontSize: Math.round(height * 0.52) }}>
            {name}
          </span>
        )}
        {sub ? <span className="pub-town">{sub}</span> : null}
      </span>,
      t('pub.preview.editLogo'),
    );
  };
  const plate = design ? designPlate(design) : undefined;
  const band =
    design && showBand ? (
      <div className="pub-top" data-empty={photoUrl ? undefined : true} data-logo={variant === 'photo' || undefined}>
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
        ) : null}
        {variant === 'photo' ? <div className="pub-top-brand">{brand(true, true)}</div> : null}
        {images.edit ? (
          <button
            type="button"
            className="pub-edit pub-top-add"
            data-slot="top"
            aria-label={t('pub.preview.editPhoto')}
            onClick={() => images.edit?.('top')}
          >
            <Icon name="upload" />
            {photoUrl ? t('pub.preview.changePhoto') : t('pub.preview.addPhoto')}
          </button>
        ) : null}
      </div>
    ) : null;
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
        'data-logo-bar': bar || undefined,
        'data-logo-centred': design.logo.centred || undefined,
        'data-top': showBand ? variant : undefined,
        'data-logo-image': logoUrl ? true : undefined,
      }
    : {};
  // Where the logo goes (prototype `wedWidget`): on a bar of its own, on the photo, on its edge, or at the top of the card.
  const inCard =
    !design || !(bar || variant === 'photo' || variant === 'logo_above_photo' || variant === 'logo_on_edge');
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
      <div className="pub-widget">
        {/* B37 (product owner, 21-12-2026): the language choice at the top, where guests see it before anything else. */}
        <div className="pub-langbar">
          <LanguageSwitch codes remember={!preview} />
        </div>
        {design && (variant === 'logo_above_photo' || (variant === 'logo' && bar)) ? (
          <div className={`pub-kop${bar ? '' : ' pub-kop-light'}`} style={bar ? plate : undefined}>
            {brand(bar)}
          </div>
        ) : null}
        {band}
        {design && variant === 'logo_on_edge' ? (
          <div className="pub-rand">
            <div className="pub-randin" style={plate}>
              {brand(true)}
            </div>
          </div>
        ) : null}
        {design && variant === 'photo_above_logo' && bar ? (
          <div className="pub-kop" style={plate}>
            {brand(true)}
          </div>
        ) : null}
        {inCard ? (
          <header className="pub-head">
            {location ? (
              design ? (
                brand(false)
              ) : (
                <LegacyBrand name={location.name} town={location.town} />
              )
            ) : (
              <PublicWordmark />
            )}
          </header>
        ) : null}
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
        <main className="pub-card" id={preview ? undefined : 'main'}>
          {children}
        </main>
        <footer className="pub-foot">
          {/* B37 (product owner, 21-12-2026): "by guestit. one", the original mark; the language moved to the top. */}
          <p className="pub-door">
            <span>{t('pub.poweredBy')}</span>
            <GuestitMark className="pub-door-mark" width={128} background={dark ? 'dark' : 'light'} />
          </p>
        </footer>
      </div>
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
