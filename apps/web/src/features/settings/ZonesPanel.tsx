import type { Combination, Table, TableAttribute, Zone } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey, isCode } from '../../lib/api/messages';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { DockedLayout } from '../../ui/Docked';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';
import { useAutosave } from './autosave';
import { Problems, SavedState, Stepper, Switch } from './controls';
import { FloorPlanPanel } from './FloorPlanPanel';
import { useLocationSettings, useSettingsKey } from './queries';
import { TableBlocksPanel } from './TableBlocksPanel';

const ATTRIBUTES: TableAttribute[] = ['window', 'wheelchair', 'quiet'];
const SHAPES = ['round', 'rectangle', 'square'] as const;
type Tab = 'zones' | 'tables' | 'combos' | 'blocks' | 'plan';
type Selection = { kind: 'zone' | 'table' | 'combo'; id: string | 'new' } | null;
const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, 'nl', { numeric: true });

/**
 * Tables & zones as in the prototype v48 (FEAT-024 P8; `SCR.zones`,
 * `zoneEditor`, `tableEditor`, `comboEditor`, `seatIntro`): three tabs —
 * Zones, Tables, Combinations — each a list with its editor in the docked
 * pane, and the explanation when nothing is open. Online switches work in
 * the list; every editor saves each change on its own (DR-161 b). Removing
 * a zone keeps FEAT-013's inline impact, relocation and Undo; a table or
 * combination still in use is archived instead (DR-56, DR-73 d 2).
 */
export function ZonesPanel({ readOnly }: { readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: Tab = asked === 'tables' || asked === 'combos' || asked === 'blocks' || asked === 'plan' ? asked : 'zones';
  const zones = useQuery({ queryKey: useSettingsKey('zones'), queryFn: () => api.zones(scope) });
  const tables = useQuery({ queryKey: useSettingsKey('tables'), queryFn: () => api.tables(scope) });
  const combos = useQuery({ queryKey: useSettingsKey('combinations'), queryFn: () => api.combinations(scope) });
  const [selected, setSelected] = useState<Selection>(null);
  const [zoneFilter, setZoneFilter] = useState<string | null>(null);
  const [focusName, setFocusName] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (zones.isPending || tables.isPending || combos.isPending) return <LoadingState />;
  if (zones.error || tables.error || combos.error || !zones.data || !tables.data || !combos.data) {
    return (
      <ErrorState
        error={zones.error ?? tables.error ?? combos.error}
        onRetry={() => void Promise.all([zones.refetch(), tables.refetch(), combos.refetch()])}
      />
    );
  }
  const liveZones = zones.data.items.filter((z) => !z.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  const liveTables = tables.data.items.filter((x) => !x.archived);
  const liveCombos = combos.data.items.filter((x) => !x.archived);
  const seats = liveTables.reduce((sum, x) => sum + x.seats, 0);
  const largest = Math.max(0, ...liveTables.map((x) => x.seats), ...liveCombos.map((x) => x.seats));
  const zoneId = zoneFilter && liveZones.some((z) => z.id === zoneFilter) ? zoneFilter : (liveZones[0]?.id ?? null);
  const go = (next: Tab) => {
    setSelected(null);
    setParams(next === 'zones' ? {} : { tab: next }, { replace: true });
  };
  const open = (kind: 'zone' | 'table' | 'combo', id: string, options: { focus?: boolean; remove?: boolean } = {}) => {
    setFocusName(options.focus ?? false);
    setRemoving(options.remove ?? false);
    setSelected({ kind, id });
  };
  const close = () => setSelected(null);
  const zoneChips = (
    <div className="rowflex zonechips" role="group" aria-label={t('settings.zones.zoneFilter')}>
      {liveZones.map((z) => (
        <button
          key={z.id}
          type="button"
          className={`chip${z.id === zoneId ? ' on' : ''}`}
          aria-pressed={z.id === zoneId}
          onClick={() => {
            setZoneFilter(z.id);
            setSelected(null);
          }}
        >
          {z.name}{' '}
          <span className="ink3 mono">
            {tab === 'combos'
              ? liveCombos.filter((c) => c.zoneId === z.id).length
              : liveTables.filter((x) => x.zoneId === z.id).length}
          </span>
        </button>
      ))}
    </div>
  );
  const editor =
    selected?.kind === 'zone' ? (
      <ZoneEditor
        key={selected.id}
        zone={liveZones.find((z) => z.id === selected.id) ?? null}
        tables={liveTables.filter((x) => x.zoneId === selected.id).sort(byLabel)}
        lastZone={liveZones.length < 2}
        readOnly={readOnly}
        focusName={focusName}
        startRemoving={removing}
        onCreated={(z) => open('zone', z.id)}
        onOpenTable={(id) => {
          setParams({ tab: 'tables' }, { replace: true });
          open('table', id);
        }}
        onTables={() => go('tables')}
        onClose={close}
      />
    ) : selected?.kind === 'table' ? (
      <TableEditor
        key={selected.id}
        table={liveTables.find((x) => x.id === selected.id) ?? null}
        zoneId={zoneId ?? ''}
        zones={liveZones}
        combinations={liveCombos}
        tables={liveTables}
        readOnly={readOnly}
        onCreated={(x) => open('table', x.id)}
        onOpenCombination={(id) => {
          setParams({ tab: 'combos' }, { replace: true });
          open('combo', id);
        }}
        onNewCombination={(table) => {
          setZoneFilter(table.zoneId);
          setParams({ tab: 'combos' }, { replace: true });
          setFocusName(true);
          setSelected({ kind: 'combo', id: `new:${table.id}` });
        }}
        onClose={close}
      />
    ) : selected?.kind === 'combo' ? (
      <CombinationEditor
        key={selected.id}
        combination={liveCombos.find((c) => c.id === selected.id) ?? null}
        zoneId={zoneId ?? ''}
        startTable={selected.id.startsWith('new:') ? selected.id.slice(4) : null}
        zones={liveZones}
        tables={liveTables}
        readOnly={readOnly}
        onCreated={(c) => open('combo', c.id)}
        onClose={close}
      />
    ) : null;

  return (
    <>
      <div className="screenhead">
        <div>
          <h1>{t('settings.zones.title')}</h1>
          <p className="sub">{t('settings.zones.subParity', { seats, tables: liveTables.length, largest })}</p>
        </div>
        {readOnly || tab === 'blocks' || tab === 'plan' ? null : tab === 'zones' ? (
          <button type="button" className="btn-primary" onClick={() => open('zone', 'new', { focus: true })}>
            {t('settings.zones.addZoneShort')} <Icon name="plus" />
          </button>
        ) : tab === 'tables' ? (
          <button
            type="button"
            className="btn-primary"
            disabled={!zoneId}
            onClick={() => open('table', 'new', { focus: true })}
          >
            {t('settings.zones.addTableShort')} <Icon name="plus" />
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary"
            disabled={!zoneId}
            onClick={() => open('combo', 'new', { focus: true })}
          >
            {t('settings.zones.addComboShort')} <Icon name="plus" />
          </button>
        )}
      </div>
      <div className="pivot" role="tablist" aria-label={t('settings.zones.title')}>
        {(['zones', 'tables', 'combos', 'blocks', 'plan'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'on' : undefined}
            onClick={() => go(key)}
          >
            {t(`settings.zones.tab.${key}`)}
          </button>
        ))}
      </div>
      {tab === 'blocks' ? <TableBlocksPanel tables={liveTables} readOnly={readOnly} /> : null}
      {tab === 'plan' ? <FloorPlanPanel readOnly={readOnly} /> : null}
      {tab === 'blocks' || tab === 'plan' ? null : (
        <DockedLayout id="set-zones" empty={{ title: t('dock.zones.title'), body: t('dock.zones.body') }}>
          <div className="modegrid">
            <div>
              {tab === 'zones' ? (
                <ZoneList
                  zones={liveZones}
                  tables={liveTables}
                  readOnly={readOnly}
                  selectedId={selected?.kind === 'zone' ? selected.id : null}
                  onOpen={(id, options) => open('zone', id, options)}
                />
              ) : tab === 'tables' ? (
                <>
                  {zoneChips}
                  <TableList
                    tables={liveTables.filter((x) => x.zoneId === zoneId).sort(byLabel)}
                    readOnly={readOnly}
                    selectedId={selected?.kind === 'table' ? selected.id : null}
                    onOpen={(id) => open('table', id)}
                  />
                </>
              ) : (
                <>
                  {zoneChips}
                  <CombinationList
                    combinations={liveCombos.filter((c) => c.zoneId === zoneId)}
                    tables={liveTables}
                    zone={liveZones.find((z) => z.id === zoneId) ?? null}
                    readOnly={readOnly}
                    selectedId={selected?.kind === 'combo' ? selected.id : null}
                    onOpen={(id) => open('combo', id)}
                  />
                </>
              )}
            </div>
            {selected === null ? (
              <div className="introwrap">
                <SeatIntro
                  tab={tab}
                  largestTable={Math.max(0, ...liveTables.map((x) => x.seats))}
                  largestCombination={Math.max(0, ...liveCombos.map((x) => x.seats))}
                  onTab={go}
                />
              </div>
            ) : null}
          </div>
          {selected !== null ? (
            <SlideOver label={t('settings.zones.title')} onClose={close}>
              {editor}
            </SlideOver>
          ) : null}
        </DockedLayout>
      )}
    </>
  );
}

// ---------------------------------------------------------------- lists

function Grip() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {[6, 12, 18].flatMap((y) => [
        <circle key={`a${y}`} cx="9" cy={y} r="1.6" />,
        <circle key={`b${y}`} cx="15" cy={y} r="1.6" />,
      ])}
    </svg>
  );
}

function ZoneList({
  zones,
  tables,
  readOnly,
  selectedId,
  onOpen,
}: {
  zones: Zone[];
  tables: Table[];
  readOnly: boolean;
  selectedId: string | null;
  onOpen: (id: string, options?: { focus?: boolean; remove?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState<string | null>(null);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['floor'] }),
    ]);
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.reorderZones(scope, ids),
    onError: (error) => toast.show(t(errorKey(error))),
  });
  const order = (ids: string[], moved: Zone, before: string[]) =>
    reorder.mutate(ids, {
      onSuccess: async () => {
        await refresh();
        toast.show(
          t('settings.zones.movedTo', { zone: moved.name, position: ids.indexOf(moved.id) + 1, count: ids.length }),
          {
            label: t('settings.zones.remove.undo'),
            run: () => reorder.mutate(before, { onSuccess: () => void refresh() }),
          },
        );
      },
    });
  const move = (zone: Zone, step: number) => {
    const before = zones.map((z) => z.id);
    const ids = [...before];
    const at = ids.indexOf(zone.id);
    const target = at + step;
    if (target < 0 || target >= ids.length) return;
    [ids[at], ids[target]] = [ids[target]!, ids[at]!];
    order(ids, zone, before);
  };
  const drop = (onto: string) => {
    if (dragging === null || dragging === onto) return;
    const before = zones.map((z) => z.id);
    const ids = before.filter((id) => id !== dragging);
    ids.splice(ids.indexOf(onto) + (before.indexOf(dragging) < before.indexOf(onto) ? 1 : 0), 0, dragging);
    const moved = zones.find((z) => z.id === dragging)!;
    setDragging(null);
    order(ids, moved, before);
  };
  const mode = useMutation({
    mutationFn: ({ zone, bookingMode }: { zone: Zone; bookingMode: Zone['bookingMode'] }) =>
      api.updateZone(scope, zone.id, {
        name: zone.name,
        onlineBookable: zone.onlineBookable,
        priority: zone.priority,
        sortOrder: zone.sortOrder,
        bookingMode,
        archived: false,
        version: zone.version,
      }),
    onSuccess: () => void refresh(),
    onError: (error) => {
      if (isCode(error, 'STALE_VERSION')) void refresh();
      toast.show(isCode(error, 'STALE_VERSION') ? t('settings.stale') : t(errorKey(error)));
    },
  });
  const toggle = useMutation({
    mutationFn: (zone: Zone) =>
      api.updateZone(scope, zone.id, {
        name: zone.name,
        onlineBookable: !zone.onlineBookable,
        priority: zone.priority,
        sortOrder: zone.sortOrder,
        archived: false,
        version: zone.version,
      }),
    onSuccess: () => void refresh(),
    onError: (error) => {
      if (isCode(error, 'STALE_VERSION')) void refresh();
      toast.show(isCode(error, 'STALE_VERSION') ? t('settings.stale') : t(errorKey(error)));
    },
  });
  const sortable = !readOnly && zones.length > 1;
  return (
    <div className="card flush listscroll">
      <table className="tbl">
        <caption className="sr-only">{t('settings.zones.tab.zones')}</caption>
        <thead>
          <tr>
            <th scope="col" style={{ width: 52 }}>
              <span className="sr-only">{t('settings.zones.order')}</span>
            </th>
            <th scope="col">{t('settings.zones.colZone')}</th>
            <th scope="col">{t('settings.zones.colTables')}</th>
            <th scope="col">{t('settings.zones.colOnline')}</th>
            <th scope="col" style={{ textAlign: 'right' }}>
              {t('settings.zones.colAction')}
            </th>
          </tr>
        </thead>
        <tbody>
          {zones.map((zone, index) => {
            const ofZone = tables.filter((x) => x.zoneId === zone.id);
            return (
              <tr
                key={zone.id}
                className={[selectedId === zone.id ? 'on' : '', dragging === zone.id ? 'dragging' : '']
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => onOpen(zone.id)}
                onDragOver={sortable ? (event) => event.preventDefault() : undefined}
                onDrop={sortable ? () => drop(zone.id) : undefined}
              >
                <td style={{ padding: '0 4px' }}>
                  {sortable ? (
                    <button
                      type="button"
                      className="zgrip"
                      draggable
                      disabled={reorder.isPending}
                      aria-label={t('settings.zones.gripLabel', {
                        zone: zone.name,
                        position: index + 1,
                        count: zones.length,
                      })}
                      title={t('settings.zones.gripTitle')}
                      onClick={(event) => event.stopPropagation()}
                      onDragStart={() => setDragging(zone.id)}
                      onDragEnd={() => setDragging(null)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                          event.preventDefault();
                          move(zone, event.key === 'ArrowUp' ? -1 : 1);
                        }
                      }}
                    >
                      <Grip />
                    </button>
                  ) : null}
                </td>
                <td>
                  <b>{zone.name}</b>
                </td>
                <td className="t-sm" style={{ whiteSpace: 'nowrap' }}>
                  <span className="mono">{ofZone.length}</span>{' '}
                  <span className="ink3">
                    · {t('settings.zones.seatsShort', { count: ofZone.reduce((s, x) => s + x.seats, 0) })}
                  </span>
                </td>
                <td onClick={(event) => event.stopPropagation()}>
                  <Switch
                    label={t('settings.zones.zoneOnline', { zone: zone.name })}
                    checked={zone.onlineBookable}
                    disabled={readOnly || toggle.isPending}
                    onChange={() => toggle.mutate(zone)}
                  />
                  {/* DR-191 (B): online at once, or as a request the team confirms. */}
                  <select
                    className="selin"
                    aria-label={t('settings.zones.bookingModeNamed', { zone: zone.name })}
                    value={zone.bookingMode}
                    disabled={readOnly || mode.isPending || !zone.onlineBookable}
                    onChange={(event) => mode.mutate({ zone, bookingMode: event.target.value as Zone['bookingMode'] })}
                  >
                    <option value="instant">{t('settings.zones.bookingMode.instant')}</option>
                    <option value="request">{t('settings.zones.bookingMode.request')}</option>
                  </select>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <span className="zacts">
                    <button
                      type="button"
                      className="icbtn"
                      aria-label={t(readOnly ? 'settings.zones.viewZoneNamed' : 'settings.zones.editZoneNamed', {
                        zone: zone.name,
                      })}
                      title={t(readOnly ? 'settings.zones.viewZoneNamed' : 'settings.zones.renameShort', {
                        zone: zone.name,
                      })}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(zone.id, { focus: true });
                      }}
                    >
                      <Icon name={readOnly ? 'eye' : 'pencil'} />
                    </button>
                    {!readOnly && zones.length > 1 ? (
                      <button
                        type="button"
                        className="icbtn warn"
                        aria-label={t('settings.zones.removeNamed', { zone: zone.name })}
                        title={t('settings.zones.removeShort')}
                        onClick={(event) => {
                          event.stopPropagation();
                          onOpen(zone.id, { remove: true });
                        }}
                      >
                        <Icon name="trash" />
                      </button>
                    ) : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TableList({
  tables,
  readOnly,
  selectedId,
  onOpen,
}: {
  tables: Table[];
  readOnly: boolean;
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (table: Table) =>
      api.updateTable(scope, table.id, { ...tableBody(table), onlineBookable: !table.onlineBookable }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
    onError: (error) => {
      if (isCode(error, 'STALE_VERSION')) void queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.show(isCode(error, 'STALE_VERSION') ? t('settings.stale') : t(errorKey(error)));
    },
  });
  return (
    <div className="card flush listscroll">
      <table className="tbl">
        <caption className="sr-only">{t('settings.zones.tab.tables')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('settings.zones.colName')}</th>
            <th scope="col">{t('settings.zones.colShape')}</th>
            <th scope="col">{t('settings.zones.colMin')}</th>
            <th scope="col">{t('settings.zones.colMax')}</th>
            <th scope="col">{t('settings.zones.colPriority')}</th>
            <th scope="col">{t('settings.zones.colOnline')}</th>
          </tr>
        </thead>
        <tbody>
          {tables.length === 0 ? (
            <tr>
              <td colSpan={6}>
                <div className="empty">
                  <b>{t('settings.zones.noTables')}</b>
                </div>
              </td>
            </tr>
          ) : (
            tables.map((table) => (
              <tr
                key={table.id}
                className={selectedId === table.id ? 'on' : undefined}
                onClick={() => onOpen(table.id)}
              >
                <td>
                  <button
                    type="button"
                    className="rowlink"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(table.id);
                    }}
                  >
                    <b>{table.label}</b>
                  </button>
                  {table.excluded ? <span className="pill neu">{t('settings.zones.notRecommended')}</span> : null}
                </td>
                <td className="ink2 t-sm">{t(`settings.zones.shape.${table.shape}`)}</td>
                <td className="mono">{table.minParty}</td>
                <td className="mono">{table.seats}</td>
                <td className="mono">{table.priority}</td>
                <td onClick={(event) => event.stopPropagation()}>
                  <Switch
                    label={t('settings.zones.tableOnlineNamed', { table: table.label })}
                    checked={table.onlineBookable}
                    disabled={readOnly || toggle.isPending}
                    onChange={() => toggle.mutate(table)}
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function CombinationList({
  combinations,
  tables,
  zone,
  readOnly,
  selectedId,
  onOpen,
}: {
  combinations: Combination[];
  tables: Table[];
  zone: Zone | null;
  readOnly: boolean;
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const label = (id: string) => tables.find((x) => x.id === id)?.label ?? '';
  const toggle = useMutation({
    mutationFn: (c: Combination) =>
      api.updateCombination(scope, c.id, { ...combinationBody(c), onlineBookable: !c.onlineBookable }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
    onError: (error) => {
      if (isCode(error, 'STALE_VERSION')) void queryClient.invalidateQueries({ queryKey: ['settings'] });
      toast.show(isCode(error, 'STALE_VERSION') ? t('settings.stale') : t(errorKey(error)));
    },
  });
  const largest = Math.max(0, ...tables.filter((x) => x.zoneId === zone?.id).map((x) => x.seats));
  return (
    <div className="card flush listscroll">
      <table className="tbl">
        <caption className="sr-only">{t('settings.zones.tab.combos')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('settings.zones.colName')}</th>
            <th scope="col">{t('settings.zones.colTables')}</th>
            <th scope="col">{t('settings.zones.colMin')}</th>
            <th scope="col">{t('settings.zones.colMax')}</th>
            <th scope="col">{t('settings.zones.colPriority')}</th>
            <th scope="col">{t('settings.zones.colOnline')}</th>
          </tr>
        </thead>
        <tbody>
          {combinations.length === 0 ? (
            <tr>
              <td colSpan={6}>
                <div className="empty">
                  <b>{t('settings.zones.noCombos', { zone: zone?.name ?? '' })}</b>
                  {t('settings.zones.noCombosBody', { seats: largest })}
                </div>
              </td>
            </tr>
          ) : (
            combinations.map((c) => (
              <tr key={c.id} className={selectedId === c.id ? 'on' : undefined} onClick={() => onOpen(c.id)}>
                <td>
                  <button
                    type="button"
                    className="rowlink"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(c.id);
                    }}
                  >
                    <b>{c.name}</b>
                  </button>
                </td>
                <td className="ink2 t-sm">{c.tableIds.map(label).join(', ')}</td>
                <td className="mono">{c.minParty}</td>
                <td className="mono">{c.seats}</td>
                <td className="mono">{c.priority}</td>
                <td onClick={(event) => event.stopPropagation()}>
                  <Switch
                    label={t('settings.zones.comboOnlineNamed', { name: c.name })}
                    checked={c.onlineBookable}
                    disabled={readOnly || toggle.isPending}
                    onChange={() => toggle.mutate(c)}
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function SeatIntro({
  tab,
  largestTable,
  largestCombination,
  onTab,
}: {
  tab: Tab;
  largestTable: number;
  largestCombination: number;
  onTab: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const navigate = useNavigate();
  const settings = useLocationSettings();
  const requests = settings.data?.groupRequestsEnabled ?? false;
  const layer = (key: Tab) =>
    tab === key ? (
      <span className="pill sig">{t('settings.zones.intro2.nowOpen')}</span>
    ) : (
      <button type="button" className="btn-secondary" onClick={() => onTab(key)}>
        {t('settings.zones.intro2.open')}
      </button>
    );
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('settings.zones.intro2.bar')}</span>
        <button type="button" className="btn-secondary" onClick={() => navigate(`/l/${location.id}/floor`)}>
          <Icon name="eye" /> {t('settings.zones.intro2.matrix')}
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('settings.zones.intro2.title')}</h2>
        <p className="meta">
          {t('settings.zones.intro2.meta', { table: largestTable, combination: largestCombination })}
        </p>
      </div>
      <div className="pbody">
        <div className="edsec">
          <h3>{t('settings.zones.intro2.problem')}</h3>
          <p className="sub">{t('settings.zones.intro2.problemSub')}</p>
          <p className="t-sm ink2">{t('settings.zones.intro2.problemBody', { seats: largestTable })}</p>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.intro2.bookable')}</b>
              <span>
                {largestCombination > largestTable
                  ? t('settings.zones.intro2.bookableCombos', { combination: largestCombination, table: largestTable })
                  : t('settings.zones.intro2.bookableTables')}
              </span>
            </span>
            <b className="mono">{Math.max(largestTable, largestCombination)}</b>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.intro2.layers')}</h3>
          <p className="sub">{t('settings.zones.intro2.layersSub')}</p>
          {(['zones', 'tables', 'combos'] as const).map((key, index) => (
            <div className="linkrow" key={key} style={index === 0 ? { borderTop: 'none' } : undefined}>
              <span className="tx">
                <b>{t(`settings.zones.tab.${key}`)}</b>
                <span>{t(`settings.zones.intro2.layer.${key}`)}</span>
              </span>
              {layer(key)}
            </div>
          ))}
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.intro2.priority')}</h3>
          <p className="sub">{t('settings.zones.intro2.prioritySub')}</p>
          <p className="t-sm ink2">{t('settings.zones.intro2.priorityBody')}</p>
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.intro2.guest')}</h3>
          <p className="sub">{t('settings.zones.intro2.guestSub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.zones.intro2.largestOnline')}</b>
              <span>
                {settings.data
                  ? t('settings.zones.intro2.largestOnlineValue', {
                      count: settings.data.inherited.onlineMaxParty.value,
                    })
                  : ''}
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => navigate(`/l/${location.id}/settings/avail`)}
            >
              {t('settings.zones.intro2.set')}
            </button>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.intro2.larger')}</b>
              <span>{t('settings.zones.intro2.largerBody')}</span>
            </span>
            <span className={`pill ${requests ? 'pos' : 'neu'}`}>
              {t(requests ? 'settings.zones.intro2.requestsOn' : 'settings.zones.intro2.requestsOff')}
            </span>
          </div>
        </div>
      </div>
      <div className="pfoot">
        <span className="mtd">{t('settings.zones.intro2.foot')}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- shared editor parts

function tableBody(table: Table) {
  return {
    zoneId: table.zoneId,
    label: table.label,
    seats: table.seats,
    minParty: table.minParty,
    shape: table.shape,
    priority: table.priority,
    onlineBookable: table.onlineBookable,
    excluded: table.excluded,
    attributes: table.attributes,
    sortOrder: table.sortOrder,
    archived: false,
    version: table.version,
  };
}

function combinationBody(c: Combination) {
  return {
    zoneId: c.zoneId,
    name: c.name,
    tableIds: c.tableIds,
    seats: c.seats,
    minParty: c.minParty,
    priority: c.priority,
    onlineBookable: c.onlineBookable,
    archived: false,
    version: c.version,
  };
}

/** The prototype's booking priority select, 10 (first) to 1 (last); another stored value is kept. */
function PrioritySelect({
  value,
  label,
  disabled,
  onChange,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  onChange: (next: number) => void;
}) {
  const options = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  return (
    <select
      className="selin"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      {options.includes(value) ? null : <option value={value}>{value}</option>}
      {options.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

function useFocusOnMount(when: boolean) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (when) ref.current?.focus();
  }, [when]);
  return ref;
}

// ---------------------------------------------------------------- zone editor

function ZoneEditor({
  zone,
  tables,
  lastZone,
  readOnly,
  focusName,
  startRemoving,
  onCreated,
  onOpenTable,
  onTables,
  onClose,
}: {
  zone: Zone | null;
  tables: Table[];
  lastZone: boolean;
  readOnly: boolean;
  focusName: boolean;
  startRemoving: boolean;
  onCreated: (zone: Zone) => void;
  onOpenTable: (id: string) => void;
  onTables: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const auto = useAutosave(zone);
  const [name, setName] = useState(zone?.name ?? '');
  const [online, setOnline] = useState(zone?.onlineBookable ?? true);
  const [priority, setPriority] = useState(zone?.priority ?? 5);
  const [confirming, setConfirming] = useState(startRemoving && !lastZone);
  const [problem, setProblem] = useState<string[]>([]);
  const nameRef = useFocusOnMount(focusName);
  const create = useMutation({
    mutationFn: () => api.createZone(scope, { name: name.trim(), onlineBookable: online, priority }),
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created);
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const remove = useMutation({
    mutationFn: (zoneId: string) => api.deleteZone(scope, zoneId),
    onSuccess: async () => {
      await auto.refresh();
      onClose();
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const send = (change: Partial<{ name: string; onlineBookable: boolean; priority: number }>) =>
    void auto.save((current) =>
      api.updateZone(scope, current.id, {
        name: current.name,
        onlineBookable: current.onlineBookable,
        priority: current.priority,
        sortOrder: current.sortOrder,
        archived: false,
        version: current.version,
        ...change,
      }),
    );
  const empty = name.trim() === '';
  const commitName = () => {
    if (empty || readOnly) return;
    if (!zone) {
      if (!create.isPending) create.mutate();
      return;
    }
    if (name.trim() !== auto.latest.current?.name) send({ name: name.trim() });
  };
  const seats = tables.reduce((sum, x) => sum + x.seats, 0);
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState
          saving={auto.saving || create.isPending}
          creating={!zone}
          error={empty ? t('settings.zones.nameZone') : null}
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
            <h2>{name.trim() || t('settings.zones.unnamedZone')}</h2>
            <p className="meta">{t('settings.zones.zoneMeta', { count: tables.length, seats })}</p>
          </div>
          <span className={`pill ${online ? 'pos' : 'neu'}`}>
            {t(online ? 'settings.zones.bookableOnline' : 'settings.zones.internalOnly')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={[...problem, ...auto.problem]} />
        <div className="edsec">
          <h3>
            {t('settings.zones.zoneSec1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.zones.zoneSec1Sub')}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.zones.name')}
              <span className="req">*</span>
            </label>
            <input
              ref={nameRef}
              id={`${id}-name`}
              type="text"
              className={empty ? 'bad' : undefined}
              autoComplete="off"
              autoCapitalize="words"
              maxLength={100}
              value={name}
              disabled={readOnly}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.zoneSec2')}</h3>
          <p className="sub">{t('settings.zones.zoneSec2Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.zones.online')}</b>
              <span>{t('settings.zones.zoneOnlineHint')}</span>
            </span>
            <Switch
              label={t('settings.zones.zoneOnline', { zone: name })}
              checked={online}
              disabled={readOnly}
              onChange={(next) => {
                setOnline(next);
                if (zone) send({ onlineBookable: next });
              }}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.priority')}</b>
              <span>{t('settings.zones.zonePriorityHint')}</span>
            </span>
            <PrioritySelect
              label={t('settings.zones.priority')}
              value={priority}
              disabled={readOnly}
              onChange={(next) => {
                setPriority(next);
                if (zone) send({ priority: next });
              }}
            />
          </div>
        </div>
        {zone ? (
          <div className="edsec">
            <h3>{t('settings.zones.zoneSec3')}</h3>
            <p className="sub">{t('settings.zones.zoneSec3Sub', { count: tables.length, seats })}</p>
            <div className="tblgrid">
              {tables.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  className="tbtile"
                  aria-label={t('settings.zones.openTable', { table: x.label })}
                  onClick={() => onOpenTable(x.id)}
                >
                  <b>{x.label}</b>
                  <small>
                    {x.minParty}–{x.seats}
                  </small>
                </button>
              ))}
            </div>
            <button type="button" className="btn-secondary" style={{ marginTop: 12 }} onClick={onTables}>
              {t('settings.zones.toTables')} <Icon name="arrow" />
            </button>
          </div>
        ) : null}
        {zone && confirming ? (
          tables.length > 0 ? (
            <RemoveZone zone={zone} onCancel={() => setConfirming(false)} onRemoved={onClose} />
          ) : (
            <div
              className="edsec removezone"
              role="group"
              aria-label={t('settings.zones.remove.title', { zone: zone.name })}
            >
              <h3>{t('settings.zones.remove.title', { zone: zone.name })}</h3>
              <p className="t-sm ink2">{t('settings.zones.remove.none')}</p>
              <div className="rowflex">
                <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn-danger"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(zone.id)}
                >
                  <Icon name="trash" /> {t('settings.zones.remove.confirm')}
                </button>
              </div>
            </div>
          )
        ) : null}
      </div>
      <div className="pfoot">
        {zone && !readOnly ? (
          <button
            type="button"
            className="btn-danger"
            disabled={confirming || lastZone}
            title={lastZone ? t('settings.zones.remove.last') : undefined}
            onClick={() => setConfirming(true)}
          >
            <Icon name="trash" /> {t('settings.zones.remove.button')}
          </button>
        ) : (
          <span />
        )}
        <span className="mtd">{t('settings.zones.tablesCount', { count: tables.length })}</span>
      </div>
    </div>
  );
}

/**
 * FEAT-013 items 3–7: what removing the zone touches, inline, before staff
 * confirm; the server relocates and reports "12 moved, 2 to assign" with Undo.
 */
function RemoveZone({ zone, onCancel, onRemoved }: { zone: Zone; onCancel: () => void; onRemoved: () => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const impact = useQuery({
    queryKey: ['settings', scope.locationId, 'zone-removal', zone.id],
    queryFn: () => api.zoneRemovalImpact(scope, zone.id),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['reservations', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['floor'] }),
    ]);
  const undo = async (removalId: string) => {
    try {
      const result = await api.undoZoneRemoval(scope, removalId);
      await refresh();
      toast.show(
        result.notRestored > 0
          ? t('settings.zones.remove.undonePartly', { restored: result.restored, count: result.notRestored })
          : t('settings.zones.remove.undone', { zone: zone.name }),
      );
    } catch (error) {
      toast.show(isCode(error, 'UNDO_EXPIRED') ? t('settings.zones.remove.undoExpired') : t(errorKey(error)));
    }
  };
  const remove = useMutation({
    mutationFn: () => api.removeZone(scope, zone.id, zone.version),
    onSuccess: async (result) => {
      await refresh();
      onRemoved();
      toast.show(t('settings.zones.remove.done', { zone: zone.name, moved: result.moved, count: result.toAssign }), {
        label: t('settings.zones.remove.undo'),
        run: () => void undo(result.removalId),
      });
    },
    onError: async (error) => {
      if (isCode(error, 'STALE_VERSION')) {
        await refresh();
        toast.show(t('settings.stale'));
        return;
      }
      toast.show(isCode(error, 'LAST_ZONE') ? t('settings.zones.remove.last') : t(errorKey(error)));
    },
  });
  return (
    <div className="edsec removezone" role="region" aria-label={t('settings.zones.remove.title', { zone: zone.name })}>
      <h3>{t('settings.zones.remove.title', { zone: zone.name })}</h3>
      {impact.isPending ? (
        <LoadingState />
      ) : impact.error || !impact.data ? (
        <ErrorState error={impact.error} onRetry={() => void impact.refetch()} />
      ) : impact.data.lastZone ? (
        <div className="secguide">{t('settings.zones.remove.last')}</div>
      ) : (
        <>
          <ul className="removecount">
            <li>{t('settings.zones.remove.tables', { count: impact.data.tables })}</li>
            <li>{t('settings.zones.remove.combinations', { count: impact.data.combinations })}</li>
            <li>
              <b>{t('settings.zones.remove.reservations', { count: impact.data.reservations })}</b>
            </li>
          </ul>
          <p className="t-sm ink2">
            {impact.data.reservations > 0 ? t('settings.zones.remove.relocate') : t('settings.zones.remove.none')}
          </p>
          <p className="t-sm ink3">{t('settings.zones.remove.keep', { minutes: impact.data.undoMinutes })}</p>
          <div className="rowflex">
            <button type="button" className="btn-secondary" onClick={onCancel}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t('settings.zones.remove.confirm')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- table editor

type TableDraft = ReturnType<typeof tableBody>;

function TableEditor({
  table,
  zoneId,
  zones,
  combinations,
  tables,
  readOnly,
  onCreated,
  onOpenCombination,
  onNewCombination,
  onClose,
}: {
  table: Table | null;
  zoneId: string;
  zones: Zone[];
  combinations: Combination[];
  tables: Table[];
  readOnly: boolean;
  onCreated: (table: Table) => void;
  onOpenCombination: (id: string) => void;
  onNewCombination: (table: Table) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const auto = useAutosave(table);
  const [draft, setDraft] = useState<TableDraft>(
    table
      ? tableBody(table)
      : {
          zoneId,
          label: '',
          seats: 2,
          minParty: 1,
          shape: 'square',
          priority: 5,
          onlineBookable: true,
          excluded: false,
          attributes: [],
          sortOrder: 0,
          archived: false,
          version: 1,
        },
  );
  const [problem, setProblem] = useState<string[]>([]);
  const nameRef = useFocusOnMount(!table);
  const create = useMutation({
    mutationFn: () => {
      const { archived: _a, version: _v, ...body } = draft;
      return api.createTable(scope, { ...body, label: draft.label.trim() });
    },
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created);
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const remove = useMutation({
    mutationFn: (tableId: string) => api.deleteTable(scope, tableId),
    onSuccess: async () => {
      await auto.refresh();
      onClose();
    },
    onError: (error) =>
      setProblem(
        isCode(error, 'TABLE_IN_USE') || isCode(error, 'TABLE_IN_COMBINATION')
          ? [t(isCode(error, 'TABLE_IN_USE') ? 'settings.inUse.TABLE_IN_USE' : 'settings.inUse.TABLE_IN_COMBINATION')]
          : describeProblem(error, t).messages,
      ),
  });
  const archive = useMutation({
    mutationFn: () =>
      auto.save((current) => api.updateTable(scope, current.id, { ...tableBody(current), archived: true })),
    onSuccess: (saved) => {
      if (saved) onClose();
    },
  });
  const empty = draft.label.trim() === '';
  const wrong = draft.minParty > draft.seats;
  /** Applies a change to the draft and, for a saved table, sends it at once (when valid). */
  const change = (patch: Partial<TableDraft>, sendNow = true) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (!table || !sendNow || readOnly) return;
    if (next.label.trim() === '' || next.minParty > next.seats) return;
    void auto.save((current) =>
      api.updateTable(scope, current.id, { ...tableBody(current), ...patch, label: next.label.trim() }),
    );
  };
  const commitLabel = () => {
    if (empty || readOnly) return;
    if (!table) {
      if (!create.isPending) create.mutate();
      return;
    }
    if (draft.label.trim() !== auto.latest.current?.label) change({ label: draft.label.trim() });
  };
  const zone = zones.find((z) => z.id === draft.zoneId);
  const withThis = table ? combinations.filter((c) => c.tableIds.includes(table.id)) : [];
  const label = (tid: string) => tables.find((x) => x.id === tid)?.label ?? '';
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState
          saving={auto.saving || create.isPending}
          creating={!table}
          error={empty ? t('settings.zones.nameTable') : wrong ? t('settings.zones.minOverMax') : null}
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
            <h2>{t('settings.zones.tableTitle', { table: draft.label.trim() || '…' })}</h2>
            <p className="meta">
              {t('settings.zones.tableMeta', {
                zone: zone?.name ?? '',
                shape: t(`settings.zones.shape.${draft.shape}`),
                min: draft.minParty,
                max: draft.seats,
              })}
            </p>
          </div>
          <span className={`pill ${draft.onlineBookable ? 'pos' : 'neu'}`}>
            {t(draft.onlineBookable ? 'settings.zones.onlineShort' : 'settings.zones.internalShort')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={[...problem, ...auto.problem]} />
        <div className="edsec">
          <h3>
            {t('settings.zones.tableSec1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.zones.tableSec1Sub')}</p>
          <div className="fgrid2">
            <div className="field">
              <label htmlFor={`${id}-label`}>
                {t('settings.zones.labelParity')}
                <span className="req">*</span>
              </label>
              <input
                ref={nameRef}
                id={`${id}-label`}
                type="text"
                className={empty ? 'bad' : undefined}
                maxLength={50}
                autoComplete="off"
                value={draft.label}
                disabled={readOnly}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                onBlur={commitLabel}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`${id}-shape`}>{t('settings.zones.colShape')}</label>
              <select
                id={`${id}-shape`}
                value={draft.shape}
                disabled={readOnly}
                onChange={(e) => change({ shape: e.target.value as TableDraft['shape'] })}
              >
                {SHAPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`settings.zones.shape.${s}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.zone')}</b>
              <span>{t('settings.zones.zoneMoveHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.zones.zone')}
              value={draft.zoneId}
              disabled={readOnly}
              onChange={(e) => change({ zoneId: e.target.value })}
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="edsec">
          <h3>
            {t('settings.zones.tableSec2')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.zones.tableSec2Sub')}</p>
          <div className="fgrid2">
            <div className="field">
              <span className="label">
                {t('settings.zones.minimum')}
                <span className="req">*</span>
              </span>
              <Stepper
                label={t('settings.zones.minimum')}
                value={draft.minParty}
                unit={t('settings.zones.guests', { count: draft.minParty })}
                min={1}
                max={100}
                disabled={readOnly}
                onChange={(v) => change({ minParty: v })}
              />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <span className="label">
                {t('settings.zones.maximum')}
                <span className="req">*</span>
              </span>
              <Stepper
                label={t('settings.zones.maximum')}
                value={draft.seats}
                unit={t('settings.zones.guests', { count: draft.seats })}
                min={1}
                max={100}
                disabled={readOnly}
                onChange={(v) => change({ seats: v })}
              />
            </div>
          </div>
          {wrong ? <span className="err">{t('settings.zones.minOverMaxLong')}</span> : null}
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.tableSec3')}</h3>
          <p className="sub">{t('settings.zones.tableSec3Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.zones.priority')}</b>
              <span>{t('settings.zones.tablePriorityHint')}</span>
            </span>
            <PrioritySelect
              label={t('settings.zones.priority')}
              value={draft.priority}
              disabled={readOnly}
              onChange={(v) => change({ priority: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.online')}</b>
              <span>{t('settings.zones.tableOnlineHint')}</span>
            </span>
            <Switch
              label={t('settings.zones.tableOnlineNamed', { table: draft.label })}
              checked={draft.onlineBookable}
              disabled={readOnly}
              onChange={(v) => change({ onlineBookable: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.excludedParity')}</b>
              <span>{t('settings.zones.excludedParityHint')}</span>
            </span>
            <Switch
              label={t('settings.zones.excludedParity')}
              checked={draft.excluded}
              disabled={readOnly}
              onChange={(v) => change({ excluded: v })}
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
                    change({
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
        {table ? (
          <div className="edsec">
            <h3>{t('settings.zones.tableSec4')}</h3>
            <p className="sub">{t('settings.zones.tableSec4Sub')}</p>
            {withThis.length ? (
              withThis.map((c) => (
                <div className="linkrow" key={c.id}>
                  <span className="tx">
                    <b>{c.name}</b>
                    <span>
                      {t('settings.zones.comboLine', { tables: c.tableIds.map(label).join(', '), seats: c.seats })}
                    </span>
                  </span>
                  <button type="button" className="btn-text" onClick={() => onOpenCombination(c.id)}>
                    {t('settings.zones.intro2.open')}
                  </button>
                </div>
              ))
            ) : (
              <>
                <p className="t-sm ink3" style={{ marginTop: 8 }}>
                  {t('settings.zones.inNoCombo')}
                </p>
                {readOnly ? null : (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ marginTop: 10 }}
                    onClick={() => onNewCombination(table)}
                  >
                    <Icon name="plus" /> {t('settings.zones.comboWithTable')}
                  </button>
                )}
              </>
            )}
          </div>
        ) : null}
      </div>
      <div className="pfoot">
        {table && !readOnly ? (
          <span className="rowflex">
            <button
              type="button"
              className="btn-danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate(table.id)}
            >
              <Icon name="trash" /> {t('settings.zones.deleteTable')}
            </button>
            <button type="button" className="btn-quiet" disabled={archive.isPending} onClick={() => archive.mutate()}>
              <Icon name="archive" /> {t('settings.archive')}
            </button>
          </span>
        ) : (
          <span />
        )}
        <span className="mtd">{zone?.name}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- combination editor

type ComboDraft = ReturnType<typeof combinationBody>;

function CombinationEditor({
  combination,
  zoneId,
  startTable,
  zones,
  tables,
  readOnly,
  onCreated,
  onClose,
}: {
  combination: Combination | null;
  zoneId: string;
  startTable: string | null;
  zones: Zone[];
  tables: Table[];
  readOnly: boolean;
  onCreated: (combination: Combination) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const auto = useAutosave(combination);
  const initialZone = startTable ? (tables.find((x) => x.id === startTable)?.zoneId ?? zoneId) : zoneId;
  const [draft, setDraft] = useState<ComboDraft>(
    combination
      ? combinationBody(combination)
      : {
          zoneId: initialZone,
          name: '',
          tableIds: startTable ? [startTable] : [],
          seats: 2,
          minParty: 1,
          priority: 3,
          onlineBookable: true,
          archived: false,
          version: 1,
        },
  );
  const [problem, setProblem] = useState<string[]>([]);
  const nameRef = useFocusOnMount(!combination);
  const zone = zones.find((z) => z.id === draft.zoneId);
  const ofZone = tables.filter((x) => x.zoneId === draft.zoneId).sort(byLabel);
  const empty = draft.name.trim() === '';
  const tooFew = draft.tableIds.length < 2;
  const wrong = draft.minParty > draft.seats;
  const valid = (d: ComboDraft) => d.name.trim() !== '' && d.tableIds.length >= 2 && d.minParty <= d.seats;
  const create = useMutation({
    mutationFn: (d: ComboDraft) => {
      const { archived: _a, version: _v, ...body } = d;
      return api.createCombination(scope, { ...body, name: d.name.trim() });
    },
    onSuccess: async (created) => {
      await auto.refresh();
      onCreated(created);
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const remove = useMutation({
    mutationFn: (cid: string) => api.deleteCombination(scope, cid),
    onSuccess: async () => {
      await auto.refresh();
      onClose();
    },
    onError: (error) =>
      setProblem(
        isCode(error, 'COMBINATION_IN_USE')
          ? [t('settings.inUse.COMBINATION_IN_USE')]
          : describeProblem(error, t).messages,
      ),
  });
  const chairs = (ids: string[]) => ids.reduce((sum, tid) => sum + (tables.find((x) => x.id === tid)?.seats ?? 0), 0);
  const change = (patch: Partial<ComboDraft>, sendNow = true) => {
    const next = { ...draft, ...patch };
    // Until it is saved, a new combination seats what its tables seat.
    if (!combination && patch.tableIds && patch.seats === undefined) next.seats = Math.max(1, chairs(next.tableIds));
    setDraft(next);
    if (readOnly || !sendNow || !valid(next)) return;
    if (!combination) {
      if (!create.isPending) create.mutate(next);
      return;
    }
    void auto.save((current) =>
      api.updateCombination(scope, current.id, { ...combinationBody(current), ...patch, name: next.name.trim() }),
    );
  };
  const commitName = () => {
    if (empty) return;
    if (!combination || draft.name.trim() !== auto.latest.current?.name) change({ name: draft.name.trim() });
  };
  const capacity = chairs(draft.tableIds);
  const label = (tid: string) => tables.find((x) => x.id === tid)?.label ?? '';
  return (
    <div className="edcard">
      <div className="edbar">
        <SavedState
          saving={auto.saving || create.isPending}
          creating={!combination}
          error={
            empty
              ? t('settings.zones.nameCombo')
              : tooFew
                ? t('settings.zones.twoTables')
                : wrong
                  ? t('settings.zones.minOverMaxShort')
                  : null
          }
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
            <h2>{draft.name.trim() || t('settings.zones.unnamedCombo')}</h2>
            <p className="meta">
              {t('settings.zones.comboMeta', {
                zone: zone?.name ?? '',
                count: draft.tableIds.length,
                min: draft.minParty,
                max: draft.seats,
              })}
            </p>
          </div>
          <span className={`pill ${draft.onlineBookable ? 'pos' : 'neu'}`}>
            {t(draft.onlineBookable ? 'settings.zones.onlineShort' : 'settings.zones.internalShort')}
          </span>
        </div>
      </div>
      <div className="pbody">
        <Problems messages={[...problem, ...auto.problem]} />
        <div className="edsec">
          <h3>
            {t('settings.zones.comboSec1')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.zones.comboSec1Sub', { zone: zone?.name ?? '' })}</p>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('settings.zones.name')}
              <span className="req">*</span>
            </label>
            <input
              ref={nameRef}
              id={`${id}-name`}
              type="text"
              className={empty ? 'bad' : undefined}
              maxLength={100}
              autoComplete="off"
              value={draft.name}
              disabled={readOnly}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>
          <div className="field" style={{ marginBottom: 8 }}>
            <span className="label">
              {t('settings.zones.colTables')}
              <span className="req">*</span>
            </span>
            <div className="tpick">
              {draft.tableIds.length ? (
                draft.tableIds.map((tid) => (
                  <span className="tchip" key={tid}>
                    {label(tid)}
                    {readOnly ? null : (
                      <button
                        type="button"
                        aria-label={t('settings.zones.takeOut', { table: label(tid) })}
                        onClick={() => change({ tableIds: draft.tableIds.filter((x) => x !== tid) })}
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))
              ) : (
                <span className="t-sm ink3">{t('settings.zones.noTablesChosen')}</span>
              )}
            </div>
          </div>
          {readOnly ? null : (
            <div className="rowflex wrap" style={{ gap: 6 }}>
              {ofZone
                .filter((x) => !draft.tableIds.includes(x.id))
                .map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className="chip"
                    aria-label={t('settings.zones.addToCombo', { table: x.label })}
                    onClick={() => change({ tableIds: [...draft.tableIds, x.id] })}
                  >
                    + {x.label} <span className="ink3 mono">{x.seats}</span>
                  </button>
                ))}
            </div>
          )}
          <span className="hint">{t('settings.zones.together', { seats: capacity })}</span>
        </div>
        <div className="edsec">
          <h3>
            {t('settings.zones.comboSec2')} <span className="pill sig">{t('settings.zones.required')}</span>
          </h3>
          <p className="sub">{t('settings.zones.comboSec2Sub')}</p>
          <div className="fgrid2">
            <div className="field">
              <span className="label">
                {t('settings.zones.minimum')}
                <span className="req">*</span>
              </span>
              <Stepper
                label={t('settings.zones.minimum')}
                value={draft.minParty}
                unit={t('settings.zones.guests', { count: draft.minParty })}
                min={1}
                max={500}
                disabled={readOnly}
                onChange={(v) => change({ minParty: v })}
              />
              <span className="hint">{t('settings.zones.comboMinHint')}</span>
            </div>
            <div className="field" style={{ margin: 0 }}>
              <span className="label">
                {t('settings.zones.maximum')}
                <span className="req">*</span>
              </span>
              <Stepper
                label={t('settings.zones.maximum')}
                value={draft.seats}
                unit={t('settings.zones.guests', { count: draft.seats })}
                min={1}
                max={500}
                disabled={readOnly}
                onChange={(v) => change({ seats: v })}
              />
              {draft.seats > capacity ? (
                <span className="err">{t('settings.zones.moreThanChairs', { seats: capacity })}</span>
              ) : (
                <span className="hint">{t('settings.zones.ofChairs', { seats: capacity })}</span>
              )}
            </div>
          </div>
        </div>
        <div className="edsec">
          <h3>{t('settings.zones.comboSec3')}</h3>
          <p className="sub">{t('settings.zones.comboSec3Sub')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('settings.zones.priority')}</b>
              <span>{t('settings.zones.comboPriorityHint')}</span>
            </span>
            <PrioritySelect
              label={t('settings.zones.priority')}
              value={draft.priority}
              disabled={readOnly}
              onChange={(v) => change({ priority: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.online')}</b>
              <span>{t('settings.zones.comboOnlineHint', { seats: draft.seats })}</span>
            </span>
            <Switch
              label={t('settings.zones.comboOnlineNamed', { name: draft.name })}
              checked={draft.onlineBookable}
              disabled={readOnly}
              onChange={(v) => change({ onlineBookable: v })}
            />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('settings.zones.zone')}</b>
              <span>{t('settings.zones.comboZoneHint')}</span>
            </span>
            <select
              className="selin"
              aria-label={t('settings.zones.comboZone')}
              value={draft.zoneId}
              disabled={readOnly}
              // Another zone starts with no tables: they stay within one zone.
              onChange={(e) => change({ zoneId: e.target.value, tableIds: [] }, false)}
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="pfoot">
        {combination && !readOnly ? (
          <button
            type="button"
            className="btn-danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate(combination.id)}
          >
            <Icon name="trash" /> {t('settings.delete')}
          </button>
        ) : (
          <span />
        )}
        <span className="mtd">{t('settings.zones.upTo', { seats: draft.seats })}</span>
      </div>
    </div>
  );
}
