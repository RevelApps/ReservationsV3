import type { Phase, PhaseIcon, PhaseStage } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { DockedLayout } from '../../ui/Docked';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { stackTable } from '../../ui/stackTable';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, settingsProblem, Switch } from './controls';
import { usePhases, useSettingsMutation } from './queries';

export const PHASE_ICONS: PhaseIcon[] = [
  'check',
  'help',
  'phoneoff',
  'keypad',
  'halfclock',
  'star',
  'hourglass',
  'seatedic',
  'bowl',
  'cloche',
  'icecream',
  'receipt',
  'money',
  'droplet',
];
const STAGES: PhaseStage[] = ['before', 'seated'];

/** A phase's icon in the prototype's tile (`.phic`). */
export function PhaseTile({ icon, on = true }: { icon: PhaseIcon; on?: boolean }) {
  return (
    <span className={`phic${on ? ' on' : ''}`} aria-hidden="true">
      <Icon name={icon} />
    </span>
  );
}

const bodyOf = (p: Phase) => ({
  stage: p.stage,
  icon: p.icon,
  name: p.name,
  description: p.description,
  active: p.active,
  version: p.version,
});

/**
 * Reservation phases as in the prototype v48 (FEAT-024 P9, `SCR.phases`;
 * block B22a; register DR-73 b): the catalogue in two fixed groups — before
 * seating and at the table — each in its order, with the explanation beside
 * it, or the phase's editor. A phase is a label staff set on a reservation;
 * it never changes the visit status, and the system never sets one itself
 * (the prototype's "automatic" phases are not in this version, DR-161 w).
 * Every change is its own version-checked request (DR-161 b).
 */
export function PhasesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = usePhases();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const reorder = useSettingsMutation((ids: string[]) => api.reorderPhases(scope, ids));
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const phases = query.data.items;
  const active = phases.filter((p) => p.active).length;
  const move = (phase: Phase, step: -1 | 1) => {
    const group = phases.filter((p) => p.stage === phase.stage);
    const target = group[group.indexOf(phase) + step];
    if (!target) return;
    const ids = phases.map((p) => p.id);
    const a = ids.indexOf(phase.id);
    const b = ids.indexOf(target.id);
    [ids[a], ids[b]] = [ids[b]!, ids[a]!];
    reorder.mutate(ids);
  };
  const current = selected === 'new' ? null : (phases.find((p) => p.id === selected) ?? null);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.phases.title')}</h1>
          <p className="sub">{t('settings.phases.count', { active, total: phases.length })}</p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            {t('settings.phases.add')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-phases" empty={{ title: t('dock.phases.title'), body: t('dock.phases.body') }}>
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl rowcards" ref={stackTable}>
              <caption className="sr-only">{t('settings.phases.title')}</caption>
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">{t('settings.phases.order')}</span>
                  </th>
                  <th>
                    <span className="sr-only">{t('settings.phases.icon')}</span>
                  </th>
                  <th>{t('settings.phases.phase')}</th>
                  <th>{t('settings.phases.meaning')}</th>
                  <th>{t('settings.phases.on')}</th>
                </tr>
              </thead>
              <tbody>
                {STAGES.map((stage) => {
                  const group = phases.filter((p) => p.stage === stage);
                  return [
                    <tr key={stage}>
                      <td colSpan={5} className="grouprow" style={{ padding: '8px 12px' }}>
                        {t(`settings.phases.stages.${stage}`)}
                      </td>
                    </tr>,
                    ...group.map((p, i) => (
                      <tr key={p.id} className={selected === p.id ? 'on' : undefined} onClick={() => setSelected(p.id)}>
                        <td style={{ width: 40 }} onClick={(e) => e.stopPropagation()}>
                          {readOnly ? null : (
                            <span className="ordbtn">
                              <button
                                type="button"
                                disabled={i === 0 || reorder.isPending}
                                aria-label={t('settings.phases.up', { name: p.name })}
                                onClick={() => move(p, -1)}
                              >
                                <Icon name="chevup" />
                              </button>
                              <button
                                type="button"
                                disabled={i === group.length - 1 || reorder.isPending}
                                aria-label={t('settings.phases.down', { name: p.name })}
                                onClick={() => move(p, 1)}
                              >
                                <Icon name="chev" />
                              </button>
                            </span>
                          )}
                        </td>
                        <td style={{ width: 52 }}>
                          <PhaseTile icon={p.icon} on={p.active} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="rowlink"
                            aria-current={selected === p.id ? 'true' : undefined}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected(p.id);
                            }}
                          >
                            <b>{p.name}</b>
                          </button>
                        </td>
                        <td className="ink3 t-sm ellipsis" style={{ maxWidth: '36ch' }}>
                          {p.description ?? '—'}
                        </td>
                        <td style={{ width: 70 }} onClick={(e) => e.stopPropagation()}>
                          <PhaseSwitch phase={p} readOnly={readOnly} />
                        </td>
                      </tr>
                    )),
                  ];
                })}
              </tbody>
            </table>
          </div>
          {selected === null ? (
            <div className="introwrap">
              <PhaseIntro phases={phases} />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.phases.title')} onClose={() => setSelected(null)}>
            <PhaseEditor
              key={selected === 'new' ? 'new' : selected}
              phase={current}
              phases={phases}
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

/** The row's switch: saved at once, with a toast as the prototype ("Dessert is on"). */
function PhaseSwitch({ phase, readOnly }: { phase: Phase; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const auto = useAutosave(phase);
  return (
    <Switch
      label={t('settings.phases.activeLabel', { name: phase.name })}
      checked={phase.active}
      disabled={readOnly || auto.saving}
      onChange={(next) =>
        void auto
          .save((current) => api.updatePhase(scope, current.id, { ...bodyOf(current), active: next }))
          .then((saved) => {
            if (saved) toast.show(t(next ? 'settings.tags.nowOn' : 'settings.tags.nowOff', { name: saved.name }));
          })
      }
    />
  );
}

/** Opens another screen of this location. */
function useGo() {
  const navigate = useNavigate();
  const { location } = useCurrent();
  return (path: string) => navigate(`/l/${location.id}/${path}`);
}

/** The explanation beside the list when no phase is open (prototype `phaseIntro`). */
function PhaseIntro({ phases }: { phases: Phase[] }) {
  const { t } = useTranslation();
  const go = useGo();
  const on = (stage: PhaseStage) => phases.filter((p) => p.stage === stage && p.active).length;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.rtags.introBar')}</span>
        <button type="button" className="btn-secondary" onClick={() => go('reservations')}>
          <Icon name="eye" /> {t('settings.phases.viewInService')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.phases.introTitle')}</h2>
        <p className="meta">{t('settings.phases.introMeta', { count: phases.filter((p) => p.active).length })}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.phases.i1')}</h3>
          <p className="sub">{t('settings.phases.i1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.phases.i1Body')}
          </p>
        </div>
        <div className="edsec">
          <h3>{t('settings.phases.i2')}</h3>
          <p className="sub">{t('settings.phases.i2Sub')}</p>
          {STAGES.map((stage, i) => (
            <div key={stage} className="linkrow" style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.phases.stages.${stage}`)}</b>
                <span>{t(`settings.phases.stageWhat.${stage}`)}</span>
              </span>
              <b className="mono">{on(stage)}</b>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.phases.i3')}</h3>
          <p className="sub">{t('settings.phases.i3Sub')}</p>
          {(
            [
              ['gain1', 'waitlist', 'settings.phases.toWaitlist'],
              // As in the prototype: the kitchen screen is a Guestit product, shown in More from Guestit (P10).
              ['gain2', 'settings/more', 'settings.rtags.view'],
              ['gain3', 'settings/rules', 'settings.phases.toRules'],
            ] as const
          ).map(([key, path, label], i) => (
            <div key={key} className="linkrow" style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.phases.${key}`)}</b>
                <span>{t(`settings.phases.${key}Hint`)}</span>
              </span>
              {path ? (
                <button type="button" className="btn-secondary" onClick={() => go(path)}>
                  {t(label)}
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.phases.i4')}</h3>
          <p className="sub">{t('settings.phases.i4Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {t('settings.phases.i4Body')}
          </p>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.phases.introFoot')}</span>
      </div>
    </div>
  );
}

function PhaseEditor({
  phase,
  phases,
  readOnly,
  onCreated,
  onClose,
}: {
  phase: Phase | null;
  phases: Phase[];
  readOnly: boolean;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const go = useGo();
  const id = useId();
  const auto = useAutosave(phase);
  const [name, setName] = useState(phase?.name ?? '');
  const [description, setDescription] = useState(phase?.description ?? '');
  const [icon, setIcon] = useState<PhaseIcon>(phase?.icon ?? 'check');
  const [stage, setStage] = useState<PhaseStage>(phase?.stage ?? 'before');
  const [active, setActive] = useState(phase?.active ?? true);
  const [problem, setProblem] = useState<string[]>([]);
  const empty = name.trim() === '';
  const create = useMutation({
    mutationFn: () =>
      api.createPhase(scope, { stage, icon, name: name.trim(), description: description.trim() || null, active }),
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created.id);
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const remove = useMutation({
    mutationFn: (phaseId: string) => api.deletePhase(scope, phaseId),
    onSuccess: async () => {
      await auto.refresh();
      toast.show(t('settings.phases.deleted'));
      onClose();
    },
    onError: (error) => setProblem(settingsProblem(error, t)),
  });
  const send = (change: Partial<ReturnType<typeof bodyOf>>) => {
    if (readOnly) return;
    if (!phase) {
      if (!empty && !create.isPending) create.mutate();
      return;
    }
    setProblem([]);
    void auto.save((current) => api.updatePhase(scope, current.id, { ...bodyOf(current), ...change }));
  };
  const commitName = () => {
    if (empty) return;
    if (!phase || name.trim() !== auto.latest.current?.name) send({ name: name.trim() });
  };
  const siblings = phases.filter((p) => p.stage === stage && p.active);
  const position = phase ? siblings.findIndex((p) => p.id === phase.id) + 1 : 0;
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState
          saving={auto.saving || create.isPending}
          creating={!phase}
          error={empty ? t('settings.phases.nameIt') : null}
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
          <div className="rowflex" style={{ minWidth: 0 }}>
            <PhaseTile icon={icon} on={active} />
            <div style={{ minWidth: 0 }}>
              <h2>{name.trim() || t('settings.phases.unnamed')}</h2>
              <p className="meta">
                {t(`settings.phases.stages.${stage}`)}
                {position ? ` · ${t('settings.phases.step', { position, total: siblings.length })}` : null}
              </p>
            </div>
          </div>
          <span className={`pill ${active ? 'pos' : 'neu'}`}>
            {t(active ? 'settings.rtags.onPill' : 'settings.tags.offPill')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={[...problem, ...auto.problem]} />
        <div className="edsec">
          <h3>{t('settings.phases.e1')}</h3>
          <p className="sub">{t('settings.phases.e1Sub')}</p>
          <p className="t-sm ink2" style={{ lineHeight: 1.6 }}>
            {description.trim() || t('settings.rtags.noDescription')}
          </p>
          <div className="secguide" style={{ margin: '12px 0 0' }}>
            {t('settings.phases.byTeam')}
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.phases.e2')}</h3>
          <p className="sub">{t('settings.phases.e2Sub')}</p>
          {(
            [
              ['where1', 'reservations'],
              ['where2', 'reservations?view=list'],
              ['where3', 'reports'],
            ] as const
          ).map(([key, path], i) => (
            <div key={key} className="linkrow" style={i === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.phases.${key}`)}</b>
                <span>{t(`settings.phases.${key}Hint`)}</span>
              </span>
              <button
                type="button"
                className="btn-secondary"
                aria-label={t(`settings.phases.${key}`)}
                onClick={() => go(path)}
              >
                {t('settings.rtags.view')}
              </button>
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.phases.e3')}</h3>
          <p className="sub">{t('settings.phases.e3Sub')}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.phases.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              type="text"
              className={empty ? 'bad' : undefined}
              maxLength={60}
              value={name}
              disabled={readOnly}
              autoFocus={!phase}
              aria-invalid={empty || undefined}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-desc`}>{t('settings.phases.description')}</label>
            <textarea
              id={`${id}-desc`}
              maxLength={300}
              value={description}
              disabled={readOnly}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => {
                const v = description.trim();
                if (phase && v !== (auto.latest.current?.description ?? '')) send({ description: v || null });
              }}
            />
          </div>
          <div className="field">
            <span className="flabel">{t('settings.phases.icon')}</span>
            <div className="rowflex wrap" role="group" aria-label={t('settings.phases.icon')}>
              {PHASE_ICONS.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`phic${icon === k ? ' on' : ''}`}
                  aria-pressed={icon === k}
                  aria-label={t(`settings.phases.icons.${k}`)}
                  disabled={readOnly}
                  onClick={() => {
                    setIcon(k);
                    if (phase) send({ icon: k });
                  }}
                >
                  <Icon name={k} />
                </button>
              ))}
            </div>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.phases.inUse')}</b>
              <span>{t('settings.phases.inUseHint')}</span>
            </span>
            <Switch
              label={t('settings.phases.activeLabel', { name: name.trim() || t('settings.phases.unnamed') })}
              checked={active}
              disabled={readOnly}
              onChange={(v) => {
                setActive(v);
                if (phase) send({ active: v });
              }}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.phases.stage')}</b>
              <span>{t('settings.phases.stageHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.phases.stage')}
              value={stage}
              disabled={readOnly}
              onChange={(e) => {
                const v = e.target.value as PhaseStage;
                setStage(v);
                if (phase) send({ stage: v });
              }}
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {t(`settings.phases.stages.${s}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="pfoot">
        {phase && !readOnly ? (
          <button
            type="button"
            className="btn-danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate(phase.id)}
          >
            <Icon name="trash" /> {t('settings.delete')}
          </button>
        ) : null}
        <span className="mtd">{t(`settings.phases.stages.${stage}`)}</span>
      </div>
    </div>
  );
}
