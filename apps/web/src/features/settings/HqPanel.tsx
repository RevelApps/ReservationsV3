import type { OrganisationSettings, UpdateOrganisationSettingsRequest, WidgetStyle } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useHqCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ProductsPanel } from '../gift-cards/ProductsPanel';
import { DownloadDataCard } from '../hq/DownloadData';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, SaveBar, SettingRow } from './controls';
import { OfferEditor, OfferList, useOfferSummary } from './OffersPanel';
import { useOrganisationSettings, useSettingsMutation } from './queries';
import { TemplatesCard } from './TemplatesCard';
import { STYLE_PRESETS } from './WidgetPanel';

function bodyOf(s: OrganisationSettings): UpdateOrganisationSettingsRequest {
  const { organisationId: _o, ...rest } = s;
  return rest;
}

/**
 * HQ's defaults (block B22a; HQ-003; register DR-72 b): the values every
 * location of the organisation follows until it sets its own — minimum
 * notice, horizon, online maximum party, cancellation window and the widget
 * styling — HQ's offers, which reach every location, and HQ's e-mail texts
 * (block B22b; DR-74 g), which every location without its own text uses, and
 * the gift cards and packages shared with every location (FEAT-025, DR-171 d). Only for an
 * organisation membership with settings.modify; the server checks it.
 */
export function HqPanel() {
  return (
    <div className="setstack">
      <DefaultsCard />
      <HqOffersCard />
      <HqGiftCardsCard />
      <HqTemplatesCard />
      <DownloadDataCard />
    </div>
  );
}

function DefaultsCard() {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useOrganisationSettings();
  const [draft, setDraft] = useState<UpdateOrganisationSettingsRequest | null>(() =>
    query.data ? bodyOf(query.data) : null,
  );
  // Fresh data from the server replaces the draft (adjusting state while rendering).
  const [seen, setSeen] = useState(query.data);
  if (seen !== query.data) {
    setSeen(query.data);
    if (query.data) setDraft(bodyOf(query.data));
  }
  const save = useSettingsMutation((body: UpdateOrganisationSettingsRequest) =>
    api.updateOrganisationSettings(scope.organisationId, body),
  );
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data || !draft)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(bodyOf(query.data));
  const bad = invalidFields(save.error);
  const set = (change: Partial<UpdateOrganisationSettingsRequest>) => setDraft({ ...draft, ...change });
  const num = (
    key: 'leadMinutes' | 'horizonDays' | 'onlineMaxParty' | 'cancelHours',
    unit: string,
    min: number,
    max: number,
  ) => (
    <NumberInput
      label={t(`settings.avail.${key}.title`)}
      value={draft[key]}
      min={min}
      max={max}
      unit={unit}
      invalid={bad.has(key)}
      onChange={(v) => set({ [key]: v ?? min })}
    />
  );
  return (
    <div className="edcard setcard">
      <SaveBar
        dirty={dirty}
        saving={save.isPending}
        onSave={() => save.mutate(draft)}
        onReset={() => setDraft(bodyOf(query.data))}
      />
      <div className="edtitle">
        <h2>{t('settings.hq.title')}</h2>
        <p className="meta">{t('settings.hq.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.avail.online')}</h3>
          <SettingRow first title={t('settings.avail.leadMinutes.title')} hint={t('settings.avail.leadMinutes.hint')}>
            {num('leadMinutes', t('settings.units.min'), 0, 10080)}
          </SettingRow>
          <SettingRow title={t('settings.avail.horizonDays.title')}>
            {num('horizonDays', t('settings.units.daysShort'), 0, 730)}
          </SettingRow>
          <SettingRow title={t('settings.avail.onlineMaxParty.title')}>
            {num('onlineMaxParty', t('settings.units.guestsShort'), 1, 1000)}
          </SettingRow>
          <SettingRow title={t('settings.avail.cancelHours.title')}>
            {num('cancelHours', t('settings.units.hoursShort'), 0, 720)}
          </SettingRow>
        </div>
        <div className="edsec">
          <h3>{t('settings.widget.look')}</h3>
          <SettingRow first title={t('settings.widget.style')}>
            <span className="seg" role="group" aria-label={t('settings.widget.style')}>
              {(Object.keys(STYLE_PRESETS) as WidgetStyle[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={draft.widgetStyle === key}
                  onClick={() =>
                    set({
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
          </SettingRow>
          <SettingRow title={t('settings.widget.accent')}>
            <input
              type="color"
              aria-label={t('settings.widget.accent')}
              value={draft.widgetAccent}
              onChange={(e) => set({ widgetAccent: e.target.value.toUpperCase() })}
            />
          </SettingRow>
          <SettingRow title={t('settings.widget.headings')}>
            <span className="seg" role="group" aria-label={t('settings.widget.headings')}>
              {(['serif', 'sans'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={draft.widgetHeadings === key}
                  onClick={() => set({ widgetHeadings: key })}
                >
                  {t(`settings.widget.headingsOptions.${key}`)}
                </button>
              ))}
            </span>
          </SettingRow>
          <SettingRow title={t('settings.widget.corners')}>
            <span className="seg" role="group" aria-label={t('settings.widget.corners')}>
              {([8, 12, 16] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={draft.widgetCorners === c}
                  onClick={() => set({ widgetCorners: c })}
                >
                  {c} px
                </button>
              ))}
            </span>
          </SettingRow>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.hq.foot')}</span>
      </div>
    </div>
  );
}

function HqOffersCard() {
  const { t } = useTranslation();
  const scope = useScope();
  const summary = useOfferSummary();
  const query = useQuery({
    queryKey: ['settings', 'org', scope.organisationId, 'offers'],
    queryFn: () => api.hqOffers(scope.organisationId),
  });
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const offers = query.data.items;
  const current = selected === 'new' ? null : (offers.find((o) => o.id === selected) ?? null);
  return (
    <>
      <div className="screenhead">
        <div>
          <h2 className="t-h2">{t('settings.hq.offers')}</h2>
          <p className="sub">{t('settings.hq.offersSub')}</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
          {t('settings.offers.add')} <Icon name="plus" />
        </button>
      </div>
      <div className="modegrid">
        <OfferList offers={offers} selected={selected} onSelect={setSelected} summary={summary} />
      </div>
      {selected !== null ? (
        <SlideOver label={t('settings.hq.offers')} onClose={() => setSelected(null)}>
          <OfferEditor
            key={selected === 'new' ? 'new' : selected}
            offer={current}
            readOnly={false}
            target="hq"
            onCreated={(id) => setSelected(id)}
            onClose={() => setSelected(null)}
          />
        </SlideOver>
      ) : null}
    </>
  );
}

/**
 * FEAT-025 § 3.1 (DR-171 d): gift cards and packages HQ shares with every
 * location — the location's own list and editor with `target="hq"`, without
 * the reservation type. Only with giftcard.manage held for the organisation.
 */
function HqGiftCardsCard() {
  const { t } = useTranslation();
  const can = useHqCan();
  if (!can('giftcard.manage')) return null;
  return (
    <section aria-labelledby="hq-gift-cards">
      <div className="screenhead">
        <div>
          <h2 className="t-h2" id="hq-gift-cards">
            {t('gc.hq.title')}
          </h2>
          <p className="sub">{t('gc.hq.sub')}</p>
        </div>
      </div>
      <ProductsPanel readOnly={false} target="hq" />
    </section>
  );
}

function HqTemplatesCard() {
  const scope = useScope();
  const query = useQuery({
    queryKey: ['settings', 'org', scope.organisationId, 'templates'],
    queryFn: () => api.hqNotificationTemplates(scope.organisationId),
  });
  return (
    <TemplatesCard
      level="organisation"
      query={query}
      readOnly={false}
      save={(key, locale, body) => api.saveHqNotificationTemplate(scope.organisationId, key, locale, body)}
      revert={(key, locale) => api.revertHqNotificationTemplate(scope.organisationId, key, locale)}
    />
  );
}
