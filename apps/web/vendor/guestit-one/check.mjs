#!/usr/bin/env node
// guestit. one brand check. Run in an app's root: node vendor/guestit-one/check.mjs [--config .guestit-one-check.json]
// Finds: (1) hand-written or altered copies of brand colours, (2) old visible product names (POS4, Guestit POS …),
// (3) a Guestit logo that is not one of the package's originals, or a wordmark drawn as text, (4) a stale generated package.
// Exceptions (venue themes, technical names, history) belong in the config with a reason. Exit 1 when anything is found.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const configPath = args.includes('--config') ? args[args.indexOf('--config') + 1] : '.guestit-one-check.json'
const appRoot = args.includes('--root') ? args[args.indexOf('--root') + 1] : process.cwd()
const config = JSON.parse(readFileSync(join(appRoot, configPath), 'utf8'))
const pkgDir = config.package ? join(appRoot, config.package) : here
const tokens = JSON.parse(readFileSync(join(pkgDir, 'tokens.json'), 'utf8'))

const ignore = (config.ignore ?? []).map((p) => new RegExp(p))
const exceptions = (config.exceptions ?? []).map((e) => ({ re: new RegExp(e.path), reason: e.reason }))
const pkgRel = relative(appRoot, pkgDir)
const skipped = (rel) => rel.startsWith(pkgRel) || rel.includes('node_modules') || ignore.some((re) => re.test(rel))
const excepted = (rel) => exceptions.some((e) => e.re.test(rel))

function* walk(rel) {
  const abs = join(appRoot, rel)
  if (!existsSync(abs) || skipped(rel)) return
  if (statSync(abs).isFile()) return yield rel
  for (const name of readdirSync(abs)) yield* walk(join(rel, name))
}
const files = (list, exts) => list.flatMap((p) => [...walk(p)]).filter((f) => exts.test(f) && !excepted(f))

const findings = []
const add = (kind, file, line, text) => findings.push({ kind, file, line, text: text.trim().slice(0, 140) })

// (1) brand colours written by hand, or nearly (a copy someone changed)
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const full = (h) => (h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h.slice(0, 7))
// white is a brand value, but #fff is everywhere for its own sake: it is left out unless the config asks for it
const skipColours = new Set(config.ignoreColours ?? ['white'])
// the group colours count too: an app takes them from the package (--guestit-group-*), never a copy
const brandHex = [...Object.entries(tokens.brand.color), ...Object.entries(tokens.brand.groupColor ?? {}).filter(([k]) => !k.startsWith('$')).map(([k, v]) => ['group ' + k, v])].filter(([name]) => !skipColours.has(name)).map(([name, v]) => ({ name, rgb: hex(v) }))
const near = (rgb) => brandHex.find((b) => Math.hypot(...b.rgb.map((c, i) => c - rgb[i])) < (config.colourDistance ?? 8))
for (const file of files(config.scan ?? ['src'], /\.(css|scss|ts|tsx|js|jsx|mjs|html|vue|svelte)$/)) {
  readFileSync(join(appRoot, file), 'utf8').split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g)) {
      const b = near(hex(full(m[0])))
      if (b) add('kleur', file, i + 1, `${m[0]} is (bijna) ${b.name}: gebruik var(--guestit-…) of var(--g1-…)`)
    }
  })
}

// (2) old visible names, only in files that hold words a person sees
// "POS4" only in capitals and as a word: pos4-langwrap, 'pos4.language' and /pos4 are technical names and stay
const OLD = { test: (s) => /Guestit POS\b|guestit\. ?pos\b/i.test(s) || /\bPOS ?v?4\b(?![-_.\/])/.test(s) }
for (const file of files(config.visibleText ?? ['index.html'], /\.(ts|tsx|js|jsx|json|html)$/)) {
  readFileSync(join(appRoot, file), 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$|^\s*\*.*$|<!--.*?-->/g, '')
    const strings = code.match(/(['"`>])(?:(?!\1).)*\1|>[^<]+</g) ?? []
    if (strings.some((s) => OLD.test(s))) add('naam', file, i + 1, line)
  })
}

// (3) logos: an SVG called guestit-* must be byte-equal to an original; a wordmark set as text is refused
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
const originals = new Set(readdirSync(join(pkgDir, 'svg')).map((f) => sha(join(pkgDir, 'svg', f))))
for (const file of files(config.scan ?? ['src'], /guestit[^/]*\.svg$/i)) {
  if (!originals.has(sha(join(appRoot, file)))) add('logo', file, 0, 'eigen of gewijzigd Guestit-logo: gebruik een origineel uit het pakket')
}
for (const file of files(config.scan ?? ['src'], /\.(tsx|jsx|html|vue|svelte)$/)) {
  readFileSync(join(appRoot, file), 'utf8').split('\n').forEach((line, i) => {
    if (/guestit\s*<(i|b|span)[^>]*>\s*\.\s*<\//i.test(line)) add('logo', file, i + 1, 'woordmerk als tekst nagetekend: gebruik GuestitMark')
  })
}

// (4) a generated package that no longer matches its own source
const manifest = JSON.parse(readFileSync(join(pkgDir, 'manifest.json'), 'utf8'))
const source = createHash('sha256').update(readFileSync(join(pkgDir, 'tokens.json'))).digest('hex').slice(0, 16)
if (manifest.sourceHash !== source) add('pakket', pkgRel, 0, `tokens.json gewijzigd zonder build (manifest ${manifest.sourceHash}, bron ${source})`)
for (const gen of ['guestit-one.css', 'tokens.ts']) {
  const text = readFileSync(join(pkgDir, gen), 'utf8')
  if (!text.includes(`(${manifest.sourceHash})`)) add('pakket', join(pkgRel, gen), 0, 'verouderd of met de hand gewijzigd gegenereerd bestand')
}

if (findings.length === 0) {
  console.log(`guestit-one check: in orde (pakket ${manifest.version})`)
} else {
  for (const f of findings) console.log(`${f.kind.padEnd(6)} ${f.file}${f.line ? ':' + f.line : ''}  ${f.text}`)
  console.log(`guestit-one check: ${findings.length} bevinding(en)`)
  process.exitCode = 1
}
