// Syntaxcontrole: haalt alle inline scripts uit de HTML en laat Node ze parsen.
// Gebruik: node check.js [pad/naar/guestit-reservations-round13.html]
const fs = require('fs'), path = require('path'), vm = require('vm');
const pad = process.argv[2] || path.join(__dirname, '..', 'guestit-reservations-round13.html');
const html = fs.readFileSync(pad, 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
let fout = 0;
scripts.forEach((code, i) => {
  try { new vm.Script(code, {filename: `script-${i}`}); console.log(`OK   script ${i} (${code.length} tekens)`); }
  catch (e) { fout++; console.log(`FOUT script ${i}: ${e.message}`); }
});
console.log(`check: ${scripts.length - fout}/${scripts.length}`);
process.exit(fout ? 1 : 0);
