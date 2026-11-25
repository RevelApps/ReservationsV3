import type { Table, TableAttribute, Zone } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { GroupTitle, useFoldedGroups } from '../../ui/GroupHeading';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { invalidFields, NumberInput, Switch, TextInput } from './controls';
import { useSettingsKey, useSettingsMutation } from './queries';

const ATTRIBUTES: TableAttribute[] = ['window', 'wheelchair', 'quiet'];

type Selection = { kind: 'zone'; id: string | 'new' } | { kind: 'table'; id: string | 'new'; zoneId: string } | null;

/**
 * Tables and zones (block B22a screen for the floor of block B11; TABLE-001,
 * TABLE-002): zones with their tables, online bookability and the
 * attributes guests may ask for. A zone with tables cannot be deleted —
 * archive it (register DR-56, DR-73 d 2). Combinations and table blocks stay
 * on the floor routes; their editing screen is not part of this block.
 */
export function ZonesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const zones = useQuery({ queryKey: useSettingsKey('zones'), queryFn: () => api.zones(scope) });
  const tables = useQuery({ queryKey: useSettingsKey('tables'), queryFn: () => api.tables(scope) });
  const [selected, setSelected] = useState<Selection>(null);
  const groups = useFoldedGroups();
  if (zones.isPending || tables.isPending) return <LoadingState />;
  if (zones.error || tables.error || !zones.data || !tables.data) {
    return <ErrorState error={zones.error ?? tables.error} onRetry={() => void zones.refetch()} />;
  }
  const liveZones = zones.data.items.filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  const liveTables = tables.data.items.filter((x) => !x.archived);
  const seats = liveTables.reduce((sum, x) => sum + x.seats, 0);
  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.zones.title')}</h1>
          <p className="sub">
            {t('settings.zones.sub', { zones: liveZones.length, tables: liveTables.length, seats })}
          </p>
        </div>
        {readOnly ? null : (
          <button type="button" className="btn-primary" onClick={() => setSelected({ kind: 'zone', id: 'new' })}>
            {t('settings.zones.addZone')} <Icon name="plus" />
          </button>
        )}
      </div>
      <div className="modegrid">
        <div className="card flush listscroll">
          <table className="tbl">
            <tbody>
              {liveZones.map((zone) => {
                const ofZone = liveTables
                  .filter((x) => x.zoneId === zone.id)
                  .sort((a, b) => a.label.localeCompare(b.label, 'nl', { numeric: true }));
                const open = liveZones.length < 2 || groups.isOpen(zone.id);
                return [
                  <tr key={zone.id}>
                    <td colSpan={3} className="grouprow">
                      <span className="spread">
                        <GroupTitle
                          title={zone.name}
                          foldable={liveZones.length > 1}
                          open={open}
                          onToggle={() => groups.toggle(zone.id)}
                        />
                        <span className="rowflex">
                          {zone.onlineBookable ? null : (
                            <span className="pill neu">{t('settings.zones.notOnline')}</span>
                          )}
                          <button
                            type="button"
                            className="btn-link"
                            aria-label={t(readOnly ? 'settings.zones.viewZoneNamed' : 'settings.zones.editZoneNamed', {
                              zone: zone.name,
                            })}
                            onClick={() => setSelected({ kind: 'zone', id: zone.id })}
                          >
                            <Icon name={readOnly ? 'eye' : 'pencil'} />
                          </button>
                          {readOnly ? null : (
                            <button
                              type="button"
                              className="btn-link"
                              aria-label={t('settings.zones.addTableIn', { zone: zone.name })}
                              onClick={() => {
                                groups.open(zone.id);
                                setSelected({ kind: 'table', id: 'new', zoneId: zone.id });
                              }}
                            >
                              <Icon name="plus" /> {t('settings.zones.table')}
                            </button>
                          )}
                        </span>
                      </span>
                    </td>
                  </tr>,
                  ...(open ? ofZone : []).map((table) => (
                    <tr key={table.id} className={selected?.id === table.id ? 'on' : undefined}>
                      <td>
                        <button
                          type="button"
                          className="btn-link rowname"
                          onClick={() => setSelected({ kind: 'table', id: table.id, zoneId: zone.id })}
                        >
                          {table.label}
                        </button>
                      </td>
                      <td className="mono">
                        {table.minParty > 1 ? `${table.minParty}–` : ''}
                        {table.seats}
                      </td>
                      <td className="t-sm ink3">
                        {table.attributes.map((a) => t(`settings.zones.attributes.${a}`)).join(' · ')}
                        {table.onlineBookable ? '' : ` ${t('settings.zones.notOnline')}`}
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
            <div className="edcard">
              <div className="edtitle">
                <h2>{t('settings.zones.introTitle')}</h2>
              </div>
              <div className="pbody">
                <div className="edsec">
                  <p className="t-sm ink2">{t('settings.zones.intro')}</p>
                  <div className="secguide">{t('settings.zones.archiveNote')}</div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {selected !== null ? (
        <SlideOver label={t('settings.zones.title')} onClose={() => setSelected(null)}>
          {selected?.kind === 'zone' ? (
            <ZoneEditor
              key={selected.id}
              zone={liveZones.find((z) => z.id === selected.id) ?? null}
              hasTables={liveTables.some((x) => x.zoneId === selected.id)}
              readOnly={readOnly}
              onClose={() => setSelected(null)}
            />
          ) : selected?.kind === 'table' ? (
            <TableEditor
              key={selected.id}
              table={liveTables.find((x) => x.id === selected.id) ?? null}
              zoneId={selected.zoneId}
              zones={liveZones}
              readOnly={readOnly}
              onClose={() => setSelected(null)}
            />
          ) : null}
        </SlideOver>
      ) : null}
    </>
  );
}

function ZoneEditor({
  zone,
  hasTables,
  readOnly,
  onClose,
}: {
  zone: Zone | null;
  hasTables: boolean;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [name, setName] = useState(zone?.name ?? '');
  const [online, setOnline] = useState(zone?.onlineBookable ?? true);
  const save = useSettingsMutation((archived: boolean) =>
    zone
      ? api.updateZone(scope, zone.id, {
          name: name.trim(),
          onlineBookable: online,
          priority: zone.priority,
          sortOrder: zone.sortOrder,
          archived,
          version: zone.version,
        })
      : api.createZone(scope, { name: name.trim(), onlineBookable: online }),
  );
  const remove = useSettingsMutation((id: string) => api.deleteZone(scope, id));
  const bad = invalidFields(save.error);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{zone ? t('settings.zones.editZone') : t('settings.zones.newZone')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{name || t('settings.zones.unnamed')}</h2>
      </div>
      <div className="pbody">
        <div className="edsec">
          <TextInput
            label={t('settings.zones.name')}
            required
            maxLength={100}
            value={name}
            disabled={readOnly}
            invalid={bad.has('name')}
            onChange={setName}
          />
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.online')}</b>
              <span>{t('settings.zones.onlineHint')}</span>
            </span>
            <Switch label={t('settings.zones.online')} checked={online} disabled={readOnly} onChange={setOnline} />
          </div>
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {zone ? (
            hasTables ? (
              <button
                type="button"
                className="btn-secondary"
                disabled={save.isPending}
                onClick={() => save.mutate(true, { onSuccess: onClose })}
              >
                <Icon name="archive" /> {t('settings.archive')}
              </button>
            ) : (
              <button
                type="button"
                className="btn-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(zone.id, { onSuccess: onClose })}
              >
                <Icon name="trash" /> {t('settings.delete')}
              </button>
            )
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || name.trim() === ''}
            onClick={() => save.mutate(false, { onSuccess: onClose })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}

interface TableDraft {
  zoneId: string;
  label: string;
  seats: number;
  minParty: number;
  onlineBookable: boolean;
  excluded: boolean;
  attributes: TableAttribute[];
}

function TableEditor({
  table,
  zoneId,
  zones,
  readOnly,
  onClose,
}: {
  table: Table | null;
  zoneId: string;
  zones: Zone[];
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const [draft, setDraft] = useState<TableDraft>(
    table
      ? { ...table }
      : { zoneId, label: '', seats: 2, minParty: 1, onlineBookable: true, excluded: false, attributes: [] },
  );
  const save = useSettingsMutation((archived: boolean) => {
    const body = { ...draft, label: draft.label.trim() };
    return table
      ? api.updateTable(scope, table.id, {
          ...body,
          shape: table.shape,
          priority: table.priority,
          sortOrder: table.sortOrder,
          archived,
          version: table.version,
        })
      : api.createTable(scope, body);
  });
  const remove = useSettingsMutation((id: string) => api.deleteTable(scope, id));
  const bad = invalidFields(save.error);
  const set = (change: Partial<TableDraft>) => setDraft({ ...draft, ...change });
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{table ? t('settings.zones.editTable') : t('settings.zones.newTable')}</span>
        <button type="button" className="icbtn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{draft.label || t('settings.zones.unnamed')}</h2>
        <p className="meta">{zones.find((z) => z.id === draft.zoneId)?.name}</p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <TextInput
            label={t('settings.zones.label')}
            required
            maxLength={50}
            value={draft.label}
            disabled={readOnly}
            invalid={bad.has('label')}
            onChange={(v) => set({ label: v })}
          />
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.zones.zone')}</b>
            </span>
            <select
              className="selin"
              aria-label={t('settings.zones.zone')}
              value={draft.zoneId}
              disabled={readOnly}
              onChange={(e) => set({ zoneId: e.target.value })}
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.seats')}</b>
              <span>{t('settings.zones.seatsHint')}</span>
            </span>
            <span className="rowflex">
              <NumberInput
                label={t('settings.zones.minParty')}
                value={draft.minParty}
                min={1}
                max={100}
                disabled={readOnly}
                invalid={bad.has('minParty')}
                onChange={(v) => set({ minParty: v ?? 1 })}
              />
              <span>–</span>
              <NumberInput
                label={t('settings.zones.seats')}
                value={draft.seats}
                min={1}
                max={100}
                disabled={readOnly}
                invalid={bad.has('seats')}
                onChange={(v) => set({ seats: v ?? 1 })}
              />
            </span>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.online')}</b>
            </span>
            <Switch
              label={t('settings.zones.tableOnline')}
              checked={draft.onlineBookable}
              disabled={readOnly}
              onChange={(v) => set({ onlineBookable: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.excluded')}</b>
              <span>{t('settings.zones.excludedHint')}</span>
            </span>
            <Switch
              label={t('settings.zones.excluded')}
              checked={draft.excluded}
              disabled={readOnly}
              onChange={(v) => set({ excluded: v })}
            />
          </div>
          <div className="field">
            <span className="flabel">{t('settings.zones.attributesTitle')}</span>
            <div className="rowflex wrap" role="group" aria-label={t('settings.zones.attributesTitle')}>
              {ATTRIBUTES.map((a) => (
                <button
                  key={a}
                  type="button"
                  className="daychip"
                  aria-pressed={draft.attributes.includes(a)}
                  disabled={readOnly}
                  onClick={() =>
                    set({
                      attributes: draft.attributes.includes(a)
                        ? draft.attributes.filter((x) => x !== a)
                        : [...draft.attributes, a],
                    })
                  }
                >
                  {t(`settings.zones.attributes.${a}`)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          {table ? (
            <span className="rowflex">
              <button
                type="button"
                className="btn-secondary"
                disabled={save.isPending}
                onClick={() => save.mutate(true, { onSuccess: onClose })}
              >
                <Icon name="archive" /> {t('settings.archive')}
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={remove.isPending}
                onClick={() => remove.mutate(table.id, { onSuccess: onClose })}
              >
                <Icon name="trash" /> {t('settings.delete')}
              </button>
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn-primary"
            disabled={save.isPending || draft.label.trim() === ''}
            onClick={() => save.mutate(false, { onSuccess: onClose })}
          >
            {t('settings.save')}
          </button>
        </div>
      )}
    </div>
  );
}
