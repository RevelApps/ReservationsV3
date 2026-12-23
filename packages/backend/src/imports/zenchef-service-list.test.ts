import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportFileError } from './errors.ts';
import { pdfPages, readDocument } from './formats.ts';
import { type PdfItem, readServiceList, SERVICE_LIST_HEADER, ServiceListError } from './zenchef-service-list.ts';

// FEAT-039 (DR-199): the reader of a printed Zenchef service list. The fixture is
// synthetic (fixtures/make-fixtures.mjs); a real list never goes into the repository.

const bytes = readFileSync(new URL('./fixtures/zenchef-service-list.pdf', import.meta.url));
const pages = () => pdfPages(bytes);
const changed = (all: PdfItem[][], from: string, to: string) =>
  all.map((page) => page.map((item) => (item.str === from ? { ...item, str: to } : item)));

describe('a printed Zenchef service list', () => {
  it('becomes one row per reservation, across pages, with the totals checked', async () => {
    const list = readServiceList(await pages())!;
    expect(list.header).toEqual([...SERVICE_LIST_HEADER]);
    expect(list.summary).toEqual({
      platform: 'Zenchef',
      date: '2026-10-15',
      reservations: 5,
      guests: 15,
      printedGuests: 16,
      severalTables: 1,
      checkRemarks: 1,
      blockers: [{ time: '18:00', tables: 5 }],
    });
    expect(list.rows.map((row) => row.slice(1))).toEqual([
      ['2026-10-15', '18:00', '2', 'Fenna Bakker', '+31612340001', 'K 1', 'confirmed', ''],
      ['2026-10-15', '19:00', '4', 'Joris Smit', '+31612340002', 'K2', 'confirmed', 'Gast: Graag een rustige tafel'],
      // A word broken over two lines is one word again; the remark at the top of
      // page 2 is hers, and may be about health: it is not copied.
      [
        '2026-10-15',
        '20:30',
        '3',
        'Mila Westerveld',
        '+31612340003',
        'K2',
        'confirmed',
        'Let op: opmerking in Zenchef nalopen',
      ],
      ['2026-10-15', '20:30', '4', 'Noor Visser', '+31612340004', '', 'confirmed', 'Tafels in Zenchef: S1, S2'],
      ['2026-10-15', '21:00', '2', 'Bram Kok', '+31612340005', 'Z9', 'confirmed', ''],
    ]);
    // The stay ends when the next booking at the same table starts.
    expect(list.details.map((row) => row.maxDurationMin)).toEqual([null, 90, null, null, null]);
  });

  it('gives the same reservation the same id in a list printed again', async () => {
    const [once, again] = [readServiceList(await pages())!, readServiceList(await pages())!];
    const ids = once.rows.map((row) => row[0]!);
    expect(again.rows.map((row) => row[0])).toEqual(ids);
    expect(new Set(ids).size).toBe(5);
    expect(ids.every((id) => /^zc-[0-9a-f]{16}$/.test(id))).toBe(true);
  });

  it('is refused as a whole when the total or one arrival time does not add up', async () => {
    const all = await pages();
    const total = changed(all, 'Dag - Totaal aantal gasten : 16', 'Dag - Totaal aantal gasten : 17');
    expect(() => readServiceList(total)).toThrow(ServiceListError);
    // The total still fits, but a party stands at another time than printed.
    expect(() => readServiceList(changed(all, '21:00', '21:15'))).toThrow(ServiceListError);
    // A page is missing.
    expect(() => readServiceList(all.slice(0, 1))).toThrow(ServiceListError);
  });

  it('never guesses a status', async () => {
    const list = readServiceList(changed(await pages(), 'Bevestigd', 'Wachtlijst'))!;
    expect(new Set(list.rows.map((row) => row[7]))).toEqual(new Set(['Wachtlijst']));
  });

  it('leaves another PDF to the other readers', async () => {
    const other = readFileSync(new URL('./fixtures/reservations.pdf', import.meta.url));
    expect(readServiceList(await pdfPages(other))).toBeNull();
    expect(readServiceList([])).toBeNull();
    expect((await readDocument(other, 'pdf')).serviceList).toBeUndefined();
  });

  it('is read by the import as its own document, and an error holds nothing of the list', async () => {
    const document = await readDocument(bytes, 'pdf');
    expect(document.serviceList?.summary.reservations).toBe(5);
    expect(document.rows).toHaveLength(5);
    const error = new ServiceListError('totals');
    expect(error).toBeInstanceOf(ImportFileError);
    expect(error.failure).toBe('unreadable');
  });
});
