import type { TillLayoutFloor, TillLayoutObject } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { drawingFingerprint, drawingOf } from './till-drawing';

// FEAT-041 (DR-208): a synthetic layout in the till's own format.
const table = (TableName: string, more: Partial<TillLayoutObject> = {}): TillLayoutObject => ({
  IdOperationType: 0,
  Shape: 1,
  InteriorShapeType: 0,
  IdRotationSide: 0,
  TableName,
  PositionLeft: 100,
  PositionTop: 200,
  Width: 100,
  Height: 90,
  ...more,
});
const floor = (LayoutObjects: TillLayoutObject[], more: Partial<TillLayoutFloor> = {}): TillLayoutFloor => ({
  IdOperationType: 0,
  FloorName: 'Zaal',
  DisplayOrder: 1,
  BackgroundType: 2,
  BackgroundData: '#252525',
  LayoutObjects,
  ...more,
});
const book = (...labels: string[]) => labels.map((label) => ({ id: `id-${label}`, label }));

describe('linking by name', () => {
  it('links a name that occurs once on both sides, whatever its capitals and outer spaces', () => {
    const drawing = drawingOf([floor([table(' b1 '), table('12')])], book('B1', '12'));
    expect(drawing.linked.map((l) => l.tableId)).toEqual(['id-B1', 'id-12']);
    expect(drawing.tillOnly).toEqual([]);
    expect(drawing.bookOnly).toEqual([]);
  });

  it('leaves out and names what does not link, and never makes a table', () => {
    const layout = [
      floor([table('1'), table('2'), table('2'), table('3'), table('Tafel 4'), table('  ')]),
      floor([table('5')], { FloorName: 'Terras', DisplayOrder: 2 }),
    ];
    const drawing = drawingOf(layout, [...book('1', '2', '4'), { id: 'a', label: '3' }, { id: 'b', label: '3' }]);
    expect(drawing.linked).toEqual([{ tableId: 'id-1', label: '1', plan: 'Zaal' }]);
    expect(drawing.tillOnly).toEqual([
      { label: '2', plan: 'Zaal', reason: 'twice_in_till' },
      { label: '2', plan: 'Zaal', reason: 'twice_in_till' },
      { label: '3', plan: 'Zaal', reason: 'twice_in_book' },
      { label: 'Tafel 4', plan: 'Zaal', reason: 'not_in_book' },
      { label: '', plan: 'Zaal', reason: 'no_name' },
      { label: '5', plan: 'Terras', reason: 'not_in_book' },
    ]);
    expect(drawing.bookOnly.map((t) => t.tableId)).toEqual(['id-2', 'id-4', 'a', 'b']);
  });

  it('a name on two floors of the till is twice in the till', () => {
    const layout = [floor([table('7')]), floor([table('7')], { FloorName: 'Terras' })];
    expect(drawingOf(layout, book('7')).tillOnly.map((t) => t.reason)).toEqual(['twice_in_till', 'twice_in_till']);
  });

  it('skips what the till deleted, so it does not count as a second table either', () => {
    const layout = [
      floor([table('1'), table('1', { IdOperationType: 3 })]),
      floor([table('1')], { FloorName: 'Weg', IdOperationType: 3 }),
    ];
    const drawing = drawingOf(layout, book('1'));
    expect(drawing.plans).toHaveLength(1);
    expect(drawing.linked).toHaveLength(1);
  });
});

describe('reading the objects', () => {
  it('tells a table from a wall: both have no backdrop', () => {
    const [plan] = drawingOf([floor([table('1'), table('Line91.01', { Shape: 22 })])], book('1')).plans;
    expect(plan!.tables).toHaveLength(1);
    expect(plan!.objects).toEqual([
      { left: 100, top: 200, width: 100, height: 90, shape: 22, backdrop: 0, turn: 0, label: null },
    ]);
  });

  it('keeps the shape and the direction of a table', () => {
    const shapes = [1, 2, 3, 4, 5, 6].map((Shape) => table(String(Shape), { Shape }));
    const [plan] = drawingOf([floor(shapes)], book('1', '2', '3', '4', '5', '6')).plans;
    expect(plan!.tables.map((t) => [t.shape, t.turned])).toEqual([
      ['square', false],
      ['round', false],
      ['rectangle', false],
      ['rectangle', true],
      ['rectangle', false],
      ['rectangle', true],
    ]);
  });

  it('gives a table without a size the normal size on the same centre, as the till draws it', () => {
    const bare = table('1', { PositionLeft: 300, PositionTop: 400, Width: 0, Height: 0 });
    expect(drawingOf([floor([bare])], book('1')).plans[0]!.tables[0]).toMatchObject({
      left: 250,
      top: 350,
      width: 100,
      height: 100,
    });
  });

  it('shows the text of a label, but no internal names and no unnamed shape', () => {
    const things = [
      table('Rookruimte', { Shape: 42, InteriorShapeType: 8 }),
      table('Default', { Shape: 11, InteriorShapeType: 9 }),
      table('bar', { Shape: 18, InteriorShapeType: 9, IdRotationSide: 32 }),
    ];
    const [plan] = drawingOf([floor(things)], []).plans;
    expect(plan!.objects.map((o) => [o.shape, o.label, o.turn])).toEqual([
      [42, 'Rookruimte', 0],
      [11, null, 0],
      [18, null, 2],
    ]);
  });

  it('leaves out the counter-sale carrier and things without a size', () => {
    const things = [table('CS', { Shape: 23 }), table('x', { Shape: 25, Width: 0 })];
    expect(drawingOf([floor(things)], []).plans[0]!.objects).toEqual([]);
  });

  it('rounds and keeps every position inside what the database takes', () => {
    const [plan] = drawingOf([floor([table('1', { PositionLeft: -12.6, PositionTop: 90_000 })])], book('1')).plans;
    expect(plan!.tables[0]).toMatchObject({ left: -13, top: 5000 });
  });
});

describe('the plans', () => {
  it('follow the till’s order; the unset colour is the standard floor and a picture is left out', () => {
    const drawing = drawingOf(
      [
        floor([], { FloorName: 'Terras', DisplayOrder: 2, BackgroundData: '#A1B2C3' }),
        floor([], { FloorName: ' Zaal ', DisplayOrder: 1 }),
        floor([], { FloorName: ' ', DisplayOrder: 3, BackgroundType: 1, BackgroundData: '\\Shared\\wood.jpg' }),
      ],
      [],
    );
    expect(drawing.plans.map((p) => [p.name, p.backgroundColour, p.pictureLeftOut])).toEqual([
      ['Zaal', null, false],
      ['Terras', '#a1b2c3', false],
      ['3', null, true],
    ]);
  });
});

describe('the fingerprint', () => {
  const layout = [floor([table('1')])];
  const seen = drawingFingerprint(drawingOf(layout, book('1')), ['p1']);

  it('is the same for the same outcome', () => {
    expect(drawingFingerprint(drawingOf(layout, book('1')), ['p1'])).toBe(seen);
  });

  it('changes with the tables of Book, with the file and with the drawing that is there', () => {
    expect(drawingFingerprint(drawingOf(layout, book('1', '2')), ['p1'])).not.toBe(seen);
    expect(drawingFingerprint(drawingOf([floor([table('1', { PositionLeft: 101 })])], book('1')), ['p1'])).not.toBe(
      seen,
    );
    expect(drawingFingerprint(drawingOf(layout, book('1')), ['p2'])).not.toBe(seen);
  });
});
