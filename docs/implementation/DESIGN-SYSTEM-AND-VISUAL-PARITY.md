# Design system and visual parity

**21 November 2026 update (DR-113):** the owner supplied the current Guestit
CMS and requested its navigation and login appearance. For those areas,
[CMS navigation and sign-in refresh](CMS-NAVIGATION-2026-11-21.md) supersedes
the older dark sidebar and access-page presentation described below.
The reference history and other screen requirements remain applicable;
the new implementation still awaits independent and visual review.

**Status:** validated against the approved HTML files on 2026-11-13 in block
B16 (register DR-27): 124 checks, 10 corrections applied; all 71 app tokens
and 24 login tokens exact. Applies to block B16 and every block with screens.
**Date:** 2026-11-12. **Scope:** what the production React frontend must
reproduce from the two approved UI files, how to name and ship the tokens and
components, and how to prove visual parity with Playwright.

This page is descriptive: every value below was read from the files listed in
§ 1. Anything that was concluded rather than read is marked *(inferred)*.
Dutch interface strings are quoted in backticks exactly as they appear in the
prototype; the production copy comes from the nl/en locale files (block B16).

Related decisions and registers: visual authority **DR-27**, sign-in screens
**DR-28**, web boundary **DR-30** (all in
[DECISION-REGISTER.md](../decisions/DECISION-REGISTER.md)); sign-in model
decision **B1** and ADR 0013; public route decision **B17**; POS scope
decision **B16**. Repository layout:
[PHASE-0-PLAN.md](PHASE-0-PLAN.md) § 3.

---

## 1. Sources and method

| Source | Role | Notes |
|---|---|---|
| `prototype/approved-ui/reserveringen.html` (978,527 bytes) | Authoritative visual reference for the staff workspace, the POS stand-in, Google, experiences and the public booking page | sha256 `2a660021…6933`, byte-identical to `reserveringen.html` at the root of `prototype/reference-demo/guestit-reserveringen-netlify-v4.zip` (listed as `site/reserveringen.html` in `prototype/reference-demo/README.md`) and to the hash in `prototype/reference-demo/README.md`. Built from the round-13 prototype by `patch_proto.py` → `patch_bx.py` → `patch_pos.py` → `patch_google.py` → `build_netlify.py`. |
| `prototype/approved-ui/Guestit Reserveringen — toegang.html` (146 KB) | Authoritative visual reference for the access page (entry, sign-up, sign-in) | sha256 `9e699372…62c1`. A browser-saved variant of the deployed `index.html` (whose hash `f4ddc348…` differs): demo accounts `alex@sojubar.nl`, `sam@`, `rosa@`, `eva@` for three Sojubar locations, `DB_KEY = 'gr_demo_v2'`, and a small built-in back-office stand-in instead of a redirect. The saved file wraps the page in a second `<html>` skeleton. |
| `prototype/reference-demo/src/*.css`, `src/*.js` | Readable sources of FEAT-003 to FEAT-009, used to attribute screens | `features.*` FEAT-003..006, `experiences.*` FEAT-007, `pos.*` FEAT-008, `google.*` FEAT-009, `poort.js` the gate and the public route. |
| `prototype/reference-demo/door/`, `vendor/guestit-login/` | Readable sources of the access page | `guestit-login.css` is identical to style block 1 of the app file and style block 2 of the access page (apart from a two-line header); the access page's style block 1 is the 209-byte wrapper stylesheet of the browser-saved skeleton. `door/onboarding.css` equals the access page's third style block plus the `.ob-rol` rule. |
| `prototype/reference-demo/proto/docs/screenshots/` | 24 existing reference screenshots from the demo test runs | Useful for manual comparison; not produced under the parity harness of § 8. |

**Method.** The `<style>` and `<script>` blocks of both approved files were
split into separate files with a Python script (scratch copies only; the
prototype files were not modified). Tokens were taken verbatim from every
`:root`, `html[data-…]` and `@media (prefers-color-scheme)` block; usage
statistics (font sizes, radii, shadows, z-index, media queries, keyframes) were
counted with regular expressions over the CSS. Screens were enumerated from the
render dispatcher (`SCR.<key>` functions, `NAV`, `SETNAV`, `slideHTML`,
`overrideHTML`) and from the access page's view switch (`OB.view`,
`AU.step`). Icons were enumerated from the SVG path tables (`const P` in the
app, `const IC` in the login module, `var IC` in the access layer).

**What the approved app file contains** (in order): style block 1 = Guestit
Login tokens and sign-in styles (26 KB); style block 2 = one gate rule
(`body:not(.gr-toegang) #app,… {visibility:hidden}`); style block 3 = the
prototype stylesheet (97 KB, 1,211 lines); script 1 = the whole application
(788 KB); script 2 = the deferred web-font loader; script 3 = the Guestit Login
module; script 4 = `poort.js`. The `<body>` holds only `#app` and `#toast`;
everything else is rendered as HTML strings by JavaScript.

---

## 2. Design tokens

### 2.1 Two token layers and how they cascade

The approved app file loads the **login layer** first and the **app layer**
second, so for the staff workspace the app values win wherever both define a
name. The access page loads only the login layer (plus the onboarding
additions). This produces deliberate-looking but different values for the same
names on the two pages:

| Name | App layer (wins in `reserveringen.html`) | Login layer (access page) |
|---|---|---|
| `--surface-0` / `--surface-1` | `var(--color-bg)` = `#FAFAF8` / `#FFFFFF` | `#FAFAF8` / `#FFFFFF` |
| `--hairline` | `#E6E6E1` | `#E6E6E1` |
| `--divider` | `#EDEDE8` | `#EFEFEA` |
| `--selected` | `#F1F1EA` | `#F1F1EA` |
| `--signal-soft` | `#F1F1EA` (solid) | `rgba(125,123,87,.12)` |
| `--caution` | `#A8761F` | `#D9A441` |
| `--positive-soft` / `--critical-soft` | `rgba(62,142,90,.10)` / `rgba(200,75,75,.10)` | `rgba(62,142,90,.12)` / `rgba(200,75,75,.12)` |
| `--font-ui` | `Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif` | `'Inter','Segoe UI',-apple-system,BlinkMacSystemFont,'Helvetica Neue',system-ui,sans-serif` |

Names defined only by the login layer and therefore also live in the app:
`--signal-ink`, `--signal-light`, `--signal-tint`, the `--au-*` set and the
whole `html[data-theme="dark"]` block. The app never sets `data-theme`, so the
staff workspace has **no dark theme** in practice.

### 2.2 App layer — `:root` (verbatim, 71 custom properties)

| Group | Token | Value |
|---|---|---|
| Brand (BTB signature) | `--color-brand-primary` | `#7D7B57` |
| | `--color-brand-primary-hover` | `#646246` |
| | `--color-brand-primary-light` | `#A5A381` |
| | `--color-brand-tint` | `#F1F1EA` |
| Working layer | `--color-bg` | `#FAFAF8` |
| | `--color-surface` | `#FFFFFF` |
| | `--color-text-primary` | `#1F1F1C` |
| | `--color-text-secondary` | `#6F6F69` |
| | `--color-text-disabled` | `#A8A8A1` |
| | `--color-border` | `#E6E6E1` |
| Communication | `--color-success` | `#3E8E5A` |
| | `--color-warning` | `#D9A441` |
| | `--color-error` | `#C84B4B` |
| | `--color-info` | `#4D8A8C` |
| Font | `--font-family-ui` | `Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif` |
| Aliases | `--surface-0` · `--surface-1` | `var(--color-bg)` · `var(--color-surface)` |
| | `--hairline` · `--divider` · `--input-bg` | `var(--color-border)` · `#EDEDE8` · `#FCFCFA` |
| | `--hover` · `--selected` | `#F5F5F0` · `var(--color-brand-tint)` |
| | `--ink` · `--ink-2` · `--ink-3` | text primary · secondary · disabled |
| | `--signal` · `--signal-press` · `--signal-soft` | brand primary · brand hover · brand tint |
| | `--viol` · `--viol-soft` | brand primary · brand tint (a former violet onboarding accent, now olive) |
| | `--positive` · `--caution` · `--critical` | `var(--color-success)` · `#A8761F` · `var(--color-error)` |
| | `--positive-soft` · `--caution-soft` · `--critical-soft` · `--info-soft` | `rgba(62,142,90,.10)` · `rgba(217,164,65,.16)` · `rgba(200,75,75,.10)` · `rgba(77,138,140,.12)` |
| Elevation | `--shadow-card` | `0 1px 2px rgba(31,31,28,.04),0 1px 3px rgba(31,31,28,.05)` |
| | `--ed-sh` | `0 10px 32px rgba(31,31,28,.10),0 2px 6px rgba(31,31,28,.05)` |
| Radii | `--r-card` · `--r-btn` · `--r-input` · `--r-pill` | `12px` · `8px` · `8px` · `999px` |
| Motion | `--m-fast` · `--m-base` · `--ease` | `120ms` · `180ms` · `cubic-bezier(.2,0,0,1)` |
| | `--font-ui` | `var(--font-family-ui)` |
| Layout | `--h-topbar` · `--gnav-w` | `60px` · `238px` |
| Type scale | `--fs-base` · `--fs-ui` · `--fs-cap` · `--fs-input` | `16px` · `14px` · `12px` · `16px` |
| Controls | `--btn-h` · `--ctl-h2` | `38px` · `44px` |
| Spacing | `--pad-card` · `--pad-main-y` · `--pad-main-x` · `--row-y2` | `16px` · `16px` · `24px` · `9px` |
| Matrix | `--mxw` · `--mxt` | `64px` (slot column width) · `132px` (table column width) |
| Dark side navigation | `--nav-bg` · `--nav-2` · `--nav-line` | `#23231F` · `#2C2C27` · `rgba(255,255,255,.09)` |
| | `--nav-ink` · `--nav-ink-2` · `--nav-hover` | `#F0F0EC` · `#9C9C93` · `rgba(255,255,255,.07)` |
| Guest brand (widget) | `--g-acc` · `--g-line` · `--g-mut` · `--g-rad` | `#7D7B57` · `#E6E6E1` · `#6F6F69` · `12px` |

**Viewport-height density modes.** `applyViewport()` sets
`html[data-vh]` from `window.innerHeight`: `tiny` below 720 px, `short` below
880 px, otherwise `tall`. The overrides are:

| Token | `tall` (default) | `short` | `tiny` |
|---|---|---|---|
| `--h-topbar` | 60px | 54px | 50px |
| `--pad-main-y` | 16px | 12px | 10px |
| `--pad-card` | 16px | 14px | 12px |
| `--btn-h` | 38px | 36px | 34px |
| `--ctl-h2` | 44px | 40px | 38px |
| `--gnav-w` | 238px | 230px | 238px |
| `--row-y2` | 9px | 8px | 7px |
| `--fs-base` | 16px | 15px | 14px |
| `--fs-input` | 16px | 15px | 15px |

The parity viewports of § 8 therefore land in different modes: 1440×900 is
`tall`, 1024×768 and 390×844 are `short`.

**Runtime-scoped variables.** `--tc` (reservation type colour, set inline per
row/block), `--pos-gap: 12px` (POS layout), and `--g-acc` / `--g-rad`
re-set inline on the widget from the widget settings (`accent:'#7D7B57'`,
`radius:12`).

**Undefined variables referenced with a fallback** (render the fallback):
`var(--danger,#B3261E)` in the POS status chips, `var(--ink-1,inherit)` in
`.plus1`, `var(--g-rad,12px)`. `var(--g-ink)` in `.g-check` has no fallback
and is undefined.

### 2.3 Login layer — `:root` light and `[data-theme="dark"]` (verbatim)

| Token | Light | Dark (`html[data-theme="dark"]`, and `prefers-color-scheme: dark` on the access page) |
|---|---|---|
| `--surface-0` | `#FAFAF8` | `#1E1E1B` |
| `--surface-1` | `#FFFFFF` | `#272724` |
| `--hairline` | `#E6E6E1` | `#3A3A35` |
| `--divider` | `#EFEFEA` | `#33332F` |
| `--selected` | `#F1F1EA` | `rgba(165,163,129,.18)` |
| `--ink` · `--ink-2` · `--ink-3` | `#1F1F1C` · `#6F6F69` · `#A8A8A1` | `#F2F2EE` · `#C6C6BF` · `#84847C` |
| `--signal` | `#7D7B57` | `#A5A381` |
| `--signal-press` | `#646246` | `#C0BEA2` |
| `--signal-ink` | `#646246` | `#BFBDA0` |
| `--signal-light` | `#A5A381` | `#C0BEA2` |
| `--signal-tint` | `#F1F1EA` | `rgba(165,163,129,.16)` |
| `--signal-soft` | `rgba(125,123,87,.12)` | `rgba(165,163,129,.16)` |
| `--positive` · `--caution` · `--critical` | `#3E8E5A` · `#D9A441` · `#C84B4B` | `#6FBE88` · `#E4BA6A` · `#E88585` |
| `--positive-soft` · `--caution-soft` · `--critical-soft` | `rgba(62,142,90,.12)` · `rgba(217,164,65,.16)` · `rgba(200,75,75,.12)` | `rgba(111,190,136,.16)` · `rgba(228,186,106,.16)` · `rgba(232,133,133,.16)` |
| `--r-pill` · `--m-fast` · `--ease` | `999px` · `120ms` · `cubic-bezier(.2,0,0,1)` | — |

Sign-in specific (`:root`): `--au-ov-a:#6B6A4C`, `--au-ov-b:#4B4A35` (the
dark olive brand panel, kept dark in both themes for ≥ 4.5:1 white text),
`--au-ink-on:#FFFFFF`, `--au-ink-on-2:rgba(255,255,255,.82)`,
`--au-food:#E9D9B4`, `--au-food-2:#C9A86A`, `--au-leaf:#A5A381`,
`--au-ease:cubic-bezier(.65,0,.2,1)`, `--au-slide:720ms`,
`--au-btn-bg:var(--signal-press)`, `--au-btn-ink:#FFFFFF`; dark:
`--au-btn-ink:#1F1F1C`. Reduced motion sets `--au-slide:380ms`.

The access page follows the system theme unless the demo toggle (`◐`) wrote
`gr_theme` to `localStorage`; the toggle and the persisted choice are demo
utilities (§ 7).

### 2.4 Hard-coded colours that act as tokens

The app stylesheet repeats these literals; production should name them
(proposed names in brackets, *(inferred)* roles):

| Literal | Count | Role | Proposed token |
|---|---|---|---|
| `#5E5C40` | 8 | ink on brand tint (pills, chips, service band) | `--signal-tint-ink` |
| `#4B4A34` | 4 | darker ink on tint (zone band, arrived block) | `--signal-tint-ink-2` |
| `#8A6013` | 10 | ink on caution soft | `--caution-ink` |
| `#93393B` | 4 | ink on critical soft | `--critical-ink` |
| `#2F6B45` | 4 | ink on positive soft (POS) | `--positive-ink` |
| `#EDEDE4` / `#D5D5C4` / `#4A4A3F` | 2/2/1 | confirmed block bg / border / ink | `--blk-confirmed-*` |
| `#E4E7DF` / `#BFC7B3` / `#46503C` | 2/2/1 | walk-in block bg / border / ink | `--blk-walkin-*` |
| `#E8E8DC` | 4 | second stripe of the draft (concept) block | `--blk-draft-stripe` |
| `#F2F2EE` / `#E2E2DB` / `#7A7A72` | 1 each | closed slot in the availability calendar | `--av-closed-*` |
| `#DEDECB` | 2 | border of occupied tile / custom stay row | `--signal-tint-line` |
| `#CFCEAE` | 1 | "new" badge ink in the dark nav | `--nav-badge-ink` |
| `#1A1714` | 2 | widget ink | `--g-ink` (also fixes the undefined one) |
| `#B3261E` | 2 | POS cancelled/no-show (via `--danger` fallback) | merge into `--critical` *(open question 9.6)* |
| `#F0F0EC` / `#BDBDB3` / `#CFEBD8` / `#F6DDA6` | — | POS header on `--nav-bg` | `--pos-*` |

Data palettes (seed data, not CSS): reservation type colours
`TYPECOLS = #A8761F #4D8A8C #7D7B57 #8A5A7A #5B7290 #3E8E5A #B5653A #C84B4B #4A5A4E #6F6F69`;
tag colours `TAGCOLS = #7D7B57 #3E8E5A #C84B4B #4D8A8C #A8761F #4D8A8C #8A7B5A #8A7B5A #4A5A4E #6F6F69`
(two duplicates); integration logo tiles `#4285F4` (Google), `#C13584`
(Instagram/Facebook), `#00644B` (TheFork), `#23231F` (Guestit Kassa),
`#A8761F` (payment providers), `#7D7B57` (Website-widget). Tag pills derive
tints in code: `` color:${c}; border-color:${c}44; background:${c}14 ``
(template literal).

### 2.5 Typography

- **Families.** UI: Inter (stack above). Display serif for the guest widget
  when `widget.serif` is on: `'Fraunces',Georgia,serif` on `.g-nm` and `.g-h`
  (weight 600). Monospace: `ui-monospace,'SF Mono',monospace` (rich-text source
  view), `ui-monospace,monospace` (tokens, URLs, JSON), and
  `ui-monospace,SFMono-Regular,Menlo,monospace` on the access page.
- **Loading.** The app renders first with the fallback stack and then, on
  `requestIdleCallback` (timeout 1,500 ms; else `setTimeout` 300 ms), appends
  `https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Fraunces:opsz,wght@9..144,400;600;700&display=swap`.
  The **access page loads no web font at all**: it renders in the fallback
  stack (`Segoe UI`, `-apple-system`, …) unless Inter is installed locally.
- **Weights in use.** App: 600 (79×), 700 (41×), 500 (16×), 800 (2×), 400
  (2×). Login and access page also use 550, 650 and 750 (variable-font
  weights that Google's static Inter request above does not serve; they
  synthesise to the nearest instance *(inferred)*).
- **Named text styles (app).** `.t-h1` 28px/700/1.2/-.018em ·
  `.t-h2` 21px/600/1.25/-.01em · `.t-h3` 17px/600/1.3 · `.t-sm` 12px/1.35 ·
  `.t-label` 12px/600/`--ink-2`/1.35 · `.screenhead h1` 32px/600/1.15/-.02em ·
  `.screenhead .sub` 14px/`--ink-2`/1.35 · `.edtitle h2` 24px/700/-.02em ·
  `.op-id h2` 24px/600/-.015em · `.edsec>h3` 20px/600/1.25 ·
  `.ph-left h1` 19px/600 · `.kpi .kv` 25px/700/-.02em · body
  `--fs-base`/1.45 antialiased. Numbers use `font-variant-numeric:tabular-nums`
  (`.mono`).
- **Named text styles (sign-in).** `.au-h1` 32px/750/1.12/-.025em (27px under
  760 px) · `.au-lead` 15px/1.55 · `.au-label` 13.5px/650 · input 16px ·
  OTP digits 26px/650 (23px mobile) · `.au-ov-h` 28px/700/1.15/-.02em ·
  `.au-ov-k` 12px/700/.14em uppercase · mailbox code 30px/750/.18em.
- **Font-size inventory.** App: 12px (via `--fs-cap`, 44×), 12.5px (32×), 13px
  (29×), 13.5px (27×), 14px (`--fs-ui` 26× + 20×), 12px literal (22×), 15px,
  16px, 17px, 18px, 19px, 20px, 21px, 22px, 23px, 24px, 25px, 28px, 32px, 11px,
  11.5px, 14.5px, 15.5px. Line heights: 1.45 (10×), 1.5, 1.2, 1.3, 1.35, 1.25,
  1.4, 1, 1.15, 1.6, 1.1, 1.55, plus literal `14px` and `17px`. Letter
  spacing: -.02em, -.018em, -.015em, -.01em, 0, .02em, .03em, .04em, .06em,
  .07em, .09em, .14em (uppercase labels).

### 2.6 Spacing, radii, shadows

- **Spacing.** No numeric scale exists; gaps and paddings are literal. Most
  frequent: gaps 6/7/8/9/10/12/14/16/18/20 px; card padding 18px (`.card`) or
  `--pad-card`; panel body 16px 18px (`.pbody`); section 16px 18px
  (`.edsec`); main area `--pad-main-y` × `--pad-main-x` (14px horizontal under
  820 px). *Proposal:* keep the literal values in components and expose only
  the named tokens above; do not invent a 4-px scale that would shift pixels.
- **Radii.** Tokens `--r-card` 12, `--r-btn`/`--r-input` 8, `--r-pill` 999;
  literals 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 26, 99 (8×) and
  999 px and 50 %. Sign-in:
  card 26px (22px mobile), fields and primary button 14px, OTP 14px, sheet
  16px, mailbox 18px.
- **Shadows.** `--shadow-card`; `--ed-sh` (menus, popovers, override box);
  editor panel `filter:drop-shadow(0 1px 3px rgba(0,0,0,.08)) drop-shadow(0 5px 16px rgba(0,0,0,.06))`;
  toast `0 10px 34px rgba(0,0,0,.28)`; tooltip `0 6px 18px rgba(0,0,0,.24)`;
  tablet nav `6px 0 24px rgba(0,0,0,.18)`; phone preview
  `0 8px 28px rgba(16,24,40,.1)`; public card `0 10px 30px rgba(0,0,0,.06)`;
  focus rings `0 0 0 3px var(--signal-soft)` (app) and
  `0 0 0 4px var(--signal-soft)` (sign-in); selection insets
  `inset 3px 0 0 var(--color-brand-primary)` (table row) and
  `inset 4px 0 0 var(--tc)` (typed row). Sign-in card:
  `0 1px 0 var(--hairline),0 40px 90px -30px rgba(31,31,28,.35),0 12px 30px -18px rgba(31,31,28,.22)`.

### 2.7 Z-index layers

| Value | Element |
|---|---|
| 0 – 7 | matrix internals: cancelled/no-show blocks 0, live blocks 1, selected 2, drop zone/grip 3, now-line 4, service row 5, header 6, corner 7; availability calendar 2–4; also `.mx-zone` 3, `.mx-tab` 2, `.mx-blk.resizing` 3, `.mx-blk.wacht` 0, mobile list `.mob-tijd` 2, arrival grid `.amday` 2 |
| 20 | access page stand-in header `.ap-top` |
| 40 | filter popover `.filterpop` |
| 45 | menu popover `.menupop` |
| 50 | sign-in screen `.au` |
| 60 | slide-over scrim `.scrim`; demo mailbox `.au-mail` |
| 61 | slide-over `.slideover` |
| 70 | collapsed-nav tooltip `.gnav .tip`; access-page utilities `.ob-utils` |
| 79 / 80 | mobile nav backdrop `body.navuit::after` / mobile nav `.gnav` |
| 90 | override dialog `.ovbox` |
| 150 | login dialog overlay `.gl-overlay` |
| 200 | toasts `.toast`, `.gl-toast` |

### 2.8 Breakpoints

Width queries (app): 1800, 1560, 1500, 1460, 1400, 1360, 1240, 1100, 1000, 900,
860, 820, 560, 480 px (all `max-width`). Key ones: **1240** — editor panel
stops being a column and becomes a full-width slide-over, settings pages scroll
as one page; **1100** — side navigation starts collapsed (68 px rail) between
821 and 1100 px; **820** (`MOB_BP` in JavaScript) — mobile: navigation becomes
an off-canvas drawer, the day view becomes a list (`.planbody.mob`), the
desktop matrix is not built; **480** — public booking card goes edge to edge.
Sign-in: **760** (single column, brand band on top, rings hidden) and
`min-width:1400` (room reserved for the demo mailbox). JavaScript-only:
POS switches to handheld below **700** px unless a form factor was chosen.
Height: the `data-vh` modes of § 2.2. The prototype's `klem` suite checks the
reservation header at 14 widths.

### 2.9 Motion

- Tokens: `--m-fast` 120ms, `--m-base` 180ms, `--ease` `cubic-bezier(.2,0,0,1)`;
  sign-in `--au-ease` `cubic-bezier(.65,0,.2,1)`, `--au-slide` 720ms.
- App keyframes: `pagein` (opacity 0→1, translateY 4px→0; on `main` and
  `.ovbox`), `edslide` (translateX 22px; editor panel), `slidein`
  (translateX 28px; slide-over), all at `--m-base`. `.scrim` references
  `fadein`, which is **not defined** (the scrim appears without a fade).
- Sign-in keyframes: `auSpin` (rings 70 s / 90 s, button spinner .8 s),
  `auFloat` (9 s / 11 s), `auIntro` (1,050 ms panel entrance), `auRise`
  (700 ms, delay 250 ms), `auSwap` (520 ms copy swap, transform only),
  `auBreathe` (4.8 s cloche), `auSteam` (3.2 s / 2.6 s), `auSpark` (2.4 s),
  `auLetter` (1.1 s), `auShake` (420 ms wrong code), `auMailIn` (520 ms),
  `auAppIn` (520 ms). Transitions: card 420 ms, panes 420/520 ms with 120–180 ms
  delays, panel slide 720 ms, fields 160 ms, OTP 140 ms, toast 160/200 ms.
- Toasts stay 2,800 ms, or 5,200 ms when they carry `Ongedaan maken` (undo).
- `prefers-reduced-motion: reduce` kills every animation and transition in the
  app (`*{animation:none!important;transition:none!important}`); the sign-in
  keeps a shortened panel slide (380 ms) and pane fade (260 ms) on purpose.

### 2.10 Proposed token files

Follow [PHASE-0-PLAN.md](PHASE-0-PLAN.md) § 3 (`apps/web/src/styles/tokens.css`,
components in `apps/web/src/ui/`). If DR-30 later moves shared UI into a
package, the same files move unchanged to `packages/ui/`.

```text
apps/web/src/styles/
  tokens.css          app layer :root, verbatim names and values (§ 2.2) + data-vh modes
  tokens-auth.css     login layer (§ 2.3): --signal-ink/-light/-tint, --au-*, dark block
  tokens-extra.css    named literals of § 2.4 (new names, values unchanged)
  base.css            reset, body, scrollbars, :focus-visible, reduced motion, keyframes
apps/web/src/ui/tokens.ts   typed references for TS code (charts, inline styles)
```

```ts
// tokens.ts — references, never copies of values, so CSS stays the single source
export const color = {
  brandPrimary: 'var(--color-brand-primary)', brandPrimaryHover: 'var(--color-brand-primary-hover)',
  brandPrimaryLight: 'var(--color-brand-primary-light)', brandTint: 'var(--color-brand-tint)',
  surface0: 'var(--surface-0)', surface1: 'var(--surface-1)', hairline: 'var(--hairline)',
  ink: 'var(--ink)', ink2: 'var(--ink-2)', ink3: 'var(--ink-3)', signal: 'var(--signal)',
  positive: 'var(--positive)', caution: 'var(--caution)', critical: 'var(--critical)', info: 'var(--color-info)',
} as const;
export const radius = { card: 'var(--r-card)', btn: 'var(--r-btn)', input: 'var(--r-input)', pill: 'var(--r-pill)' } as const;
export const motion = { fast: 120, base: 180, ease: 'cubic-bezier(.2,0,0,1)' } as const; // ms, for JS timers
export const breakpoint = { mobile: 820, tabletNav: 1100, panel: 1240, handheld: 700 } as const;
export const typeColours = ['#A8761F','#4D8A8C','#7D7B57','#8A5A7A','#5B7290','#3E8E5A','#B5653A','#C84B4B','#4A5A4E','#6F6F69'] as const;
```

Rules: keep every prototype variable name (`--surface-0`, `--ink-2`,
`--signal`, `--r-card`, …) so CSS can be ported rule by rule; one value per
name per page (resolve § 2.1 conflicts once, see § 9); `--viol*` stays as an
alias of the brand until the onboarding screens are rebuilt, then is removed.

---

## 3. Icon system

- **Delivery.** Inline SVG strings, not a sprite, not an icon font. The app
  holds a path table `const P` (67 keys) and a helper
  `ic(k) → <svg viewBox="0 0 24 24" aria-hidden="true">${P[k]}</svg>`.
  The global rule `svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}`
  gives every icon an outline style; components override size and stroke
  (nav 18px/1.6, buttons 16px/1.9, `.icbtn` 17px/1.8, KPI 18px/1.7, matrix
  clip/gift 13px/2). The style is Lucide/Feather-like *(inferred; the paths are
  hand-written, several match Feather's)*.
- **App keys (`P`).** `dash cal layout clock user users star chat chart sliders
  mail plug gear monitor menu matrixic listic dots chev chevUp chevr chevl help
  bell plus check x search pct phone upload pos tablet qr kds hand ai arrow
  trash archive copy eye seat book spark phoneoff keypad halfclock hourglass
  seatedic bowl cloche icecream receipt money droplet pencil tag paperclip wifi
  wifioff sync split warn lock gift palette`. `stars` are filled
  (`fill:currentColor;stroke:none`).
- **Missing key.** `NAV` and `SETNAV` reference `clip` for `Nog toe te wijzen`,
  `Reserveringskenmerken` and `Menu's`, but `P.clip` does not exist, so those
  three navigation items render an **empty icon** in the approved UI.
- **Login module (`IC`, 12 keys).** `mail arrow back shield clock once org loc
  info min open cal`, plus the inline brand logo, the cloche-and-plate
  illustration (`.au-scene`: plate, food, leaf, steam, cloche, glass, sparks,
  check badge — animated per step) and the envelope illustration
  (`.au-mailicon`).
- **Access layer (`IC`, 10 keys).** `arrow back check key mail min seat shop
  spark user`.
- **Emoji and glyphs in the UI.** `👋` in the dashboard greeting, `🚀` in the
  setup card, `🎂` and `♿` as reservation-tag glyphs (`btag`), `✓` in the
  user menu, `★`, `⚠`, `✕`, `▾`, `▸`, arrows `← → ↑ ↓ ↔` and `−` in copy, `◐`
  for the demo theme toggle.
- **Proposal.** One `Icon` component with a typed name union generated from a
  single `icons.ts` path table (all 67 app keys + login/access keys,
  deduplicated: `mail`, `arrow`, `back`, `clock`, `cal` exist in more than one
  table with different paths — keep each variant under its own name), add the
  missing `clip`, render `aria-hidden` by default. Do not add an icon library;
  it would change the drawings.

---

## 4. Screen inventory

Legend: **How** = how the screen is reached in the prototype (`go('<key>')`
is the navigation call; `S.<field>` is the state flag). FEAT column: the
feature that added or changed the screen; "core" = round-13 prototype
(handover-001), mapped to build blocks in the last column.

### 4.1 Staff workspace (`reserveringen.html`)

| ID | Dutch title | How | Main components | Notable states | Responsive | FEAT / block |
|---|---|---|---|---|---|---|
| A-00 | Shell | always | `gnav` (dark rail, groups, counters, collapse), `topbar` (hamburger, location switch `Tatsu Haarlem 1` + `chev` icon (click shows the toast `Eén vestiging actief.`), `Hulp`, bell with badge, user menu) | nav collapsed/expanded; settings mode shows `Terug naar reserveringen` + grouped settings; trial badge `Proefperiode · nog n dagen` (top-bar pill `.pill.sig.acctbadge`, text built in `poort.js`) | rail 68 px at 821–1100; drawer with backdrop ≤ 820 | core / B16 |
| A-01 | `Reserveringen` (nav `Instapstappen`, key `setup`) | first screen for a new restaurant; settings group `Aan de slag` | hero next step, five step rows, progress card, quick actions, help card | steps done / `Markeer als klaar` / `Nog niet gedaan` | two columns → one at 1240 | core / B28 (getting started) |
| A-02 | `Goedemorgen, <name> 👋` (nav `Vandaag`) | `go('dash')`, brand click | KPI tiles, date navigator, upcoming list, `Reservering +` | empty upcoming list | grid 5→3→1 | core / B17, B21 |
| A-03 | `Reserveringen` (day view) | nav `Reserveringen` | plan header (date nav, `Dag`/`Dienst` segment, zone segment, search, filter popover, matrix/list toggle, walk-in, new), type bar chips, **time matrix** (zones, tables, service band, now-line, blocks with drag and resize, drop preview ok/fout, buffer stripes, closed hatch), legend; list table with quick actions | empty `Geen reserveringen gevonden`; closed day `Gesloten op …`; drag invalid; conflict codes; draft block (striped) | header drops parts at 1800/1560/1460/1400/1360 px; wraps at 1000; ≤ 820 mobile list `moblist` with sticky time headers | core + FEAT-003 (type bar, row colour) + FEAT-004 (paperclip) + FEAT-007 (gift icon) / B17, B29, B31, B32 |
| A-04 | Reservation editor | click a block/row (`openRes`) → right panel or slide-over | `ophead` (name, meta, status/type/experience/visit/phase/tag pills, `extraKnop`), visit actions `Aangekomen`/`Gezeten`/`Tafel vrij`/`Terugzetten`, `Bericht`, more-menu (`Bevestiging opnieuw`, `Naar wachtlijst`, `No-show`, `Annuleren`, `Verwijderen`), tabs `Algemeen`/`Gast`/`Historie`, validation messages (`vmsg fout`/`waar` with alternative-time/table buttons), sections incl. attachments and invoice details, footer | errors, warnings, conflict code banner, unsaved | column `clamp(400px,38vw,600px)`; full-screen slide-over ≤ 1240 | core + FEAT-004..007 / B17, B30, B31, B32 |
| A-05 | `Nieuwe reservering` | `newRes()` → `S.slide='new'` | same editor on a slide-over with scrim | draft validation | as A-04 | core / B17 |
| A-06 | `Walk-in plaatsen` | walk-in button → `S.slide='walkin'` | party-size chips, suggested tables (`tbtile`), confirm | no free table | slide-over | core / B18 |
| A-07 | Override dialog `Eén regel staat dit in de weg` / `n regels …` | a rule blocks a move/create | `ovbox` alertdialog, rule list, `Toch plaatsen` or `Sluiten` when not permitted | permitted / not permitted | centred 460 px | core / B17 |
| A-08 | `Nog toe te wijzen` | nav | list of reservations without table, assignment | empty | modegrid | core / B18 |
| A-09 | `Tafeloverzicht` | nav | zone chips, table tiles `ftile` (free/occupied/selected, next reservation) | empty zone | auto-fill 186 px tiles | core / B18 |
| A-10 | `Kassa` (POS stand-in) | nav (only when the Guestit Kassa integration is on) | simulation bar (device `Kassa`/`Handheld`, connection toggle, resend), dark header with tabs `Tafels`/`Reserveringen`/`Sync`, network pill; screens: tables grid, table/bill (`pos-bon`: categories, products, bill lines, totals, split), reservations list, sync log and conflicts; benefits block | not connected (`Guestit Kassa is niet gekoppeld.`); offline stale banner; queued actions; conflict | landscape POS; handheld (≤ 420 px column) below 700 px or on choice | FEAT-008 / V1 only walk-in import (B35); POS-facing UI post-launch (decision B16) |
| A-11 | `Wachtlijst` | nav | waitlist table + editor | empty | modegrid | core / B17 |
| A-12 | `Gasten` | nav | guest table + profile panel (visits, spend, tags, notes) | empty, no selection | modegrid | core / B08, B17 |
| A-13 | `Berichten` | nav, bell | thread list + chat bubbles | empty | modegrid | core / B36 |
| A-14 | `Rapportage` | nav | KPI tiles, bar chart `bars`, source bars `srcrow`, type report (FEAT-003), experiences report (FEAT-007), Google channel | period selector | grids collapse at 900 | core + FEAT-003/007/009 / B21 |
| A-15 | `Algemeen` (nav `Restaurantgegevens`) | settings | sub-sections (`genSel`: venue, booking, floor, …), toggles, PIN screen setting (marked not implemented) | — | one page ≤ 1240 | core / B22 |
| A-16 | `Openingstijden` | settings | week grid with services `svc` chips, exceptions | — | — | core / B22 |
| A-17 | `Boekbaarheid` | settings | availability calendar `avcal` (closed/open/special blocks), exceptions list | empty exceptions | horizontal scroll | core / B22 |
| A-18 | `Tafels & Zones` | settings | tabs zones/tables/combinations, zone chips, tables with online switches, editor | empty combinations | modegrid | core / B10, B22 |
| A-19 | `Verblijfsduur` | settings | stay table with day boxes, custom rows | — | — | core / B22 |
| A-20 | `Aankomstbeheer` | settings | arrival matrix `amgrid` (slots per day, full slots), add slot | — | horizontal scroll | core / B22 |
| A-21 | `Reserveringsregels` | settings | rule sections (spread, deposit, no-show) | — | — | core / B22 |
| A-22 | `Gastkenmerken` / `Reserveringskenmerken` | settings | tag tables, colour swatches, editor | — | modegrid | core / B22 |
| A-23 | `Reserveringstypes` | settings | type table, name + colour (`TYPECOLS`), active switch, explainer panel `Hoe reserveringstypes werken` | empty | modegrid | FEAT-003 / B29 |
| A-24 | `Reserveringsfases` | settings | phase list with switches | — | — | core / B22 |
| A-25 | `Aanbiedingen` | settings | offers list + editor | empty | modegrid | core / B22 |
| A-26 | `Booking Experiences` | settings | experience list, editor (`1. Algemeen` … `7. Resultaat`), guest preview `g-bx voorbeeld`, explainer `Hoe Booking Experiences werken` | empty, paused, capped | modegrid | FEAT-007 / B32 |
| A-27 | `Menu's` | settings | menus list + upload (`drop`, `filerow`) | empty | modegrid | core / B22 |
| A-28 | `Boekingswidget` | settings | settings form + phone preview `.phone` of the guest widget | — | preview below form ≤ 1240 | core / B22, B37 |
| A-29 | `E-mails` | settings | template list, rich-text editor (`rte-tools`, `rte`, source view), tokens | empty own templates | modegrid | core / B22 |
| A-30 | `Reviews` | settings (group `Communicatie`) | review list with stars, reply | empty | modegrid | core / no V1 block found *(inferred)* |
| A-31 | `Medewerkers` | settings, user menu | staff table (`geen pincode` pill), editor with role, permissions, PIN, `Toegang actief` | no PIN | modegrid | core / B06, B05 |
| A-32 | `Integraties` | settings | integration rows with logo tiles and switches | — | — | core / B22 |
| A-33 | `Google Reservations` | `Integraties` › Google | breadcrumb, segment `Overzicht`/`Testomgeving`; cards `Status`, `Verbindingsvormen`, `Reserveringslink` (URL + copy/open), `Google-locatie`, `Partnerkoppeling`, `Beheer`, `Google als kanaal`; test view with `Simulatie` labels, JSON `g-pre`, run logs | not set up / link available / waiting / paused; every simulated card labelled | modegrid | FEAT-009 / B33 |
| A-34 | `Meer uit Guestit` | settings `Meer uit Guestit`; `upsell()` buttons (`Meer informatie`, `Bekijken`). The `.ups` sidebar card is styled but never rendered | product cards | — | — | core / no V1 block *(inferred)* |
| A-35 | User menu | avatar in top bar | `menupop`: without a session `Werken als — prototype` user switch; `Medewerkers beheren`; with a session `Account · <email>`, `Actieve sessies`, `Uitloggen` (in that order) | — | — | core / B16 |
| A-36 | Toast | after mutations | dark box (`--ink`, radius `--r-btn` 8px) bottom-centre, 22px from the bottom, optional `Ongedaan maken` | — | — | core / B16 |
| A-37 | Empty editor panel `Niets geselecteerd` and fold rail `Details` | any list screen without selection; fold button | `emptyPanel`, `foldrail` | folded with selection dot | rail becomes a horizontal bar ≤ 1240 | core / B16 |

### 4.2 Public booking page (`reserveringen.html` at `/boek/<slug>` or `#/boek/<slug>`)

| ID | Dutch title | How | Components | States | Responsive | FEAT / block |
|---|---|---|---|---|---|---|
| P-01 | `Reserveer een tafel` (step 0) | open `/boek/tatsu-haarlem-1` | `g-publiek-kaart` card with brand, 4-segment progress `g-steps`, party size `g-opt`, month calendar `g-cal` (bookable/full/closed/outside), legend | first bookable day preselected | card 440 px; edge to edge ≤ 480 | core widget + FEAT-009 route / B37 |
| P-02 | date heading (step 1) | continue | time options `g-opt` (`off` = struck through), offers, experience block `g-bx` | no times | — | core + FEAT-007 / B37, B32 |
| P-03 | `Bijna klaar` (step 2) | continue | inputs `g-in`, occasion, type chips (FEAT-003, when on), checkboxes, deposit note, `g-cta` | validation error `g-err` | — | core + FEAT-003 / B37 |
| P-04 | `Je tafel staat klaar` / `Je aanvraag is binnen` | confirm | success circle `g-ok`, summary `g-sum` | busy, server error (demo text) | — | core / B37 |
| P-05 | `Reservering beheren` | guest manage link (token) | status, cancel within deadline, contact line | past deadline, cancelled | — | core / B37 (`/manage/:token`) |
| P-06 | `Deze reserveringspagina bestaat niet` | unknown slug | `g-publiek-leeg` | — | — | FEAT-009 / B37 |
| P-07 | restaurant name + `Online reserveren via Google is op dit moment niet mogelijk.` | Google origin while paused | `g-publiek-leeg` with phone link | — | — | FEAT-009 / B33 |

Under every public card the demo prints a `Demo: …` line (`.g-publiek-demo`);
that line is demo-only (§ 7).

### 4.3 Access page (`Guestit Reserveringen — toegang.html`)

All screens share the split card `.au-card` (form pane + dark olive brand pane
with illustration, kicker, heading, text and chips; the pane slides left/right
between sign-in and sign-up).

| ID | Dutch title | How | Components | States | Responsive | Production |
|---|---|---|---|---|---|---|
| L-01 | `Welkom bij Guestit` | page load without session | brand, two doors `Inloggen` (primary) / `Restaurant aanmelden`, footer demo line | — | single column ≤ 760, brand band on top | keep (entry) |
| L-02 | greeting `Goedemorgen.` / `Goedemiddag.` / `Goedenavond.` (email step) | door `Inloggen` | email field `au-field` with icon, error line, `Dit apparaat onthouden` switch, `Doorgaan met e-mail` button, trust note, notice banner | empty / invalid email, rate limited, busy spinner, signed-out notices | — | **replace**: email + password (B1); add forgot password |
| L-03 | `Check je e-mail` (code step) | after sending | mail illustration, 6 OTP boxes, expiry timer, resend countdown, `Inloggen` | wrong code (shake, red), locked, expired, filled, ok (green) | OTP 56 px high on mobile | not in production (passwordless, demo only) |
| L-04 | `Inloggen bij Guestit` (link step) | opening the mailed link | request details list `au-req`, confirm, `Dit was ik niet` | link used/expired/invalid, revoked | — | not in production (demo only) |
| L-05 | `Waar werk je vandaag?` (scope step) | user with several locations | location options `au-scope` (radio cards, `Laatst gebruikt`) | one location skips it | list scrolls at 300 px | **keep** as location switcher after sign-in (B16) |
| L-06 | `Stap n van 4` · `Over je restaurant` | door `Restaurant aanmelden` | progress `ob-steps`, name, city, note | field errors | grid 2 → 1 column ≤ 760 | keep visual; fields per FEAT-002 |
| L-07 | `En jij bent?` | sign-up step 2 | name, email | email taken (`Naar inloggen`) | — | **extend** with password + policy hints |
| L-08 | `Check je e-mail` (sign-up code) | sign-up step 3 | OTP as L-03 + demo mailbox | as L-03 | — | **replace** by "verify your email" link screen (production verifies by link) |
| L-09 | `Je zaal, grof geschetst` | sign-up step 4 | two steppers `ob-num` (tables, seats), `Later doen` | — | — | keep |
| L-10 | `Klaar. Je reserveringen staan open.` | finished | success tile `ob-ok`, summary `ob-sum`, `Open je reserveringen` | — | — | keep |
| L-11 | `Actieve sessies` sheet | user menu / stand-in header | `gl-sheet` table (device, signed in, last seen), `Overal uitloggen` | none | 560 px sheet | keep content (B2 sessions list) |
| L-12 | `Bevestig met een nieuwe code` (step-up) | sensitive action | `gl-sheet` with code field | wrong, expired, locked | — | **replace** by password step-up; B16 asks for an inline panel, not a dialog (§ 9) |
| L-13 | Demo mailbox `Demo-mailbox` | automatic | `au-mail` floating card, code, buttons `Code invullen`, example addresses | collapsed peek | collapsed below 1400 px | demo only |
| L-14 | Stand-in back-office (`#app`, `ap-*`) | after sign-in in the saved variant | dark header, greeting, trial banner, today table, setup checklist, capacity, step-up export card | empty day | — | demo only (the real app is A-00…) |
| L-15 | Utilities `EN`/`NL`, `◐`, `Demo resetten` | top right | `ob-utils` | — | — | language switch keeps (B16) in the app shell; theme and reset are demo only |

**States production needs that neither file has** (DR-28): password field
with show/hide, failed sign-in (identical message for unknown address and wrong
password), temporary lockout after 5 failures with growing delay, forgot
password request and its neutral confirmation, reset password (new password,
policy errors, expired/used link), set PIN after first sign-in, PIN switch on
a trusted device (people list, 6-digit PIN pad, wrong PIN, PIN disabled after 5
wrong entries), the screen-lock PIN screen that A-15 marks as not implemented,
trusted-device management, invitation acceptance (set password), email
verification by link for sign-up, session expired notice, trial read-only
banner. Build them with the existing primitives (`au-card`, `au-field`,
`au-btn`, `au-otp` for the PIN pad, `au-notice`, `gl-sheet`) so they look
native to the approved design.

### 4.4 Counts

Staff workspace 38 rows (31 navigable screens, A-22 holding two; 4 editor
overlays; shell; user menu; toast; empty panel); public page 7; access page
15; total **60** rows.

---

## 5. Component inventory

Variants and states are the CSS classes as written. Proposed React names are
for `apps/web/src/ui/`.

| Primitive | Prototype classes | Variants / states | React component |
|---|---|---|---|
| Button | `.btn-primary`, `.btn-secondary`, `.btn-text`, `.btn-quiet`, `.btn-danger`, `.btn-viol`, `.btn-sm` | hover (`--signal-press` / `--hover`), active `scale(.98)`, icon slot 16px, height `--btn-h` | `Button` (`variant: primary \| secondary \| text \| quiet \| danger`, `size: md \| sm`) |
| Icon button | `.icbtn`, `.icbtn.warn`, `.hamb`, `.tbtn` (+ `.badge`) | square `--btn-h`, warn red | `IconButton`, `TopbarButton` |
| Auth button | `.au-btn`, `.ob-ghost`, `.au-link`, `.au-back`, `.gl-btn(.primary)` | busy spinner, disabled .45 | `AuthButton`, `AuthLink`, `BackLink` |
| Text field | `.field` (`label`, `.req`, `.hint`), `input.bad`, `.err` | focus ring 3px, error ring | `Field`, `TextInput`, `Textarea`, `Select` |
| Auth field | `.au-field(.err)`, `.au-label`, `.au-err` | focus-within ring 4px | `AuthField` |
| OTP / PIN boxes | `.au-otp` (`.fill`, `.err`, `.shake`, `.ok`), `.sep` | 6 boxes | `CodeInput` (reuse for PIN) |
| Search | `.srch`, `.srch.klein` | hidden ≤ 1400 in plan header | `SearchInput` |
| Compact select / number | `.selin`, `.numin`, `.stepper`, `.ob-num` | — | `InlineSelect`, `NumberInput`, `Stepper` |
| Date navigator | `.datenav`, `.datepick` (native date input overlaid), `.datebox` | focus-within outline | `DateNavigator` |
| Switch | `.msw(.on)` 30×17 | role `switch` | `Switch` |
| Checkbox | `.chk(.on)`, `.daybox(.on/.fixed)`, `.chkrow` | — | `Checkbox`, `DayToggle` |
| Chip / toggle chip | `.chip(.on)`, `.svc(.on/.closed)`, `.token`, `.tchip` | — | `Chip`, `ServiceChip`, `TokenChip` |
| Pill / badge | `.pill.pos/.cau/.neg/.neu/.sig/.info/.vio`, `.dot`, `.tagpill` + `.tagdot`, `.typepill` + `.typedot`, `.bxpill`, `.fee`, `.cnt`, `.badge`, `.plus1`, `.g-test-label`, `.g-chk(.ok)`, `.pos-st.*` | status colours | `Pill` (`tone`), `TagPill`, `TypePill`, `CountBadge`, `NextDayMark` |
| Segmented control | `.seg`, `.iconseg`, `.iconseg.dagdienst`, `.zoneseg` + `.zonewrap(.meer)` | `.on` brand fill | `SegmentedControl`, `ZoneSegment` (scroll fade) |
| Tabs | `.pivot` (2.5px underline), `.edtabs` | — | `Tabs` |
| Card | `.card(.pad14/.flush)`, `.edsec`, `.hmhero`, `.hmsteps`, `.kpi`, `.botcard`, `.shiftcard`, `.secguide`, `.ap-card` | — | `Card`, `Section`, `KpiTile`, `Callout` |
| Table | `.tbl` (row hover, `.on` inset bar, `.typed` colour bar), `.grouprow`, `.stay-tbl`, `.g-tabel`, `.gl-tbl` | clickable rows `data-klikbaar` | `DataTable` |
| Screen header | `.screenhead` (`h1`, `.sub`) | — | `PageHeader` |
| Layout grids | `.modegrid(.solo/.folded/.narrow)`, `.hmgrid`, `.grid.g2/.g3/.g5`, `.fgrid2/.fgrid3` | collapse at 1240/900 | `ListDetailLayout`, `Grid` |
| Editor panel | `.edwrap`, `.edcard`, `.edbar`, `.edtitle`, `.edtabs`, `.pbody`, `.pfoot`, `.foldrail`, `.foldbtn` | folded, empty (`emptyPanel`) | `EditorPanel`, `PanelRail`, `EmptyPanel` |
| Slide-over | `.scrim(.licht)`, `.slideover` | full width ≤ 1240 | `SlideOver` (focus trap, Escape order) |
| Dialog | `.ovbox` + `.ov-r`, `.gl-overlay` + `.gl-sheet` | alertdialog | `AlertDialog`, `Sheet` |
| Popover / menu | `.menuwrap` + `.menupop` (`.gevaar`), `.filterwrap` + `.filterpop` + `.dotmark` | non-modal, Escape closes | `Menu`, `FilterPopover` |
| Toast | `.toast(.show)` + `.undo`; `.gl-toast` | 2.8 s / 5.2 s | `Toast` (one style; see § 9) |
| Validation message | `.vwrap`, `.vmsg.fout/.waar` | with action button | `InlineAlert` |
| Notices | `.au-notice(.warn)`, `.pos-stale`, `.g-note`, `.g-uit`, `.ap-trial` | — | `Notice` |
| Empty state | `.empty` (`b` + text), `.pos-leeg`, `.g-publiek-leeg` | — | `EmptyState` |
| Side navigation | `.gnav(.collapsed)`, `.gnav-brand`, `.gnav-logo`, `.gnav-wm`, `.gnav-grp`, `.gnav-item(.on)` + `.lbl` + `.cnt` + `.tip`, `.gnav-back`, `.gnav-foot`, `.gnav-toggle`, `.ups` | collapsed rail tooltips; mobile drawer `body.navuit` | `SideNav`, `NavItem`, `NavGroup` |
| Top bar | `.topbar`, `.locswitch`, `.who` + `.av`, `.tbspace` | — | `TopBar`, `LocationSwitcher`, `UserMenu` |
| Time matrix | `.mx-wrap`, `.mx`, `.mx-head`, `.mx-corner`, `.mx-th(.uur/.dicht/.weg)`, `.mx-svcrow` + `.mx-svc`, `.mx-zone`, `.mx-row(.markrow)`, `.mx-tab` + `.cap`, `.mx-lane`, `.mx-weg`, `.mx-dicht`, `.mx-drop.ok/.fout`, `.mx-buf`, `.mx-blk.bev/.arr/.walk/.aanv/.no/.gean/.wacht/.concept/.combo/.sel/.dragging/.resizing` + `.pax/.nm/.bar-arr/.btag/.mx-grip/.mx-type/.mx-clip/.mx-bx`, `.mx-now`, `.mx-legend` | 64 px per slot, 40 px rows, 132 px table column, sticky axes | `TimeMatrix`, `MatrixBlock`, `MatrixLegend` |
| Mobile day list | `.moblist`, `.mob-tijd(.weg)`, `.mob-res(.typed)`, `.mr-top/.mr-sub/.mr-note` | — | `DayList` |
| Plan header | `.planhead`, `.ph-left/.ph-mid/.ph-right`, `.ph-tel`, `.typebar` | parts hide by width | `PlanHeader`, `TypeFilterBar` |
| Reservation header | `.ophead`, `.op-id`, `.op-meta`, `.op-chips`, `.op-acts`, `.op-extra`, `.op-status` | — | `ReservationHeader` |
| Floor tiles | `.fgrid`, `.ftile(.sel/.bezet)`, `.ft-*`; `.tbtile(.on/.off)`, `.tpick` | — | `TableTile`, `TablePicker` |
| Calendars | `.avcal` (`.avblk.res/.dicht/.spopen/.spclose`), `.amgrid` (`.amslot(.on/.vol)`, `.amadd`), `.g-cal` (`.g-dag.s-boekbaar/.on/.s-vol/.s-gesloten/.s-buiten`) | — | `AvailabilityCalendar`, `ArrivalGrid`, `GuestCalendar` |
| Rich text | `.rte-tools`, `.rte`, `.rte-src`, `.rte-ins`, `.token` | — | `RichTextEditor` |
| Upload / files | `.drop(.over)`, `.filerow`, `.fileic`, `.attlist`, `.attrow(.on)`, `.attthumb`, `.attview`, `.attconfirm` | drag over | `FileDrop`, `AttachmentList`, `AttachmentPreview` |
| Indicators | `.pclip` (+ `.n`), `.bxic(.klaar)`, `.rtype`, `.stars` | — | `PaperclipIndicator`, `ExperienceIcon`, `Stars` |
| Charts | `.bars .b(.hi)`, `.srcrow` + `.srcbar`, `.hmbar` | — | `BarChart`, `ShareBar`, `ProgressBar` |
| Messaging | `.msgthread`, `.bub.them/.us` | — | `MessageThread` |
| Lists | `.sideitem`, `.linkrow`, `.intg`, `.hmstep`, `.hmqa`, `.g-niveau`, `.g-run` | — | `ListRow` variants |
| Guest widget | `.gs`, `.g-brand/.g-logo/.g-nm`, `.g-h/.g-p/.g-lb`, `.g-steps`, `.g-opts/.g-opt(.on/.off)`, `.g-in`, `.g-cta`, `.g-back`, `.g-note(.g-err)`, `.g-check`, `.g-sum`, `.g-ok`, `.g-bx*`, `.phone` frame | accent and radius from settings, optional serif | `public-booking` feature components; `PhonePreview` for A-28 |
| POS | `.kassa(.hh)`, `.pos-*` (35 classes) | — | not in V1 (decision B16); keep classes as reference only |
| Sign-in card | `.au`, `.au-bg/.au-ring/.au-dish`, `.au-card`, `.au-pane(-a/-b)`, `.au-over` + `.au-over-in`, `.au-ov-*`, `.au-chips/.au-chip`, `.au-scene`, `.au-brand/.au-logo`, `.au-tenant`, `.au-h1/.au-lead`, `.au-trust`, `.au-req`, `.au-scopes/.au-scope`, `.au-remember`, `.au-foot`, `.ob-doors/.ob-door`, `.ob-steps/.ob-stepn`, `.ob-grid`, `.ob-sum`, `.ob-ok` | `data-side="a\|b"`, `data-step` drives the illustration | `AuthLayout`, `AuthBrandPanel`, `DoorChoice`, `StepProgress`, `LocationChoice` |

Count: **44** primitive families in the table, covering about 490 distinct
class names in the app stylesheet plus about 157 in the sign-in and access
styles (138 not shared with the app stylesheet).

**Cascade collisions to resolve, not copy.** `.g-ok` is defined twice (widget
success circle, then Google "ok" text: the later rule sets
`color:var(--positive);display:inline-flex`), and `.g-check` twice (widget
checkbox, then Google checklist row). In the approved UI the widget's success
circle and consent checkbox therefore carry merged styles *(inferred from the
cascade; confirm on a screenshot before matching it)*. `.mx-svcrow`/`.mx-svc`
and `.mx-blk` modifiers are also declared twice; the later declaration wins.
`.pill` and `.msw` exist in both layers with slightly different padding
(`3px 10px` vs `4px 11px`).

---

## 6. Screen → production route and component mapping

Routes follow [ARCHITECTURE.md § Frontend](../architecture/ARCHITECTURE.md)
(location-scoped `/l/:locationId/…`, HQ `/org/…`, Guestit Admin `/admin/…`,
public `/book/:slug` on `reserve.guestit.com`, decision B17) and
BUILD-PLAN block B37 (`/manage/:token`). Entry points per DR-30 (proposed):
`staff` and `public`. The prototype route `/boek/<slug>` and the domain
`boek.guestit.nl` in `G_PROD_DOMEIN` are **not** used.

| Prototype | Production route | Feature folder / page component | Block |
|---|---|---|---|
| L-01 | `/` (signed out) → `/login` | `app/RootRedirect` | B16 |
| L-02 (rebuilt) | `/login` | `features/auth/SignInPage` (email + password) | B05, B16 |
| — (new) | `/forgot-password`, `/reset-password#token=…` (token in the URL fragment, removed from the address bar on load; DR-49) | `ForgotPasswordPage`, `ResetPasswordPage` | B16 |
| — (new) | `/accept-invitation#token=…` (fragment token, as above; DR-50) | `AcceptInvitationPage`: a new person chooses a password, an existing account confirms its password | B16 |
| — (new) | `/pin` (trusted device) | `PinSwitchPage` | B16 |
| — (new) | `/l/:locationId/account` | `AccountPage`: language, PIN, password change with inline step-up, active sessions, trust this device | B16 |
| L-05 | `/select-location` | `LocationSelectPage` (also the top-bar switcher) | B16 |
| L-06…L-10 | `/signup`, `/signup/verify`, `/signup/room`, `/signup/done` | `features/onboarding/SignupFlow` | B28 |
| L-11 | `/l/:locationId/account` (active sessions section) | `AccountPage` | B16 |
| L-12 (rebuilt) | inline panel in place | `StepUpPanel` | B16 |
| A-00 | layout for `/l/:locationId/*` | `app/StaffLayout` (`SideNav`, `TopBar`) | B16 |
| A-01 | `/l/:locationId/getting-started` | `features/onboarding/GettingStartedPage` | B28 |
| A-02 | `/l/:locationId/today` | `features/dashboard/TodayPage` | B17, B21 |
| A-03 | `/l/:locationId/reservations?date=&view=matrix\|list&mode=day\|service&zone=` | `features/reservations/DayViewPage` | B17 |
| A-04 | `/l/:locationId/reservations/:reservationId` (nested; panel ≥ 1241 px, slide-over below) | `ReservationEditor` | B17 |
| A-05 | `/l/:locationId/reservations/new` | `ReservationEditor` (create) | B17 |
| A-06 | `/l/:locationId/reservations/walk-in` | `features/assignment/WalkInPanel` | B18 |
| A-07 | dialog state, no route | `RuleOverrideDialog` | B17 |
| A-08 | `/l/:locationId/assign` | `features/assignment/ToAssignPage` | B18 |
| A-09 | `/l/:locationId/floor` | `features/assignment/FloorOverviewPage` | B18 |
| A-10 | none in V1 (walk-in import has no screen of its own besides `Integraties`) | — | B35 |
| A-11 | `/l/:locationId/waitlist` | `features/reservations/WaitlistPage` | B17 |
| A-12 | `/l/:locationId/guests/:guestId?` | `features/guests/GuestsPage` | B08, B17 |
| A-13 | `/l/:locationId/messages` | `features/messaging/MessagesPage` | B36 |
| A-14 | `/l/:locationId/reports` | `features/reports/ReportsPage` | B21 |
| A-15…A-32 | `/l/:locationId/settings/<key>` with keys `general`, `hours`, `availability`, `tables`, `stay`, `arrivals`, `rules`, `guest-tags`, `reservation-tags`, `reservation-types`, `phases`, `offers`, `experiences`, `menus`, `widget`, `emails`, `reviews`, `staff`, `integrations` | `features/settings/*` | B22, B29, B32, B06 |
| A-33 | `/l/:locationId/settings/integrations/google` | `features/google/GoogleSettingsPage` (test view only for Guestit staff) | B33 |
| A-34 | `/l/:locationId/more` (optional) | `MorePage` | — |
| — (no prototype) | `/org/:orgId/…` (HQ: locations, combined calendar) | `features/hq/*` | B22 |
| — (no prototype) | `/admin/…` (Guestit Admin console) | `features/admin/*` | B27 |
| P-01…P-04, P-06, P-07 | `https://reserve.guestit.com/book/:slug` (`?ref=google` keeps the origin) | `public` entry: `features/public-booking/BookingPage` | B37, B33 |
| P-05 | `https://reserve.guestit.com/manage/:token` | `features/manage/ManagePage` | B37 |

---

## 7. What must not be carried over

**Behaviour that is simulated or demo-only:**

- The in-browser "server": the whole application state lives in one global
  object `S` and is re-rendered as an HTML string on every change; mutations go
  through local functions, not an API. Production uses the API contract,
  TanStack Query and React rendering (ARCHITECTURE § Frontend).
- The demo sign-in: the Guestit Login module's simulated server, its
  passwordless email-code and magic-link flow, the six-digit codes, the code
  timers and rate limits computed in the page, the step-up by emailed code, the
  scope picker fed by a local directory. This is a demo, not a model for
  authentication (B1, ADR 0013).
- The demo mailbox (`.au-mail`, `Demo-mailbox`, `Code invullen`, example
  addresses) and every `Simulatie` / `Demo:` label.
- Persistence in `localStorage`/`sessionStorage`: `gl_auth`, `gl_auth_c`,
  `gr_demo_v2`/`gr_demo_v3`, `gr_lang`, `gr_theme`, and the public-page message
  bus `gr_pub_vraag`, `gr_pub_antw:*`, `gr_pub_server`, `gr_rwg:*`. Production
  keeps no tokens in browser storage (block B16, business logic).
- The public page "server in another tab": bookings on `/boek/<slug>` are
  processed by a workspace open in the same browser.
- Simulated email, SMS, payments, deposits, publishing, manage links, Google
  feeds/uploads/conversions/booking server/real-time updates, POS network,
  devices, payment and split bills (`Opnieuw verzenden`, `Verbinding verbreken`).
- The `Werken als — prototype` user switcher, `switchUser()`, and the
  front-end permission check as the only guard (`can()`); production enforces
  permissions on the server.
- The gate `poort.js` (redirect to `index.html` without a local session, the
  `gr-toegang` class and the `visibility:hidden` rule) and the slug invented in
  the browser for a new restaurant.
- Client-side timers that change data (`setInterval` every 60 s for the day
  change and automatic check-out).

**Visual elements that exist only for the demo** (do not build): the demo
mailbox; the `.ob-utils` bar (`EN`/`NL`, `◐`, `Demo resetten` — the language
switch moves into the user menu or top bar); the role badges `.ob-rol` behind
the example addresses (present in the deployed `index.html`, absent in the
approved saved variant); the access page's stand-in back-office (`#app`,
`.ap-*`, `.ap-demo`); the POS simulation bar `.pos-sim` and the whole POS
stand-in (V1 has no POS-facing screens); the Google test view
(`Testomgeving`, `g-test-label`, JSON console) for restaurant users; the
`.g-publiek-demo` line under the public card; the entry footer
`Dit is een demo-omgeving…`; the trust copy that promises "no password"
(`Geen wachtwoorden`, `Nooit meer een wachtwoord.` and similar) — rewrite for
password + PIN.

---

## 8. Visual parity approach

### 8.1 Principle

Playwright (Chromium, headless, the same version for baseline and candidate)
captures each production screen and the matching prototype screen under the
same viewport, clock, data and fonts, and compares them with
`toHaveScreenshot`. The prototype captures are produced once per prototype
change and stored as baselines in the repository (`apps/web/e2e/parity/`,
*proposed*); the production run compares against them. Because the
production data model differs from the demo seed, parity is judged per
**region** (shell, header, a card, the matrix) as well as per page.

### 8.2 Fixed conditions

| Condition | Setting |
|---|---|
| Viewports | 1440×900 (`data-vh=tall`), 1024×768 (`short`, nav collapses to the 68 px rail, panel becomes slide-over), 390×844 (`short`, mobile list). Add 1280×800 for the plan header breakpoints if needed. |
| Device scale | `deviceScaleFactor: 1`; `colorScheme: 'light'`; `locale: 'nl-NL'`; `timezoneId: 'Europe/Amsterdam'` |
| Clock | `page.clock.install({ time: '2026-09-19T20:00:00' })` — the prototype suites' fixed clock (Saturday, open service; `klok.py`). Then `page.clock.pauseAt` to stop the now-line, countdowns and greetings from moving. |
| Fonts | Route `fonts.googleapis.com` / `fonts.gstatic.com` to locally vendored Inter (400–800) and Fraunces files; await `document.fonts.ready` and assert `document.fonts.check('600 14px Inter')`. For the access page (which loads no web font) inject the same Inter `@font-face` in both baseline and candidate, and record that the approved page itself would render in the system fallback (§ 9). Production self-hosts the fonts. |
| Motion | `reducedMotion: 'reduce'` (kills the app's animations by its own rule) plus an injected stylesheet `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}` for the sign-in panel, which deliberately keeps a transition under reduced motion. |
| Masking | Mask volatile regions: toast, timers (`.au-meta b`), relative times, session tables, generated IDs and tokens (`g-url-tx`, `g-pre`), the Google `rwg_token` link. |
| Thresholds | Shell, buttons, forms, cards: `maxDiffPixelRatio: 0.002`; tables and lists: `0.005`; time matrix and calendars: `0.01` plus a structural check (column count, row height 40 px, slot width 64 px); sign-in illustration region: masked or `0.02`. Anti-aliasing tolerance `threshold: 0.2`. |

### 8.3 Driving the prototype deterministically

- **No hash router for staff screens.** The app reads the URL once at boot,
  only to detect the public route (`/boek/<slug>` in the path or
  `#/boek/<slug>` in the hash, plus `?ref=google` / `rwg_token`). There is no
  `hashchange` listener and no `pushState`.
- **State hooks.** Everything is a global in the page's script scope and can be
  driven with `page.evaluate`: `go('<key>')` for every screen of § 4.1 (keys:
  `setup dash res assign floor pos wait guests messages reports general hours
  avail zones stay arrival rules gtags rtags rtypes phases offers bx menus
  widget emails reviews staff intg google more`), `render()`, `openRes('r7')`,
  `newRes()`, `S.slide='walkin'`, `S.resView='list'|'matrix'`, `S.edTab`,
  `S.mxZone`, `schuifDag(n)` / `zetDatum(iso)`, `S.googleTab='test'`,
  `S.pos.vorm='handheld'`, `S.pos.scherm='res'|'sync'`, `S.navOpen`,
  `toggleNav()`. The demo data (`S.res`, `S.zones`, `S.guests`, …) is static
  and dated relative to the clock; the only randomness is in IDs created by
  user actions.
- **The gate.** `reserveringen.html` redirects to `index.html` unless
  `localStorage.gr_demo_v3` and a Guestit Login session exist, and keeps `#app`
  invisible until `body.gr-toegang` is set. Recommended harness: serve the
  contents of `prototype/reference-demo/guestit-reserveringen-netlify-v4.zip`
  (its `reserveringen.html` is the approved file byte for byte) with a static
  server that rewrites `/boek/*` like `tests-site/t_site.py`; sign in once
  through the deployed `index.html` as `marco@tatsu.nl` under the fixed clock
  (read the code from `[data-testid="au-mail-code"]`), save
  `context.storageState()`, and reuse it for every capture; wait for
  `body.gr-toegang`. The approved saved access page cannot be used for this
  because it writes `gr_demo_v2`.
- **Public page.** No session needed: open `/boek/tatsu-haarlem-1` (server) or
  `reserveringen.html#/boek/tatsu-haarlem-1` (file). Steps are driven by
  clicking (`g-opt`, `g-cta`); confirmation needs a workspace tab as "server",
  otherwise the demo error appears after 4.5 s.
- **Access page.** `window.GuestitAccess.go('entry'|'biz'|'you'|'code'|'room'|'done')`
  switches the sign-up views; the sign-in steps are reached through the UI
  (`[data-testid="door-login"]`, `#au-email`, `#au-send`) and identified by
  `data-testid` (`au-email-step`, `au-code-step`, `au-link-step`,
  `au-scope-step`, `au-sessions`, `stepup-sheet`). Clear `localStorage` first;
  `gr_lang` and `gr_theme` change language and theme.

### 8.4 Capture list

| Screens | Deterministic? | How |
|---|---|---|
| A-00, A-02, A-03 (matrix, list, service), A-08, A-09, A-11, A-12, A-13, A-14 | yes | `go()`; fixed clock; at 390 px A-03 renders the mobile list |
| A-04, A-05, A-06, A-07 | yes | `openRes('r7')`, `newRes()`, `S.slide='walkin'`; A-07 by a scripted move onto an occupied table |
| A-15…A-32, A-34 | yes | `go('<key>')`; selected item via the `S.*Sel` field |
| A-33 | yes, with masking | `go('google')`; mask URLs and tokens |
| A-10 | yes (reference only) | needs the Kassa integration on (it is on for the Tatsu demo after the gate) |
| A-35, A-36, A-37 | partly | open menu by click; toast must be captured within its 2.8 s (pause the clock first) |
| P-01…P-03, P-06 | yes | hash or path route; P-06 with an unknown slug |
| P-04, P-05, P-07 | partly | need a second tab acting as server, a manage token, or a paused Google state |
| L-01, L-06, L-07, L-09, L-10, L-15 | yes | `GuestitAccess.go()` |
| L-02, L-03, L-05, L-11, L-12, L-13 | yes, with masking | UI flow; mask code, timers, session rows |
| L-04 | partly | needs the mailed link token from the demo mailbox |

Production-only screens (password, PIN, reset, HQ, Admin) have no baseline;
they are reviewed by a person against the primitives of § 5 and then frozen as
their own baselines.

---

## 9. Open questions and gaps

1. **Token conflicts between the two layers (§ 2.1).** `--caution`
   (`#A8761F` vs `#D9A441`), `--signal-soft` (solid tint vs 12 % alpha),
   `--divider`, the soft-colour alphas and the font stack differ between the
   workspace and the access page. Proposal: app values for the workspace and
   the public page, login values only inside `AuthLayout`; confirm with the
   product owner (DR-27).
2. **Dark theme.** Only the sign-in layer has one (and the access page follows
   the system setting); the workspace has none. Is dark mode in V1 scope for
   the sign-in pages only, or nowhere?
3. **Sign-in screens (DR-28).** Every password, PIN, reset, lockout,
   invitation, trusted-device and email-verification state is missing (§ 4.3).
   The approved design also tells the user there is no password; that copy must
   change.
4. **Step-up as dialog vs inline panel.** Block B16 in the build plan says the
   step-up prompt is "an inline panel, never a pop-up, as in the prototype"
   and block B17 says "no pop-up dialogs", but the approved access page shows step-up and
   active sessions as modal sheets (`gl-overlay`), and the workspace uses a
   modal alertdialog (`.ovbox`) and modal slide-overs with a scrim.
5. **Public domain and route.** The prototype hard-codes `boek.guestit.nl`
   (`G_PROD_DOMEIN`) and `/boek/<slug>`; production is
   `reserve.guestit.com/book/<slug>` (decision B17) and `/manage/:token` (block B37).
6. **Error red.** POS chips use `#B3261E` (undefined `--danger` fallback)
   while the rest uses `--critical` `#C84B4B`. Proposal: `--critical`.
7. **Defects visible in the approved UI** that parity should *not*
   reproduce unless confirmed: empty icons for `Nog toe te wijzen`,
   `Reserveringskenmerken` and `Menu's` (missing `clip`); the undefined
   `fadein` keyframe; the `.g-ok`/`.g-check` collisions; `TAGCOLS` duplicates;
   the dashboard greeting is always `Goedemorgen`, even at 20:00.
8. **Fonts.** The approved access page renders without Inter (no font
   request), and Google-hosted fonts conflict with a privacy-minded
   self-hosting setup. Proposal: self-host Inter (variable, to serve the 550/650/750
   weights the sign-in uses) and Fraunces; parity baselines use the same files.
9. **HQ and Guestit Admin.** No prototype screens exist for `/org/…` or
   `/admin/…` (the location switch only shows a toast `Eén vestiging actief.`);
   the access page's scope picker is the only multi-location visual. These
   screens need a design decision or a "build from primitives" approval.
10. **POS (FEAT-008).** The approved UI shows the full POS-facing stand-in;
    V1 only imports walk-ins (decision B16, DR-03). Confirm that A-10 is reference-only.
11. **Spatial floor plan.** Zones carry width and length (`w`, `l`, "only
    needed for the floor-plan view") but the prototype has no drawn floor plan;
    `Tafeloverzicht` is a tile grid. Confirm that V1 does not need a drawn plan.
12. **PIN rules.** The prototype accepts 4–10 digit PINs (`pinOk`) and marks
    the screen-lock PIN as not implemented; AUTHENTICATION.md proposes 6
    digits (DR-18) and PIN switching on trusted devices only.
13. **Sign-up verification.** The prototype verifies the sign-up email with a
    code; production verifies by link and sets a password (FEAT-002, ONB-001…007).
14. **Reservation types in the widget.** FEAT-003 makes the type mandatory
    when active; the prototype's widget setting `askType` defaults to off, so
    the type step is absent from the default widget captures.
15. **Reviews and `Meer uit Guestit`.** Both are in the approved navigation; no
    V1 block owns them in the build plan *(inferred from the block list)*.
    Decide whether they ship, stay hidden, or are removed.
16. **Saved access page mismatch.** The approved access page uses Sojubar
    accounts and `gr_demo_v2`, so it cannot open the approved workspace
    (`gr_demo_v3`, Tatsu accounts). Visual parity uses it for look only; the
    flow evidence is the deployed `index.html` in the demo zip.
