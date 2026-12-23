// FEAT-027 (DR-178 f): synthetic fixtures for every import format — made-up
// people with example.test addresses, never real exports. Regenerate with
//   node packages/backend/src/imports/fixtures/make-fixtures.mjs
// The output is committed; the generator documents how each file was made.
import { writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';

const dir = new URL('./', import.meta.url);
const out = (name, data) => writeFileSync(new URL(name, dir), data);

const header = ['Klantnummer', 'Naam', 'E-mail', 'Telefoon', 'Datum', 'Tijd', 'Personen', 'Status'];
const rows = [
  ['K-1001', 'Fenna Bakker', 'fenna@example.test', '06 11112222', '2026-10-14', '19:00', '2', 'Bevestigd'],
  ['K-1002', 'Joris Smit', 'joris@example.test', '06 33334444', '2026-10-14', '19:30', '4', 'Bevestigd'],
  ['K-1003', 'Mila de Wit', 'mila@example.test', '', '2026-10-15', '18:00', '3', 'Geannuleerd'],
];

// ---- text formats
out('reservations.tsv', [header, ...rows].map((r) => r.join('\t')).join('\n') + '\n');
out('reservations-table.txt', [header, ...rows].map((r) => r.join('|')).join('\n') + '\n');
out(
  'notes-prose.txt',
  'Reserveringen telefonisch genoteerd.\nFenna Bakker belde voor 14 oktober om zeven uur, met z’n tweeën.\n' +
    'Joris Smit komt op 14 oktober half acht met vier personen.\n',
);

// ---- HTML: two tables, a script that must never run
out(
  'reservations.html',
  `<!doctype html><html><head><script>alert('never runs')</script></head><body>
<table><caption>Gasten</caption><tr><th>Klantnummer</th><th>Naam</th><th>E-mail</th></tr>
${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('\n')}</table>
<table><caption>Reserveringen</caption><thead><tr><th>Klantnummer</th><th>Datum</th><th>Tijd</th><th>Personen</th></tr></thead>
<tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td>${r[4]}</td><td>${r[5]}</td><td>${r[6]}</td></tr>`).join('\n')}</tbody></table>
</body></html>\n`,
);

// ---- SQL dumps: data only; everything else is skipped and counted
out(
  'dump-mysql.sql',
  `-- MySQL dump (synthetic)
SET NAMES utf8mb4;
DROP TABLE IF EXISTS \`guests\`;
CREATE TABLE \`guests\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) DEFAULT NULL,
  \`email\` varchar(200) DEFAULT NULL,
  PRIMARY KEY (\`id\`)
);
INSERT INTO \`guests\` VALUES (1,'Fenna Bakker','fenna@example.test'),(2,'Joris O''Smit; jr.','joris@example.test'),(3,'Mila \\'de\\' Wit',NULL);
CREATE TABLE \`bookings\` (\`id\` int, \`guest_id\` int, \`starts_at\` datetime, \`covers\` int);
INSERT INTO \`bookings\` (\`id\`,\`guest_id\`,\`starts_at\`,\`covers\`) VALUES (10,1,'2026-10-14 19:00:00',2),(11,2,'2026-10-14 19:30:00',4);
INSERT INTO \`bookings\` VALUES (12,3,NOW(),2);
DELIMITER ;;
CREATE PROCEDURE wipe() BEGIN DELETE FROM guests; END ;;
DELIMITER ;
DROP DATABASE production; -- never executed: SQL is only read as data
`,
);
out(
  'dump-postgres.sql',
  `-- PostgreSQL database dump (synthetic)
SET statement_timeout = 0;
CREATE TABLE public.guests (id integer NOT NULL, name text, email text);
COPY public.guests (id, name, email) FROM stdin;
1\tFenna Bakker\tfenna@example.test
2\tJoris Smit\t\\N
\\.
ALTER TABLE ONLY public.guests ADD CONSTRAINT guests_pkey PRIMARY KEY (id);
`,
);

// ---- spreadsheets through SheetJS: old Excel and OpenDocument, two sheets each
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Reserveringen');
XLSX.utils.book_append_sheet(
  book,
  XLSX.utils.aoa_to_sheet([
    ['Klantnummer', 'Naam'],
    ['K-1001', 'Fenna Bakker'],
  ]),
  'Gasten',
);
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), 'Leeg');
out('reservations.xls', XLSX.write(book, { type: 'buffer', bookType: 'biff8' }));
out('reservations.ods', XLSX.write(book, { type: 'buffer', bookType: 'ods' }));

// ---- ZIP writer (stored or deflated entries) for DOCX and ZIP fixtures
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const body = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const cell = (text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const tr = (cells) => `<w:tr>${cells.map(cell).join('')}</w:tr>`;
out(
  'reservations.docx',
  zip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    },
    {
      name: 'word/document.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>Reserveringen oktober</w:t></w:r></w:p>' +
        `<w:tbl>${tr(header)}${rows.map(tr).join('')}</w:tbl>` +
        '</w:body></w:document>',
    },
  ]),
);

const csv = [header, ...rows].map((r) => r.join(';')).join('\n') + '\n';
out(
  'batch.zip',
  zip([
    { name: 'export/reservations.csv', data: csv },
    { name: 'export/guests.json', data: JSON.stringify(rows.map((r) => ({ id: r[0], name: r[1], email: r[2] }))) },
    { name: '__MACOSX/export/._reservations.csv', data: 'resource fork' },
    { name: 'export/.DS_Store', data: 'finder' },
    { name: '../escape.csv', data: csv },
    { name: 'inner.zip', data: zip([{ name: 'deep.csv', data: csv }]) },
  ]),
);

// ---- PDF: a text table placed in columns (read locally) and a page of prose (needs extraction)
function pdf(...pages) {
  const contents = pages.map((lines) =>
    lines
      .map(
        ([x, y, text, size = 10]) =>
          `BT /F1 ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/g, (c) => `\\${c}`)}) Tj ET`,
      )
      .join('\n'),
  );
  const font = 3 + pages.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    ...contents.flatMap((content, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    ]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
const columns = [50, 120, 230, 380, 470];
const pdfRows = [
  ['Klantnummer', 'Naam', 'E-mail', 'Datum', 'Personen'],
  ...rows.map((r) => [r[0], r[1], r[2], r[4], r[6]]),
];
out(
  'reservations.pdf',
  pdf([
    [50, 800, 'Reserveringslijst'],
    ...pdfRows.flatMap((r, i) => r.map((text, k) => [columns[k], 760 - i * 20, text])),
  ]),
);
out(
  'letter.pdf',
  pdf([
    [50, 800, 'Beste collega,'],
    [50, 780, 'Fenna Bakker komt op 14 oktober om zeven uur met twee personen.'],
    [50, 760, 'Joris Smit reserveerde voor vier personen op dezelfde avond.'],
  ]),
);

// ---- FEAT-040: a printed service list as Zenchef lays it out, two pages, with invented guests
const WIDE = { U: 722, D: 722, C: 722, G: 778, O: 778, P: 667, S: 667, K: 667, B: 667, V: 667, T: 611, m: 833 };
const NARROW = {
  i: 222,
  j: 222,
  l: 222,
  t: 278,
  f: 278,
  ' ': 278,
  ',': 278,
  ':': 278,
  '-': 333,
  r: 333,
  s: 500,
  k: 500,
};
const widthOf = (text, size) => ([...text].reduce((sum, c) => sum + (WIDE[c] ?? NARROW[c] ?? 556), 0) * size) / 1000;
const CENTRES = { time: 54, party: 101, guest: 179.5, table: 258, status: 320.5, created: 415, origin: 517.5 };
const centred = (column, y, text, size = 10) => [
  Number((CENTRES[column] - widthOf(text, size) / 2).toFixed(2)),
  y,
  text,
  size,
];
/** A cell of several lines is centred on the row's time. */
const listCell = (column, y, ...lines) =>
  lines.map((text, i) => centred(column, y + ((lines.length - 1) / 2 - i) * 12, text));
const listRow = (y, time, party, guest, tables, created) => [
  ...listCell('time', y, time),
  ...listCell('party', y, String(party)),
  ...listCell('guest', y, ...guest),
  ...listCell('table', y, ...tables),
  ...listCell('status', y, 'Bevestigd'),
  ...listCell('created', y, ...created),
  ...listCell('origin', y, 'Website'),
];
out(
  'zenchef-service-list.pdf',
  pdf(
    [
      [30, 800, 'De Proefzaak', 16],
      [250, 800, 'donderdag', 16],
      [430, 800, '15/10/2026', 16],
      [30, 770, 'Dag - Totaal aantal gasten : 16', 12],
      ...[
        ['18:00', 3],
        ['19:00', 4],
        ['20:30', 7],
        ['21:00', 2],
        ['21:15', 0],
      ].flatMap(([time, guests], i) => [
        [40 + i * 60, 740, time],
        [42 + i * 60, 725, String(guests)],
      ]),
      centred('time', 686, 'Uur'),
      centred('party', 692, 'Persone-'),
      centred('party', 680, 'n'),
      centred('guest', 686, 'Gast'),
      centred('table', 686, 'Tafel'),
      centred('status', 686, 'Status'),
      centred('created', 686, 'Datum \xb7 Creatie'),
      centred('origin', 686, 'Oorsprong'),
      ...listRow(640, '18:00', 2, ['Fenna Bakker', 'Telefoon: +31612340001'], ['K 1'], ['2026-10-01 10:00']),
      ...listRow(590, '18:00', 1, ['Dicht'], ['S1, S2,', 'K2, X1,', 'X2'], ['2026-10-01', '10:05']),
      ...listRow(540, '19:00', 4, ['Joris Smit', 'Telefoon: +31612340002'], ['K2'], ['2026-10-02 11:00']),
      [90, 515, 'Opmerkingen van gast', 8],
      [90, 505, 'Graag een rustige tafel', 8],
      ...listRow(470, '20:30', 3, ['Mila Wester-', 'veld', 'Telefoon: +31612340003'], ['K2'], ['2026-10-03 12:00']),
    ],
    [
      [90, 800, 'Opmerkingen van gast', 8],
      [90, 790, 'Allergie voor noten', 8],
      ...listRow(750, '20:30', 4, ['Noor Visser', 'Telefoon: +31612340004'], ['S1, S2'], ['2026-10-04 13:00']),
      ...listRow(700, '21:00', 2, ['Bram Kok', 'Telefoon: +31612340005'], ['Z9'], ['2026-10-05 14:00']),
    ],
  ),
);

// ---- a 1x1 PNG standing in for a photographed booking list
out(
  'scan.png',
  Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
    'hex',
  ),
);
console.warn('fixtures written');
