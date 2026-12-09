import type { CreateOfferRequest, Offer, OfferTranslations } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, Switch, TextInput, WEEKDAYS } from './controls';
import { useOffers, useSettingsMutation } from './queries';
import { TranslationFields } from './TranslationFields';

type Draft = CreateOfferRequest & {
  id?: string;
  version?: number;
  archived?: boolean;
  translations?: OfferTranslations;
};

const BLANK: Draft = {
  name: '',
  description: '',
  weekdays: [],
  fromTime: null,
  toTime: null,
  minParty: 1,
  maxParty: null,
  validFrom: null,
  validTo: null,
  active: true,
  online: true,
};

/** When an offer applies, in words (days · window · party · period). */
export function useOfferSummary() {
  const { t } = useTranslation();
  return (o: Pick<Offer, 'weekdays' | 'fromTime' | 'toTime' | 'minParty' | 'maxParty' | 'validFrom' | 'validTo'>) =>
    [
      o.weekdays.length === 0
        ? t('settings.offers.everyDay')
        : o.weekdays.map((d) => t(`settings.days.short.${d}`)).join(' '),
      o.fromTime && o.toTime ? `${o.fromTime}–${o.toTime}` : t('settings.offers.allDay'),
      o.maxParty
        ? t('settings.offers.partyRange', { min: o.minParty, max: o.maxParty })
        : t('settings.offers.partyFrom', { min: o.minParty }),
      o.validFrom || o.validTo ? `${o.validFrom ?? '…'} – ${o.validTo ?? '…'}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
}

/**
 * Offers (block B22a; SET-004; register DR-73 c, interpretation 2): the
 * location's own offers and HQ's. An HQ offer is switched on or off for
 * this location only; it is changed on the HQ screen. An offer that was
 * booked is archived, not deleted. The server checks every booked offer.
 */
export function OffersPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useOffers();
  const summary = useOfferSummary();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const state = useSettingsMutation((o: Offer) => api.setOfferState(scope, o.id, !o.enabledHere));
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const offers = query.data.items;
  const current = selected === 'new' ? null : (offers.find((o) => o.id === selected) ?? null);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.offers.title')}</h1>
          <p className="sub">{t('settings.offers.count', { count: offers.filter((o) => !o.archived).length })}</p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            {t('settings.offers.add')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-offers" empty={{ title: t('dock.offers.title'), body: t('dock.offers.body') }}>
        <div className="modegrid">
          <OfferList
            offers={offers}
            selected={selected}
            onSelect={setSelected}
            summary={summary}
            renderSwitch={(o) =>
              o.scope === 'organisation' ? (
                <Switch
                  label={t('settings.offers.enabledHere', { name: o.name })}
                  checked={o.enabledHere}
                  disabled={readOnly || state.isPending}
                  onChange={() => state.mutate(o)}
                />
              ) : null
            }
          />
          {selected === null ? (
            <div className="introwrap">
              <OfferIntro />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.offers.title')} onClose={() => setSelected(null)}>
            {current?.scope === 'organisation' ? (
              <HqOfferNote offer={current} summary={summary(current)} onClose={() => setSelected(null)} />
            ) : (
              <OfferEditor
                key={selected}
                offer={current}
                readOnly={readOnly}
                target="location"
                onDone={() => setSelected(null)}
                onClose={() => setSelected(null)}
              />
            )}
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

export function OfferList({
  offers,
  selected,
  onSelect,
  summary,
  renderSwitch,
}: {
  offers: Offer[];
  selected: string | null;
  onSelect: (id: string) => void;
  summary: (o: Offer) => string;
  renderSwitch?: (o: Offer) => React.ReactNode;
}) {
  const { t } = useTranslation();
  if (offers.length === 0) {
    return (
      <div className="card flush listscroll">
        <p className="empty-note">{t('settings.offers.empty')}</p>
      </div>
    );
  }
  return (
    <div className="card flush listscroll">
      <table className="tbl">
        <thead>
          <tr>
            <th>{t('settings.offers.name')}</th>
            <th>{t('settings.offers.when')}</th>
            <th>{t('settings.offers.booked')}</th>
            <th>{renderSwitch ? t('settings.offers.here') : t('settings.offers.state')}</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((o) => (
            <tr key={o.id} className={`${selected === o.id ? 'on' : ''}${o.archived ? ' dim' : ''}`}>
              <td>
                <button type="button" className="btn-link rowname" onClick={() => onSelect(o.id)}>
                  {o.name}
                </button>{' '}
                {o.scope === 'organisation' ? <span className="pill vio">{t('settings.offers.hq')}</span> : null}
                {o.archived ? <span className="pill neu">{t('settings.offers.archived')}</span> : null}
                {!o.online ? <span className="pill neu">{t('settings.offers.staffOnly')}</span> : null}
              </td>
              <td className="ink3 t-sm">{summary(o)}</td>
              <td className="mono">
                {o.usage.upcoming}/{o.usage.total}
              </td>
              <td>{renderSwitch?.(o) ?? (o.active ? t('settings.yes') : t('settings.no'))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OfferIntro() {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edtitle">
        <h2>{t('settings.offers.introTitle')}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <p className="t-sm ink2">{t('settings.offers.intro')}</p>
          <div className="secguide">{t('settings.offers.introServer')}</div>
        </div>
      </div>
    </div>
  );
}

function HqOfferNote({ offer, summary, onClose }: { offer: Offer; summary: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.offers.hqOffer')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{offer.name}</h2>
        <p className="meta">{summary}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <p className="t-sm ink2">{offer.description}</p>
          <div className="secguide">{offer.enabledHere ? t('settings.offers.hqOn') : t('settings.offers.hqOff')}</div>
        </div>
      </div>
    </div>
  );
}

/** Create or change an offer of the location (`target: 'location'`) or of HQ (`'hq'`). */
export function OfferEditor({
  offer,
  readOnly,
  target,
  onDone,
  onClose,
}: {
  offer: Offer | null;
  readOnly: boolean;
  target: 'location' | 'hq';
  onDone: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [draft, setDraft] = useState<Draft>(offer ? { ...offer } : BLANK);
  const body = (d: Draft): CreateOfferRequest => ({
    name: d.name.trim(),
    description: d.description.trim(),
    weekdays: d.weekdays,
    fromTime: d.fromTime || null,
    toTime: d.toTime || null,
    minParty: d.minParty,
    maxParty: d.maxParty,
    validFrom: d.validFrom || null,
    validTo: d.validTo || null,
    active: d.active,
    online: d.online,
    translations: d.translations ?? {},
  });
  const save = useSettingsMutation((d: Draft) => {
    const update = { ...body(d), archived: d.archived ?? false, version: d.version! };
    if (target === 'hq') {
      return d.id
        ? api.updateHqOffer(scope.organisationId, d.id, update)
        : api.createHqOffer(scope.organisationId, body(d));
    }
    return d.id ? api.updateOffer(scope, d.id, update) : api.createOffer(scope, body(d));
  });
  const remove = useSettingsMutation((id: string) =>
    target === 'hq' ? api.deleteHqOffer(scope.organisationId, id) : api.deleteOffer(scope, id),
  );
  const bad = invalidFields(save.error);
  const set = (change: Partial<Draft>) => setDraft({ ...draft, ...change });
  const toggleDay = (day: number) =>
    set({
      weekdays: draft.weekdays.includes(day)
        ? draft.weekdays.filter((d) => d !== day)
        : [...draft.weekdays, day].sort(),
    });
  const window = draft.fromTime !== null || draft.toTime !== null;
  const valid = draft.name.trim() !== '' && draft.description.trim() !== '';
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{offer ? t('settings.offers.edit') : t('settings.offers.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{draft.name || t('settings.offers.unnamed')}</h2>
        {offer ? <p className="meta">{t('settings.offers.usage', offer.usage)}</p> : null}
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.offers.what')}</h3>
          <TextInput
            label={t('settings.offers.name')}
            required
            maxLength={100}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => set({ name: v })}
          />
          <TextInput
            label={t('settings.offers.description')}
            required
            maxLength={500}
            value={draft.description}
            disabled={readOnly}
            invalid={bad.has('description')}
            onChange={(v) => set({ description: v })}
          />
        </div>
        <TranslationFields
          fields={[
            { key: 'name', label: t('settings.offers.name'), maxLength: 100 },
            { key: 'description', label: t('settings.offers.description'), maxLength: 500 },
          ]}
          value={draft.translations ?? {}}
          readOnly={readOnly}
          onChange={(translations) => set({ translations })}
        />
        <div className="edsec">
          <h3>{t('settings.offers.whenTitle')}</h3>
          <p className="sub">{t('settings.offers.whenSub')}</p>
          <div className="rowflex wrap" role="group" aria-label={t('settings.offers.days')}>
            {WEEKDAYS.map((day) => (
              <button
                key={day}
                type="button"
                className="daychip"
                aria-pressed={draft.weekdays.includes(day)}
                disabled={readOnly}
                onClick={() => toggleDay(day)}
              >
                {t(`settings.days.short.${day}`)}
              </button>
            ))}
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.offers.window')}</b>
              <span>{t('settings.offers.windowHint')}</span>
            </span>
            <Switch
              label={t('settings.offers.window')}
              checked={window}
              disabled={readOnly}
              onChange={(v) => set(v ? { fromTime: '17:30', toTime: '18:30' } : { fromTime: null, toTime: null })}
            />
          </div>
          {window ? (
            <div className="rowflex">
              <input
                type="time"
                className={`selin${bad.has('fromTime') ? ' bad' : ''}`}
                aria-label={t('settings.offers.from')}
                value={draft.fromTime ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ fromTime: e.target.value })}
              />
              <span>–</span>
              <input
                type="time"
                className={`selin${bad.has('toTime') ? ' bad' : ''}`}
                aria-label={t('settings.offers.to')}
                value={draft.toTime ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ toTime: e.target.value })}
              />
            </div>
          ) : null}
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.offers.party')}</b>
            </span>
            <span className="rowflex">
              <NumberInput
                label={t('settings.offers.minParty')}
                value={draft.minParty}
                min={1}
                max={1000}
                disabled={readOnly}
                invalid={bad.has('minParty')}
                onChange={(v) => set({ minParty: v ?? 1 })}
              />
              <span>–</span>
              <NumberInput
                label={t('settings.offers.maxParty')}
                value={draft.maxParty}
                min={1}
                max={1000}
                disabled={readOnly}
                invalid={bad.has('maxParty')}
                onChange={(v) => set({ maxParty: v })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.offers.period')}</b>
              <span>{t('settings.offers.periodHint')}</span>
            </span>
            <span className="rowflex">
              <input
                type="date"
                className={`selin${bad.has('validFrom') ? ' bad' : ''}`}
                aria-label={t('settings.offers.validFrom')}
                value={draft.validFrom ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ validFrom: e.target.value || null })}
              />
              <input
                type="date"
                className={`selin${bad.has('validTo') ? ' bad' : ''}`}
                aria-label={t('settings.offers.validTo')}
                value={draft.validTo ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ validTo: e.target.value || null })}
              />
            </span>
          </div>
        </div>
        <div className="edsec">
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.offers.active')}</b>
            </span>
            <Switch
              label={t('settings.offers.active')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => set({ active: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.offers.online')}</b>
              <span>{t('settings.offers.onlineHint')}</span>
            </span>
            <Switch
              label={t('settings.offers.online')}
              checked={draft.online}
              disabled={readOnly}
              onChange={(v) => set({ online: v })}
            />
          </div>
          {offer ? (
            <div className="linkrow">
              <span className="tx">
                <b>{t('settings.offers.archive')}</b>
                <span>{t('settings.offers.archiveHint')}</span>
              </span>
              <Switch
                label={t('settings.offers.archive')}
                checked={draft.archived ?? false}
                disabled={readOnly}
                onChange={(v) => set({ archived: v })}
              />
            </div>
          ) : null}
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {offer && offer.usage.total === 0 ? (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(offer.id, { onSuccess: () => onDone(null) })}
            >
              <Icon name="trash" /> {t('settings.delete')}
            </button>
          ) : (
            <span className="mtd">{offer ? t('settings.offers.bookedKeep') : null}</span>
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || !valid}
            onClick={() => save.mutate(draft, { onSuccess: (saved) => onDone(saved.id) })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
