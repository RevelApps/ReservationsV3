import type { WidgetCorners, WidgetHeadings, WidgetStyle } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { ErrorState, LoadingState } from '../../ui/States';
import { InheritedRow, invalidFields, SaveBar, SettingRow, Switch } from './controls';
import { useLocationDraft } from './useLocationDraft';

/** The prototype's four styles (WSTYLE); corners rounded to the allowed 8, 12 or 16. */
export const STYLE_PRESETS: Record<WidgetStyle, { accent: string; headings: WidgetHeadings; corners: WidgetCorners }> =
  {
    classic: { accent: '#242222', headings: 'serif', corners: 12 },
    warm: { accent: '#8A7B5A', headings: 'serif', corners: 16 },
    modern: { accent: '#1F1F1C', headings: 'sans', corners: 8 },
    fresh: { accent: '#4D8A8C', headings: 'sans', corners: 12 },
  };
const CORNERS: WidgetCorners[] = [8, 12, 16];

/**
 * The booking widget (block B22a; SET-003; register DR-73 c): the styling
 * inherits from HQ (style, accent colour, headings, corners), the requested
 * fields are the location's own. The public pages of block B37 use these;
 * a required phone is enforced by the public booking API today.
 */
export function WidgetPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const d = useLocationDraft();
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.settings || !d.draft)
    return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const { inherited } = d.settings;
  const o = d.draft.overrides;
  const bad = invalidFields(d.error);
  const style = o.widgetStyle ?? inherited.widgetStyle.organisation;
  const accent = o.widgetAccent ?? inherited.widgetAccent.organisation;
  const headings = o.widgetHeadings ?? inherited.widgetHeadings.organisation;
  const corners = o.widgetCorners ?? inherited.widgetCorners.organisation;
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
    <div className="modegrid">
      <div className="edcard setcard">
        <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
        <div className="edtitle">
          <h2>{t('settings.widget.title')}</h2>
          <p className="meta">{t('settings.widget.meta')}</p>
        </div>
        <div className="pbody">
          <div className="edsec">
            <h3>{t('settings.widget.look')}</h3>
            <p className="sub">{t('settings.widget.lookSub')}</p>
            <InheritedRow
              first
              title={t('settings.widget.style')}
              inherited={inherited.widgetStyle}
              override={o.widgetStyle}
              onOverride={(v) => d.override(v === null ? { widgetStyle: null } : { widgetStyle: v })}
              format={(v) => t(`settings.widget.styles.${v}`)}
              disabled={readOnly}
              editor={(value) => (
                <span className="seg" role="group" aria-label={t('settings.widget.style')}>
                  {(Object.keys(STYLE_PRESETS) as WidgetStyle[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={value === key}
                      disabled={readOnly}
                      onClick={() =>
                        d.override({
                          widgetStyle: key,
                          widgetAccent: STYLE_PRESETS[key].accent,
                          widgetHeadings: STYLE_PRESETS[key].headings,
                          widgetCorners: STYLE_PRESETS[key].corners,
                        })
                      }
                    >
                      {t(`settings.widget.styles.${key}`)}
                    </button>
                  ))}
                </span>
              )}
            />
            <InheritedRow
              title={t('settings.widget.accent')}
              inherited={inherited.widgetAccent}
              override={o.widgetAccent}
              onOverride={(v) => d.override({ widgetAccent: v })}
              format={(v) => v}
              disabled={readOnly}
              editor={(value, set) => (
                <input
                  type="color"
                  aria-label={t('settings.widget.accent')}
                  aria-invalid={bad.has('overrides.widgetAccent') || undefined}
                  value={value}
                  disabled={readOnly}
                  onChange={(e) => set(e.target.value.toUpperCase())}
                />
              )}
            />
            <InheritedRow
              title={t('settings.widget.headings')}
              inherited={inherited.widgetHeadings}
              override={o.widgetHeadings}
              onOverride={(v) => d.override({ widgetHeadings: v })}
              format={(v) => t(`settings.widget.headingsOptions.${v}`)}
              disabled={readOnly}
              editor={(value, set) => (
                <span className="seg" role="group" aria-label={t('settings.widget.headings')}>
                  {(['serif', 'sans'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={value === key}
                      disabled={readOnly}
                      onClick={() => set(key)}
                    >
                      {t(`settings.widget.headingsOptions.${key}`)}
                    </button>
                  ))}
                </span>
              )}
            />
            <InheritedRow
              title={t('settings.widget.corners')}
              inherited={inherited.widgetCorners}
              override={o.widgetCorners}
              onOverride={(v) => d.override({ widgetCorners: v })}
              format={(v) => `${v} px`}
              disabled={readOnly}
              editor={(value, set) => (
                <span className="seg" role="group" aria-label={t('settings.widget.corners')}>
                  {CORNERS.map((c) => (
                    <button key={c} type="button" aria-pressed={value === c} disabled={readOnly} onClick={() => set(c)}>
                      {c} px
                    </button>
                  ))}
                </span>
              )}
            />
          </div>
          <div className="edsec">
            <h3>{t('settings.widget.fields')}</h3>
            <p className="sub">{t('settings.widget.fieldsSub')}</p>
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
        </div>
        <div className="pfoot">
          <span className="mtd">{t('settings.widget.foot')}</span>
        </div>
      </div>
      <aside className="edcard setcard" aria-label={t('settings.widget.preview')}>
        <div className="edtitle">
          <h2>{t('settings.widget.preview')}</h2>
          <p className="meta">{t(`settings.widget.styles.${style}`)}</p>
        </div>
        <div className="pbody">
          <div
            className="wprev"
            style={{ borderRadius: corners, ['--wacc' as string]: accent }}
            data-headings={headings}
          >
            <b className="wprev-h">{t('settings.widget.previewTitle')}</b>
            <span className="wprev-chip" style={{ borderRadius: corners / 2 }}>
              19:00
            </span>
            <span className="wprev-chip" style={{ borderRadius: corners / 2 }}>
              19:15
            </span>
            <span className="wprev-btn" style={{ borderRadius: corners / 1.5 }}>
              {t('settings.widget.previewBook')}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
