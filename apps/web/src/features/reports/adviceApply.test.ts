import type { AdviceChange, Combination, Table } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { combinationUpdate, currentValue, tableUpdate } from './adviceApply';

const ID = '00000000-0000-4000-8000-000000000001';
const table = {
  id: ID,
  locationId: ID,
  zoneId: ID,
  label: '402',
  seats: 4,
  minParty: 3,
  shape: 'square',
  priority: 'normal',
  onlineBookable: true,
  excluded: false,
  attributes: [],
  sortOrder: 4,
  archived: false,
  version: 7,
} as unknown as Table;
const combination = {
  id: ID,
  locationId: ID,
  zoneId: ID,
  name: '401+402',
  tableIds: [ID, ID],
  seats: 12,
  minParty: 8,
  priority: 'normal',
  onlineBookable: true,
  archived: false,
  version: 3,
} as unknown as Combination;
const change = (
  field: AdviceChange['field'],
  from: number | boolean,
  to: number | boolean,
  target: AdviceChange['target'] = 'table',
): AdviceChange => ({
  target,
  id: ID,
  label: 'x',
  field,
  from,
  to,
});

describe('one-click advice (FEAT-037 part 2)', () => {
  it('changes only the advised field of a table and keeps its version', () => {
    const body = tableUpdate(table, change('minParty', 3, 2));
    expect(body).toMatchObject({ minParty: 2, seats: 4, label: '402', onlineBookable: true, version: 7 });
    expect(tableUpdate(table, change('onlineBookable', true, false)).onlineBookable).toBe(false);
  });

  it('lowers a combination minimum together with its maximum', () => {
    const body = combinationUpdate(combination, change('seats', 12, 6, 'combination'));
    expect(body).toMatchObject({ seats: 6, minParty: 6, name: '401+402', version: 3 });
  });

  it('sees when the floor changed since the advice', () => {
    const tables = new Map([[ID, table]]);
    const none = new Map<string, Combination>();
    expect(currentValue(change('minParty', 3, 2), tables, none)).toBe(3);
    expect(currentValue(change('minParty', 3, 2, 'combination'), tables, none)).toBeUndefined();
    expect(currentValue(change('minParty', 3, 2), new Map([[ID, { ...table, archived: true }]]), none)).toBeUndefined();
  });
});
