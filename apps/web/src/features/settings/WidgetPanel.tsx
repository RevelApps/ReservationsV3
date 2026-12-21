import {
  buttonTextColour,
  contrastRatio,
  defaultWidgetDesign,
  type Locale,
  SUPPORTED_LOCALES,
  WIDGET_WELCOME_MAX,
  type WidgetCorners,
  type WidgetDesign,
  type WidgetFont,
  type WidgetHeadings,
  type WidgetLayout,
  type WidgetPackage,
  type WidgetPackagePhoto,
  type WidgetStyle,
  type WidgetTextKey,
  type WidgetTopVariant,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import type { EditSlot } from '../public-booking/widget-images';
import { useScope } from '../reservations/queries';
import { invalidFields, SaveBar, SettingRow, Switch } from './controls';
import { useLocationDraft } from './useLocationDraft';
import { useWidgetAssets } from './useWidgetAssets';
import { useWidgetDesign } from './useWidgetDesign';
import { EmailPromotionCard, EmailTextsCard } from './WidgetEmailTab';
import { WidgetEmailPreview } from './WidgetEmailPreview';
import { WidgetEmbedTab } from './WidgetEmbedTab';
import { WidgetImageField } from './WidgetImageField';
import { type Device, WidgetPreview } from './WidgetPreview';

/** The prototype's four styles (WSTYLE), HQ's defaults for a new location's design (HqPanel). */
export const STYLE_PRESETS: Record<WidgetStyle, { accent: string; headings: WidgetHeadings; corners: WidgetCorners }> =
  {
    classic: { accent: '#242222', headings: 'serif', corners: 12 },
    warm: { accent: '#8A7B5A', headings: 'serif', corners: 16 },
    modern: { accent: '#1F1F1C', headings: 'sans', corners: 8 },
    fresh: { accent: '#4D8A8C', headings: 'sans', corners: 12 },
  };

type Pane = 'layout' | 'branding' | 'texts';
const PANES: Pane[] = ['layout', 'branding', 'texts'];
const LAYOUTS: WidgetLayout[] = ['compact', 'cards', 'banner'];
const FONTS: WidgetFont[] = ['sans', 'rounded', 'geometric', 'classic_serif', 'modern_serif'];
/** The prototype's "Plaats van het logo": above, below, on the photo, on its edge. */
const LOGO_PLACES: Exclude<WidgetTopVariant, 'logo'>[] = [
  'logo_above_photo',
  'photo_above_logo',
  'photo',
  'logo_on_edge',
];
const TEXTS: WidgetTextKey[] = ['title', 'packageQuestion', 'timesHeading', 'button'];
const STANDARD: Record<WidgetTextKey, string> = {
  title: 'pub.party.title',
  packageQuestion: 'pub.type.label',
  timesHeading: 'pub.time.label',
  button: 'pub.continue',
  floatingButton: 'pub.date.choose',
};
/** What a layout sets for the packages (prototype WED_ARRVOOR). */
const LAYOUT_PACKAGES: Record<WidgetLayout, { columns: 1 | 2; photo: WidgetPackagePhoto }> = {
  compact: { columns: 1, photo: 'left' },
  cards: { columns: 2, photo: 'top' },
  banner: { columns: 1, photo: 'none' },
};
/** The colours a null palette entry shows in its picker: the booking page's own. */
const SHOWN: Record<'page' | 'card' | 'text' | 'bar', string> = {
  page: '#F8F7F5',
  card: '#FFFFFF',
  text: '#1F1F1C',
  bar: '#1F1F1E',
};
const DEVICES: Device[] = ['mobile', 'tablet', 'desktop'];
const DEVICE_ICONS: Record<Device, IconName> = { mobile: 'mobile', tablet: 'tablet', desktop: 'monitor' };
const STANDARD_LOGO_HEIGHT = 36;

// The prototype's pictures of the layouts and the package photos (WED_THUMB, WED_FOTOT): fixed drawings.
const LAYOUT_PICTURES: Record<WidgetLayout, string> = {
  compact: `<rect x="1" y="1" width="62" height="78" rx="5" fill="#fff" stroke="#E2DFD8"/><rect x="9" y="12" width="46" height="5" rx="2.5" fill="#E7E4DD"/><rect x="9" y="24" width="46" height="5" rx="2.5" fill="#E7E4DD"/><rect x="9" y="36" width="34" height="5" rx="2.5" fill="#E7E4DD"/><rect x="9" y="48" width="46" height="5" rx="2.5" fill="#E7E4DD"/><rect x="9" y="63" width="46" height="8" rx="3" fill="var(--wk)"/>`,
  cards: `<rect x="1" y="1" width="62" height="78" rx="5" fill="#fff" stroke="#E2DFD8"/><rect x="9" y="9" width="46" height="5" rx="2.5" fill="#E7E4DD"/>${[20, 34, 48].map((y) => `<rect x="9" y="${y}" width="13" height="11" rx="2.5" fill="#C9B9A6"/><rect x="26" y="${y + 1}" width="26" height="3.5" rx="1.75" fill="#DAD6CE"/><rect x="26" y="${y + 6.5}" width="18" height="3" rx="1.5" fill="#E7E4DD"/>`).join('')}<rect x="9" y="65" width="46" height="8" rx="3" fill="var(--wk)"/>`,
  banner: `<rect x="1" y="1" width="62" height="78" rx="5" fill="#fff" stroke="#E2DFD8"/><path d="M1 6a5 5 0 0 1 5-5h52a5 5 0 0 1 5 5v24H1z" fill="#B9A58E"/><path d="M1 30l16-12 12 8 14-13 20 15v2H1z" fill="#8E7A63" opacity=".55"/>${[38, 47, 56].map((y) => `<circle cx="12" cy="${y + 2}" r="2.2" fill="none" stroke="#BDB8AE"/><rect x="18" y="${y}" width="${y === 47 ? 32 : 26}" height="4" rx="2" fill="#E7E4DD"/>`).join('')}<rect x="9" y="65" width="46" height="8" rx="3" fill="var(--wk)"/>`,
};
const PHOTO_PICTURES: Record<WidgetPackagePhoto, string> = {
  none: [10, 24]
    .map(
      (y) =>
        `<circle cx="14" cy="${y + 3}" r="3" fill="none" stroke="#BDB8AE"/><rect x="22" y="${y}" width="42" height="6" rx="3" fill="#DAD6CE"/>`,
    )
    .join(''),
  left: [6, 23]
    .map(
      (y) =>
        `<rect x="8" y="${y}" width="15" height="13" rx="3" fill="#C9B9A6"/><rect x="28" y="${y + 1.5}" width="34" height="4" rx="2" fill="#DAD6CE"/><rect x="28" y="${y + 8}" width="24" height="3.5" rx="1.75" fill="#E7E4DD"/>`,
    )
    .join(''),
  top: `<rect x="8" y="5" width="56" height="15" rx="3" fill="#C9B9A6"/><circle cx="12" cy="28" r="2.4" fill="none" stroke="#BDB8AE"/><rect x="18" y="26" width="40" height="4" rx="2" fill="#DAD6CE"/><circle cx="12" cy="36.5" r="2.4" fill="none" stroke="#BDB8AE"/><rect x="18" y="34.5" width="30" height="4" rx="2" fill="#E7E4DD"/>`,
};

/**
 * The widget editor (FEAT-021; register DR-146, DR-157; laid out as the
 * prototype's `SCR.wed` in FEAT-024, DR-161 ao): the controls in three tabs on
 * the left, the real booking page — or the confirmation e-mail — as a live
 * preview on the right, each scrolling on its own. Every change is saved as a
 * draft a moment later; guests see it only after Publish. On a phone the
 * editor is not offered (FEAT-017).
 */
export function WidgetPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const w = useWidgetDesign();
  const [pane, setPane] = useState<Pane>('layout');
  // FEAT-022 behaviour 1: the preview shows the widget or the confirmation e-mail.
  const [target, setTarget] = useState<'widget' | 'email'>('widget');
  const [device, setDevice] = useState<Device>('mobile');
  const [full, setFull] = useState(false);
  const [language, setLanguage] = useState<Locale>((i18n.resolvedLanguage ?? 'nl') as Locale);
  const id = useId();
  const assets = useWidgetAssets();
  // FEAT-021 behaviour 5: a click on the logo or the top photo in the preview opens that field.
  const logoSlot = useRef<HTMLDivElement>(null);
  const topSlot = useRef<HTMLDivElement>(null);
  const focusNext = useRef<EditSlot | null>(null);
  const images = useMemo(
    () => ({
      url: assets.url,
      edit: readOnly
        ? undefined
        : (slot: EditSlot) => {
            focusNext.current = slot;
            setTarget('widget');
            setFull(false);
            setPane(slot === 'logo' ? 'branding' : slot === 'top' ? 'layout' : 'texts');
          },
    }),
    [assets.url, readOnly],
  );
  // After the tab is drawn, the clicked part's field gets the focus.
  useEffect(() => {
    const slot = focusNext.current;
    const element =
      slot === 'logo'
        ? logoSlot.current
        : slot === 'top'
          ? topSlot.current
          : slot
            ? document.querySelector<HTMLElement>(`[data-package="${slot.slice('package:'.length)}"] .wde-image`)
            : null;
    if (!element) return;
    focusNext.current = null;
    element.scrollIntoView?.({ block: 'center' });
    element.focus({ preventScroll: true });
  });

  // The editor fills the screen below its own top (header and action row take what they need).
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = grid.current;
    if (!element) return;
    const fit = () => element.style.setProperty('--wde-top', `${Math.ceil(element.getBoundingClientRect().top) + 8}px`);
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  // The prototype's heading row: title and line on the left, status and actions on the right.
  const head = (actions?: ReactNode) => (
    <div className="screenhead wed-head">
      <div>
        <h1>{t('settings.nav.wed')}</h1>
        <p className="sub">{t('settings.sub.wed')}</p>
      </div>
      {readOnly ? <span className="pill neu">{t('settings.readOnly')}</span> : null}
      {actions}
    </div>
  );
  if (w.query.isPending)
    return (
      <>
        {head()}
        <LoadingState />
      </>
    );
  if (w.query.isError || !w.design || !w.server)
    return (
      <>
        {head()}
        <ErrorState error={w.query.error} onRetry={() => void w.query.refetch()} />
      </>
    );
  const design = w.design;
  const server = w.server;
  const set = (patch: Partial<WidgetDesign>) => w.change({ ...design, ...patch });
  const canPublish =
    !readOnly && !w.acting && w.status !== 'stale' && (server.changed || w.waiting || !server.everPublished);
  const bad = w.status === 'stale' || w.status === 'failed';

  return (
    <div className="wde-wrap">
      {head(
        <div className="wed-acties">
          <span className={`wde-status${bad ? ' bad' : ''}`} role="status">
            {bad ? null : <Icon name="check" />}
            <SaveState w={w} />
          </span>
          {w.status === 'stale' ? (
            <button type="button" className="btn-secondary" onClick={w.reload}>
              {t('settings.widgetEditor.reload')}
            </button>
          ) : w.status === 'failed' ? (
            <button type="button" className="btn-secondary" onClick={w.retry}>
              {t('settings.widgetEditor.retry')}
            </button>
          ) : null}
          <button type="button" className="btn-secondary" aria-pressed={full} onClick={() => setFull(!full)}>
            {full ? t('settings.wed.backToEdit') : t('settings.wed.openPreview')}
          </button>
          <button type="button" className="btn-primary" disabled={!canPublish} onClick={() => void w.publish()}>
            {w.acting === 'publish' ? t('settings.widgetEditor.publishing') : t('settings.widgetEditor.publish')}
          </button>
        </div>,
      )}
      <div ref={grid} className={`wde${full ? ' wde-full' : ''}`}>
        <p className="wde-phone-note" role="note">
          {t('settings.widgetEditor.phone')}
        </p>
        {full ? null : (
          <div className="wde-edit">
            <div className="wde-tabs" role="tablist" aria-label={t('settings.wed.parts')}>
              {PANES.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${key}`}
                  aria-selected={pane === key}
                  aria-controls={`${id}-panel`}
                  className={pane === key ? 'on' : ''}
                  onClick={(e) => {
                    setPane(key);
                    // Each tab starts at its top (prototype `wedPaneel`).
                    e.currentTarget.closest('.wde-edit')?.scrollTo?.({ top: 0 });
                  }}
                >
                  {t(`settings.widgetEditor.tabs.${key}`)}
                </button>
              ))}
            </div>
            <div className="wed-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${pane}`}>
              {pane === 'layout' ? (
                <LayoutPane
                  design={design}
                  set={set}
                  assets={assets}
                  topSlot={topSlot}
                  language={language}
                  readOnly={readOnly}
                  w={w}
                  onTexts={() => setPane('texts')}
                />
              ) : null}
              {pane === 'branding' ? (
                <fieldset className="wde-fields" disabled={readOnly}>
                  <BrandingPane
                    design={design}
                    set={set}
                    assets={assets}
                    logoSlot={logoSlot}
                    target={target}
                    onTarget={setTarget}
                  />
                </fieldset>
              ) : null}
              {pane === 'texts' ? (
                <fieldset className="wde-fields" disabled={readOnly}>
                  <TextsPane
                    design={design}
                    set={set}
                    assets={assets}
                    language={language}
                    onLanguage={setLanguage}
                    onEmail={() => setTarget('email')}
                  />
                </fieldset>
              ) : null}
            </div>
          </div>
        )}
        <section className="wde-preview" aria-label={t('settings.widgetEditor.preview')}>
          <div className="wde-previewbar">
            <span className="seg wed-pills" role="group" aria-label={t('settings.wed.viewing')}>
              {(['widget', 'email'] as const).map((key) => (
                <button key={key} type="button" aria-pressed={target === key} onClick={() => setTarget(key)}>
                  {t(`settings.widgetEditor.target.${key}`)}
                </button>
              ))}
            </span>
            {target === 'widget' ? (
              <span className="seg wed-pills" role="group" aria-label={t('settings.widgetEditor.device.label')}>
                {DEVICES.map((key) => (
                  <button key={key} type="button" aria-pressed={device === key} onClick={() => setDevice(key)}>
                    <Icon name={DEVICE_ICONS[key]} />
                    {t(`settings.wed.device.${key}`)}
                  </button>
                ))}
              </span>
            ) : null}
          </div>
          {target === 'email' ? (
            <WidgetEmailPreview language={language} version={server.version} />
          ) : (
            <WidgetPreview design={design} language={language} images={images} device={device} />
          )}
          <p className="wed-noot">{t(target === 'email' ? 'settings.wed.noteEmail' : 'settings.wed.note')}</p>
        </section>
      </div>
    </div>
  );
}

function SaveState({ w }: { w: ReturnType<typeof useWidgetDesign> }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const server = w.server!;
  if (w.status === 'stale') return <>{t('settings.widgetEditor.state.stale')}</>;
  if (w.status === 'failed') return <>{t('settings.widgetEditor.state.failed')}</>;
  if (w.acting === 'restore') return <>{t('settings.widgetEditor.state.restoring')}</>;
  if (w.waiting || w.status === 'saving') return <>{t('settings.widgetEditor.state.saving')}</>;
  if (server.changed) return <>{t('settings.widgetEditor.state.draft')}</>;
  if (server.everPublished && server.publishedAt) {
    return (
      <>
        {t('settings.widgetEditor.state.published', {
          when: formatDateTime(server.publishedAt, locale),
          name: server.publishedBy ?? '',
        })}
      </>
    );
  }
  return <>{t('settings.widgetEditor.state.standard')}</>;
}

interface PaneProps {
  design: WidgetDesign;
  set: (patch: Partial<WidgetDesign>) => void;
}
type Assets = ReturnType<typeof useWidgetAssets>;

/** A picture tile with a check when chosen (prototype `.wed-lay`). */
function Tile({
  on,
  onClick,
  picture,
  viewBox,
  children,
}: {
  on: boolean;
  onClick: () => void;
  picture: string;
  viewBox: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={onClick}>
      <span className="th">
        {/* A fixed drawing from this file, never user input. */}
        <svg viewBox={viewBox} aria-hidden="true" dangerouslySetInnerHTML={{ __html: picture }} />
        {on ? (
          <i className="vink" aria-hidden="true">
            <Icon name="check" />
          </i>
        ) : null}
      </span>
      {children}
    </button>
  );
}

/** A row of choices (prototype `.wed-seg`). */
function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="wed-f">
      <span className="l" id={id}>
        {label}
      </span>
      <span className="seg wed-seg" role="group" aria-labelledby={id}>
        {options.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
            {text}
          </button>
        ))}
      </span>
    </div>
  );
}

/** A slider with its value (prototype `.wed-lijn`). */
function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="wed-lijn">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output htmlFor={id}>
        {value} {unit}
      </output>
    </div>
  );
}

function LayoutPane({
  design,
  set,
  assets,
  topSlot,
  language,
  readOnly,
  w,
  onTexts,
}: PaneProps & {
  assets: Assets;
  topSlot: RefObject<HTMLDivElement | null>;
  language: Locale;
  readOnly: boolean;
  w: ReturnType<typeof useWidgetDesign>;
  onTexts: () => void;
}) {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  const top = design.top;
  const packages = design.packages;
  const chooseLayout = (layout: WidgetLayout) =>
    set({
      layout,
      packages: { ...packages, ...LAYOUT_PACKAGES[layout] },
      // The atmosphere banner starts with a photo (prototype `wedLayout`).
      top: layout === 'banner' && top.variant === 'logo' ? { ...top, variant: 'photo_above_logo' } : top,
    });
  return (
    <>
      <fieldset className="wde-fields" disabled={readOnly}>
        <div className="card">
          <h3>{t('settings.wed.layout.title')}</h3>
          <div
            className="wed-lay groot"
            role="group"
            aria-label={t('settings.wed.layout.title')}
            style={{ ['--wk' as string]: design.palette.button }}
          >
            {LAYOUTS.map((layout) => (
              <Tile
                key={layout}
                on={design.layout === layout}
                onClick={() => chooseLayout(layout)}
                picture={LAYOUT_PICTURES[layout]}
                viewBox="0 0 64 80"
              >
                {t(`settings.widgetEditor.layout.${layout}`)}
              </Tile>
            ))}
          </div>
          <p className="sub">{t(`settings.wed.layout.about.${design.layout}`)}</p>
        </div>
        <TopCard design={design} set={set} assets={assets} slot={topSlot} />
        <div className="card">
          <h3>{t('settings.wed.photos.title')}</h3>
          <div className="wed-lay fotot" role="group" aria-label={t('settings.wed.photos.title')}>
            {(['none', 'left', 'top'] as const).map((photo) => (
              <Tile
                key={photo}
                on={packages.photo === photo}
                onClick={() => set({ packages: { ...packages, photo } })}
                picture={PHOTO_PICTURES[photo]}
                viewBox="0 0 72 44"
              >
                {t(`settings.widgetEditor.packages.photoAt.${photo}`)}
              </Tile>
            ))}
          </div>
          <Seg
            label={t('settings.wed.photos.placing')}
            value={packages.columns}
            options={[
              [1, t('settings.wed.photos.stacked')],
              [2, t('settings.wed.photos.twoWide')],
            ]}
            onChange={(columns) => set({ packages: { ...packages, columns } })}
          />
          <p className="sub">
            {t('settings.wed.photos.where')}{' '}
            <button type="button" className="btn-text wed-inline" onClick={onTexts}>
              {t('settings.widgetEditor.tabs.texts')}
            </button>
          </p>
        </div>
      </fieldset>
      <button type="button" className="wed-meer" aria-expanded={more} onClick={() => setMore(!more)}>
        {t('settings.wed.more')} <Icon name={more ? 'chevup' : 'chev'} />
      </button>
      {more ? (
        <div className="wed-meerin">
          <div className="card">
            <WidgetEmbedTab design={design} set={set} language={language} readOnly={readOnly} />
          </div>
          <div className="card">
            <QuestionsCard readOnly={readOnly} />
          </div>
          <StartOverCard design={design} w={w} readOnly={readOnly} />
        </div>
      ) : null}
    </>
  );
}

/** The top photo (FEAT-021 behaviour 4; prototype "Bovenfoto"): on or off, its photo, height, crop and the logo's place. */
function TopCard({
  design,
  set,
  assets,
  slot,
}: PaneProps & { assets: Assets; slot: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation();
  const top = design.top;
  const on = top.variant !== 'logo';
  // Switching the photo off and on again brings back the logo's place.
  const [before, setBefore] = useState<WidgetTopVariant>('photo_above_logo');
  const [zoomOpen, setZoomOpen] = useState(false);
  const own = top.zoom !== 100 || top.x !== 50 || ![0, 50, 100].includes(top.y);
  const setTop = (patch: Partial<WidgetDesign['top']>) => set({ top: { ...top, ...patch } });
  return (
    <div className="card">
      <div className="wed-kop">
        <h3>{t('settings.wed.top.title')}</h3>
        <Switch
          label={t('settings.wed.top.show')}
          checked={on}
          onChange={(next) => {
            if (next) setTop({ variant: before === 'logo' ? 'photo_above_logo' : before });
            else {
              setBefore(top.variant);
              setTop({ variant: 'logo' });
            }
          }}
        />
      </div>
      {on ? (
        <>
          <WidgetImageField
            ref={slot}
            label={t('settings.widgetEditor.top.image')}
            value={top.photo}
            assets={assets}
            onChange={(photo) => setTop({ photo })}
          />
          <Range
            label={t('settings.widgetEditor.top.height')}
            value={top.height}
            min={80}
            max={480}
            step={10}
            unit="px"
            onChange={(height) => setTop({ height })}
          />
          <CropSelect top={top} disabled={!top.photo} onChange={(y) => setTop({ y })} />
          {top.photo ? (
            <>
              <button
                type="button"
                className="wed-meer klein"
                aria-expanded={zoomOpen || own}
                onClick={() => setZoomOpen(!(zoomOpen || own))}
              >
                {t('settings.wed.top.zoomMove')} <Icon name={zoomOpen || own ? 'chevup' : 'chev'} />
              </button>
              {zoomOpen || own ? (
                <>
                  <Range
                    label={t('settings.wed.top.zoom')}
                    value={top.zoom}
                    min={100}
                    max={300}
                    step={5}
                    unit="%"
                    onChange={(zoom) => setTop({ zoom })}
                  />
                  <Range
                    label={t('settings.wed.top.x')}
                    value={top.x}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(x) => setTop({ x })}
                  />
                  <Range
                    label={t('settings.wed.top.y')}
                    value={top.y}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(y) => setTop({ y })}
                  />
                  {own ? (
                    <button type="button" className="btn-text" onClick={() => setTop({ zoom: 100, x: 50, y: 50 })}>
                      {t('settings.wed.top.resetCrop')}
                    </button>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          <Seg
            label={t('settings.wed.top.logoPlace')}
            value={top.variant as Exclude<WidgetTopVariant, 'logo'>}
            options={LOGO_PLACES.map((variant) => [variant, t(`settings.wed.top.place.${variant}`)])}
            onChange={(variant) => setTop({ variant })}
          />
        </>
      ) : (
        <p className="sub">{t('settings.wed.top.off')}</p>
      )}
    </div>
  );
}

function CropSelect({
  top,
  disabled,
  onChange,
}: {
  top: WidgetDesign['top'];
  disabled: boolean;
  onChange: (y: number) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const preset = [0, 50, 100].includes(top.y);
  return (
    <div className="wed-lijn">
      <label htmlFor={id}>{t('settings.wed.top.crop')}</label>
      <select id={id} value={top.y} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={0}>{t('settings.wed.top.cropTop')}</option>
        <option value={50}>{t('settings.wed.top.cropMiddle')}</option>
        <option value={100}>{t('settings.wed.top.cropBottom')}</option>
        {preset ? null : <option value={top.y}>{t('settings.wed.top.cropOwn')}</option>}
      </select>
      <span />
    </div>
  );
}

/** "Opnieuw beginnen": back to the published version, or to the standard design. */
function StartOverCard({
  design,
  w,
  readOnly,
}: {
  design: WidgetDesign;
  w: ReturnType<typeof useWidgetDesign>;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<'restore' | 'standard' | null>(null);
  const server = w.server!;
  const canRestore = !readOnly && !w.acting && w.status !== 'stale' && (server.changed || w.waiting);
  const standard = () =>
    w.change({
      ...defaultWidgetDesign({
        accent: design.palette.accent,
        headings: design.font.endsWith('serif') ? 'serif' : 'sans',
        corners: 12,
      }),
      // The words and photos per package stay: they belong to the reservation types.
      packages: {
        ...defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 }).packages,
        items: design.packages.items,
      },
      placement: design.placement,
    });
  return (
    <div className="card">
      <h3>{t('settings.wed.startOver.title')}</h3>
      <p className="sub">{t('settings.wed.startOver.sub')}</p>
      {confirm ? (
        <span className="wde-confirm">
          <span>
            {t(
              confirm === 'restore' ? 'settings.widgetEditor.restoreConfirm' : 'settings.wed.startOver.standardConfirm',
            )}
          </span>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setConfirm(null);
              if (confirm === 'restore') void w.restore();
              else standard();
            }}
          >
            {t('settings.widgetEditor.restoreYes')}
          </button>
          <button type="button" className="btn-quiet" onClick={() => setConfirm(null)}>
            {t('common.cancel')}
          </button>
        </span>
      ) : (
        <span className="wed-rowbtns">
          {canRestore ? (
            <button type="button" className="btn-secondary" onClick={() => setConfirm('restore')}>
              {t('settings.wed.startOver.published')}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-secondary"
            disabled={readOnly || Boolean(w.acting)}
            onClick={() => setConfirm('standard')}
          >
            {t('settings.wed.startOver.standard')}
          </button>
        </span>
      )}
    </div>
  );
}

function BrandingPane({
  design,
  set,
  assets,
  logoSlot,
  target,
  onTarget,
}: PaneProps & {
  assets: Assets;
  logoSlot: RefObject<HTMLDivElement | null>;
  target: 'widget' | 'email';
  onTarget: (target: 'widget' | 'email') => void;
}) {
  const { t } = useTranslation();
  const inEmail = target === 'email';
  const logo = inEmail ? design.email.logo : design.logo;
  const setLogo = (patch: Partial<WidgetDesign['logo']>) =>
    inEmail
      ? set({ email: { ...design.email, logo: { ...design.email.logo, ...patch } } })
      : set({ logo: { ...design.logo, ...patch } });
  const colours = design.palette;
  const ink = buttonTextColour(design);
  const buttonRatio = contrastRatio(colours.button, ink);
  const textRatio = contrastRatio(colours.text ?? SHOWN.text, colours.page ?? SHOWN.page);
  const colour = (key: keyof WidgetDesign['palette'], label: string) => (
    <label key={key}>
      <input
        type="color"
        value={(colours[key] ?? SHOWN[key as keyof typeof SHOWN] ?? '#FFFFFF').toLowerCase()}
        aria-label={label}
        onChange={(e) => set({ palette: { ...colours, [key]: e.target.value.toUpperCase() } })}
      />
      {label}
    </label>
  );
  const fontId = useId();
  return (
    <>
      <div className="card">
        <h3>{t('settings.widgetEditor.logo.title')}</h3>
        <span className="seg wed-seg" role="group" aria-label={t('settings.wed.logo.editing')}>
          {(['widget', 'email'] as const).map((key) => (
            <button key={key} type="button" aria-pressed={target === key} onClick={() => onTarget(key)}>
              {t(`settings.wed.logo.in.${key}`)}
            </button>
          ))}
        </span>
        <p className="sub">{t(inEmail ? 'settings.wed.logo.forEmail' : 'settings.wed.logo.forWidget')}</p>
        <WidgetImageField
          key={target}
          ref={inEmail ? undefined : logoSlot}
          label={inEmail ? t('settings.widgetEditor.email.logoImage') : t('settings.widgetEditor.logo.image')}
          value={logo.image}
          assets={assets}
          onChange={(image) => setLogo({ image })}
        />
        <Range
          label={logo.image ? t('settings.wed.logo.size') : t('settings.wed.logo.nameSize')}
          value={logo.height}
          min={24}
          max={200}
          step={2}
          unit="px"
          onChange={(height) => setLogo({ height })}
        />
        {logo.height !== STANDARD_LOGO_HEIGHT ? (
          <button type="button" className="btn-text" onClick={() => setLogo({ height: STANDARD_LOGO_HEIGHT })}>
            {t('settings.wed.logo.standardSize')}
          </button>
        ) : null}
        <SettingRow
          title={t('settings.widgetEditor.logo.background')}
          hint={t(logo.background ? 'settings.wed.logo.bgOwn' : 'settings.wed.logo.bgNone')}
        >
          <span className="wed-lbg">
            <input
              type="color"
              aria-label={t('settings.widgetEditor.logo.background')}
              value={(logo.background ?? colours.bar ?? SHOWN.bar).toLowerCase()}
              onChange={(e) => setLogo({ background: e.target.value.toUpperCase() })}
            />
            {logo.background ? (
              <button type="button" className="btn-text" onClick={() => setLogo({ background: null })}>
                {t('settings.wed.logo.none')}
              </button>
            ) : null}
          </span>
        </SettingRow>
        <SettingRow title={t('settings.wed.logo.bar')} hint={t('settings.wed.logo.barHint')}>
          <Switch label={t('settings.wed.logo.bar')} checked={logo.bar} onChange={(bar) => setLogo({ bar })} />
        </SettingRow>
        <SettingRow title={t('settings.wed.logo.centred')}>
          <Switch
            label={t('settings.wed.logo.centred')}
            checked={logo.centred}
            onChange={(centred) => setLogo({ centred })}
          />
        </SettingRow>
      </div>
      <div className="card">
        <h3>{t('settings.widgetEditor.colours.title')}</h3>
        <p className="sub">{t('settings.wed.colours.sub')}</p>
        <div className="wed-kl">
          {colour('button', t('settings.wed.colours.button'))}
          {colour('accent', t('settings.wed.colours.accent'))}
          {colour('page', t('settings.wed.colours.page'))}
          {colour('card', t('settings.wed.colours.card'))}
          {colour('text', t('settings.wed.colours.text'))}
          {colour('bar', t('settings.wed.colours.bar'))}
        </div>
        <Seg
          label={t('settings.wed.colours.buttonText')}
          value={design.buttonText}
          options={(['white', 'black', 'auto'] as const).map((key) => [
            key,
            t(`settings.widgetEditor.buttonText.${key}`),
          ])}
          onChange={(buttonText) => set({ buttonText })}
        />
        {buttonRatio < 3 ? (
          <p className="sub wde-warn" role="note">
            {t('settings.wed.colours.buttonLow', { ratio: buttonRatio.toFixed(1) })}
          </p>
        ) : null}
        {textRatio < 4.5 ? (
          <p className="sub wde-warn" role="note">
            {t('settings.wed.colours.textLow', { ratio: textRatio.toFixed(1) })}
          </p>
        ) : null}
      </div>
      <div className="card">
        <h3>{t('settings.wed.font.title')}</h3>
        <div className="wed-f">
          <label htmlFor={fontId}>{t('settings.widgetEditor.shape.font')}</label>
          <select id={fontId} value={design.font} onChange={(e) => set({ font: e.target.value as WidgetFont })}>
            {FONTS.map((font) => (
              <option key={font} value={font}>
                {t(`settings.widgetEditor.fonts.${font}`)}
              </option>
            ))}
          </select>
        </div>
        <Range
          label={t('settings.wed.font.corners')}
          value={design.corners}
          min={0}
          max={24}
          unit="px"
          onChange={(corners) => set({ corners })}
        />
      </div>
    </>
  );
}

/**
 * ZC item 10: the welcome texts with one language changed; an emptied
 * language is left out, and no text at all leaves the field out, so the saved
 * design stays readable by the previous release (Codex finding 1).
 */
function welcomeWith(
  welcome: WidgetDesign['welcome'],
  language: Locale,
  value: string,
): WidgetDesign['welcome'] | undefined {
  const { [language]: _old, ...others } = welcome ?? {};
  const next = value === '' ? others : { ...others, [language]: value };
  return Object.keys(next).length > 0 ? next : undefined;
}

function TextsPane({
  design,
  set,
  assets,
  language,
  onLanguage,
  onEmail,
}: PaneProps & {
  assets: Assets;
  language: Locale;
  onLanguage: (language: Locale) => void;
  onEmail: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const standard = i18n.getFixedT(language);
  const texts = design.texts[language] ?? {};
  const keys: WidgetTextKey[] = design.placement === 'floating' ? [...TEXTS, 'floatingButton'] : TEXTS;
  const identity = design.identity;
  return (
    <>
      <div className="card">
        <h3>{t('settings.wed.name.title')}</h3>
        <label className="field">
          <span>{t('settings.wed.name.name')}</span>
          <input
            value={identity.name ?? ''}
            maxLength={40}
            placeholder={location.name}
            onChange={(e) => set({ identity: { ...identity, name: e.target.value || null } })}
          />
        </label>
        <label className="field">
          <span>{t('settings.wed.name.sub')}</span>
          <input
            value={identity.sub ?? ''}
            maxLength={40}
            placeholder={location.address.town || t('settings.wed.name.subPlaceholder')}
            onChange={(e) => set({ identity: { ...identity, sub: e.target.value || null } })}
          />
        </label>
      </div>
      <div className="card">
        <h3>{t('settings.wed.texts.heading')}</h3>
        <p className="sub">{t('settings.wed.texts.sub')}</p>
        <span className="seg" role="group" aria-label={t('settings.widgetEditor.texts.language')}>
          {SUPPORTED_LOCALES.map((locale) => (
            <button key={locale} type="button" aria-pressed={language === locale} onClick={() => onLanguage(locale)}>
              {t(`language.${locale}`)}
            </button>
          ))}
        </span>
        {keys.map((key) => (
          <label key={key} className="field">
            <span>{t(`settings.wed.texts.${key}`)}</span>
            <input
              lang={language}
              value={texts[key] ?? ''}
              maxLength={key === 'floatingButton' ? 24 : 48}
              placeholder={standard(STANDARD[key])}
              onChange={(e) => set({ texts: { ...design.texts, [language]: { ...texts, [key]: e.target.value } } })}
            />
          </label>
        ))}
        {/* ZC item 10: a free welcome text at the top of the booking page, per language. */}
        <label className="field">
          <span>{t('settings.wed.texts.welcome')}</span>
          <textarea
            lang={language}
            rows={3}
            value={design.welcome?.[language] ?? ''}
            maxLength={WIDGET_WELCOME_MAX}
            placeholder={t('settings.wed.texts.welcomePlaceholder')}
            onChange={(e) => set({ welcome: welcomeWith(design.welcome, language, e.target.value) })}
          />
        </label>
      </div>
      <PackagesCard design={design} set={set} assets={assets} language={language} />
      <EmailTextsCard design={design} set={set} language={language} onFocus={onEmail} />
      <EmailPromotionCard design={design} set={set} language={language} assets={assets} onFocus={onEmail} />
    </>
  );
}

/** Per package (an active reservation type) a photo, a short description and a price. */
function PackagesCard({ design, set, assets, language }: PaneProps & { assets: Assets; language: Locale }) {
  const { t } = useTranslation();
  const scope = useScope();
  const { location } = useCurrent();
  const types = useQuery({
    queryKey: ['reservation-types', scope.locationId],
    queryFn: () => api.reservationTypes(scope),
  });
  const active = (types.data?.items ?? []).filter((type) => type.active);
  const packages = design.packages;
  const setItem = (typeId: string, patch: Partial<WidgetDesign['packages']['items'][string]>) => {
    const current = packages.items[typeId] ?? { description: {}, priceCents: null, photo: null };
    // ZC item 9: "not stated" leaves the price basis out, as it is stored.
    const { priceBasis, ...rest } = { ...current, ...patch };
    const next = priceBasis ? { ...rest, priceBasis } : rest;
    set({ packages: { ...packages, items: { ...packages.items, [typeId]: next } } });
  };
  return (
    <div className="card">
      <h3>{t('settings.widgetEditor.packages.title')}</h3>
      <p className="sub">{t('settings.wed.packages.sub')}</p>
      {types.isPending ? (
        <LoadingState />
      ) : (
        <ul className="wde-pkglist">
          {active.map((type) => {
            const item = packages.items[type.id];
            return (
              <li key={type.id} className="wed-arr" data-package={type.id}>
                <b>{type.name}</b>
                <WidgetImageField
                  label={t('settings.widgetEditor.packages.photoOf', { name: type.name })}
                  value={item?.photo ?? null}
                  assets={assets}
                  onChange={(photo) => setItem(type.id, { photo })}
                />
                {packages.photo === 'none' ? <p className="sub">{t('settings.wed.packages.photosOff')}</p> : null}
                <div className="twee">
                  <label className="field">
                    <span>
                      {t('settings.widgetEditor.packages.description', { language: t(`language.${language}`) })}
                    </span>
                    <input
                      value={item?.description[language] ?? ''}
                      maxLength={200}
                      placeholder={t('settings.wed.packages.optional')}
                      onChange={(e) =>
                        setItem(type.id, { description: { ...(item?.description ?? {}), [language]: e.target.value } })
                      }
                    />
                  </label>
                  <PriceField
                    label={t('settings.widgetEditor.packages.price')}
                    cents={item?.priceCents ?? null}
                    onChange={(priceCents) => setItem(type.id, { priceCents })}
                  />
                  <PriceBasisField
                    value={item?.priceBasis ?? null}
                    disabled={item?.priceCents == null}
                    onChange={(priceBasis) => setItem(type.id, { priceBasis })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="sub">
        {t(active.length ? 'settings.wed.packages.fromTypes' : 'settings.wed.packages.noTypes')}{' '}
        <Link to={`/l/${location.id}/settings/rtypes`}>{t('settings.wed.packages.manage')}</Link>
      </p>
    </div>
  );
}

/** ZC item 9: what the package price is for; "not stated" shows the amount alone. Informational only. */
function PriceBasisField({
  value,
  disabled,
  onChange,
}: {
  value: WidgetPackage['priceBasis'];
  disabled: boolean;
  onChange: (basis: WidgetPackage['priceBasis']) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{t('settings.widgetEditor.packages.priceBasis')}</label>
      <select
        id={id}
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? null : (e.target.value as 'per_person' | 'per_reservation'))}
      >
        <option value="">{t('settings.widgetEditor.packages.basisNone')}</option>
        <option value="per_person">{t('settings.widgetEditor.packages.basisPerPerson')}</option>
        <option value="per_reservation">{t('settings.widgetEditor.packages.basisPerReservation')}</option>
      </select>
    </div>
  );
}

/** A price in euros; empty shows no price. An unreadable amount is marked and not saved. */
function PriceField({
  label,
  cents,
  onChange,
}: {
  label: string;
  cents: number | null;
  onChange: (cents: number | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState(cents === null ? '' : (cents / 100).toFixed(2).replace('.', ','));
  const parse = (value: string): number | null | undefined => {
    const v = value.trim().replace(',', '.');
    if (!v) return null;
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return undefined;
    return Math.round(Number(v) * 100);
  };
  const bad = parse(text) === undefined;
  return (
    <div className={`field wde-price${bad ? ' field-invalid' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <span className="wde-money">
        <span aria-hidden="true">€</span>
        <input
          id={id}
          inputMode="decimal"
          value={text}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? `${id}-error` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const parsed = parse(e.target.value);
            if (parsed !== undefined) onChange(parsed);
          }}
        />
      </span>
      {bad ? (
        <p id={`${id}-error`} className="field-error">
          {t('settings.widgetEditor.packages.priceInvalid')}
        </p>
      ) : null}
    </div>
  );
}

/** ZC item 11: the texts of the "required" switches (literal keys, so the locale check sees them). */
export const REQUIRE_TEXT = {
  widgetRequireOccasion: {
    title: 'settings.widget.widgetRequireOccasion.title',
    hint: 'settings.widget.widgetRequireOccasion.hint',
  },
  widgetRequireNote: {
    title: 'settings.widget.widgetRequireNote.title',
    hint: 'settings.widget.widgetRequireNote.hint',
  },
} as const;

/** The questions the guest form asks (block B22a; SET-003): location settings, saved at once with their own button. */
function QuestionsCard({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const d = useLocationDraft();
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.settings || !d.draft)
    return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const bad = invalidFields(d.error);
  const ask = (
    key:
      | 'widgetAskPhone'
      | 'widgetAskOccasion'
      | 'widgetAskNote'
      | 'widgetAskMarketing'
      | 'widgetShowOffers'
      | 'widgetAskReservationType',
    first = false,
  ) => (
    <SettingRow first={first} title={t(`settings.widget.${key}.title`)} hint={t(`settings.widget.${key}.hint`)}>
      <Switch
        label={t(`settings.widget.${key}.title`)}
        checked={d.draft![key]}
        disabled={readOnly}
        onChange={(v) => d.update({ [key]: v })}
      />
    </SettingRow>
  );
  // ZC item 11: an asked occasion or note can also be required online (off when the server sends nothing).
  const requireRow = (key: 'widgetRequireOccasion' | 'widgetRequireNote') => (
    <SettingRow title={t(REQUIRE_TEXT[key].title)} hint={t(REQUIRE_TEXT[key].hint)}>
      <Switch
        label={t(REQUIRE_TEXT[key].title)}
        checked={d.draft![key] ?? false}
        disabled={readOnly}
        onChange={(v) => d.update({ [key]: v })}
      />
    </SettingRow>
  );
  return (
    <>
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <h3>{t('settings.widget.fields')}</h3>
      <p className="sub">{t('settings.widgetEditor.questionsSub')}</p>
      {ask('widgetAskPhone', true)}
      {ask('widgetAskOccasion')}
      {d.draft.widgetAskOccasion ? requireRow('widgetRequireOccasion') : null}
      {ask('widgetAskNote')}
      {d.draft.widgetAskNote ? requireRow('widgetRequireNote') : null}
      {ask('widgetAskMarketing')}
      {/* widgetFullerTimesHint: hidden until the booking page shows the hint (block B26, DR-111 b). */}
      {ask('widgetShowOffers')}
      {ask('widgetAskReservationType')}
      {bad.has('widgetAskReservationType') ? (
        <p className="field-error">{t('settings.widget.widgetAskReservationType.needed')}</p>
      ) : null}
    </>
  );
}
