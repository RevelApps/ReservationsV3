import type { TagDefinition, TagKind } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, Switch, TextInput } from './controls';
import { useSettingsMutation, useTags } from './queries';

/** The prototype's attribute colours (TAGCOLS), without its duplicates. */
export const TAG_COLOURS = ['#7D7B57', '#3E8E5A', '#C84B4B', '#4D8A8C', '#A8761F', '#8A7B5A', '#4A5A4E', '#6F6F69'];

export function TagPill({ name, colour }: { name: string; colour: string }) {
  return (
    <span className="tagpill" style={{ color: colour, borderColor: `${colour}44`, background: `${colour}14` }}>
      <i className="tagdot" style={{ background: colour }} />
      {name}
    </span>
  );
}

interface Draft {
  id?: string;
  version?: number;
  name: string;
  colour: string;
  description: string | null;
  active: boolean;
}

/**
 * Guest characteristics and reservation attributes (block B22a; SET-006;
 * register DR-73 interpretation 1): one catalogue per kind and location.
 * Reservations and guests keep the names; renaming rewrites them at this
 * location in one go, and a name in use cannot be deleted (switch it off).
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
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t(`settings.${k}.title`)}</h1>
          <p className="sub">
            {t('settings.tags.count', { total: tags.length, active: tags.filter((x) => x.active).length })}
          </p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" onClick={() => setSelected('new')}>
            {t(`settings.${k}.add`)} <Icon name="plus" />
          </button>
        )}
      </div>
      <div className="modegrid">
        <div className="card flush listscroll">
          {tags.length === 0 ? (
            <p className="empty-note">{t(`settings.${k}.empty`)}</p>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('settings.tags.name')}</th>
                  <th>{t('settings.tags.description')}</th>
                  <th>{t('settings.tags.used')}</th>
                  <th>{t('settings.tags.on')}</th>
                </tr>
              </thead>
              <tbody>
                {tags.map((tag) => (
                  <tr key={tag.id} className={selected === tag.id ? 'on' : undefined}>
                    <td>
                      <button type="button" className="btn-link rowname" onClick={() => setSelected(tag.id)}>
                        <TagPill name={tag.name} colour={tag.colour} />
                      </button>
                    </td>
                    <td className="ink3 t-sm clip">{tag.description}</td>
                    <td className="mono">{tag.usage}</td>
                    <td>{tag.active ? t('settings.yes') : t('settings.no')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="edwrap">
          {selected === null ? (
            <div className="edcard">
              <div className="edtitle">
                <h2>{t(`settings.${k}.introTitle`)}</h2>
              </div>
              <div className="pbody">
                <div className="edsec">
                  <p className="t-sm ink2">{t(`settings.${k}.intro`)}</p>
                  <div className="secguide">{t('settings.tags.renameNote')}</div>
                </div>
              </div>
            </div>
          ) : (
            <TagEditor
              key={selected}
              kind={kind}
              tag={current}
              readOnly={readOnly}
              onDone={setSelected}
              onClose={() => setSelected(null)}
            />
          )}
        </div>
      </div>
    </>
  );
}

function TagEditor({
  kind,
  tag,
  readOnly,
  onDone,
  onClose,
}: {
  kind: TagKind;
  tag: TagDefinition | null;
  readOnly: boolean;
  onDone: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [draft, setDraft] = useState<Draft>(
    tag ? { ...tag } : { name: '', colour: TAG_COLOURS[0]!, description: null, active: true },
  );
  const save = useSettingsMutation((d: Draft) => {
    const body = {
      name: d.name.trim(),
      colour: d.colour,
      description: d.description?.trim() || null,
      active: d.active,
    };
    return d.id
      ? api.updateTag(scope, d.id, { ...body, version: d.version! })
      : api.createTag(scope, { ...body, kind });
  });
  const remove = useSettingsMutation((id: string) => api.deleteTag(scope, id));
  const bad = invalidFields(save.error);
  const renamed = tag !== null && draft.name.trim() !== tag.name && tag.usage > 0;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{tag ? t('settings.tags.edit') : t('settings.tags.new')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <TagPill name={draft.name || t('settings.tags.unnamed')} colour={draft.colour} />
        {tag ? <p className="meta">{t('settings.usage', { count: tag.usage })}</p> : null}
      </div>
      <div className="pbody">
        <div className="edsec">
          <TextInput
            label={t('settings.tags.name')}
            required
            maxLength={40}
            value={draft.name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={(v) => setDraft({ ...draft, name: v })}
          />
          {bad.has('name') ? <p className="field-error">{t('settings.nameTaken')}</p> : null}
          {renamed ? <div className="secguide">{t('settings.tags.renameWarn', { count: tag.usage })}</div> : null}
          <TextInput
            label={t('settings.tags.description')}
            maxLength={200}
            value={draft.description ?? ''}
            disabled={readOnly}
            onChange={(v) => setDraft({ ...draft, description: v })}
          />
          <div className="field">
            <span className="flabel">{t('settings.tags.colour')}</span>
            <div className="rowflex wrap" role="group" aria-label={t('settings.tags.colour')}>
              {TAG_COLOURS.map((colour) => (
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
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.tags.inUse')}</b>
              <span>{t('settings.tags.inUseHint')}</span>
            </span>
            <Switch
              label={t('settings.tags.inUse')}
              checked={draft.active}
              disabled={readOnly}
              onChange={(v) => setDraft({ ...draft, active: v })}
            />
          </div>
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {tag ? (
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(tag.id, { onSuccess: () => onDone(null) })}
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
