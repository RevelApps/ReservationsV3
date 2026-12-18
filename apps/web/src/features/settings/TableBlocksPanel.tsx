import type { Table, TableBlock } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { errorKey } from '../../lib/api/messages';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { wallClock } from '../reservations/model';
import { useScope } from '../reservations/queries';
import { useSettingsKey } from './queries';

const REASONS = ['maintenance', 'private_hire', 'damaged', 'other'] as const;
type Reason = (typeof REASONS)[number];

interface Draft {
  id: string | null;
  version: number;
  tableIds: string[];
  fromDate: string;
  fromTime: string;
  untilDate: string;
  untilTime: string;
  reason: Reason;
  note: string;
}

/**
 * Table blocks (DR-191 (T)): a period in which one or more tables are out of
 * use — maintenance, a private hire, damage or another reason. A new block
 * may cover several tables (one block per table on the server); an existing
 * block is edited or lifted on its own. Online a blocked table is never
 * free; staff can still seat a guest there with an override and a reason.
 * Every change is audited by the server (floor.block_created / _updated /
 * _deleted). Needs settings.modify, as the API.
 */
export function TableBlocksPanel({ tables, readOnly }: { tables: Table[]; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const { location } = useCurrent();
  const toast = useToast();
  const client = useQueryClient();
  const [today] = useState(() => wallClock(Date.now(), location.timezone).date);
  const key = [...useSettingsKey('table-blocks'), today];
  const blocks = useQuery({ queryKey: key, queryFn: () => api.tableBlocks(scope, { from: today }) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [lifting, setLifting] = useState<string | null>(null);
  const labelOf = (id: string) => tables.find((table) => table.id === id)?.label ?? '—';
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const fail = (error: unknown) => toast.show(t(errorKey(error)));

  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const fields = {
        from: { date: d.fromDate, time: d.fromTime },
        until: { date: d.untilDate, time: d.untilTime },
        reason: d.reason,
        note: d.note.trim() ? d.note.trim() : null,
      };
      if (d.id) {
        await api.updateTableBlock(scope, d.id, { ...fields, tableId: d.tableIds[0]!, version: d.version });
        return;
      }
      // One block per table: each is its own audited row.
      for (const tableId of d.tableIds) await api.createTableBlock(scope, { ...fields, tableId });
    },
    onSuccess: () => {
      setDraft(null);
      toast.show(t('settings.blocks.saved'));
      void refresh();
    },
    onError: (error) => {
      void refresh();
      fail(error);
    },
  });
  const lift = useMutation({
    mutationFn: (id: string) => api.deleteTableBlock(scope, id),
    onSuccess: () => {
      setLifting(null);
      toast.show(t('settings.blocks.lifted'));
      void refresh();
    },
    onError: fail,
  });

  const fresh = (): Draft => ({
    id: null,
    version: 1,
    tableIds: [],
    fromDate: today,
    fromTime: '00:00',
    untilDate: today,
    untilTime: '23:59',
    reason: 'maintenance',
    note: '',
  });
  const edit = (block: TableBlock): Draft => ({
    id: block.id,
    version: block.version,
    tableIds: [block.tableId],
    fromDate: block.localFrom.date,
    fromTime: block.localFrom.time,
    untilDate: block.localUntil.date,
    untilTime: block.localUntil.time,
    reason: block.reason,
    note: block.note ?? '',
  });
  const valid =
    draft !== null &&
    draft.tableIds.length > 0 &&
    `${draft.untilDate}T${draft.untilTime}` > `${draft.fromDate}T${draft.fromTime}`;

  if (blocks.isPending) return <LoadingState />;
  if (blocks.isError) return <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} />;
  const items = [...blocks.data.items].sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return (
    <section className="card" data-testid="table-blocks">
      <div className="screenhead">
        <div>
          <h2>{t('settings.blocks.title')}</h2>
          <p className="sub">{t('settings.blocks.sub')}</p>
        </div>
        {readOnly || draft ? null : (
          <button type="button" className="btn-primary" onClick={() => setDraft(fresh())}>
            {t('settings.blocks.add')}
          </button>
        )}
      </div>
      {draft ? (
        <form
          aria-label={t(draft.id ? 'settings.blocks.editTitle' : 'settings.blocks.addTitle')}
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) save.mutate(draft);
          }}
        >
          <fieldset>
            <legend>{t('settings.blocks.tables')}</legend>
            {[...tables]
              .filter((table) => !table.archived)
              .sort((a, b) => a.label.localeCompare(b.label, 'nl', { numeric: true }))
              .map((table) => (
                <label key={table.id} className="chk">
                  <input
                    type={draft.id ? 'radio' : 'checkbox'}
                    name="block-table"
                    checked={draft.tableIds.includes(table.id)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        tableIds: draft.id
                          ? [table.id]
                          : event.target.checked
                            ? [...draft.tableIds, table.id]
                            : draft.tableIds.filter((id) => id !== table.id),
                      })
                    }
                  />{' '}
                  {table.label}
                </label>
              ))}
          </fieldset>
          <label>
            {t('settings.blocks.fromDate')}
            <input
              type="date"
              value={draft.fromDate}
              onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })}
            />
          </label>
          <label>
            {t('settings.blocks.fromTime')}
            <input
              type="time"
              value={draft.fromTime}
              onChange={(e) => setDraft({ ...draft, fromTime: e.target.value })}
            />
          </label>
          <label>
            {t('settings.blocks.untilDate')}
            <input
              type="date"
              value={draft.untilDate}
              onChange={(e) => setDraft({ ...draft, untilDate: e.target.value })}
            />
          </label>
          <label>
            {t('settings.blocks.untilTime')}
            <input
              type="time"
              value={draft.untilTime}
              onChange={(e) => setDraft({ ...draft, untilTime: e.target.value })}
            />
          </label>
          <label>
            {t('settings.blocks.reason')}
            <select value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value as Reason })}>
              {REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {t(`settings.blocks.reasons.${reason}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('settings.blocks.note')}
            <input
              type="text"
              maxLength={500}
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </label>
          {draft.tableIds.length > 0 && !valid ? <p role="alert">{t('settings.blocks.order')}</p> : null}
          <div className="row">
            <button type="submit" className="btn-primary" disabled={!valid || save.isPending}>
              {t('settings.blocks.save')}
            </button>
            <button type="button" className="btn" onClick={() => setDraft(null)}>
              {t('settings.blocks.cancel')}
            </button>
          </div>
        </form>
      ) : null}
      {items.length === 0 ? (
        <p className="ink3">{t('settings.blocks.none')}</p>
      ) : (
        <table className="tbl" aria-label={t('settings.blocks.title')}>
          <thead>
            <tr>
              <th>{t('settings.blocks.table')}</th>
              <th>{t('settings.blocks.period')}</th>
              <th>{t('settings.blocks.reason')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((block) => (
              <tr key={block.id}>
                <td>
                  <b>{labelOf(block.tableId)}</b>
                </td>
                <td className="mono">
                  {block.localFrom.date} {block.localFrom.time} – {block.localUntil.date} {block.localUntil.time}
                </td>
                <td>
                  {t(`settings.blocks.reasons.${block.reason}`)}
                  {block.note ? <span className="ink3"> · {block.note}</span> : null}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {readOnly ? null : lifting === block.id ? (
                    <>
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={lift.isPending}
                        onClick={() => lift.mutate(block.id)}
                      >
                        {t('settings.blocks.liftConfirm', { table: labelOf(block.tableId) })}
                      </button>{' '}
                      <button type="button" className="btn" onClick={() => setLifting(null)}>
                        {t('settings.blocks.cancel')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={() => setDraft(edit(block))}>
                        {t('settings.blocks.edit', { table: labelOf(block.tableId) })}
                      </button>{' '}
                      <button type="button" className="btn" onClick={() => setLifting(block.id)}>
                        {t('settings.blocks.lift', { table: labelOf(block.tableId) })}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
