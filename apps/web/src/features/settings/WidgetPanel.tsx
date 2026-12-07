import {
  buttonTextColour,
  contrastRatio,
  HexColour,
  type Locale,
  SUPPORTED_LOCALES,
  type WidgetDesign,
  type WidgetFont,
  type WidgetLayout,
  type WidgetCorners,
  type WidgetHeadings,
  type WidgetStyle,
  type WidgetTextKey,
  type WidgetTopVariant,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/i18n';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, SaveBar, SettingRow, Switch } from './controls';
import type { EditSlot } from '../public-booking/widget-images';
import { useLocationDraft } from './useLocationDraft';
import { useWidgetAssets } from './useWidgetAssets';
import { useWidgetDesign } from './useWidgetDesign';
import { WidgetEmailPreview } from './WidgetEmailPreview';
import { WidgetEmailTab } from './WidgetEmailTab';
import { WidgetEmbedTab } from './WidgetEmbedTab';
import { WidgetImageField } from './WidgetImageField';
import { WidgetPreview } from './WidgetPreview';

/** The prototype's four styles (WSTYLE), HQ's defaults for a new location's design (HqPanel). */
export const STYLE_PRESETS: Record<WidgetStyle, { accent: string; headings: WidgetHeadings; corners: WidgetCorners }> =
  {
    classic: { accent: '#242222', headings: 'serif', corners: 12 },
    warm: { accent: '#8A7B5A', headings: 'serif', corners: 16 },
    modern: { accent: '#1F1F1C', headings: 'sans', corners: 8 },
    fresh: { accent: '#4D8A8C', headings: 'sans', corners: 12 },
  };

type Tab = 'layout' | 'branding' | 'texts' | 'embed' | 'questions';
const TABS: Tab[] = ['layout', 'branding', 'texts', 'embed', 'questions'];
const LAYOUTS: WidgetLayout[] = ['compact', 'cards', 'banner'];
const FONTS: WidgetFont[] = ['sans', 'classic_serif', 'modern_serif', 'geometric'];
const TOPS: WidgetTopVariant[] = ['logo', 'logo_above_photo', 'photo', 'photo_above_logo', 'logo_on_edge'];
const TEXTS: WidgetTextKey[] = ['title', 'packageQuestion', 'timesHeading', 'button', 'floatingButton'];
const STANDARD: Record<WidgetTextKey, string> = {
  title: 'pub.party.title',
  packageQuestion: 'pub.type.label',
  timesHeading: 'pub.time.label',
  button: 'pub.date.choose',
  floatingButton: 'pub.date.choose',
};

/**
 * The widget editor (FEAT-021; register DR-146, DR-157): the editor on the
 * left, the real booking page as a live preview on the right, each scrolling
 * on its own. Every change is saved as a draft a moment later; guests see it
 * only after Publish; Restore returns the draft to what guests see. The
 * questions the form asks are location settings, saved with their own button.
 * On a phone the editor is not offered (FEAT-017).
 */
export function WidgetPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const w = useWidgetDesign();
  const [tab, setTab] = useState<Tab>('layout');
  // FEAT-022 behaviour 1: the settings shown apply to the widget or to the confirmation e-mail.
  const [target, setTarget] = useState<'widget' | 'email'>('widget');
  const [language, setLanguage] = useState<Locale>((i18n.resolvedLanguage ?? 'nl') as Locale);
  const [confirmRestore, setConfirmRestore] = useState(false);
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
            setTab('branding');
          },
    }),
    [assets.url, readOnly],
  );
  // After the Branding tab is drawn, the clicked part's field gets the focus.
  useEffect(() => {
    const slot = focusNext.current;
    const target = slot === 'logo' ? logoSlot.current : slot === 'top' ? topSlot.current : null;
    if (!target) return;
    focusNext.current = null;
    target.scrollIntoView?.({ block: 'center' });
    target.focus({ preventScroll: true });
  });

  if (w.query.isPending) return <LoadingState />;
  if (w.query.isError || !w.design || !w.server)
    return <ErrorState error={w.query.error} onRetry={() => void w.query.refetch()} />;
  const design = w.design;
  const server = w.server;
  const set = (patch: Partial<WidgetDesign>) => w.change({ ...design, ...patch });
  const canPublish =
    !readOnly && !w.acting && w.status !== 'stale' && (server.changed || w.waiting || !server.everPublished);
  const canRestore = !readOnly && !w.acting && w.status !== 'stale' && (server.changed || w.waiting);

  return (
    <div className="wde-wrap">
      <div className="wde">
        <p className="wde-phone-note" role="note">
          {t('settings.widgetEditor.phone')}
        </p>
        <div className="wde-edit edcard setcard">
          <div className="wde-bar">
            <span className={`wde-status${w.status === 'stale' || w.status === 'failed' ? ' bad' : ''}`} role="status">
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
            <span className="wde-actions">
              {confirmRestore ? (
                <span className="wde-confirm">
                  <span>{t('settings.widgetEditor.restoreConfirm')}</span>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setConfirmRestore(false);
                      void w.restore();
                    }}
                  >
                    {t('settings.widgetEditor.restoreYes')}
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setConfirmRestore(false)}>
                    {t('common.cancel')}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn-quiet"
                  disabled={!canRestore}
                  onClick={() => setConfirmRestore(true)}
                >
                  {t('settings.widgetEditor.restore')}
                </button>
              )}
              <button type="button" className="btn-primary" disabled={!canPublish} onClick={() => void w.publish()}>
                {w.acting === 'publish' ? t('settings.widgetEditor.publishing') : t('settings.widgetEditor.publish')}
              </button>
            </span>
          </div>
          <p className="wde-meta">{t('settings.widgetEditor.meta')}</p>
          <span className="seg wde-target" role="group" aria-label={t('settings.widgetEditor.target.label')}>
            {(['widget', 'email'] as const).map((key) => (
              <button key={key} type="button" aria-pressed={target === key} onClick={() => setTarget(key)}>
                {t(`settings.widgetEditor.target.${key}`)}
              </button>
            ))}
          </span>
          {target === 'email' ? (
            <div className="pbody">
              <fieldset className="wde-fields" disabled={readOnly}>
                <WidgetEmailTab
                  design={design}
                  set={set}
                  language={language}
                  onLanguage={setLanguage}
                  assets={assets}
                />
              </fieldset>
            </div>
          ) : (
            <>
              <div className="wde-tabs" role="tablist" aria-label={t('settings.widget.title')}>
                {TABS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    id={`${id}-tab-${key}`}
                    aria-selected={tab === key}
                    aria-controls={`${id}-panel`}
                    className={tab === key ? 'on' : ''}
                    onClick={() => setTab(key)}
                  >
                    {t(`settings.widgetEditor.tabs.${key}`)}
                  </button>
                ))}
              </div>
              <div className="pbody" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`}>
                <fieldset className="wde-fields" disabled={readOnly}>
                  {tab === 'layout' ? (
                    <LayoutTab design={design} set={set} language={language} assets={assets} />
                  ) : null}
                  {tab === 'branding' ? (
                    <BrandingTab design={design} set={set} assets={assets} logoSlot={logoSlot} topSlot={topSlot} />
                  ) : null}
                  {tab === 'texts' ? (
                    <TextsTab design={design} set={set} language={language} onLanguage={setLanguage} />
                  ) : null}
                </fieldset>
                {tab === 'embed' ? (
                  <WidgetEmbedTab design={design} set={set} language={language} readOnly={readOnly} />
                ) : null}
                {tab === 'questions' ? <QuestionsTab readOnly={readOnly} /> : null}
              </div>
            </>
          )}
        </div>
        {target === 'email' ? (
          <WidgetEmailPreview language={language} version={server.version} />
        ) : (
          <WidgetPreview design={design} language={language} images={images} />
        )}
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

interface TabProps {
  design: WidgetDesign;
  set: (patch: Partial<WidgetDesign>) => void;
}
type Assets = ReturnType<typeof useWidgetAssets>;

function LayoutTab({ design, set, language, assets }: TabProps & { language: Locale; assets: Assets }) {
  const { t } = useTranslation();
  const scope = useScope();
  const types = useQuery({
    queryKey: ['reservation-types', scope.locationId],
    queryFn: () => api.reservationTypes(scope),
  });
  const active = (types.data?.items ?? []).filter((type) => type.active);
  const packages = design.packages;
  const setItem = (typeId: string, patch: Partial<WidgetDesign['packages']['items'][string]>) => {
    const current = packages.items[typeId] ?? { description: {}, priceCents: null, photo: null };
    set({ packages: { ...packages, items: { ...packages.items, [typeId]: { ...current, ...patch } } } });
  };
  return (
    <>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.layout.title')}</h3>
        <div className="wde-thumbs" role="group" aria-label={t('settings.widgetEditor.layout.title')}>
          {LAYOUTS.map((layout) => (
            <button
              key={layout}
              type="button"
              className="wde-thumb"
              aria-pressed={design.layout === layout}
              onClick={() => set({ layout })}
            >
              <span className={`wde-pic wde-pic-${layout}`} aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>{t(`settings.widgetEditor.layout.${layout}`)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.packages.title')}</h3>
        <p className="sub">{t('settings.widgetEditor.packages.sub')}</p>
        <SettingRow first title={t('settings.widgetEditor.packages.columns')}>
          <span className="seg" role="group" aria-label={t('settings.widgetEditor.packages.columns')}>
            {([1, 2] as const).map((columns) => (
              <button
                key={columns}
                type="button"
                aria-pressed={packages.columns === columns}
                onClick={() => set({ packages: { ...packages, columns } })}
              >
                {t('settings.widgetEditor.packages.columnCount', { count: columns })}
              </button>
            ))}
          </span>
        </SettingRow>
        <SettingRow title={t('settings.widgetEditor.packages.photo')}>
          <span className="seg" role="group" aria-label={t('settings.widgetEditor.packages.photo')}>
            {(['left', 'top', 'none'] as const).map((photo) => (
              <button
                key={photo}
                type="button"
                aria-pressed={packages.photo === photo}
                onClick={() => set({ packages: { ...packages, photo } })}
              >
                {t(`settings.widgetEditor.packages.photoAt.${photo}`)}
              </button>
            ))}
          </span>
        </SettingRow>
        {types.isPending ? (
          <LoadingState />
        ) : active.length === 0 ? (
          <p className="sub">{t('settings.widgetEditor.packages.none')}</p>
        ) : (
          <ul className="wde-pkglist">
            {active.map((type) => {
              const item = packages.items[type.id];
              return (
                <li key={type.id}>
                  <b>{type.name}</b>
                  <label className="field">
                    <span>
                      {t('settings.widgetEditor.packages.description', { language: t(`language.${language}`) })}
                    </span>
                    <input
                      value={item?.description[language] ?? ''}
                      maxLength={200}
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
                  {packages.photo === 'none' ? null : (
                    <WidgetImageField
                      label={t('settings.widgetEditor.packages.photoOf', { name: type.name })}
                      value={item?.photo ?? null}
                      assets={assets}
                      onChange={(photo) => setItem(type.id, { photo })}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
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

function BrandingTab({
  design,
  set,
  assets,
  logoSlot,
  topSlot,
}: TabProps & {
  assets: Assets;
  logoSlot: RefObject<HTMLDivElement | null>;
  topSlot: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const colours = design.palette;
  const setColour = (key: keyof WidgetDesign['palette'], value: string | null) =>
    set({ palette: { ...colours, [key]: value } });
  const logo = design.logo;
  const ink = buttonTextColour(design);
  const ratio = contrastRatio(colours.button, ink);
  return (
    <>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.logo.title')}</h3>
        <WidgetImageField
          ref={logoSlot}
          label={t('settings.widgetEditor.logo.image')}
          value={logo.image}
          assets={assets}
          onChange={(image) => set({ logo: { ...logo, image } })}
        />
        <SettingRow first title={t('settings.widgetEditor.logo.height')}>
          <span className="wde-range">
            <input
              type="range"
              min={24}
              max={96}
              step={2}
              value={logo.height}
              aria-label={t('settings.widgetEditor.logo.height')}
              onChange={(e) => set({ logo: { ...logo, height: Number(e.target.value) } })}
            />
            <output>{logo.height} px</output>
          </span>
        </SettingRow>
        <ColourField
          label={t('settings.widgetEditor.logo.background')}
          value={logo.background}
          standard={t('settings.widgetEditor.logo.sameAsButton')}
          onChange={(background) => set({ logo: { ...logo, background } })}
        />
        <SettingRow title={t('settings.widgetEditor.logo.bar')}>
          <Switch
            label={t('settings.widgetEditor.logo.bar')}
            checked={logo.bar}
            onChange={(bar) => set({ logo: { ...logo, bar } })}
          />
        </SettingRow>
        <SettingRow title={t('settings.widgetEditor.logo.centred')}>
          <Switch
            label={t('settings.widgetEditor.logo.centred')}
            checked={logo.centred}
            onChange={(centred) => set({ logo: { ...logo, centred } })}
          />
        </SettingRow>
      </div>
      <TopSection design={design} set={set} assets={assets} slot={topSlot} />
      <div className="edsec">
        <h3>{t('settings.widgetEditor.colours.title')}</h3>
        <ColourField
          label={t('settings.widgetEditor.colours.button')}
          value={colours.button}
          onChange={(v) => setColour('button', v ?? colours.button)}
        />
        <ColourField
          label={t('settings.widgetEditor.colours.accent')}
          value={colours.accent}
          onChange={(v) => setColour('accent', v ?? colours.accent)}
        />
        {(['page', 'card', 'text', 'heading'] as const).map((key) => (
          <ColourField
            key={key}
            label={t(`settings.widgetEditor.colours.${key}`)}
            value={colours[key]}
            standard={t('settings.widgetEditor.colours.standard')}
            onChange={(v) => setColour(key, v)}
          />
        ))}
        <SettingRow
          title={t('settings.widgetEditor.buttonText.title')}
          hint={
            <span className={ratio < 4.5 ? 'wde-warn' : undefined}>
              {t(ratio < 4.5 ? 'settings.widgetEditor.buttonText.low' : 'settings.widgetEditor.buttonText.ratio', {
                ratio: ratio.toFixed(1),
              })}
            </span>
          }
        >
          <span className="seg" role="group" aria-label={t('settings.widgetEditor.buttonText.title')}>
            {(['white', 'black', 'auto'] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={design.buttonText === key}
                onClick={() => set({ buttonText: key })}
              >
                {t(`settings.widgetEditor.buttonText.${key}`)}
              </button>
            ))}
          </span>
        </SettingRow>
      </div>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.shape.title')}</h3>
        <SettingRow first title={t('settings.widgetEditor.shape.corners')}>
          <span className="wde-range">
            <input
              type="range"
              min={0}
              max={24}
              value={design.corners}
              aria-label={t('settings.widgetEditor.shape.corners')}
              onChange={(e) => set({ corners: Number(e.target.value) })}
            />
            <output>{design.corners} px</output>
          </span>
        </SettingRow>
        <div className="wde-thumbs wde-fonts" role="group" aria-label={t('settings.widgetEditor.shape.font')}>
          {FONTS.map((font) => (
            <button
              key={font}
              type="button"
              className="wde-thumb"
              aria-pressed={design.font === font}
              onClick={() => set({ font })}
            >
              <span className="wde-aa" data-font={font} aria-hidden="true">
                Aa
              </span>
              <span>{t(`settings.widgetEditor.fonts.${font}`)}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The top of the widget (FEAT-021 behaviour 4): logo and/or photo, the band's height, zoom and focus point. */
function TopSection({
  design,
  set,
  assets,
  slot,
}: TabProps & { assets: Assets; slot: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation();
  const top = design.top;
  const range = (key: 'height' | 'zoom' | 'x' | 'y', min: number, max: number, unit: string) => (
    <SettingRow title={t(`settings.widgetEditor.top.${key}`)}>
      <span className="wde-range">
        <input
          type="range"
          min={min}
          max={max}
          value={top[key]}
          aria-label={t(`settings.widgetEditor.top.${key}`)}
          onChange={(e) => set({ top: { ...top, [key]: Number(e.target.value) } })}
        />
        <output>
          {top[key]} {unit}
        </output>
      </span>
    </SettingRow>
  );
  return (
    <div className="edsec">
      <h3>{t('settings.widgetEditor.top.title')}</h3>
      <div className="wde-thumbs wde-tops" role="group" aria-label={t('settings.widgetEditor.top.title')}>
        {TOPS.map((variant) => (
          <button
            key={variant}
            type="button"
            className="wde-thumb"
            aria-pressed={top.variant === variant}
            onClick={() => set({ top: { ...top, variant } })}
          >
            <span className={`wde-pic wde-top-${variant}`} aria-hidden="true">
              <i />
              <i />
            </span>
            <span>{t(`settings.widgetEditor.top.${variant}`)}</span>
          </button>
        ))}
      </div>
      {top.variant === 'logo' ? null : (
        <>
          <WidgetImageField
            ref={slot}
            label={t('settings.widgetEditor.top.image')}
            value={top.photo}
            assets={assets}
            onChange={(photo) => set({ top: { ...top, photo } })}
          />
          {range('height', 80, 320, 'px')}
          {range('zoom', 100, 300, '%')}
          {range('x', 0, 100, '%')}
          {range('y', 0, 100, '%')}
        </>
      )}
    </div>
  );
}

/**
 * A colour as #RRGGBB, with a picker. A typed value that is not a colour gets
 * a red border and a message, and is not saved. With `standard`, the colour
 * may be left to the page theme (null).
 */
function ColourField({
  label,
  value,
  standard,
  onChange,
}: {
  label: string;
  value: string | null;
  standard?: string;
  onChange: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState(value ?? '');
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value ?? '');
  }
  const bad = text.trim() !== '' && !HexColour.safeParse(text.trim()).success;
  const missing = !standard && text.trim() === '';
  const commit = (next: string) => {
    setText(next);
    const v = next.trim();
    if (v === '' && standard) onChange(null);
    else if (HexColour.safeParse(v).success) onChange(v.toUpperCase());
  };
  return (
    <div className={`linkrow setrow wde-colour${bad || missing ? ' field-invalid' : ''}`}>
      <label htmlFor={id} className="lbl">
        {label}
      </label>
      <span className="wde-colourin">
        <input
          type="color"
          aria-label={label}
          tabIndex={-1}
          value={value ?? '#FFFFFF'}
          onChange={(e) => commit(e.target.value.toUpperCase())}
        />
        <input
          id={id}
          value={text}
          maxLength={7}
          placeholder={standard ?? '#RRGGBB'}
          spellCheck={false}
          aria-invalid={bad || missing || undefined}
          aria-required={!standard || undefined}
          aria-describedby={bad || missing ? `${id}-error` : undefined}
          onChange={(e) => commit(e.target.value)}
        />
        {standard && value !== null ? (
          <button type="button" className="btn-text" onClick={() => commit('')}>
            {t('settings.widgetEditor.colours.reset')}
          </button>
        ) : null}
      </span>
      {bad || missing ? (
        <p id={`${id}-error`} className="field-error">
          {t(missing ? 'settings.widgetEditor.colours.required' : 'settings.widgetEditor.colours.invalid')}
        </p>
      ) : null}
    </div>
  );
}

function TextsTab({
  design,
  set,
  language,
  onLanguage,
}: TabProps & { language: Locale; onLanguage: (language: Locale) => void }) {
  const { t, i18n } = useTranslation();
  const standard = i18n.getFixedT(language);
  const texts = design.texts[language] ?? {};
  return (
    <div className="edsec">
      <h3>{t('settings.widgetEditor.texts.heading')}</h3>
      <p className="sub">{t('settings.widgetEditor.texts.sub')}</p>
      <span className="seg" role="group" aria-label={t('settings.widgetEditor.texts.language')}>
        {SUPPORTED_LOCALES.map((locale) => (
          <button key={locale} type="button" aria-pressed={language === locale} onClick={() => onLanguage(locale)}>
            {t(`language.${locale}`)}
          </button>
        ))}
      </span>
      {TEXTS.map((key) => (
        <label key={key} className="field">
          <span>{t(`settings.widgetEditor.texts.${key}`)}</span>
          <input
            lang={language}
            value={texts[key] ?? ''}
            maxLength={80}
            placeholder={standard(STANDARD[key])}
            onChange={(e) => set({ texts: { ...design.texts, [language]: { ...texts, [key]: e.target.value } } })}
          />
        </label>
      ))}
    </div>
  );
}

/** The questions the guest form asks (block B22a; SET-003): location settings, saved at once with their own button. */
function QuestionsTab({ readOnly }: { readOnly: boolean }) {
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
  return (
    <div className="edsec">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <h3>{t('settings.widget.fields')}</h3>
      <p className="sub">{t('settings.widgetEditor.questionsSub')}</p>
      {ask('widgetAskPhone', true)}
      {ask('widgetAskOccasion')}
      {ask('widgetAskNote')}
      {ask('widgetAskMarketing')}
      {/* widgetFullerTimesHint: hidden until the booking page shows the hint (block B26, DR-111 b). */}
      {ask('widgetShowOffers')}
      {ask('widgetAskReservationType')}
      {bad.has('widgetAskReservationType') ? (
        <p className="field-error">{t('settings.widget.widgetAskReservationType.needed')}</p>
      ) : null}
    </div>
  );
}
