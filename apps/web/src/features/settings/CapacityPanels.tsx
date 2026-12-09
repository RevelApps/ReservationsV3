import type { CapacitySettings, UpdateCapacitySettingsRequest } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, SaveBar, SettingRow, Switch } from './controls';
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

const SLOTS = [5, 10, 15, 20, 30, 60] as const;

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
          <SettingRow first title={t('settings.arrival.slot')} hint={t('settings.arrival.slotHint')}>
            <select
              className="selin"
              aria-label={t('settings.arrival.slot')}
              value={draft.arrivalSlotMinutes}
              disabled={readOnly}
              onChange={(e) => d.set({ arrivalSlotMinutes: Number(e.target.value) as (typeof SLOTS)[number] })}
            >
              {SLOTS.map((slot) => (
                <option key={slot} value={slot}>
                  {t('settings.units.minutes', { count: slot })}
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
