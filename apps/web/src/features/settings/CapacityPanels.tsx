import type {
  ArrivalWindow,
  CapacitySettings,
  ServiceSettings,
  StayPartyRule,
  UpdateCapacitySettingsRequest,
  UpdateServiceSettingsRequest,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, SaveBar, SettingRow, Switch, WEEKDAYS } from './controls';
import { useSettingsKey, useSettingsMutation } from './queries';

/** A draft of one settings record: load, edit locally, save with the version last read. */
function useRecordDraft<R extends { locationId: string; version: number }, B>(
  key: string,
  load: () => Promise<R>,
  store: (body: B) => Promise<R>,
) {
  const query = useQuery({ queryKey: useSettingsKey(key), queryFn: load });
  const bodyOf = (r: R) => {
    const { locationId: _l, ...rest } = r;
    return rest as unknown as B;
  };
  const [draft, setDraft] = useState<B | null>(() => (query.data ? bodyOf(query.data) : null));
  // Fresh data from the server replaces the draft (adjusting state while rendering).
  const [seen, setSeen] = useState(query.data);
  if (seen !== query.data) {
    setSeen(query.data);
    if (query.data) setDraft(bodyOf(query.data));
  }
  const save = useSettingsMutation(store);
  const dirty =
    draft !== null && query.data !== undefined && JSON.stringify(draft) !== JSON.stringify(bodyOf(query.data));
  return {
    query,
    draft,
    set: (change: Partial<B>) => setDraft((d) => (d ? { ...d, ...change } : d)),
    dirty,
    save: () => draft && save.mutate(draft),
    reset: () => query.data && setDraft(bodyOf(query.data)),
    saving: save.isPending,
    error: save.error,
  };
}

/**
 * Stay (block B22a screen for SVC-007 of block B10): the default stay, the
 * turn time and a stay per party size; and automatic checkout (block B22b;
 * RES-007; the job of block B09 checks a seated visit out this many minutes
 * after its planned end; off = 0). The prototype offers off, 15, 30 and 60
 * minutes; another stored value stays selectable.
 */
const AUTO_CHECKOUT = [0, 15, 30, 60];

export function StayPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const d = useRecordDraft<ServiceSettings, UpdateServiceSettingsRequest>(
    'service-settings',
    () => api.serviceSettings(scope),
    (body) => api.updateServiceSettings(scope, body),
  );
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.draft) return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const draft = d.draft;
  const bad = invalidFields(d.error);
  const setRule = (i: number, change: Partial<StayPartyRule>) =>
    d.set({ partySizeRules: draft.partySizeRules.map((r, j) => (j === i ? { ...r, ...change } : r)) });
  const min = t('settings.units.min');
  return (
    <div className="edcard setcard">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <div className="edtitle">
        <h2>{t('settings.stay.title')}</h2>
        <p className="meta">{t('settings.stay.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <SettingRow first title={t('settings.stay.default')} hint={t('settings.stay.defaultHint')}>
            <NumberInput
              label={t('settings.stay.default')}
              value={draft.defaultStayMinutes}
              min={15}
              max={720}
              unit={min}
              disabled={readOnly}
              invalid={bad.has('defaultStayMinutes')}
              onChange={(v) => d.set({ defaultStayMinutes: v ?? 15 })}
            />
          </SettingRow>
          <SettingRow title={t('settings.stay.turn')} hint={t('settings.stay.turnHint')}>
            <NumberInput
              label={t('settings.stay.turn')}
              value={draft.turnMinutes}
              min={0}
              max={240}
              unit={min}
              disabled={readOnly}
              invalid={bad.has('turnMinutes')}
              onChange={(v) => d.set({ turnMinutes: v ?? 0 })}
            />
          </SettingRow>
          <SettingRow title={t('settings.stay.autoCheckout')} hint={t('settings.stay.autoCheckoutHint')}>
            <span className="seg" role="group" aria-label={t('settings.stay.autoCheckout')}>
              {(AUTO_CHECKOUT.includes(draft.autoCheckoutMinutes)
                ? AUTO_CHECKOUT
                : [...AUTO_CHECKOUT, draft.autoCheckoutMinutes].sort((a, b) => a - b)
              ).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={draft.autoCheckoutMinutes === m}
                  disabled={readOnly}
                  onClick={() => d.set({ autoCheckoutMinutes: m })}
                >
                  {m === 0 ? t('settings.stay.autoCheckoutOff') : `${m} ${min}`}
                </button>
              ))}
            </span>
          </SettingRow>
        </div>
        <div className="edsec">
          <h3>{t('settings.stay.perParty')}</h3>
          <p className="sub">{t('settings.stay.perPartySub')}</p>
          {draft.partySizeRules.map((rule, i) => (
            <div className="linkrow" key={i} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t('settings.units.guests', { count: rule.partySize })}</b>
              </span>
              <span className="rowflex">
                <NumberInput
                  label={t('settings.stay.partySize')}
                  value={rule.partySize}
                  min={1}
                  max={100}
                  disabled={readOnly}
                  invalid={bad.has(`partySizeRules.${i}.partySize`)}
                  onChange={(v) => setRule(i, { partySize: v ?? 1 })}
                />
                <NumberInput
                  label={t('settings.stay.minutes')}
                  value={rule.minMinutes}
                  min={15}
                  max={720}
                  unit={min}
                  disabled={readOnly}
                  invalid={bad.has(`partySizeRules.${i}.minMinutes`)}
                  onChange={(v) => setRule(i, { minMinutes: v ?? 15, maxMinutes: Math.max(v ?? 15, rule.maxMinutes) })}
                />
                {readOnly ? null : (
                  <button
                    type="button"
                    className="icbtn"
                    aria-label={t('settings.stay.removeRule', { count: rule.partySize })}
                    onClick={() => d.set({ partySizeRules: draft.partySizeRules.filter((_, j) => j !== i) })}
                  >
                    <Icon name="trash" />
                  </button>
                )}
              </span>
            </div>
          ))}
          {readOnly ? null : (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const next = Math.max(0, ...draft.partySizeRules.map((r) => r.partySize)) + 1;
                d.set({
                  partySizeRules: [
                    ...draft.partySizeRules,
                    {
                      partySize: Math.min(next, 100),
                      minMinutes: draft.defaultStayMinutes,
                      maxMinutes: draft.defaultStayMinutes,
                    },
                  ],
                });
              }}
            >
              <Icon name="plus" /> {t('settings.stay.addRule')}
            </button>
          )}
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.noSilentChanges')}</span>
      </div>
    </div>
  );
}

const SLOTS = [5, 10, 15, 20, 30, 60] as const;

/**
 * Arrival management (block B22a screen for CAP-003 of block B12): how many
 * guests may arrive per slot, and windows that replace the slot pacing on
 * one weekday. capacity.modify.
 */
export function ArrivalPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const d = useRecordDraft<CapacitySettings, UpdateCapacitySettingsRequest>(
    'capacity-settings',
    () => api.capacitySettings(scope),
    (body) => api.updateCapacitySettings(scope, body),
  );
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.draft) return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const draft = d.draft;
  const bad = invalidFields(d.error);
  const setWindow = (i: number, change: Partial<ArrivalWindow>) =>
    d.set({ arrivalWindows: draft.arrivalWindows.map((w, j) => (j === i ? { ...w, ...change } : w)) });
  return (
    <div className="edcard setcard">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <div className="edtitle">
        <h2>{t('settings.arrival.title')}</h2>
        <p className="meta">{t('settings.arrival.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <SettingRow first title={t('settings.arrival.slot')} hint={t('settings.arrival.slotHint')}>
            <select
              className="selin"
              aria-label={t('settings.arrival.slot')}
              value={draft.arrivalSlotMinutes}
              disabled={readOnly}
              onChange={(e) => d.set({ arrivalSlotMinutes: Number(e.target.value) as (typeof SLOTS)[number] })}
            >
              {SLOTS.map((s) => (
                <option key={s} value={s}>
                  {t('settings.units.minutes', { count: s })}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow title={t('settings.arrival.pacing')} hint={t('settings.arrival.pacingHint')}>
            <Switch
              label={t('settings.arrival.pacing')}
              checked={draft.arrivalMaxPerSlot !== null}
              disabled={readOnly}
              onChange={(v) => d.set({ arrivalMaxPerSlot: v ? 14 : null })}
            />
            {draft.arrivalMaxPerSlot !== null ? (
              <NumberInput
                label={t('settings.arrival.maxPerSlot')}
                value={draft.arrivalMaxPerSlot}
                min={1}
                max={10000}
                unit={t('settings.units.guestsShort')}
                disabled={readOnly}
                invalid={bad.has('arrivalMaxPerSlot')}
                onChange={(v) => d.set({ arrivalMaxPerSlot: v ?? 1 })}
              />
            ) : null}
          </SettingRow>
        </div>
        <div className="edsec">
          <h3>{t('settings.arrival.windows')}</h3>
          <p className="sub">{t('settings.arrival.windowsSub')}</p>
          {draft.arrivalWindows.map((w, i) => (
            <div className="linkrow" key={i} style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="rowflex wrap">
                <select
                  className="selin"
                  aria-label={t('settings.hours.weekday')}
                  value={w.weekday}
                  disabled={readOnly}
                  onChange={(e) => setWindow(i, { weekday: Number(e.target.value) })}
                >
                  {WEEKDAYS.map((day) => (
                    <option key={day} value={day}>
                      {t(`settings.days.long.${day}`)}
                    </option>
                  ))}
                </select>
                <input
                  type="time"
                  className={`selin${bad.has(`arrivalWindows.${i}.from`) ? ' bad' : ''}`}
                  aria-label={t('settings.hours.start')}
                  value={w.from}
                  disabled={readOnly}
                  onChange={(e) => setWindow(i, { from: e.target.value })}
                />
                <input
                  type="time"
                  className={`selin${bad.has(`arrivalWindows.${i}.to`) ? ' bad' : ''}`}
                  aria-label={t('settings.hours.end')}
                  value={w.to}
                  disabled={readOnly}
                  onChange={(e) => setWindow(i, { to: e.target.value })}
                />
                <NumberInput
                  label={t('settings.arrival.windowMax')}
                  value={w.maxGuests}
                  min={1}
                  max={10000}
                  unit={t('settings.units.guestsShort')}
                  disabled={readOnly}
                  onChange={(v) => setWindow(i, { maxGuests: v ?? 1 })}
                />
              </span>
              {readOnly ? null : (
                <button
                  type="button"
                  className="icbtn"
                  aria-label={t('settings.arrival.removeWindow')}
                  onClick={() => d.set({ arrivalWindows: draft.arrivalWindows.filter((_, j) => j !== i) })}
                >
                  <Icon name="trash" />
                </button>
              )}
            </div>
          ))}
          {readOnly ? null : (
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                d.set({
                  arrivalWindows: [...draft.arrivalWindows, { weekday: 5, from: '18:00', to: '19:00', maxGuests: 20 }],
                })
              }
            >
              <Icon name="plus" /> {t('settings.arrival.addWindow')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Reservation rules (block B22a screen for CAP-001, CAP-004 and the hold of
 * block B12): the limit per service, the overbooking master switch and how
 * long a hold claims a table. capacity.modify; database defaults stay
 * (register DR-73 d 5).
 */
export function RulesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const d = useRecordDraft<CapacitySettings, UpdateCapacitySettingsRequest>(
    'capacity-settings',
    () => api.capacitySettings(scope),
    (body) => api.updateCapacitySettings(scope, body),
  );
  if (d.query.isPending) return <LoadingState />;
  if (d.query.error || !d.draft) return <ErrorState error={d.query.error} onRetry={() => void d.query.refetch()} />;
  const draft = d.draft;
  const bad = invalidFields(d.error);
  return (
    <div className="edcard setcard">
      <SaveBar dirty={d.dirty} saving={d.saving} onSave={d.save} onReset={d.reset} readOnly={readOnly} />
      <div className="edtitle">
        <h2>{t('settings.rules.title')}</h2>
        <p className="meta">{t('settings.rules.meta')}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <SettingRow first title={t('settings.rules.serviceCap')} hint={t('settings.rules.serviceCapHint')}>
            <Switch
              label={t('settings.rules.serviceCap')}
              checked={draft.serviceCap !== null}
              disabled={readOnly}
              onChange={(v) => d.set({ serviceCap: v ? 120 : null })}
            />
            {draft.serviceCap !== null ? (
              <NumberInput
                label={t('settings.rules.serviceCapValue')}
                value={draft.serviceCap}
                min={1}
                max={100000}
                unit={t('settings.units.guestsShort')}
                disabled={readOnly}
                invalid={bad.has('serviceCap')}
                onChange={(v) => d.set({ serviceCap: v ?? 1 })}
              />
            ) : null}
          </SettingRow>
          <SettingRow title={t('settings.rules.overbooking')} hint={t('settings.rules.overbookingHint')}>
            <Switch
              label={t('settings.rules.overbooking')}
              checked={draft.overbookingEnabled}
              disabled={readOnly}
              onChange={(v) => d.set({ overbookingEnabled: v })}
            />
          </SettingRow>
          <SettingRow title={t('settings.rules.hold')} hint={t('settings.rules.holdHint')}>
            <NumberInput
              label={t('settings.rules.hold')}
              value={draft.holdMinutes}
              min={1}
              max={60}
              unit={t('settings.units.min')}
              disabled={readOnly}
              invalid={bad.has('holdMinutes')}
              onChange={(v) => d.set({ holdMinutes: v ?? 10 })}
            />
          </SettingRow>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.noSilentChanges')}</span>
      </div>
    </div>
  );
}
