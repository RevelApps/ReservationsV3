import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportFileError, NeedsExtractionError } from './errors.ts';
import { detectUpload, expandZip, parseSql, partsOf, pdfTable, readDocument } from './formats.ts';

// FEAT-027 part 4 (DR-178 c, e): the new readers with synthetic fixtures
// (fixtures/make-fixtures.mjs). Nothing is executed: SQL is data, HTML
// scripts and spreadsheet formulas are text, ZIP paths cannot climb out.

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const thrown = async (work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    return error;
  }
  return null;
};

describe('detecting the format by the bytes', () => {
  it.each([
    ['reservations.tsv', 'tsv'],
    ['reservations-table.txt', 'txt'],
    ['notes-prose.txt', 'txt'],
    ['reservations.html', 'html'],
    ['dump-mysql.sql', 'sql'],
    ['dump-postgres.sql', 'sql'],
    ['reservations.xls', 'xls'],
    ['reservations.ods', 'ods'],
    ['reservations.docx', 'docx'],
    ['reservations.xlsx', 'xlsx'],
    ['batch.zip', 'zip'],
    ['reservations.pdf', 'pdf'],
    ['scan.png', 'image'],
    ['reservations-semicolon.csv', 'csv'],
    ['guests.json', 'json'],
    ['reservations.xml', 'xml'],
  ])('%s is %s', (name, kind) => {
    expect(detectUpload(fixture(name), name)).toBe(kind);
  });

  it('a renamed file is judged by its content; an old Word file is refused by name; unknown binary is unknown', () => {
    expect(detectUpload(fixture('reservations.pdf'), 'list.csv')).toBe('pdf');
    expect(detectUpload(fixture('old-format.xls'), 'brief.doc')).toBe('doc');
    expect(detectUpload(Buffer.from([0, 1, 2, 3, 0, 0, 7]), 'x.bin')).toBe('unknown');
  });
});

describe('tables in every format', () => {
  it('TSV and a delimited text file read like CSV', async () => {
    for (const [name, type] of [
      ['reservations.tsv', 'tsv'],
      ['reservations-table.txt', 'txt'],
    ] as const) {
      const document = await readDocument(fixture(name), type);
      expect(document.header).toEqual([
        'Klantnummer',
        'Naam',
        'E-mail',
        'Telefoon',
        'Datum',
        'Tijd',
        'Personen',
        'Status',
      ]);
      expect(document.rows).toHaveLength(3);
      expect(document.rows[0]![1]).toBe('Fenna Bakker');
    }
  });

  it('prose text and an image need extraction by the AI layer (no local guessing)', async () => {
    expect(await thrown(() => readDocument(fixture('notes-prose.txt'), 'txt'))).toBeInstanceOf(NeedsExtractionError);
    const image = await thrown(() => readDocument(fixture('scan.png'), 'image'));
    expect(image).toMatchObject({ reason: 'image' });
  });

  it('old Excel and OpenDocument: every sheet with data is a part; dates without the server’s time zone', async () => {
    for (const type of ['xls', 'ods'] as const) {
      const bytes = fixture(`reservations.${type}`);
      expect(await partsOf(bytes, type)).toEqual(['Reserveringen', 'Gasten']);
      const sheet = await readDocument(bytes, type, 'Reserveringen');
      expect(sheet.sheet).toBe('Reserveringen');
      expect(sheet.rows).toHaveLength(3);
      expect(sheet.rows[1]).toContain('Joris Smit');
      expect((await readDocument(bytes, type, 'Gasten')).header).toEqual(['Klantnummer', 'Naam']);
    }
  });

  it('HTML: each table is a part named by its caption; the script is never read as data', async () => {
    const bytes = fixture('reservations.html');
    expect(await partsOf(bytes, 'html')).toEqual(['Gasten', 'Reserveringen']);
    const guests = await readDocument(bytes, 'html', 'Gasten');
    expect(guests.header).toEqual(['Klantnummer', 'Naam', 'E-mail']);
    expect(JSON.stringify(guests)).not.toContain('alert');
    expect((await readDocument(bytes, 'html', 'Reserveringen')).rows[0]).toEqual([
      'K-1001',
      '2026-10-14',
      '19:00',
      '2',
    ]);
  });

  it('Word: the table, not the paragraph around it', async () => {
    const document = await readDocument(fixture('reservations.docx'), 'docx');
    expect(document.header[1]).toBe('Naam');
    expect(document.rows).toHaveLength(3);
  });

  it('PDF: a text table in columns is read locally; a letter needs extraction', async () => {
    const document = await readDocument(fixture('reservations.pdf'), 'pdf');
    expect(document.header).toEqual(['Klantnummer', 'Naam', 'E-mail', 'Datum', 'Personen']);
    expect(document.rows).toEqual([
      ['K-1001', 'Fenna Bakker', 'fenna@example.test', '2026-10-14', '2'],
      ['K-1002', 'Joris Smit', 'joris@example.test', '2026-10-14', '4'],
      ['K-1003', 'Mila de Wit', 'mila@example.test', '2026-10-15', '3'],
    ]);
    expect(await thrown(() => readDocument(fixture('letter.pdf'), 'pdf'))).toBeInstanceOf(NeedsExtractionError);
    expect(pdfTable([])).toBeNull();
  });

  it('a broken PDF or spreadsheet is unreadable, not a crash', async () => {
    const broken = Buffer.from('%PDF-1.4\nnot really a pdf');
    expect(await thrown(() => readDocument(broken, 'pdf'))).toMatchObject({ failure: 'unreadable' });
    expect(await thrown(() => readDocument(fixture('old-format.xls'), 'xls'))).toBeInstanceOf(ImportFileError);
  });
});

describe('SQL is data, never executed', () => {
  it('MySQL: INSERT values with quotes, escapes and NULL; column names from CREATE TABLE; the rest is counted', async () => {
    const data = parseSql(fixture('dump-mysql.sql').toString('utf8'));
    expect([...data.tables.keys()]).toEqual(['guests', 'bookings']);
    expect(data.tables.get('guests')).toEqual({
      columns: ['id', 'name', 'email'],
      rows: [
        ['1', 'Fenna Bakker', 'fenna@example.test'],
        ['2', "Joris O'Smit; jr.", 'joris@example.test'],
        ['3', "Mila 'de' Wit", ''],
      ],
    });
    // The INSERT with NOW() is not a literal: the statement is unsupported, not evaluated.
    expect(data.tables.get('bookings')!.rows).toHaveLength(2);
    expect(data.unsupported).toBe(1);
    // SET, DROP TABLE, DELIMITER, the procedure, DROP DATABASE: skipped, never run.
    expect(data.skipped).toBeGreaterThanOrEqual(4);
  });

  it('PostgreSQL COPY … FROM stdin data; \\N is empty', async () => {
    const document = await readDocument(fixture('dump-postgres.sql'), 'sql');
    expect(document.header).toEqual(['id', 'name', 'email']);
    expect(document.rows).toEqual([
      ['1', 'Fenna Bakker', 'fenna@example.test'],
      ['2', 'Joris Smit', ''],
    ]);
    expect(document.notes).toContainEqual({ code: 'sql_statement_skipped', count: 2 });
  });

  it('each table is a part; a file without data is sql_unsupported', async () => {
    expect(await partsOf(fixture('dump-mysql.sql'), 'sql')).toEqual(['guests', 'bookings']);
    const none = Buffer.from('CREATE TABLE t (a int);\nDROP TABLE t;\n');
    expect(await thrown(() => readDocument(none, 'sql'))).toMatchObject({ failure: 'sql_unsupported' });
  });

  it('an INSERT of an injection payload is only text', () => {
    const data = parseSql("INSERT INTO g (name) VALUES ('Robert''); DROP TABLE guests;--');");
    expect(data.tables.get('g')!.rows).toEqual([["Robert'); DROP TABLE guests;--"]]);
  });
});

describe('ZIP archives', () => {
  it('the files to import: no folders, hidden files, resource forks or climbing paths; nested archives noted', () => {
    const { files, notes } = expandZip(fixture('batch.zip'));
    expect(files.map((f) => f.name)).toEqual(['export/reservations.csv', 'export/guests.json']);
    expect(notes).toEqual([
      { code: 'zip_entry_skipped', count: 1 },
      { code: 'zip_nested_skipped', count: 1 },
    ]);
  });
});
