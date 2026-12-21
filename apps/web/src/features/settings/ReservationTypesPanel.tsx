import type {
  Locale,
  Reservation,
  ReservationType,
  ReservationTypeAvailability,
  ReservationTypeDay,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { isCode } from '../../lib/api/messages';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useCurrent } from '../../app/LocationContext';
import { businessDate } from '../../lib/i18n';
import { useToast } from '../../ui/Toast';
import { useFloor, useReservations, useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Choice } from './parts';
import { Problems, SavedState, settingsProblem, Switch } from './controls';
import { useLocationSettings, useReservationTypes, useSettingsMutation } from './queries';
import { TranslationFields } from './TranslationFields';
import {
  availabilitySummary,
  badWindow,
  daysSummary,
  normalised,
  WEEKDAYS,
  WEEKEND,
  weekdayName,
  WORKDAYS,
  zonesSummary,
} from './type-availability';

/** The approved design's type colours (prototype/approved-ui TYPECOLS). */
export const TYPE_COLOURS = [
  '#A8761F',
  '#4D8A8C',
  '#7D7B57',
  '#8A5A7A',
  '#5B7290',
  '#3E8E5A',
  '#B5653A',
  '#C84B4B',
  '#4A5A4E',
  '#6F6F69',
];

/** A type as the team sees it: the name with its colour (FEAT-003 C5). */
export function TypePill({ name, colour }: { name: string; colour: string }) {
  return (
    <span className="tagpill typepill" style={{ color: colour, borderColor: `${colour}55`, background: `${colour}14` }}>
      <i className="typedot" style={{ background: colour }} />
      {name}
    </span>
  );
}

interface Draft {
  id?: string;
  version?: number;
  name: string;
  colour: string;
  active: boolean;
  translations: Partial<Record<Locale, { name?: string }>>;
  availability: ReservationTypeAvailability;
  /** ZC item 8: the type's fixed stay; null = the usual stay rule. */
  durationMinutes: number | null;
  /** DR-191 (K) */
  visibility: 'public' | 'staff';
}

/** FEAT-020: the location's live zones, from today's floor plan. */
function useZones() {
  const { location } = useCurrent();
  const floor = useFloor(businessDate(new Date(), location.timezone));
  return (floor.data?.zones ?? [])
    .filter((zone) => !zone.archived)
    .map((zone) => ({
      id: zone.id,
      name: zone.name,
      tables: (floor.data?.tables ?? []).filter((table) => table.zoneId === zone.id && !table.archived).length,
    }));
}

/**
 * Settings → Reservation types (block B29; RES-015; FEAT-003 C4, C8, C13;
 * register DR-78 c): the location's own list. Add, rename, recolour, switch
 * on or off and order; a type no reservation carries can be deleted, a used
 * one only switched off. The colour is for the team; guests see the name.
 * FEAT-024 P9 (DR-161 ac): as the prototype v48 — today's count per type,
 * the explanation with its links, an editor that saves every change on its
 * own (DR-161 b) and today's reservations of the type.
 */
export function ReservationTypesPanel({ readOnly }: { readOnly: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'nl';
  const toast = useToast();
  const zones = useZones();
  const scope = useScope();
  const { location } = useCurrent();
  const query = useReservationTypes();
  const settings = useLocationSettings();
  const today = businessDate(new Date(), location.timezone);
  const day = useReservations(today);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const reorder = useSettingsMutation((ids: string[]) => api.reorderReservationTypes(scope, ids));
  const toggle = useSettingsMutation((type: ReservationType) =>
    api.updateReservationType(scope, type.id, {
      name: type.name,
      colour: type.colour,
      active: !type.active,
      translations: type.translations,
      availability: type.availability,
      version: type.version,
    }),
  );
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const types = query.data.items;
  const asked = settings.data?.widgetAskReservationType ?? false;
  const live = (day.data?.items ?? []).filter(isLive);
  const count = (id: string) => live.filter((r) => r.reservationTypeId === id).length;
  const current = selected === 'new' ? null : (types.find((x) => x.id === selected) ?? null);
  const move = (type: ReservationType, step: number) => {
    const ids = types.map((x) => x.id);
    const at = ids.indexOf(type.id);
    const target = at + step;
    if (target < 0 || target >= ids.length) return;
    [ids[at], ids[target]] = [ids[target]!, ids[at]!];
    reorder.mutate(ids);
  };
  const flip = (type: ReservationType) =>
    toggle.mutate(type, {
      onSuccess: () => {
        // The prototype: the last active type off while the widget asks — the question goes away.
        if (type.active && asked && types.filter((x) => x.active).length === 1)
          toast.show(t('settings.rtypes.lastOff'));
      },
    });
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.rtypes.title')}</h1>
          <p className="sub">
            {t('settings.rtypes.countAt', {
              total: types.length,
              active: types.filter((x) => x.active).length,
              venue: location.name,
            })}
          </p>
        </div>
        {readOnly ? (
          <span className="pill neu">{t('settings.readOnly')}</span>
        ) : (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            {t('settings.rtypes.add')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-rtypes" empty={{ title: t('dock.rtypes.title'), body: t('dock.rtypes.body') }}>
        <div className="modegrid">
          <div className="card flush listscroll">
            {types.length === 0 ? (
              <div className="empty">
                <b>{t('settings.rtypes.emptyTitle')}</b>
                {t('settings.rtypes.empty')}
              </div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th aria-label={t('settings.phases.order')} />
                    <th>{t('settings.rtypes.type')}</th>
                    <th>{t('settings.rtypes.today')}</th>
                    <th>{t('settings.rtypes.inWidget')}</th>
                    <th>{t('settings.tags.on')}</th>
                  </tr>
                </thead>
                <tbody>
                  {types.map((type, i) => (
                    <tr
                      key={type.id}
                      className={selected === type.id ? 'on' : undefined}
                      onClick={() => setSelected(type.id)}
                    >
                      <td style={{ width: 40 }} onClick={(e) => e.stopPropagation()}>
                        {readOnly ? null : (
                          <span className="ordbtn">
                            <button
                              type="button"
                              disabled={i === 0 || reorder.isPending}
                              aria-label={t('settings.phases.up', { name: type.name })}
                              onClick={() => move(type, -1)}
                            >
                              <Icon name="chevup" />
                            </button>
                            <button
                              type="button"
                              disabled={i === types.length - 1 || reorder.isPending}
                              aria-label={t('settings.phases.down', { name: type.name })}
                              onClick={() => move(type, 1)}
                            >
                              <Icon name="chev" />
                            </button>
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn-link rowname"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(type.id);
                          }}
                        >
                          <TypePill name={type.name} colour={type.colour} />
                        </button>
                        {availabilitySummary(t, type.availability, zones, locale) ? (
                          <span className="typesum">{availabilitySummary(t, type.availability, zones, locale)}</span>
                        ) : null}
                      </td>
                      <td className={`mono${count(type.id) ? '' : ' ink3'}`}>{count(type.id) || '—'}</td>
                      <td className={`t-sm${type.active && asked ? '' : ' ink3'}`}>
                        {!type.active
                          ? t('settings.rtypes.hidden')
                          : asked
                            ? t('settings.rtypes.visible')
                            : t('settings.rtypes.questionOff')}
                      </td>
                      <td style={{ width: 66 }} onClick={(e) => e.stopPropagation()}>
                        <Switch
                          label={t('settings.rtypes.activeLabel', { name: type.name })}
                          checked={type.active}
                          disabled={readOnly || toggle.isPending}
                          onChange={() => flip(type)}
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
              <TypeIntro asked={asked} />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.rtypes.title')} onClose={() => setSelected(null)}>
            <TypeEditor
              key={selected}
              type={current}
              others={types.filter((x) => x.id !== selected)}
              asked={asked}
              today={today}
              todays={current ? live.filter((r) => r.reservationTypeId === current.id) : []}
              readOnly={readOnly}
              onCreated={(id) => setSelected(id)}
              onClose={() => setSelected(null)}
            />
          </SlideOver>
        ) : null}
      </DockedLayout>
    </>
  );
}

/** A reservation that still counts for the day (not cancelled, not a no-show). */
const isLive = (r: Reservation) => r.bookingStatus !== 'cancelled' && r.bookingStatus !== 'no_show';

/** The explanation beside the list when no type is open (prototype `typeIntro`). */
function TypeIntro({ asked }: { asked: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const go = (path: string) => navigate(`/l/${location.id}/${path}`);
  const row = (title: string, text: string, label: string, path: string, first = false) => (
    <div className="linkrow" style={first ? { borderTop: 'none' } : undefined}>
      <span className="tx">
        <b>{title}</b>
        <span>{text}</span>
      </span>
      <button type="button" className="btn-secondary" onClick={() => go(path)}>
        {label}
      </button>
    </div>
  );
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.rtypes.introBar')}</span>
        <button type="button" className="btn-secondary" onClick={() => go('settings/widget')}>
          <Icon name="monitor" /> {t('settings.rtypes.toWidget')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.rtypes.introTitle')}</h2>
        <p className="meta">{t('settings.rtypes.introMeta', { venue: location.name })}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.rtypes.whatTitle')}</h3>
          <p className="t-sm ink2">{t('settings.rtypes.what')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.widgetTitle')}</h3>
          <p className="sub">{t(asked ? 'settings.rtypes.questionIsOn' : 'settings.rtypes.questionIsOff')}</p>
          {row(
            t('settings.widget.widgetAskReservationType.title'),
            asked ? t('settings.rtypes.widgetOn') : t('settings.rtypes.widgetOff'),
            t('settings.rtypes.setUp'),
            'settings/widget',
            true,
          )}
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.notTagsTitle')}</h3>
          <p className="sub">{t('settings.rtypes.threeTerms')}</p>
          {row(
            t('settings.rtypes.tagsRow'),
            t('settings.rtypes.tagsRowHint'),
            t('settings.rtypes.tagsRow'),
            'settings/rtags',
            true,
          )}
          {row(
            t('settings.rtypes.offersRow'),
            t('settings.rtypes.offersRowHint'),
            t('settings.rtypes.offersButton'),
            'settings/offers',
          )}
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.countsTitle')}</h3>
          <p className="sub">{t('settings.rtypes.countsSub')}</p>
          {row(
            t('settings.rtypes.perDay'),
            t('settings.rtypes.perDayHint'),
            t('settings.rtypes.view'),
            'reservations',
            true,
          )}
          {row(
            t('settings.rtypes.perPeriod'),
            t('settings.rtypes.perPeriodHint'),
            t('settings.rtypes.view'),
            'reports',
          )}
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.rtypes.introFoot')}</span>
      </div>
    </div>
  );
}

/** DR-191 (K): an end before the start is never saved. */
const badPeriod = (a: ReservationTypeAvailability) => !!a.validFrom && !!a.validUntil && a.validFrom > a.validUntil;

const bodyOf = (d: Draft) => ({
  name: d.name.trim(),
  colour: d.colour,
  active: d.active,
  translations: d.translations,
  availability: normalised(d.availability),
  durationMinutes: d.durationMinutes,
  visibility: d.visibility,
});

/**
 * One type (FEAT-024 P9, prototype `typeEditor`): every change saves on its
 * own with the version — name when the field is left, colour, on/off, zones
 * and days at once, translations when their section is left. A new type is
 * created once it has a name no other type has.
 */
function TypeEditor({
  type,
  others,
  asked,
  today,
  todays,
  readOnly,
  onCreated,
  onClose,
}: {
  type: ReservationType | null;
  others: ReservationType[];
  asked: boolean;
  today: string;
  todays: Reservation[];
  readOnly: boolean;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const auto = useAutosave(type);
  const [draft, setDraft] = useState<Draft>(
    type
      ? { ...type, durationMinutes: type.durationMinutes ?? null }
      : {
          name: '',
          colour: TYPE_COLOURS[0]!,
          active: true,
          translations: {},
          availability: { zoneIds: [], days: [], validFrom: null, validUntil: null },
          visibility: 'public',
          durationMinutes: null,
        },
  );
  // The newest draft, so changes made while the new type is being created are not lost.
  const newest = useRef(draft);
  // A new type is created once: two commits in one tick (leaving the name and a click) both see `isPending` false.
  const creating = useRef(false);
  // The last save queued for an existing type: its number and the body it leaves on the server. Numbered, not
  // compared by body: an earlier save may carry the same body, and a refused one must not drop later changes.
  const queued = useRef<{ seq: number; body: string } | null>(null);
  const seq = useRef(0);
  // The new type once the server created it, with the body it holds: a refused follow-up save keeps it, so the next
  // change updates it with its id and version and never creates it a second time.
  const created = useRef<{ saved: ReservationType; sent: string } | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  // Someone else changed the new type meanwhile: the draft became the server copy; shown until the next edit.
  const [stale, setStale] = useState(false);
  const create = useMutation({
    mutationFn: async (d: Draft) => {
      let state = created.current;
      if (!state) {
        const saved = await api.createReservationType(scope, bodyOf(d));
        state = created.current = { saved, sent: JSON.stringify(bodyOf(d)) };
        setCreatedId(saved.id);
      }
      // Every change made meanwhile is saved — also during these saves and the list refresh — before the editor
      // reopens on the stored type, which would otherwise drop them.
      for (;;) {
        const latest = newest.current;
        const body = JSON.stringify(bodyOf(latest));
        const valid = latest.name.trim() !== '' && !latest.availability.days.some(badWindow);
        if (valid && body !== state.sent) {
          let saved: ReservationType;
          try {
            saved = await api.updateReservationType(scope, state.saved.id, {
              ...bodyOf(latest),
              version: state.saved.version,
            });
          } catch (error) {
            if (isCode(error, 'STALE_VERSION')) {
              // Someone else changed the type: the whole draft becomes the server copy, with its version, so nothing
              // old is left to send over the other change. The user enters the last change again.
              const id = state.saved.id;
              const fresh = (await api.reservationTypes(scope)).items.find((x) => x.id === id);
              if (fresh) {
                const copy: Draft = { ...fresh, durationMinutes: fresh.durationMinutes ?? null };
                created.current = { saved: fresh, sent: JSON.stringify(bodyOf(copy)) };
                newest.current = copy;
                setDraft(copy);
              }
              setStale(true);
              throw error;
            }
            // A change made while the refused save was on its way gets its own save.
            if (newest.current !== latest) continue;
            throw error;
          }
          state = created.current = { saved, sent: body };
          continue;
        }
        // The list holds the new type before the editor reopens on it.
        await auto.refresh();
        if (newest.current === latest) return state.saved;
      }
    },
    onSuccess: (saved) => onCreated(saved.id),
    onSettled: () => {
      creating.current = false;
    },
  });
  const remove = useSettingsMutation((id: string) => api.deleteReservationType(scope, id));
  const zones = useZones();
  const name = draft.name.trim();
  const empty = name === '';
  // The new type itself, once created and listed, is not another type with its name.
  const rivals = (id: string | null) => others.filter((x) => x.id !== id);
  const taken = !empty && rivals(createdId).some((x) => x.name.trim().toLowerCase() === name.toLowerCase());
  const used = (type?.usage ?? 0) > 0;
  const commit = (next: Draft) => {
    if (readOnly || next.name.trim() === '' || next.availability.days.some(badWindow)) return;
    if (badPeriod(next.availability)) return;
    const rival = rivals(created.current?.saved.id ?? null);
    if (rival.some((x) => x.name.trim().toLowerCase() === next.name.trim().toLowerCase())) return;
    if (!type) {
      // Nothing new to save for the created type (e.g. leaving the name after the server copy was taken over).
      if (created.current && JSON.stringify(bodyOf(next)) === created.current.sent) return;
      // While it is being created, the create saves `newest` itself.
      if (!creating.current) {
        creating.current = true;
        create.mutate(next);
      }
      return;
    }
    // Compared with what the server holds once the queued saves are done, not with the last answer: a change set
    // back while its save is on its way is a change too.
    const stored = auto.latest.current ?? type;
    const body = JSON.stringify(bodyOf(next));
    if (
      body ===
      (queued.current?.body ?? JSON.stringify(bodyOf({ ...stored, durationMinutes: stored.durationMinutes ?? null })))
    )
      return;
    const mine = (seq.current += 1);
    queued.current = { seq: mine, body };
    void auto
      .save((current) => api.updateReservationType(scope, current.id, { ...bodyOf(next), version: current.version }))
      .then(() => {
        // Only the last queued save, done or refused, lets the next change compare with the stored copy again. An
        // earlier one, even refused, leaves the later saves on their way.
        if (queued.current?.seq === mine) queued.current = null;
      });
  };
  const change = (patch: Partial<Draft>, now = true) => {
    const next = { ...draft, ...patch };
    newest.current = next;
    setDraft(next);
    // The next edit ends the stale message; from then on errors show as usual.
    setStale(false);
    if (now) commit(next);
  };
  const problem = stale
    ? [t('settings.rtypes.staleType')]
    : [
        ...auto.problem,
        ...(create.error && !isCode(create.error, 'STALE_VERSION') ? settingsProblem(create.error, t) : []),
      ];
  return (
    <div className="edcard">
      <div className="edbar">
        {empty ? (
          <span className="saved err">{t('settings.rtypes.nameEmpty')}</span>
        ) : taken ? (
          <span className="saved err">{t('settings.rtypes.nameExists')}</span>
        ) : (
          <SavedState
            saving={auto.saving || create.isPending}
            error={stale ? t('settings.autosave.notSaved') : null}
            creating={!type}
          />
        )}
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{name || t('settings.rtypes.unnamed')}</h2>
            {type ? (
              <p className="meta">
                {t('settings.rtypes.onDay', { count: todays.length, day: t('settings.rtypes.todayLower') })}
              </p>
            ) : null}
          </div>
          <span className={`pill ${draft.active && !empty ? 'pos' : 'neu'}`}>
            {t(draft.active && !empty ? 'settings.rtypes.activePill' : 'settings.rtypes.offPill')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={problem} />
        <div className="edsec">
          <h3>
            {t('settings.rtypes.nameColour')} <span className="pill sig">{t('settings.emails.required')}</span>
          </h3>
          <p className="sub">{t('settings.rtypes.nameColourSub')}</p>
          <div className="field">
            <label htmlFor="type-name">
              {t('settings.tags.name')}
              <span className="req">*</span>
            </label>
            <input
              id="type-name"
              type="text"
              maxLength={60}
              value={draft.name}
              disabled={readOnly}
              placeholder={t('settings.rtypes.namePlaceholder')}
              className={empty || taken ? 'bad' : undefined}
              aria-invalid={empty || taken || undefined}
              onChange={(e) => change({ name: e.target.value }, false)}
              onBlur={() => commit(draft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit(draft);
              }}
            />
            {taken ? <p className="field-error">{t('settings.nameTaken')}</p> : null}
          </div>
          <div className="field">
            <span className="flabel">{t('settings.tags.colour')}</span>
            <div className="rowflex wrap" role="group" aria-label={t('settings.tags.colour')}>
              {TYPE_COLOURS.map((colour) => (
                <button
                  key={colour}
                  type="button"
                  className={`swatch${draft.colour === colour ? ' on' : ''}`}
                  style={{ background: colour }}
                  aria-pressed={draft.colour === colour}
                  aria-label={colour}
                  disabled={readOnly}
                  onClick={() => change({ colour })}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.activeSec')}</h3>
          <p className="sub">{t('settings.rtypes.activeHint')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.tags.inUse')}</b>
              <span>
                {!draft.active || empty
                  ? t('settings.rtypes.isOff')
                  : asked
                    ? t('settings.rtypes.guestsSee')
                    : t('settings.rtypes.editorOnly')}
              </span>
            </span>
            <Switch
              label={t('settings.tags.inUse')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => change({ active: v })}
            />
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.durationSec')}</h3>
          <p className="sub">{t('settings.rtypes.durationHint')}</p>
          <div className="field">
            <Choice<number | 'rule'>
              label={t('settings.rtypes.durationSec')}
              value={draft.durationMinutes ?? 'rule'}
              options={['rule', 60, 90, 120, 150, 180, 240]}
              disabled={readOnly}
              format={(v) =>
                v === 'rule' ? t('settings.rtypes.durationRule') : t('settings.units.minutes', { count: v })
              }
              onChange={(v) => change({ durationMinutes: v === 'rule' ? null : v })}
            />
          </div>
        </div>
        <TypeZones
          value={draft.availability}
          zones={zones}
          readOnly={readOnly}
          onChange={(availability) => change({ availability })}
        />
        <TypeDays
          value={draft.availability}
          readOnly={readOnly}
          onChange={(availability) => change({ availability })}
        />
        {/* DR-191 (K): the dates the type is offered, and who may book it. */}
        <fieldset className="typeperiod" data-testid="type-period">
          <legend>{t('settings.rtypes.period.title')}</legend>
          <label>
            {t('settings.rtypes.period.fromLabel')}
            <input
              type="date"
              value={draft.availability.validFrom ?? ''}
              disabled={readOnly}
              onChange={(e) => change({ availability: { ...draft.availability, validFrom: e.target.value || null } })}
            />
          </label>
          <label>
            {t('settings.rtypes.period.untilLabel')}
            <input
              type="date"
              value={draft.availability.validUntil ?? ''}
              disabled={readOnly}
              onChange={(e) => change({ availability: { ...draft.availability, validUntil: e.target.value || null } })}
            />
          </label>
          {badPeriod(draft.availability) ? <p role="alert">{t('settings.rtypes.period.bad')}</p> : null}
          <p className="t-sm ink3">{t('settings.rtypes.period.hint')}</p>
        </fieldset>
        <label className="typevis">
          {t('settings.rtypes.visibility.label')}
          <select
            value={draft.visibility}
            disabled={readOnly}
            onChange={(e) => change({ visibility: e.target.value as Draft['visibility'] })}
          >
            <option value="public">{t('settings.rtypes.visibility.public')}</option>
            <option value="staff">{t('settings.rtypes.visibility.staff')}</option>
          </select>
        </label>
        <div onBlur={() => commit(draft)}>
          <TranslationFields
            fields={[{ key: 'name', label: t('settings.tags.name'), maxLength: 60 }]}
            value={draft.translations}
            readOnly={readOnly}
            onChange={(translations) => change({ translations }, false)}
          />
        </div>
        {type ? (
          <div className="edsec">
            <h3>{t('settings.rtypes.onDaySec', { day: t('settings.rtypes.todayLower') })}</h3>
            <p className="sub">{t('settings.rtypes.onDaySub')}</p>
            {todays.length ? (
              <>
                {todays.slice(0, 12).map((r) => (
                  <div key={r.id} className="linkrow">
                    <span className="mono t-sm" style={{ width: 42, flex: 'none', fontWeight: 600 }}>
                      {r.time.slice(0, 5)}
                    </span>
                    <span className="tx">
                      <b>{r.guest?.name ?? t('res.noName')}</b>
                      <span>{t('settings.rtags.bookingLine', { count: r.partySize })}</span>
                    </span>
                    <button
                      type="button"
                      className="btn-text"
                      aria-label={t('settings.tags.openNamed', { name: r.guest?.name ?? t('res.noName') })}
                      onClick={() => navigate(`/l/${location.id}/reservations?date=${today}&r=${r.id}`)}
                    >
                      {t('settings.tags.open')}
                    </button>
                  </div>
                ))}
                {todays.length > 12 ? (
                  <p className="t-sm ink3" style={{ marginTop: 8 }}>
                    {t('settings.rtypes.andMore', { count: todays.length - 12 })}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="t-sm ink3">{t('settings.rtypes.noneOnDay')}</p>
            )}
          </div>
        ) : null}
      </div>
      {readOnly || !type ? null : (
        <div className="pfoot">
          {used ? (
            <span className="mtd">{t('settings.rtypes.usedNote')}</span>
          ) : (
            <>
              <button
                type="button"
                className="btn-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(type.id, { onSuccess: onClose })}
              >
                <Icon name="trash" /> {t('settings.delete')}
              </button>
              <span className="mtd">{t('settings.rtypes.neverUsed')}</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** FEAT-020 item 1: the zones the type may sit in; none chosen = every zone. */
function TypeZones({
  value,
  zones,
  readOnly,
  onChange,
}: {
  value: ReservationTypeAvailability;
  zones: { id: string; name: string; tables: number }[];
  readOnly: boolean;
  onChange: (value: ReservationTypeAvailability) => void;
}) {
  const { t, i18n } = useTranslation();
  const chosen = new Set(value.zoneIds);
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Every zone chosen is the same as none: no restriction.
    onChange({
      ...value,
      zoneIds: next.size === zones.length ? [] : zones.filter((z) => next.has(z.id)).map((z) => z.id),
    });
  };
  const names = zonesSummary(value, zones, i18n.resolvedLanguage ?? 'nl');
  return (
    <div className="edsec">
      <h3>{t('settings.rtypes.avail.zonesTitle')}</h3>
      <p className="sub">{t('settings.rtypes.avail.zonesSub')}</p>
      <div className="rowflex wrap typechips" role="group" aria-label={t('settings.rtypes.avail.zonesLabel')}>
        <button
          type="button"
          className={`chip${chosen.size === 0 ? ' on' : ''}`}
          aria-pressed={chosen.size === 0}
          disabled={readOnly}
          onClick={() => onChange({ ...value, zoneIds: [] })}
        >
          {t('settings.rtypes.avail.allZones')}
        </button>
        {zones.map((zone) => (
          <button
            key={zone.id}
            type="button"
            className={`chip${chosen.has(zone.id) ? ' on' : ''}`}
            aria-pressed={chosen.has(zone.id)}
            disabled={readOnly}
            onClick={() => toggle(zone.id)}
          >
            {zone.name} <span className="ink3 mono">{zone.tables}</span>
          </button>
        ))}
      </div>
      <p className="t-sm ink3 typenote">
        {names ? t('settings.rtypes.avail.onlyIn', { zones: names }) : t('settings.rtypes.avail.everyZone')}
      </p>
    </div>
  );
}

/** Times a staff member can pick: every quarter from 07:00 to 23:45, plus a stored time off that grid. */
function timeOptions(current: string | null): string[] {
  const times: string[] = [];
  for (let m = 7 * 60; m <= 23 * 60 + 45; m += 15) {
    times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  if (current && !times.includes(current)) times.push(current);
  return times.sort();
}

/**
 * FEAT-020 items 1 and 6: the weekdays the type may be booked on, each with an
 * optional first and last arrival (empty follows the day's services), quick
 * picks, copying Monday to Tuesday–Friday and Saturday to Sunday, and the
 * one-line summary. Existing reservations are never changed.
 */
function TypeDays({
  value,
  readOnly,
  onChange,
}: {
  value: ReservationTypeAvailability;
  readOnly: boolean;
  onChange: (value: ReservationTypeAvailability) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'nl';
  // No day rule means every day without a window: shown as seven days that are on.
  const days: ReservationTypeDay[] = value.days.length
    ? value.days
    : WEEKDAYS.map((weekday) => ({ weekday, from: null, until: null }));
  const dayOf = (weekday: number) => days.find((d) => d.weekday === weekday);
  const setDays = (next: ReservationTypeDay[]) =>
    onChange({ ...value, days: [...next].sort((a, b) => a.weekday - b.weekday) });
  const only = (weekdays: number[]) =>
    setDays(weekdays.map((weekday) => dayOf(weekday) ?? { weekday, from: null, until: null }));
  const isSet = (weekdays: number[]) =>
    value.days.length === weekdays.length && weekdays.every((weekday) => value.days.some((d) => d.weekday === weekday));
  const toggle = (weekday: number) => {
    const day = dayOf(weekday);
    if (day) setDays(days.filter((d) => d.weekday !== weekday));
    else setDays([...days, { weekday, from: null, until: null }]);
  };
  const setTime = (weekday: number, key: 'from' | 'until', time: string) =>
    setDays(days.map((d) => (d.weekday === weekday ? { ...d, [key]: time || null } : d)));
  const copy = (from: number, to: number[]) => {
    const source = dayOf(from);
    if (!source) return;
    setDays(days.map((d) => (to.includes(d.weekday) ? { ...d, from: source.from, until: source.until } : d)));
  };
  const summary = daysSummary(t, normalised(value), locale);
  return (
    <div className="edsec">
      <h3>{t('settings.rtypes.avail.daysTitle')}</h3>
      <p className="sub">{t('settings.rtypes.avail.daysSub')}</p>
      <div className="rowflex wrap typepicks" role="group" aria-label={t('settings.rtypes.avail.quick')}>
        <button
          type="button"
          className={`chip${value.days.length === 0 ? ' on' : ''}`}
          aria-pressed={value.days.length === 0}
          disabled={readOnly}
          onClick={() => onChange({ ...value, days: [] })}
        >
          {t('settings.rtypes.avail.allDays')}
        </button>
        <button
          type="button"
          className={`chip${isSet(WORKDAYS) ? ' on' : ''}`}
          aria-pressed={isSet(WORKDAYS)}
          disabled={readOnly}
          onClick={() => only(WORKDAYS)}
        >
          {t('settings.rtypes.avail.workdays')}
        </button>
        <button
          type="button"
          className={`chip${isSet(WEEKEND) ? ' on' : ''}`}
          aria-pressed={isSet(WEEKEND)}
          disabled={readOnly}
          onClick={() => only(WEEKEND)}
        >
          {t('settings.rtypes.avail.weekend')}
        </button>
      </div>
      <div className="typeweek" role="table" aria-label={t('settings.rtypes.avail.daysLabel')}>
        <div className="tw-head" role="row">
          <span role="columnheader">{t('settings.rtypes.avail.day')}</span>
          <span role="columnheader">{t('settings.rtypes.avail.first')}</span>
          <span role="columnheader">{t('settings.rtypes.avail.last')}</span>
        </div>
        {WEEKDAYS.map((weekday) => {
          const day = dayOf(weekday);
          const name = weekdayName(weekday, locale, 'long');
          return (
            <div
              key={weekday}
              className={`tw-row${day ? '' : ' off'}${day && badWindow(day) ? ' bad' : ''}`}
              role="row"
            >
              <span role="cell" className="tw-day">
                <Switch
                  label={t('settings.rtypes.avail.dayOn', { day: name })}
                  checked={Boolean(day)}
                  // The last day stays on: no day at all would read as every day.
                  disabled={readOnly || (Boolean(day) && days.length === 1)}
                  onChange={() => toggle(weekday)}
                />
                <b>{name}</b>
              </span>
              {(['from', 'until'] as const).map((key) => (
                <span role="cell" key={key}>
                  <select
                    aria-label={t(key === 'from' ? 'settings.rtypes.avail.firstOf' : 'settings.rtypes.avail.lastOf', {
                      day: name,
                    })}
                    value={day?.[key] ?? ''}
                    disabled={readOnly || !day}
                    onChange={(e) => setTime(weekday, key, e.target.value)}
                  >
                    <option value="">
                      {t(key === 'from' ? 'settings.rtypes.avail.opening' : 'settings.rtypes.avail.closing')}
                    </option>
                    {timeOptions(day?.[key] ?? null).map((time) => (
                      <option key={time} value={time}>
                        {time}
                      </option>
                    ))}
                  </select>
                </span>
              ))}
            </div>
          );
        })}
      </div>
      {days.some(badWindow) ? (
        <p className="field-error" role="alert">
          {t('settings.rtypes.avail.badWindow')}
        </p>
      ) : null}
      {readOnly ? null : (
        <div className="rowflex wrap typecopy">
          <button type="button" className="btn-secondary" disabled={!dayOf(1)} onClick={() => copy(1, [2, 3, 4, 5])}>
            {t('settings.rtypes.avail.copyMonday')}
          </button>
          <button type="button" className="btn-secondary" disabled={!dayOf(6)} onClick={() => copy(6, [7])}>
            {t('settings.rtypes.avail.copySaturday')}
          </button>
        </div>
      )}
      <p className="t-sm ink3 typenote">
        {summary ? t('settings.rtypes.avail.bookable', { summary }) : t('settings.rtypes.avail.everyDay')}{' '}
        {t('settings.rtypes.avail.existing')}
      </p>
    </div>
  );
}
