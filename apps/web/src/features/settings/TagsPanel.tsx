import type { TagDefinition, TagKind } from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { businessDate } from '../../lib/i18n/format';
import { useCan } from '../../lib/session/permissions';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useReservations, useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, settingsProblem, Switch } from './controls';
import { useTags } from './queries';

/** The prototype's tag colours (TAGCOLS), without its duplicates; the first is a new tag's colour. */
export const TAG_COLOURS = ['#7D7B57', '#3E8E5A', '#C84B4B', '#4D8A8C', '#A8761F', '#8A7B5A', '#4A5A4E', '#6F6F69'];

/** A tag as the prototype draws it (`tagPill`): a pill with a coloured dot. */
export function TagPill({ name, colour }: { name: string; colour: string | null }) {
  const c = colour ?? TAG_COLOURS[0]!;
  return (
    <span className="tagpill" style={{ borderColor: `${c}55`, background: `${c}14`, color: c }}>
      <span className="tagdot" style={{ background: c }} aria-hidden="true" />
      {name}
    </span>
  );
}

const bodyOf = (tag: TagDefinition) => ({
  name: tag.name,
  colour: tag.colour,
  description: tag.description,
  active: tag.active,
  version: tag.version,
});

/**
 * Guest tags and reservation tags as in the prototype v48 (FEAT-024 P9,
 * `SCR.gtags`, `SCR.rtags`; register DR-161 a reverses DR-111 c): the
 * catalogue with colour, explanation and an active switch per row, and the
 * editor beside it. The guest and reservation editors offer the active tags
 * in their colour; a tag switched off stays on whoever already has it.
 * Every change is its own version-checked request (DR-161 b).
 */
export function TagsPanel({ kind, readOnly }: { kind: TagKind; readOnly: boolean }) {
  const { t } = useTranslation();
  const query = useTags(kind);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const k = kind === 'guest' ? 'gtags' : 'rtags';
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const tags = query.data.items;
  const current = selected === 'new' ? null : (tags.find((x) => x.id === selected) ?? null);
  const add = readOnly ? null : (
    <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
      {t(`settings.${k}.add`)} <Icon name="plus" />
    </button>
  );
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t(`settings.${k}.title`)}</h1>
          <p className="sub">
            {t('settings.tags.counts', { count: tags.length, active: tags.filter((x) => x.active).length })}
          </p>
        </div>
        {add}
      </div>
      {kind === 'guest' ? <div className="secguide">{t('settings.gtags.guide')}</div> : null}
      <DockedLayout
        id={`set-${k}`}
        empty={{ title: t('dock.tags.title'), body: t('dock.tags.body'), action: kind === 'guest' ? add : undefined }}
      >
        <div className="modegrid">
          <div className="card flush listscroll">
            {tags.length === 0 ? (
              <p className="empty-note">{t(`settings.${k}.empty`)}</p>
            ) : (
              <TagList kind={kind} tags={tags} selected={selected} readOnly={readOnly} onOpen={setSelected} />
            )}
          </div>
          {selected === null && kind === 'reservation' ? (
            <div className="introwrap">
              <ReservationTagIntro active={tags.filter((x) => x.active).length} />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t(`settings.${k}.title`)} onClose={() => setSelected(null)}>
            <TagEditor
              key={selected === 'new' ? 'new' : selected}
              kind={kind}
              tag={current}
              colour={TAG_COLOURS[tags.length % TAG_COLOURS.length]!}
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

function TagList({
  kind,
  tags,
  selected,
  readOnly,
  onOpen,
}: {
  kind: TagKind;
  tags: TagDefinition[];
  selected: string | null;
  readOnly: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const k = kind === 'guest' ? 'gtags' : 'rtags';
  return (
    <table className="tbl">
      <caption className="sr-only">{t(`settings.${k}.title`)}</caption>
      <thead>
        <tr>
          <th scope="col">{t('settings.tags.tag')}</th>
          <th scope="col">{t(`settings.${k}.usedCol`)}</th>
          <th scope="col">{t(`settings.${k}.descCol`)}</th>
          <th scope="col">{t(`settings.${k}.activeCol`)}</th>
        </tr>
      </thead>
      <tbody>
        {tags.map((tag) => (
          <tr key={tag.id} className={selected === tag.id ? 'on' : undefined} onClick={() => onOpen(tag.id)}>
            <td>
              <button
                type="button"
                className="rowlink"
                aria-label={tag.name}
                aria-current={selected === tag.id ? 'true' : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(tag.id);
                }}
              >
                <TagPill name={tag.name} colour={tag.colour} />
              </button>
            </td>
            <td className={`mono${tag.usage ? '' : ' ink3'}`}>{tag.usage || '—'}</td>
            <td className="ink3 t-sm ellipsis" style={{ maxWidth: '32ch' }}>
              {tag.description || '—'}
            </td>
            <td style={{ width: 66 }} onClick={(e) => e.stopPropagation()}>
              <RowSwitch kind={kind} tag={tag} readOnly={readOnly} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The row's active switch: saved at once, with a toast as the prototype ("Allergie is on"). */
function RowSwitch({ kind, tag, readOnly }: { kind: TagKind; tag: TagDefinition; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const auto = useAutosave(tag);
  return (
    <Switch
      label={t(kind === 'guest' ? 'settings.gtags.activeLabel' : 'settings.rtags.activeLabel', { name: tag.name })}
      checked={tag.active}
      disabled={readOnly || auto.saving}
      onChange={(next) =>
        void auto
          .save((current) => api.updateTag(scope, current.id, { ...bodyOf(current), active: next }))
          .then((saved) => {
            if (saved) toast.show(t(next ? 'settings.tags.nowOn' : 'settings.tags.nowOff', { name: saved.name }));
          })
      }
    />
  );
}

function TagEditor({
  kind,
  tag,
  colour: firstColour,
  readOnly,
  onCreated,
  onClose,
}: {
  kind: TagKind;
  tag: TagDefinition | null;
  colour: string;
  readOnly: boolean;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const id = useId();
  const auto = useAutosave(tag);
  const k = kind === 'guest' ? 'gtags' : 'rtags';
  const [name, setName] = useState(tag?.name ?? '');
  const [colour, setColour] = useState(tag?.colour ?? firstColour);
  const [description, setDescription] = useState(tag?.description ?? '');
  const [active, setActive] = useState(tag?.active ?? true);
  const [problem, setProblem] = useState<string[]>([]);
  const empty = name.trim() === '';
  const create = useMutation({
    mutationFn: () =>
      api.createTag(scope, { kind, name: name.trim(), colour, description: description.trim() || null, active }),
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created.id);
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const remove = useMutation({
    mutationFn: (tagId: string) => api.deleteTag(scope, tagId),
    onSuccess: async () => {
      await auto.refresh();
      toast.show(t('settings.tags.deleted'));
      onClose();
    },
    onError: (error) => setProblem(settingsProblem(error, t)),
  });
  const send = (change: Partial<{ name: string; colour: string; description: string | null; active: boolean }>) => {
    if (readOnly) return;
    if (!tag) {
      // A new tag is made once it has a name (the prototype cannot save one without).
      if (!empty && !create.isPending) create.mutate();
      return;
    }
    setProblem([]);
    void auto.save((current) => api.updateTag(scope, current.id, { ...bodyOf(current), ...change }));
  };
  const commitName = () => {
    if (empty) return;
    if (!tag || name.trim() !== auto.latest.current?.name) send({ name: name.trim() });
  };
  const usage = tag?.usage ?? 0;
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState
          saving={auto.saving || create.isPending}
          creating={!tag}
          error={empty ? t('settings.tags.nameRequired') : null}
        />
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
            <h2>{name.trim() || t('settings.tags.unnamed')}</h2>
            <p className="meta">{t(`settings.${k}.meta`, { count: usage })}</p>
          </div>
          <span className={`pill ${active ? 'pos' : 'neu'}`}>
            {t(active ? `settings.${k}.onPill` : 'settings.tags.offPill')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={[...problem, ...auto.problem]} />
        {kind === 'reservation' ? (
          <div className="edsec">
            <h3>{t('settings.rtags.sec1')}</h3>
            <p className="sub">{t('settings.rtags.sec1Sub')}</p>
            <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
              {description.trim() || t('settings.rtags.noDescription')}
            </p>
            <div className="secguide" style={{ margin: '12px 0 0' }}>
              {t('settings.rtags.perBooking')}
            </div>
          </div>
        ) : null}
        <div className="edsec">
          <h3>
            {t(kind === 'guest' ? 'settings.gtags.sec1' : 'settings.rtags.sec2')}{' '}
            <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t(kind === 'guest' ? 'settings.gtags.sec1Sub' : 'settings.rtags.sec2Sub')}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.tags.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              className={empty ? 'bad' : undefined}
              maxLength={40}
              value={name}
              disabled={readOnly}
              autoFocus={!tag}
              aria-invalid={empty || undefined}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
              }}
            />
            {empty ? <span className="err">{t('settings.tags.nameRequiredDot')}</span> : null}
            {tag && usage > 0 && name.trim() !== tag.name && !empty ? (
              <span className="hint">{t('settings.tags.renameWarn', { count: usage })}</span>
            ) : null}
          </div>
          <div className="field" style={kind === 'guest' ? { margin: 0 } : undefined}>
            <label id={`${id}-colour`}>{t('settings.tags.colour')}</label>
            <div className="rowflex" style={{ gap: 7, flexWrap: 'wrap' }} role="group" aria-labelledby={`${id}-colour`}>
              {[...new Set([...TAG_COLOURS, colour])].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch${colour === c ? ' on' : ''}`}
                  style={{ background: c }}
                  aria-label={t('settings.tags.colourOf', { colour: c })}
                  aria-pressed={colour === c}
                  title={t('settings.tags.colourOf', { colour: c })}
                  disabled={readOnly}
                  onClick={() => {
                    setColour(c);
                    if (tag) send({ colour: c });
                  }}
                />
              ))}
            </div>
            <span className="hint">
              {t('settings.tags.looksLike')}{' '}
              <TagPill name={name.trim() || t('settings.tags.unnamed')} colour={colour} />
            </span>
          </div>
          {kind === 'reservation' ? (
            <DescriptionField
              id={id}
              value={description}
              readOnly={readOnly}
              placeholder={t('settings.rtags.descPlaceholder')}
              onChange={setDescription}
              onCommit={(v) =>
                tag && v !== (auto.latest.current?.description ?? '') && send({ description: v || null })
              }
            />
          ) : null}
        </div>
        {kind === 'guest' ? (
          <div className="edsec">
            <h3>{t('settings.gtags.sec2')}</h3>
            <p className="sub">{t('settings.gtags.sec2Sub')}</p>
            <DescriptionField
              id={id}
              value={description}
              readOnly={readOnly}
              placeholder={t('settings.gtags.descPlaceholder')}
              onChange={setDescription}
              onCommit={(v) =>
                tag && v !== (auto.latest.current?.description ?? '') && send({ description: v || null })
              }
            />
          </div>
        ) : null}
        <div className="edsec">
          <h3>{t('settings.tags.usageSec')}</h3>
          <p className="sub">{t(`settings.${k}.usageSub`)}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t(`settings.${k}.activeCol`)}</b>
              <span>{t(`settings.${k}.activeHint`)}</span>
            </span>
            <Switch
              label={t(`settings.${k}.activeLabel`, { name: name.trim() || t('settings.tags.unnamed') })}
              checked={active}
              disabled={readOnly}
              onChange={(next) => {
                setActive(next);
                if (tag) send({ active: next });
              }}
            />
          </div>
          {tag ? kind === 'guest' ? <GuestsWithTag name={tag.name} /> : <BookingsWithTag name={tag.name} /> : null}
        </div>
      </div>
      <div className="pfoot">
        {kind === 'guest' ? <ToGuests /> : null}
        {tag && !readOnly ? (
          <button
            type="button"
            className="btn-danger"
            disabled={remove.isPending}
            onClick={() => {
              // In use: refused here as by the server — switch it off instead (prototype `dropGtag`).
              if (usage > 0) setProblem([t('settings.tags.inUseOff', { name: tag.name, count: usage })]);
              else remove.mutate(tag.id);
            }}
          >
            <Icon name="trash" /> {t('settings.delete')}
          </button>
        ) : null}
        {tag ? <span className="mtd">{t('settings.tags.timesUsed', { count: usage })}</span> : null}
      </div>
    </div>
  );
}

function DescriptionField({
  id,
  value,
  readOnly,
  placeholder,
  onChange,
  onCommit,
}: {
  id: string;
  value: string;
  readOnly: boolean;
  placeholder: string;
  onChange: (v: string) => void;
  onCommit: (v: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="field" style={{ margin: 0 }}>
      <label htmlFor={`${id}-desc`}>{t('settings.tags.description')}</label>
      <textarea
        id={`${id}-desc`}
        maxLength={200}
        value={value}
        disabled={readOnly}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => onCommit(value.trim())}
      />
    </div>
  );
}

function ToGuests() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  return (
    <button type="button" className="btn-secondary" onClick={() => navigate(`/l/${location.id}/guests`)}>
      <Icon name="users" /> {t('settings.gtags.toGuests')}
    </button>
  );
}

/** The guests that carry the tag (prototype `gtagEditor` § 3), when the user may read guests. */
function GuestsWithTag({ name }: { name: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const allowed = can('guest.read');
  const list = useQuery({
    queryKey: ['guests', location.organisationId, 'tag', name, location.id],
    queryFn: () => api.guests(location.organisationId, { tag: name, locationId: location.id }),
    enabled: allowed,
  });
  if (!allowed) return null;
  if (list.isPending) return <LoadingState />;
  const items = list.data?.items ?? [];
  if (!items.length)
    return (
      <p className="t-sm ink3" style={{ marginTop: 10 }}>
        {t('settings.gtags.noGuests')}
      </p>
    );
  return (
    <>
      {items.map((g) => (
        <div key={g.id} className="linkrow">
          <span className="tx">
            <b>{g.name ?? t('res.noName')}</b>
            <span>{t('settings.gtags.guestLine', { count: g.here?.visits ?? 0, last: g.here?.lastVisit ?? '—' })}</span>
          </span>
          <button
            type="button"
            className="btn-text"
            aria-label={t('settings.tags.openNamed', { name: g.name ?? t('res.noName') })}
            onClick={() => navigate(`/l/${location.id}/guests?g=${g.id}`)}
          >
            {t('settings.tags.open')}
          </button>
        </div>
      ))}
      {(list.data?.total ?? 0) > items.length ? (
        <p className="t-sm ink3">{t('settings.tags.andMore', { count: (list.data?.total ?? 0) - items.length })}</p>
      ) : null}
    </>
  );
}

/** Today's bookings with the tag (prototype `rtagInfo` § 3). */
function BookingsWithTag({ name }: { name: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const today = businessDate(new Date(), location.timezone);
  const day = useReservations(today);
  if (day.isPending) return <LoadingState />;
  const items = (day.data?.items ?? []).filter((r) => r.tags.includes(name) && r.bookingStatus !== 'cancelled');
  if (!items.length)
    return (
      <p className="t-sm ink3" style={{ marginTop: 10 }}>
        {t('settings.rtags.noBookings')}
      </p>
    );
  return (
    <>
      {items.map((r) => (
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
    </>
  );
}

/** The explanation beside the reservation tags when none is open (prototype `rtagIntro`). */
function ReservationTagIntro({ active }: { active: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { location } = useCurrent();
  const go = (path: string) => navigate(`/l/${location.id}/${path}`);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.rtags.introBar')}</span>
        <button type="button" className="btn-secondary" onClick={() => go('reservations')}>
          <Icon name="eye" /> {t('settings.rtags.viewOnBooking')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.rtags.introTitle')}</h2>
        <p className="meta">{t('settings.rtags.introMeta', { count: active })}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.rtags.i1')}</h3>
          <p className="sub">{t('settings.rtags.i1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.rtags.i1Body')}
          </p>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.rtags.i1Person')}</b>
              <span>{t('settings.rtags.i1PersonHint')}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => go('settings/gtags')}>
              {t('settings.gtags.title')}
            </button>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtags.i2')}</h3>
          <p className="sub">{t('settings.rtags.i2Sub')}</p>
          {([1, 2, 3, 4] as const).map((n) => (
            <div key={n} className="linkrow" style={n === 1 ? { borderTop: 'none' } : undefined}>
              <span className="hmnum q" style={{ width: 26, height: 26, fontSize: 12 }}>
                {n}
              </span>
              <span className="tx">
                <b>{t(`settings.rtags.step${n}`)}</b>
                <span>{t(`settings.rtags.step${n}Hint`)}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.rtags.i3')}</h3>
          <p className="sub">{t('settings.rtags.i3Sub')}</p>
          {(
            [
              ['where1', 'reservations?view=list'],
              ['where2', 'reservations'],
              ['where3', 'reports'],
            ] as const
          ).map(([key, path], i) => (
            <div key={key} className="linkrow" style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.rtags.${key}`)}</b>
                <span>{t(`settings.rtags.${key}Hint`)}</span>
              </span>
              <button
                type="button"
                className="btn-secondary"
                aria-label={t(`settings.rtags.${key}`)}
                onClick={() => go(path)}
              >
                {t('settings.rtags.view')}
              </button>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.rtags.i4')}</h3>
          <p className="sub">{t('settings.rtags.i4Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.rtags.i4Body')}
          </p>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.rtags.introFoot')}</span>
      </div>
    </div>
  );
}
