import type { CreateOfferRequest, Offer, OfferTranslations } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, settingsProblem, Stepper, Switch, WEEKDAYS } from './controls';
import { useLocationAutosave } from './parts';
import { useOffers } from './queries';
import { TranslationFields } from './TranslationFields';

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

const bodyOf = (o: Offer): CreateOfferRequest => ({
  name: o.name,
  description: o.description,
  weekdays: o.weekdays,
  fromTime: o.fromTime,
  toTime: o.toTime,
  minParty: o.minParty,
  maxParty: o.maxParty,
  validFrom: o.validFrom,
  validTo: o.validTo,
  active: o.active,
  online: o.online,
  translations: o.translations ?? {},
});

/** Archived offers last, as the prototype sorts them. */
const archivedLast = (offers: Offer[]) => [...offers].sort((a, b) => Number(a.archived) - Number(b.archived));

/**
 * Offers as in the prototype v48 (FEAT-024 P9, `SCR.offers`; block B22a;
 * SET-004; register DR-73 c): the location's own offers and HQ's, each with
 * its description, when it applies, how often it was booked this month and
 * an active switch; the editor beside the list saves every change on its own
 * (DR-161 b). An HQ offer is switched on or off for this location only and is
 * changed on the HQ screen. A booked offer is archived, not deleted.
 */
export function OffersPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const query = useOffers();
  const summary = useOfferSummary();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const offers = query.data.items;
  const current = selected === 'new' ? null : (offers.find((o) => o.id === selected) ?? null);
  const add = readOnly ? null : (
    <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
      {t('settings.offers.add')} <Icon name="plus" />
    </button>
  );
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.offers.title')}</h1>
          <p className="sub">{t('settings.offers.tagline')}</p>
        </div>
        {add}
      </div>
      <div className="secguide">{t('settings.offers.guide')}</div>
      <DockedLayout id="set-offers" empty={{ title: t('dock.offers.title'), body: t('dock.offers.body'), action: add }}>
        <div className="modegrid">
          <OfferList
            offers={offers}
            selected={selected}
            onSelect={setSelected}
            summary={summary}
            renderSwitch={(o) => <OfferSwitch offer={o} readOnly={readOnly} />}
          />
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.offers.title')} onClose={() => setSelected(null)}>
            {current?.scope === 'organisation' ? (
              <HqOfferNote offer={current} summary={summary(current)} onClose={() => setSelected(null)} />
            ) : (
              <OfferEditor
                key={selected === 'new' ? 'new' : selected}
                offer={current}
                readOnly={readOnly}
                target="location"
                onCreated={(id) => setSelected(id)}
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
  renderSwitch?: (o: Offer) => ReactNode;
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
        <caption className="sr-only">{t('settings.offers.title')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('settings.offers.offer')}</th>
            <th scope="col">{t('settings.offers.when')}</th>
            <th scope="col" title={t('settings.offers.monthTitle')}>
              {t('settings.offers.month')}
            </th>
            <th scope="col">{t('settings.offers.active')}</th>
          </tr>
        </thead>
        <tbody>
          {archivedLast(offers).map((o) => (
            <tr
              key={o.id}
              className={`${selected === o.id ? 'on' : ''}${o.archived ? ' ink3' : ''}`}
              onClick={() => onSelect(o.id)}
            >
              <td>
                <button
                  type="button"
                  className="rowlink"
                  aria-current={selected === o.id ? 'true' : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(o.id);
                  }}
                >
                  <b>{o.name}</b>
                </button>{' '}
                {o.scope === 'organisation' ? <span className="pill vio">{t('settings.offers.hq')}</span> : null}
                {o.archived ? <span className="pill neu">{t('settings.offers.archived')}</span> : null}
                {!o.online ? <span className="pill neu">{t('settings.offers.staffOnly')}</span> : null}
                <div className="t-sm ink3 ellipsis" style={{ maxWidth: '40ch' }}>
                  {o.description}
                </div>
              </td>
              <td className="ink2 t-sm">{summary(o)}</td>
              <td className="mono">{o.usage.month || '—'}</td>
              <td onClick={(e) => e.stopPropagation()}>{o.archived ? null : renderSwitch?.(o)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The row's switch: an own offer's active, or an HQ offer's "on here"; saved at once with a toast. */
function OfferSwitch({ offer, readOnly }: { offer: Offer; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const auto = useAutosave(offer);
  const hq = offer.scope === 'organisation';
  const on = hq ? offer.enabledHere : offer.active;
  return (
    <Switch
      label={t(hq ? 'settings.offers.enabledHere' : 'settings.offers.activeLabel', { name: offer.name })}
      checked={on}
      disabled={readOnly || auto.saving}
      onChange={(next) =>
        void auto
          .save((current) =>
            hq
              ? api.setOfferState(scope, current.id, next)
              : api.updateOffer(scope, current.id, {
                  ...bodyOf(current),
                  active: next,
                  archived: current.archived,
                  version: current.version,
                }),
          )
          .then((saved) => {
            if (saved) toast.show(t(next ? 'settings.tags.nowOn' : 'settings.tags.nowOff', { name: saved.name }));
          })
      }
    />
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

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What is not yet in order (prototype `aanbodProblemen`): shown, and nothing is sent until it is. */
function problemsOf(d: CreateOfferRequest, t: (key: string) => string): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push(t('settings.offers.p.name'));
  if (!d.description.trim()) out.push(t('settings.offers.p.description'));
  if ((d.fromTime === null) !== (d.toTime === null)) out.push(t('settings.offers.p.bothTimes'));
  else if (d.fromTime && d.toTime && d.fromTime >= d.toTime) out.push(t('settings.offers.p.timeOrder'));
  if (d.maxParty !== null && d.maxParty < d.minParty) out.push(t('settings.offers.p.party'));
  if (d.validFrom && d.validTo && d.validFrom > d.validTo) out.push(t('settings.offers.p.period'));
  return out;
}

/**
 * An offer of the location (`target: 'location'`) or of HQ (`'hq'`), as the
 * prototype's `offerEditor`: every change saves on its own with the version;
 * a new offer is made once its name and description are filled in.
 */
export function OfferEditor({
  offer,
  readOnly,
  target,
  onCreated,
  onClose,
}: {
  offer: Offer | null;
  readOnly: boolean;
  target: 'location' | 'hq';
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const id = useId();
  const auto = useAutosave(offer);
  const [draft, setDraft] = useState<CreateOfferRequest>(
    offer
      ? bodyOf(offer)
      : {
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
          translations: {},
        },
  );
  const [refused, setRefused] = useState<string[]>([]);
  const problems = problemsOf(draft, t);
  const create = useMutation({
    mutationFn: (body: CreateOfferRequest) =>
      target === 'hq' ? api.createHqOffer(scope.organisationId, body) : api.createOffer(scope, body),
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created.id);
    },
    onError: (error) => setRefused(settingsProblem(error, t)),
  });
  const remove = useMutation({
    mutationFn: (offerId: string) =>
      target === 'hq' ? api.deleteHqOffer(scope.organisationId, offerId) : api.deleteOffer(scope, offerId),
    onSuccess: async () => {
      await auto.refresh();
      toast.show(t('settings.offers.deleted'));
      onClose();
    },
    onError: (error) => setRefused(settingsProblem(error, t)),
  });
  /** Saves the draft with a change, once everything is in order. */
  const commit = (change: Partial<CreateOfferRequest> & { archived?: boolean } = {}) => {
    const { archived, ...fields } = change;
    const next = { ...draft, ...fields };
    setDraft(next);
    if (readOnly || problemsOf(next, t).length) return;
    setRefused([]);
    const body: CreateOfferRequest = {
      ...next,
      name: next.name.trim(),
      description: next.description.trim(),
    };
    if (!offer) {
      if (!create.isPending) create.mutate(body);
      return;
    }
    // Nothing differs from what is stored (a field put back as it was): nothing to send.
    const stored = auto.latest.current ?? offer;
    if (archived === undefined && JSON.stringify(body) === JSON.stringify(bodyOf(stored))) return;
    void auto.save((current) => {
      const update = { ...body, archived: archived ?? current.archived, version: current.version };
      return target === 'hq'
        ? api.updateHqOffer(scope.organisationId, current.id, update)
        : api.updateOffer(scope, current.id, update);
    });
  };
  const latest = auto.latest.current ?? offer;
  const archived = latest?.archived ?? false;
  const usage = latest?.usage ?? { upcoming: 0, total: 0, month: 0 };
  const summary = useOfferSummary()({ ...draft });
  const toggleDay = (day: number) =>
    commit({
      weekdays: draft.weekdays.includes(day)
        ? draft.weekdays.filter((d) => d !== day)
        : [...draft.weekdays, day].sort(),
    });
  const archive = () => commit({ archived: !archived });
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState saving={auto.saving || create.isPending} creating={!offer} error={null} />
        {offer && !readOnly && usage.total > 0 ? (
          <button
            type="button"
            className="icbtn"
            aria-label={t(archived ? 'settings.offers.restore' : 'settings.offers.archive')}
            title={t(archived ? 'settings.offers.restore' : 'settings.offers.archive')}
            onClick={archive}
          >
            <Icon name="archive" />
          </button>
        ) : null}
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{draft.name.trim() || t('settings.offers.unnamed')}</h2>
            <p className="meta">{summary}</p>
          </div>
          <span className={`pill ${!archived && draft.active ? 'pos' : 'neu'}`}>
            {t(
              archived
                ? 'settings.offers.archived'
                : draft.active
                  ? 'settings.offers.activePill'
                  : 'settings.tags.offPill',
            )}
          </span>
        </div>
      </div>
      <div className="pbody">
        {problems.length ? (
          <div className="secguide" role="status">
            <b>{t('settings.offers.notInOrder')}</b> {problems.join(' ')}
          </div>
        ) : null}
        <Problems messages={[...refused, ...auto.problem]} />
        <div className="edsec">
          <h3>
            {t('settings.offers.s1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.offers.s1Sub')}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.offers.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              maxLength={100}
              value={draft.name}
              disabled={readOnly}
              autoFocus={!offer}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              onBlur={() => latest?.name !== draft.name.trim() && commit()}
            />
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-desc`}>
              {t('settings.offers.description')}
              <span className="req">*</span>
            </label>
            <textarea
              id={`${id}-desc`}
              maxLength={500}
              value={draft.description}
              disabled={readOnly}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              onBlur={() => latest?.description !== draft.description.trim() && commit()}
            />
          </div>
        </div>
        {/* Our extra (FEAT-019): the texts in the other languages, saved when the section is left. */}
        <div
          onBlur={(e) => {
            if (offer && !e.currentTarget.contains(e.relatedTarget as Node | null)) commit();
          }}
        >
          <TranslationFields
            fields={[
              { key: 'name', label: t('settings.offers.name'), maxLength: 100 },
              { key: 'description', label: t('settings.offers.description'), maxLength: 500 },
            ]}
            value={(draft.translations ?? {}) as OfferTranslations}
            readOnly={readOnly}
            onChange={(translations) => setDraft({ ...draft, translations })}
          />
        </div>
        <div className="edsec">
          <h3>{t('settings.offers.s2')}</h3>
          <p className="sub">{t('settings.offers.s2Sub')}</p>
          <div className="field">
            <span className="flabel">{t('settings.offers.days')}</span>
            <div className="statusrow" role="group" aria-label={t('settings.offers.daysLabel')}>
              {WEEKDAYS.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={`chip${draft.weekdays.includes(day) ? ' on' : ''}`}
                  aria-pressed={draft.weekdays.includes(day)}
                  aria-label={t(`settings.days.long.${day}`)}
                  disabled={readOnly}
                  onClick={() => toggleDay(day)}
                >
                  {t(`settings.days.short.${day}`)}
                </button>
              ))}
            </div>
            <span className="hint">{t('settings.offers.noDayEveryDay')}</span>
          </div>
          <div className="fgrid2">
            <TimeField
              label={t('settings.offers.arrivalFrom')}
              value={draft.fromTime}
              disabled={readOnly}
              onCommit={(v) => commit({ fromTime: v })}
            />
            <TimeField
              label={t('settings.offers.arrivalTo')}
              value={draft.toTime}
              disabled={readOnly}
              onCommit={(v) => commit({ toTime: v })}
            />
          </div>
          <div className="fgrid2">
            <div className="field">
              <span className="flabel">{t('settings.offers.minParty')}</span>
              <Stepper
                label={t('settings.offers.minParty')}
                value={draft.minParty}
                unit={String(draft.minParty)}
                min={1}
                max={draft.maxParty ?? 1000}
                disabled={readOnly}
                onChange={(v) => commit({ minParty: v })}
              />
            </div>
            <div className="field">
              <span className="flabel">{t('settings.offers.maxParty')}</span>
              <Stepper
                label={t('settings.offers.maxParty')}
                value={draft.maxParty ?? 0}
                unit={draft.maxParty === null ? t('settings.offers.noMax') : String(draft.maxParty)}
                min={0}
                max={1000}
                disabled={readOnly}
                onChange={(v) =>
                  commit({
                    // Below the minimum means no maximum; up from none starts at the minimum.
                    maxParty: draft.maxParty === null ? Math.max(draft.minParty, v) : v < draft.minParty ? null : v,
                  })
                }
              />
            </div>
          </div>
          <div className="fgrid2">
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`${id}-from`}>{t('settings.offers.runsFrom')}</label>
              <input
                id={`${id}-from`}
                type="date"
                value={draft.validFrom ?? ''}
                disabled={readOnly}
                onChange={(e) => commit({ validFrom: e.target.value || null })}
              />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`${id}-to`}>{t('settings.offers.runsTo')}</label>
              <input
                id={`${id}-to`}
                type="date"
                value={draft.validTo ?? ''}
                disabled={readOnly}
                onChange={(e) => commit({ validTo: e.target.value || null })}
              />
            </div>
          </div>
          <p className="hint">{t('settings.offers.summed', { summary })}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.offers.s3')}</h3>
          <p className="sub">{t('settings.offers.s3Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.offers.active')}</b>
              <span>{t(archived ? 'settings.offers.activeArchived' : 'settings.offers.activeHint')}</span>
            </span>
            {archived ? null : (
              <Switch
                label={t('settings.offers.activeLabel', { name: draft.name.trim() || t('settings.offers.unnamed') })}
                checked={draft.active}
                disabled={readOnly}
                onChange={(v) => commit({ active: v })}
              />
            )}
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.offers.online')}</b>
              <span>{t('settings.offers.onlineHint')}</span>
            </span>
            <Switch
              label={t('settings.offers.onlineLabel', { name: draft.name.trim() || t('settings.offers.unnamed') })}
              checked={draft.online}
              disabled={readOnly}
              onChange={(v) => commit({ online: v })}
            />
          </div>
          {target === 'location' ? <ShowOffersRow readOnly={readOnly} /> : null}
        </div>
        {offer ? (
          <div className="edsec">
            <h3>{t('settings.offers.s4')}</h3>
            <p className="sub">{t('settings.offers.s4Sub')}</p>
            {(
              [
                ['useMonth', usage.month ?? 0],
                ['useUpcoming', usage.upcoming],
                ['useTotal', usage.total],
              ] as const
            ).map(([key, n], i) => (
              <div key={key} className="linkrow" style={i === 0 ? { borderTop: 'none' } : undefined}>
                <span className="tx">
                  <b>{t(`settings.offers.${key}`)}</b>
                  <span>{t(`settings.offers.${key}Hint`)}</span>
                </span>
                <b className="mono">{t('settings.offers.times', { count: n })}</b>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div className="pfoot">
        {target === 'location' ? (
          <button type="button" className="btn-secondary" onClick={() => navigate(`/l/${location.id}/settings/widget`)}>
            <Icon name="eye" /> {t('settings.offers.viewInWidget')}
          </button>
        ) : null}
        {offer && !readOnly ? (
          usage.total > 0 ? (
            <button type="button" className="btn-secondary" onClick={archive}>
              <Icon name="archive" /> {t(archived ? 'settings.offers.restore' : 'settings.offers.archive')}
            </button>
          ) : (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(offer.id)}
            >
              <Icon name="trash" /> {t('settings.delete')}
            </button>
          )
        ) : null}
        {offer ? (
          <span className="mtd">
            {usage.total ? t('settings.offers.linked', { count: usage.total }) : t('settings.offers.notLinked')}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A time as hh:mm, saved when the field is left; empty means no limit. */
function TimeField({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: string | null;
  disabled: boolean;
  onCommit: (value: string | null) => void;
}) {
  const id = useId();
  const { t } = useTranslation();
  const [text, setText] = useState(value ?? '');
  const bad = text.trim() !== '' && !TIME.test(text.trim());
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        placeholder={t('settings.offers.hhmm')}
        className={bad ? 'bad' : undefined}
        value={text}
        disabled={disabled}
        aria-invalid={bad || undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const v = text.trim();
          if (v === '' ? value !== null : TIME.test(v) && v !== value) onCommit(v === '' ? null : v);
        }}
      />
      {bad ? <span className="err">{t('settings.offers.badTime')}</span> : null}
    </div>
  );
}

/** "Show in the widget" (prototype: here too): the location's switch for all offers together. */
function ShowOffersRow({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const { settings, store } = useLocationAutosave();
  if (!settings) return null;
  return (
    <div className="linkrow">
      <span className="tx">
        <b>{t('settings.offers.showInWidget')}</b>
        <span>{t('settings.offers.showInWidgetHint')}</span>
      </span>
      <Switch
        label={t('settings.offers.showInWidgetLabel')}
        checked={settings.widgetShowOffers}
        disabled={readOnly}
        onChange={(v) => store(() => ({ widgetShowOffers: v }))}
      />
    </div>
  );
}
