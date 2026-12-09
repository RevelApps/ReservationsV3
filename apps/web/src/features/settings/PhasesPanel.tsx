import type { CreatePhaseRequest, Phase, PhaseIcon, PhaseStage } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { GroupTitle, useFoldedGroups } from '../../ui/GroupHeading';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, Switch, TextInput } from './controls';
import { usePhases, useSettingsMutation } from './queries';
import { stackTable } from '../../ui/stackTable';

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

type Draft = CreatePhaseRequest & { id?: string; version?: number };

/**
 * Reservation phases (block B22a; SET-006; register DR-73 b): the location's
 * catalogue in two groups — before and at the table — each in its order.
 * A phase is a label staff set on a reservation; it never changes the visit
 * status. A phase a reservation carries is switched off, not deleted.
 */
export function PhasesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = usePhases();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const reorder = useSettingsMutation((ids: string[]) => api.reorderPhases(scope, ids));
  const toggle = useSettingsMutation((p: Phase) =>
    api.updatePhase(scope, p.id, {
      stage: p.stage,
      icon: p.icon,
      name: p.name,
      description: p.description,
      active: !p.active,
      version: p.version,
    }),
  );
  const groups = useFoldedGroups();
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const phases = query.data.items;
  const active = phases.filter((p) => p.active).length;
  const move = (phase: Phase, step: -1 | 1) => {
    const group = phases.filter((p) => p.stage === phase.stage);
    const at = group.indexOf(phase);
    const target = group[at + step];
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
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              groups.openAll();
              setSelected('new');
            }}
          >
            {t('settings.phases.add')} <Icon name="plus" />
          </button>
        )}
      </div>
      <DockedLayout id="set-phases" empty={{ title: t('dock.phases.title'), body: t('dock.phases.body') }}>
        <div className="modegrid">
          <div className="card flush listscroll">
            <table className="tbl rowcards" ref={stackTable}>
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
                      <td colSpan={5} className="grouprow">
                        <GroupTitle
                          title={t(`settings.phases.stages.${stage}`)}
                          foldable
                          open={groups.isOpen(stage)}
                          onToggle={() => groups.toggle(stage)}
                        />
                      </td>
                    </tr>,
                    ...(groups.isOpen(stage) ? group : []).map((p, i) => (
                      <tr key={p.id} className={selected === p.id ? 'on' : undefined}>
                        <td style={{ width: 40 }}>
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
                          <button type="button" className="btn-link rowname" onClick={() => setSelected(p.id)}>
                            {p.name}
                          </button>
                          {p.usage ? <span className="pill neu">{t('settings.usage', { count: p.usage })}</span> : null}
                        </td>
                        <td className="ink3 t-sm clip">{p.description}</td>
                        <td style={{ width: 70 }}>
                          <Switch
                            label={t('settings.phases.activeLabel', { name: p.name })}
                            checked={p.active}
                            disabled={readOnly || toggle.isPending}
                            onChange={() => toggle.mutate(p)}
                          />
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
              <PhaseIntro />
            </div>
          ) : null}
        </div>
        {selected !== null ? (
          <SlideOver label={t('settings.phases.title')} onClose={() => setSelected(null)}>
            <PhaseEditor
              key={selected}
              phase={current}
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

function PhaseIntro() {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edtitle">
        <h2>{t('settings.phases.introTitle')}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <p className="t-sm ink2">{t('settings.phases.intro1')}</p>
          <div className="secguide">{t('settings.phases.intro2')}</div>
        </div>
      </div>
    </div>
  );
}

function PhaseEditor({
  phase,
  readOnly,
  onDone,
  onClose,
}: {
  phase: Phase | null;
  readOnly: boolean;
  onDone: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const blank: Draft = { stage: 'before', icon: 'check', name: '', description: null, active: true };
  const [draft, setDraft] = useState<Draft>(phase ? { ...phase } : blank);
  // Fresh data for this phase (after a save): show what the server has.
  const [seen, setSeen] = useState(phase);
  if (seen !== phase) {
    setSeen(phase);
    if (phase) setDraft({ ...phase });
  }
  const save = useSettingsMutation(async (d: Draft) => {
    const body = {
      stage: d.stage,
      icon: d.icon,
      name: d.name.trim(),
      description: d.description?.trim() || null,
      active: d.active,
    };
    return d.id ? api.updatePhase(scope, d.id, { ...body, version: d.version! }) : api.createPhase(scope, body);
  });
  const remove = useSettingsMutation((id: string) => api.deletePhase(scope, id));
  const bad = invalidFields(save.error);
  const taken = save.error && invalidFields(save.error).has('name');
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{phase ? t('settings.phases.edit') : t('settings.phases.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <div className="rowflex">
          <PhaseTile icon={draft.icon} on={draft.active} />
          <div>
            <h2>{draft.name || t('settings.phases.unnamed')}</h2>
            <p className="meta">{t(`settings.phases.stages.${draft.stage}`)}</p>
          </div>
        </div>
      </div>
      <div className="pbody">
        <div className="edsec">
          <TextInput
            label={t('settings.phases.name')}
            required
            maxLength={60}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => setDraft({ ...draft, name: v })}
          />
          {taken ? <p className="field-error">{t('settings.nameTaken')}</p> : null}
          <TextInput
            label={t('settings.phases.description')}
            maxLength={300}
            value={draft.description ?? ''}
            disabled={readOnly}
            onChange={(v) => setDraft({ ...draft, description: v })}
          />
          <div className="field">
            <span className="flabel">{t('settings.phases.icon')}</span>
            <div className="rowflex wrap" role="group" aria-label={t('settings.phases.icon')}>
              {PHASE_ICONS.map((icon) => (
                <button
                  key={icon}
                  type="button"
                  className={`phic${draft.icon === icon ? ' on' : ''}`}
                  aria-pressed={draft.icon === icon}
                  aria-label={t(`settings.phases.icons.${icon}`)}
                  disabled={readOnly}
                  onClick={() => setDraft({ ...draft, icon })}
                >
                  <Icon name={icon} />
                </button>
              ))}
            </div>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.phases.stage')}</b>
              <span>{t('settings.phases.stageHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.phases.stage')}
              value={draft.stage}
              disabled={readOnly}
              onChange={(e) => setDraft({ ...draft, stage: e.target.value as PhaseStage })}
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>
                  {t(`settings.phases.stages.${s}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.phases.inUse')}</b>
              <span>{t('settings.phases.inUseHint')}</span>
            </span>
            <Switch
              label={t('settings.phases.inUse')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => setDraft({ ...draft, active: v })}
            />
          </div>
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {phase ? (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(phase.id, { onSuccess: () => onDone(null) })}
            >
              <Icon name="trash" /> {t('settings.delete')}
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || draft.name.trim() === ''}
            onClick={() => save.mutate(draft, { onSuccess: (saved) => onDone(saved.id) })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
