import {
  activationGaps,
  type BookingExperience,
  type CreateBookingExperienceRequest,
  EXPERIENCE_DURATIONS,
  EXPERIENCE_LEAD_TIMES,
  EXPERIENCE_SHIFTS,
  fillGuestText,
  rewardPhrase,
  type RewardKind,
  type RewardBasis,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { stackTable } from '../../ui/stackTable';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, Switch, TextInput, WEEKDAYS } from './controls';
import { useLocationSettings, useSettingsKey, useSettingsMutation } from './queries';
import { TranslationFields } from './TranslationFields';
import { draftOf } from './useLocationDraft';

type Draft = CreateBookingExperienceRequest;

const REWARD_KINDS: RewardKind[] = [
  'first_soft_drink',
  'welcome_drink',
  'dessert',
  'coffee',
  'aperitif',
  'side_dish',
  'custom',
];

/** Quarter hours of the evening and the day, for the window and the fixed times. */
const QUARTERS = Array.from(
  { length: 96 },
  (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`,
);
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function newDraft(t: (key: string) => string): Draft {
  return {
    name: '',
    internalDescription: null,
    guestTitle: t('settings.bx.defaults.title'),
    guestText: t('settings.bx.defaults.text'),
    mode: 'manual',
    weekdays: [],
    validFrom: null,
    validUntil: null,
    windowStart: '17:00',
    windowEnd: '18:00',
    excludedDates: [],
    serviceName: null,
    minParty: 1,
    maxParty: 8,
    fixedTimes: [],
    shiftEarlier: [],
    shiftLater: [],
    dailyCap: 10,
    totalCap: null,
    durationMinutes: null,
    minLeadMinutes: 60,
    rewardKind: 'welcome_drink',
    rewardLabel: t('settings.bx.defaults.reward'),
    rewardBasis: 'per_person',
    rewardQuantity: 1,
    rewardUnitCost: '0.00',
    guestConditions: null,
  };
}

function draftFrom(x: BookingExperience): Draft {
  const { id: _id, status: _s, usage: _u, smart: _m, version: _v, createdAt: _c, updatedAt: _up, ...fields } = x;
  return fields;
}

/**
 * Settings → Booking Experiences (block B32; EXP-001; FEAT-007 S5, P1, P9,
 * P15, P16, P18): the master switch for the booking page, the location's
 * experiences with today's use against the cap, and one editor. A new
 * experience starts paused; it is published only when it has a name and an
 * alternative time. One a reservation carried is paused, never deleted.
 * Everything here needs settings.modify; the server checks it.
 */
export function BookingExperiencesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useQuery({
    queryKey: useSettingsKey('booking-experiences'),
    queryFn: () => api.bookingExperiences(scope),
  });
  const settings = useLocationSettings();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const master = useSettingsMutation((on: boolean) =>
    api.updateLocationSettings(scope, { ...draftOf(settings.data!), widgetBookingExperiences: on }),
  );
  const status = useSettingsMutation((x: BookingExperience) =>
    api.setBookingExperienceStatus(scope, x.id, x.status === 'active' ? 'pause' : 'activate', x.version),
  );
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { items, enabled } = query.data;
  const current = selected === 'new' ? null : (items.find((x) => x.id === selected) ?? null);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.bx.title')}</h1>
          <p className="sub">{t('settings.bx.sub')}</p>
        </div>
        {readOnly ? (
          <span className="pill neu">{t('settings.readOnly')}</span>
        ) : (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            {t('settings.bx.add')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-bx" empty={{ title: t('dock.bx.title'), body: t('dock.bx.body') }}>
        <div className="card bx-master">
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.bx.master')}</b>
              <span>{enabled ? t('settings.bx.masterOn') : t('settings.bx.masterOff')}</span>
            </span>
            <Switch
              label={t('settings.bx.master')}
              checked={enabled}
              disabled={readOnly || !settings.data || master.isPending}
              onChange={(on) => master.mutate(on)}
            />
          </div>
        </div>
        <div className="modegrid">
          <div className="card flush listscroll">
            {items.length === 0 ? (
              <div className="empty">
                <b>{t('settings.bx.emptyTitle')}</b>
                {t('settings.bx.empty')}
              </div>
            ) : (
              <table className="tbl rowcards" ref={stackTable}>
                <thead>
                  <tr>
                    <th>{t('settings.bx.name')}</th>
                    <th>{t('settings.bx.when')}</th>
                    <th>{t('settings.bx.today')}</th>
                    <th>{t('settings.bx.published')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((x) => (
                    <tr key={x.id} className={selected === x.id ? 'on' : undefined}>
                      <td>
                        <button type="button" className="btn-link rowname" onClick={() => setSelected(x.id)}>
                          <Icon name="gift" /> {x.name}
                        </button>
                        <span className={`pill ${x.status === 'active' ? 'pos' : 'neu'}`}>
                          {t(`settings.bx.status.${x.status}`)}
                        </span>
                      </td>
                      <td className="t-sm">
                        {x.weekdays.length
                          ? x.weekdays.map((d) => t(`settings.days.short.${d}`)).join(' ')
                          : t('settings.bx.everyDay')}{' '}
                        · {x.windowStart}–{x.windowEnd}
                      </td>
                      <td className="mono">{t('settings.bx.usage', { used: x.usage.today, cap: x.dailyCap })}</td>
                      <td style={{ width: 66 }}>
                        <Switch
                          label={t('settings.bx.publishLabel', { name: x.name })}
                          checked={x.status === 'active'}
                          disabled={
                            readOnly || status.isPending || (x.status === 'paused' && activationGaps(x).length > 0)
                          }
                          onChange={() => status.mutate(x)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {selected === null ? (
            <div className="introwrap">
              <Intro />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.bx.title')} onClose={() => setSelected(null)}>
            <Editor
              key={selected}
              experience={current}
              readOnly={readOnly}
              onDone={() => setSelected(null)}
              onClose={() => setSelected(null)}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

function Intro() {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edtitle">
        <h2>{t('settings.bx.introTitle')}</h2>
      </div>
      <div className="pbody">
        {(['how', 'caps', 'smart', 'agreement'] as const).map((key) => (
          <div className="edsec" key={key}>
            <h3>{t(`settings.bx.intro.${key}Title`)}</h3>
            <p className="t-sm ink2">{t(`settings.bx.intro.${key}`)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Editor({
  experience,
  readOnly,
  onDone,
  onClose,
}: {
  experience: BookingExperience | null;
  readOnly: boolean;
  onDone: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const services = useQuery({ queryKey: useSettingsKey('services'), queryFn: () => api.services(scope) });
  const [draft, setDraft] = useState<Draft>(() => (experience ? draftFrom(experience) : newDraft(t)));
  const [excluded, setExcluded] = useState('');
  const save = useSettingsMutation((d: Draft) =>
    experience
      ? api.updateBookingExperience(scope, experience.id, { ...d, version: experience.version })
      : api.createBookingExperience(scope, d),
  );
  const status = useSettingsMutation((x: BookingExperience) =>
    api.setBookingExperienceStatus(scope, x.id, x.status === 'active' ? 'pause' : 'activate', x.version),
  );
  const remove = useSettingsMutation((id: string) => api.deleteBookingExperience(scope, id));
  const bad = new Set([...invalidFields(save.error)].map((field) => field.split('.')[0]!));
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  const gaps = activationGaps(draft);
  const serviceNames = [...new Set((services.data?.items ?? []).filter((s) => !s.archived).map((s) => s.name))];
  const windowTimes = QUARTERS.filter(
    (q) => minutesOf(q) >= minutesOf(draft.windowStart) && minutesOf(q) <= minutesOf(draft.windowEnd),
  );
  const reward = rewardPhrase(
    { label: draft.rewardLabel, basis: draft.rewardBasis, quantity: draft.rewardQuantity },
    { perPerson: t('pub.experience.perPerson') },
  );
  const exampleChosen = `${String(Math.min(23, Math.floor(minutesOf(draft.windowEnd) / 60) + 1)).padStart(2, '0')}:00`;
  const exampleAlt = draft.fixedTimes[0] ?? draft.windowStart;
  const dirty = experience ? JSON.stringify(draftFrom(experience)) !== JSON.stringify(draft) : true;
  const used = (experience?.usage.ever ?? 0) > 0;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{experience ? t('settings.bx.edit') : t('settings.bx.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>
          <Icon name="gift" /> {draft.name.trim() || t('settings.bx.unnamed')}
        </h2>
        {experience ? (
          <p className="meta">
            {t(`settings.bx.status.${experience.status}`)} ·{' '}
            {t('settings.bx.usageLong', { today: experience.usage.today, total: experience.usage.total })}
          </p>
        ) : (
          <p className="meta">{t('settings.bx.startsPaused')}</p>
        )}
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.bx.names')}</h3>
          <TextInput
            label={t('settings.bx.name')}
            required
            maxLength={60}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => set({ name: v })}
          />
          <TextInput
            label={t('settings.bx.internal')}
            maxLength={400}
            value={draft.internalDescription ?? ''}
            disabled={readOnly}
            onChange={(v) => set({ internalDescription: v || null })}
          />
          <TextInput
            label={t('settings.bx.guestTitle')}
            required
            maxLength={60}
            value={draft.guestTitle}
            disabled={readOnly}
            invalid={bad.has('guestTitle')}
            onChange={(v) => set({ guestTitle: v })}
          />
          <TextInput
            label={t('settings.bx.guestText')}
            required
            maxLength={400}
            value={draft.guestText}
            disabled={readOnly}
            invalid={bad.has('guestText')}
            onChange={(v) => set({ guestText: v })}
          />
          <p className="t-sm ink3">{t('settings.bx.placeholders')}</p>
        </div>

        <div className="edsec">
          <h3>{t('settings.bx.whenTitle')}</h3>
          <p className="sub">{t('settings.bx.whenSub')}</p>
          <div className="rowflex wrap" role="group" aria-label={t('settings.bx.days')}>
            {WEEKDAYS.map((day) => (
              <button
                key={day}
                type="button"
                className="daychip"
                aria-pressed={draft.weekdays.includes(day)}
                disabled={readOnly}
                onClick={() => set({ weekdays: toggle(draft.weekdays, day) })}
              >
                {t(`settings.days.short.${day}`)}
              </button>
            ))}
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.window')}</b>
              <span>{t('settings.bx.windowHint')}</span>
            </span>
            <span className="rowflex">
              <select
                className={`selin${bad.has('windowStart') ? ' bad' : ''}`}
                aria-label={t('settings.bx.windowStart')}
                value={draft.windowStart}
                disabled={readOnly}
                onChange={(e) =>
                  set({
                    windowStart: e.target.value,
                    fixedTimes: draft.fixedTimes.filter((f) => minutesOf(f) >= minutesOf(e.target.value)),
                  })
                }
              >
                {QUARTERS.map((q) => (
                  <option key={q}>{q}</option>
                ))}
              </select>
              <span>–</span>
              <select
                className={`selin${bad.has('windowEnd') ? ' bad' : ''}`}
                aria-label={t('settings.bx.windowEnd')}
                value={draft.windowEnd}
                disabled={readOnly}
                onChange={(e) =>
                  set({
                    windowEnd: e.target.value,
                    fixedTimes: draft.fixedTimes.filter((f) => minutesOf(f) <= minutesOf(e.target.value)),
                  })
                }
              >
                {QUARTERS.map((q) => (
                  <option key={q}>{q}</option>
                ))}
              </select>
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.period')}</b>
              <span>{t('settings.bx.periodHint')}</span>
            </span>
            <span className="rowflex">
              <input
                type="date"
                className={`selin${bad.has('validFrom') ? ' bad' : ''}`}
                aria-label={t('settings.bx.validFrom')}
                value={draft.validFrom ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ validFrom: e.target.value || null })}
              />
              <input
                type="date"
                className={`selin${bad.has('validUntil') ? ' bad' : ''}`}
                aria-label={t('settings.bx.validUntil')}
                value={draft.validUntil ?? ''}
                disabled={readOnly}
                onChange={(e) => set({ validUntil: e.target.value || null })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.excluded')}</b>
              <span>{draft.excludedDates.length ? draft.excludedDates.join(', ') : t('settings.bx.none')}</span>
            </span>
            <span className="rowflex">
              <input
                type="date"
                className="selin"
                aria-label={t('settings.bx.excludedAdd')}
                value={excluded}
                disabled={readOnly}
                onChange={(e) => setExcluded(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={readOnly || !excluded}
                onClick={() => {
                  set({ excludedDates: [...new Set([...draft.excludedDates, excluded])].sort() });
                  setExcluded('');
                }}
              >
                {t('settings.bx.excludedAdd')}
              </button>
              {draft.excludedDates.length ? (
                <button
                  type="button"
                  className="btn-quiet"
                  disabled={readOnly}
                  onClick={() => set({ excludedDates: [] })}
                >
                  {t('settings.bx.excludedClear')}
                </button>
              ) : null}
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.service')}</b>
            </span>
            <select
              className="selin"
              aria-label={t('settings.bx.service')}
              value={draft.serviceName ?? ''}
              disabled={readOnly}
              onChange={(e) => set({ serviceName: e.target.value || null })}
            >
              <option value="">{t('settings.bx.allServices')}</option>
              {serviceNames.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.party')}</b>
            </span>
            <span className="rowflex">
              <NumberInput
                label={t('settings.bx.minParty')}
                value={draft.minParty}
                min={1}
                max={30}
                disabled={readOnly}
                invalid={bad.has('minParty')}
                onChange={(v) => set({ minParty: v ?? 1 })}
              />
              <span>–</span>
              <NumberInput
                label={t('settings.bx.maxParty')}
                value={draft.maxParty}
                min={1}
                max={30}
                disabled={readOnly}
                invalid={bad.has('maxParty')}
                onChange={(v) => set({ maxParty: v ?? 1 })}
              />
            </span>
          </div>
        </div>

        <div className="edsec">
          <h3>{t('settings.bx.timesTitle')}</h3>
          <p className="sub">{t('settings.bx.timesSub')}</p>
          <div className="rowflex wrap" role="group" aria-label={t('settings.bx.fixedTimes')}>
            {windowTimes.map((time) => (
              <button
                key={time}
                type="button"
                className="daychip"
                aria-pressed={draft.fixedTimes.includes(time)}
                disabled={readOnly || (!draft.fixedTimes.includes(time) && draft.fixedTimes.length >= 8)}
                onClick={() => set({ fixedTimes: toggle(draft.fixedTimes, time).sort() })}
              >
                {time}
              </button>
            ))}
          </div>
          {(['shiftEarlier', 'shiftLater'] as const).map((key) => (
            <div className="linkrow" key={key}>
              <span className="tx">
                <b>{t(`settings.bx.${key}`)}</b>
              </span>
              <span className="rowflex" role="group" aria-label={t(`settings.bx.${key}`)}>
                {EXPERIENCE_SHIFTS.map((shift) => (
                  <button
                    key={shift}
                    type="button"
                    className="daychip"
                    aria-pressed={draft[key].includes(shift)}
                    disabled={readOnly}
                    onClick={() => set({ [key]: toggle(draft[key], shift).sort((a, b) => a - b) })}
                  >
                    {t('settings.bx.minutes', { count: shift })}
                  </button>
                ))}
              </span>
            </div>
          ))}
          {gaps.includes('alternatives') ? <div className="secguide">{t('settings.bx.needsTime')}</div> : null}
        </div>

        <div className="edsec">
          <h3>{t('settings.bx.rulesTitle')}</h3>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.bx.mode')}</b>
              <span>{draft.mode === 'smart' ? t('settings.bx.smartHint') : t('settings.bx.manualHint')}</span>
            </span>
            <span className="rowflex" role="group" aria-label={t('settings.bx.mode')}>
              {(['manual', 'smart'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="daychip"
                  aria-pressed={draft.mode === mode}
                  disabled={readOnly}
                  onClick={() => set({ mode })}
                >
                  {t(`settings.bx.modes.${mode}`)}
                </button>
              ))}
            </span>
          </div>
          {draft.mode === 'smart' && experience?.smart.limitation === 'no_tables' ? (
            <div className="secguide">{t('settings.bx.noTables')}</div>
          ) : null}
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.caps')}</b>
              <span>{t('settings.bx.capsHint')}</span>
            </span>
            <span className="rowflex">
              <NumberInput
                label={t('settings.bx.dailyCap')}
                unit={t('settings.bx.perDay')}
                value={draft.dailyCap}
                min={1}
                max={200}
                disabled={readOnly}
                invalid={bad.has('dailyCap')}
                onChange={(v) => set({ dailyCap: v ?? 1 })}
              />
              <NumberInput
                label={t('settings.bx.totalCap')}
                unit={t('settings.bx.inTotal')}
                value={draft.totalCap}
                min={1}
                max={100000}
                disabled={readOnly}
                invalid={bad.has('totalCap')}
                onChange={(v) => set({ totalCap: v })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.duration')}</b>
              <span>{t('settings.bx.durationHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.bx.duration')}
              value={draft.durationMinutes ?? ''}
              disabled={readOnly}
              onChange={(e) =>
                set({ durationMinutes: e.target.value ? (Number(e.target.value) as Draft['durationMinutes']) : null })
              }
            >
              <option value="">{t('settings.bx.standardStay')}</option>
              {EXPERIENCE_DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {t('settings.bx.minutes', { count: m })}
                </option>
              ))}
            </select>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.lead')}</b>
            </span>
            <select
              className="selin"
              aria-label={t('settings.bx.lead')}
              value={draft.minLeadMinutes}
              disabled={readOnly}
              onChange={(e) => set({ minLeadMinutes: Number(e.target.value) as Draft['minLeadMinutes'] })}
            >
              {EXPERIENCE_LEAD_TIMES.map((m) => (
                <option key={m} value={m}>
                  {m === 0
                    ? t('settings.bx.noLead')
                    : m >= 1440
                      ? t('settings.bx.leadDay')
                      : t('settings.bx.minutes', { count: m })}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="edsec">
          <h3>{t('settings.bx.rewardTitle')}</h3>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.bx.rewardKind')}</b>
            </span>
            <select
              className="selin"
              aria-label={t('settings.bx.rewardKind')}
              value={draft.rewardKind}
              disabled={readOnly}
              onChange={(e) => {
                const kind = e.target.value as RewardKind;
                set({
                  rewardKind: kind,
                  ...(kind === 'custom' ? {} : { rewardLabel: t(`settings.bx.kinds.${kind}Label`) }),
                });
              }}
            >
              {REWARD_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`settings.bx.kinds.${kind}`)}
                </option>
              ))}
            </select>
          </div>
          <TextInput
            label={t('settings.bx.rewardLabel')}
            required
            maxLength={60}
            value={draft.rewardLabel}
            disabled={readOnly}
            invalid={bad.has('rewardLabel')}
            onChange={(v) => set({ rewardLabel: v })}
          />
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.basis')}</b>
            </span>
            <span className="rowflex">
              <NumberInput
                label={t('settings.bx.quantity')}
                value={draft.rewardQuantity}
                min={1}
                max={10}
                disabled={readOnly}
                invalid={bad.has('rewardQuantity')}
                onChange={(v) => set({ rewardQuantity: v ?? 1 })}
              />
              <select
                className="selin"
                aria-label={t('settings.bx.basis')}
                value={draft.rewardBasis}
                disabled={readOnly}
                onChange={(e) => set({ rewardBasis: e.target.value as RewardBasis })}
              >
                <option value="per_person">{t('settings.bx.perPerson')}</option>
                <option value="per_reservation">{t('settings.bx.perReservation')}</option>
              </select>
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.bx.unitCost')}</b>
              <span>{t('settings.bx.unitCostHint')}</span>
            </span>
            <input
              className={`selin${bad.has('rewardUnitCost') ? ' bad' : ''}`}
              inputMode="decimal"
              aria-label={t('settings.bx.unitCost')}
              value={draft.rewardUnitCost}
              disabled={readOnly}
              onChange={(e) => set({ rewardUnitCost: e.target.value.replace(',', '.') })}
            />
          </div>
          <TextInput
            label={t('settings.bx.conditions')}
            maxLength={300}
            value={draft.guestConditions ?? ''}
            disabled={readOnly}
            onChange={(v) => set({ guestConditions: v || null })}
          />
        </div>
        <TranslationFields
          fields={[
            { key: 'guestTitle', label: t('settings.bx.guestTitle'), maxLength: 60 },
            { key: 'guestText', label: t('settings.bx.guestText'), maxLength: 400 },
            { key: 'rewardLabel', label: t('settings.bx.rewardLabel'), maxLength: 60 },
            { key: 'guestConditions', label: t('settings.bx.conditions'), maxLength: 300 },
          ]}
          value={draft.translations ?? {}}
          readOnly={readOnly}
          onChange={(translations) => set({ translations })}
        />

        <div className="edsec">
          <h3>{t('settings.bx.preview')}</h3>
          <div className="bx-preview" aria-label={t('settings.bx.preview')}>
            <p className="bx-preview-k">
              <Icon name="gift" /> {t('pub.experience.label')}
            </p>
            <b>{draft.guestTitle}</b>
            <p className="t-sm">
              {fillGuestText(draft.guestText, { alternative: exampleAlt, chosen: exampleChosen, reward })}
            </p>
            <p className="t-sm">
              <b>{exampleAlt}</b> – {t('pub.experience.including', { reward })}
            </p>
            <p className="t-sm">
              <b>{exampleChosen}</b> – {t('pub.experience.regular')}
            </p>
            {draft.guestConditions ? <p className="t-sm ink3">{draft.guestConditions}</p> : null}
          </div>
        </div>
        {experience && used ? <div className="secguide">{t('settings.bx.usedNote')}</div> : null}
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {experience && !used ? (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(experience.id, { onSuccess: () => onDone(null) })}
            >
              <Icon name="trash" /> {t('settings.delete')}
            </button>
          ) : experience ? (
            <button
              type="button"
              className="btn-secondary"
              disabled={status.isPending || dirty || (experience.status === 'paused' && gaps.length > 0)}
              onClick={() => status.mutate(experience)}
            >
              {experience.status === 'active' ? t('settings.bx.pause') : t('settings.bx.publish')}
            </button>
          ) : (
            <span />
          )}
          {experience && !used ? (
            <button
              type="button"
              className="btn-secondary"
              disabled={status.isPending || dirty || (experience.status === 'paused' && gaps.length > 0)}
              onClick={() => status.mutate(experience)}
            >
              {experience.status === 'active' ? t('settings.bx.pause') : t('settings.bx.publish')}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || !dirty || draft.name.trim() === ''}
            onClick={() => save.mutate(draft, { onSuccess: (saved) => onDone(saved.id) })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
