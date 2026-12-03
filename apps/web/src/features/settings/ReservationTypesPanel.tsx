import type { Locale, ReservationType } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, Switch, TextInput } from './controls';
import { useLocationSettings, useReservationTypes, useSettingsMutation } from './queries';
import { TranslationFields } from './TranslationFields';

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
}

/**
 * Settings → Reservation types (block B29; RES-015; FEAT-003 C4, C8, C13;
 * register DR-78 c): the location's own list. Add, rename, recolour, switch
 * on or off and order; a type no reservation carries can be deleted, a used
 * one only switched off. The colour is for the team; guests see the name.
 */
export function ReservationTypesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useReservationTypes();
  const settings = useLocationSettings();
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const reorder = useSettingsMutation((ids: string[]) => api.reorderReservationTypes(scope, ids));
  const toggle = useSettingsMutation((type: ReservationType) =>
    api.updateReservationType(scope, type.id, {
      name: type.name,
      colour: type.colour,
      active: !type.active,
      translations: type.translations,
      version: type.version,
    }),
  );
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const types = query.data.items;
  const asked = settings.data?.widgetAskReservationType ?? false;
  const current = selected === 'new' ? null : (types.find((x) => x.id === selected) ?? null);
  const move = (type: ReservationType, step: number) => {
    const ids = types.map((x) => x.id);
    const at = ids.indexOf(type.id);
    const target = at + step;
    if (target < 0 || target >= ids.length) return;
    [ids[at], ids[target]] = [ids[target]!, ids[at]!];
    reorder.mutate(ids);
  };
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.rtypes.title')}</h1>
          <p className="sub">
            {t('settings.rtypes.count', { total: types.length, active: types.filter((x) => x.active).length })}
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
                  <th>{t('settings.tags.used')}</th>
                  <th>{t('settings.rtypes.inWidget')}</th>
                  <th>{t('settings.tags.on')}</th>
                </tr>
              </thead>
              <tbody>
                {types.map((type, i) => (
                  <tr key={type.id} className={selected === type.id ? 'on' : undefined}>
                    <td style={{ width: 40 }}>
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
                      <button type="button" className="btn-link rowname" onClick={() => setSelected(type.id)}>
                        <TypePill name={type.name} colour={type.colour} />
                      </button>
                    </td>
                    <td className={`mono${type.usage ? '' : ' ink3'}`}>{type.usage || '—'}</td>
                    <td className={`t-sm${type.active && asked ? '' : ' ink3'}`}>
                      {!type.active
                        ? t('settings.rtypes.hidden')
                        : asked
                          ? t('settings.rtypes.visible')
                          : t('settings.rtypes.questionOff')}
                    </td>
                    <td style={{ width: 66 }}>
                      <Switch
                        label={t('settings.rtypes.activeLabel', { name: type.name })}
                        checked={type.active}
                        disabled={readOnly || toggle.isPending}
                        onChange={() => toggle.mutate(type)}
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
            readOnly={readOnly}
            onDone={() => setSelected(null)}
            onClose={() => setSelected(null)}
          />
        </SlideOver>
      ) : null}
    </>
  );
}

function TypeIntro({ asked }: { asked: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.rtypes.introBar')}</span>
        <Link className="btn-secondary" to="../widget">
          <Icon name="monitor" /> {t('settings.rtypes.toWidget')}
        </Link>
      </div>
      <div className="edtitle">
        <h2>{t('settings.rtypes.introTitle')}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.rtypes.whatTitle')}</h3>
          <p className="t-sm ink2">{t('settings.rtypes.what')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.widgetTitle')}</h3>
          <p className="t-sm ink2">{asked ? t('settings.rtypes.widgetOn') : t('settings.rtypes.widgetOff')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.rtypes.notTagsTitle')}</h3>
          <p className="t-sm ink2">{t('settings.rtypes.notTags')}</p>
        </div>
      </div>
    </div>
  );
}

function TypeEditor({
  type,
  readOnly,
  onDone,
  onClose,
}: {
  type: ReservationType | null;
  readOnly: boolean;
  onDone: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [draft, setDraft] = useState<Draft>(
    type ? { ...type } : { name: '', colour: TYPE_COLOURS[0]!, active: true, translations: {} },
  );
  const save = useSettingsMutation((d: Draft) => {
    const body = { name: d.name.trim(), colour: d.colour, active: d.active, translations: d.translations };
    return d.id
      ? api.updateReservationType(scope, d.id, { ...body, version: d.version! })
      : api.createReservationType(scope, body);
  });
  const remove = useSettingsMutation((id: string) => api.deleteReservationType(scope, id));
  const bad = invalidFields(save.error);
  const used = (type?.usage ?? 0) > 0;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{type ? t('settings.rtypes.edit') : t('settings.rtypes.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <TypePill name={draft.name.trim() || t('settings.rtypes.unnamed')} colour={draft.colour} />
        {type ? <p className="meta">{t('settings.usage', { count: type.usage })}</p> : null}
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.rtypes.nameColour')}</h3>
          <p className="sub">{t('settings.rtypes.nameColourSub')}</p>
          <TextInput
            label={t('settings.tags.name')}
            required
            maxLength={60}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => setDraft({ ...draft, name: v })}
          />
          {bad.has('name') ? <p className="field-error">{t('settings.nameTaken')}</p> : null}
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
                  onClick={() => setDraft({ ...draft, colour })}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="edsec">
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.tags.inUse')}</b>
              <span>{t('settings.rtypes.activeHint')}</span>
            </span>
            <Switch
              label={t('settings.tags.inUse')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => setDraft({ ...draft, active: v })}
            />
          </div>
          {type && used ? <div className="secguide">{t('settings.rtypes.usedNote')}</div> : null}
        </div>
        <TranslationFields
          fields={[{ key: 'name', label: t('settings.tags.name'), maxLength: 60 }]}
          value={draft.translations}
          readOnly={readOnly}
          onChange={(translations) => setDraft({ ...draft, translations })}
        />
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {type && !used ? (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(type.id, { onSuccess: () => onDone(null) })}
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
