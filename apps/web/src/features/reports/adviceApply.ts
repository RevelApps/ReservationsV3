import type {
  AdviceChange,
  Combination,
  Table,
  UpdateCombinationRequest,
  UpdateTableRequest,
} from '@guestit/contracts';
import { api, type Scope } from '../../lib/api/endpoints';

/**
 * Carrying the watcher's advice out (FEAT-037 part 2): each change goes through
 * the ordinary floor route of its table or combination, with that route's own
 * permission (settings.modify) and version check. A value that is no longer
 * what the advice saw stops everything before anything is written, so staff
 * never apply advice about a floor that changed.
 */
export type ApplyOutcome = 'applied' | 'stale';

export function tableUpdate(table: Table, change: AdviceChange): UpdateTableRequest {
  return {
    zoneId: table.zoneId,
    label: table.label,
    seats: change.field === 'seats' ? (change.to as number) : table.seats,
    minParty: change.field === 'minParty' ? (change.to as number) : table.minParty,
    shape: table.shape,
    priority: table.priority,
    onlineBookable: change.field === 'onlineBookable' ? (change.to as boolean) : table.onlineBookable,
    excluded: table.excluded,
    attributes: table.attributes,
    sortOrder: table.sortOrder,
    archived: table.archived,
    version: table.version,
  } as UpdateTableRequest;
}

export function combinationUpdate(combination: Combination, change: AdviceChange): UpdateCombinationRequest {
  const seats = change.field === 'seats' ? (change.to as number) : combination.seats;
  const minParty = change.field === 'minParty' ? (change.to as number) : combination.minParty;
  return {
    zoneId: combination.zoneId,
    name: combination.name,
    tableIds: combination.tableIds,
    seats,
    // A lower maximum never leaves the minimum above it.
    minParty: Math.min(minParty, seats),
    priority: combination.priority,
    onlineBookable: change.field === 'onlineBookable' ? (change.to as boolean) : combination.onlineBookable,
    archived: combination.archived,
    version: combination.version,
  } as UpdateCombinationRequest;
}

/** The current value of the changed field, or undefined when the table or combination is gone. */
export function currentValue(
  change: AdviceChange,
  tables: Map<string, Table>,
  combinations: Map<string, Combination>,
): number | boolean | undefined {
  const target = change.target === 'table' ? tables.get(change.id) : combinations.get(change.id);
  if (!target || target.archived) return undefined;
  return target[change.field];
}

export async function applyAdvice(scope: Scope, changes: AdviceChange[]): Promise<ApplyOutcome> {
  const [tableList, combinationList] = await Promise.all([api.tables(scope), api.combinations(scope)]);
  const tables = new Map(tableList.items.map((t) => [t.id, t]));
  const combinations = new Map(combinationList.items.map((c) => [c.id, c]));
  if (changes.some((change) => currentValue(change, tables, combinations) !== change.from)) return 'stale';
  for (const change of changes) {
    if (change.target === 'table') {
      await api.updateTable(scope, change.id, tableUpdate(tables.get(change.id)!, change));
    } else {
      await api.updateCombination(scope, change.id, combinationUpdate(combinations.get(change.id)!, change));
    }
  }
  return 'applied';
}
