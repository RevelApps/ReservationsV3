import { FLOOR_PLAN_LIMITS } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { readTillFile } from './till-file';

// FEAT-041 (DR-208): a synthetic object as the till answers it, with every field it sends.
const object = {
  IdOperationType: 0,
  Shape: 1,
  Id: 9700,
  IdFloor: 91,
  TableName: '61',
  Capacity: 4,
  PositionLeft: 410,
  PositionTop: 162,
  Width: 100,
  Height: 100,
  TemporaryName: null,
  Reserved: false,
  Lock: false,
  InteriorShapeType: 0,
  IdTableSize: 7,
  IdRotationSide: 0,
};
const floor = (LayoutObjects: object[]) => ({
  IdOperationType: 0,
  Id: 91,
  FloorName: 'RESTAURANT',
  DisplayOrder: 1,
  BackgroundType: 2,
  BackgroundData: '#252525',
  LayoutObjects,
});

describe('a file of the till', () => {
  it('keeps only what the drawing needs', () => {
    const read = readTillFile(`\uFEFF${JSON.stringify([floor([object])])}`);
    expect(read).toEqual({
      layout: [
        {
          IdOperationType: 0,
          FloorName: 'RESTAURANT',
          DisplayOrder: 1,
          BackgroundType: 2,
          BackgroundData: '#252525',
          LayoutObjects: [
            {
              IdOperationType: 0,
              Shape: 1,
              InteriorShapeType: 0,
              IdRotationSide: 0,
              TableName: '61',
              PositionLeft: 410,
              PositionTop: 162,
              Width: 100,
              Height: 100,
            },
          ],
        },
      ],
    });
  });

  it('says what is wrong with another file', () => {
    expect(readTillFile('tafel;stoelen')).toEqual({ problem: 'not_json' });
    for (const other of ['{}', '[]', '[null]', '[{"FloorName":"Zaal"}]', '[{"LayoutObjects":[{}],"FloorName":"Z"}]']) {
      expect(readTillFile(other), other).toEqual({ problem: 'not_a_layout' });
    }
  });

  it('a full drawing fits in one request; more than the limit does not', () => {
    const full = Array.from({ length: FLOOR_PLAN_LIMITS.objects }, (_, i) => ({ ...object, TableName: `Line91.${i}` }));
    const half = FLOOR_PLAN_LIMITS.objects / 2;
    expect(readTillFile(JSON.stringify([floor(full.slice(0, half)), floor(full.slice(half))]))).toHaveProperty(
      'layout',
    );
    expect(readTillFile(JSON.stringify([floor(full), floor([object])]))).toEqual({ problem: 'too_large' });
  });
});
