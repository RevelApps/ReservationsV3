# Reference demo — not production code

> **Version 2.0 notice (2026-11-11).** This demo was built before the decisions
> of 2026-11-11. Where it differs from the documentation v2.0 in
> `../repository/`, the documentation wins. In particular:
>
> - **Sign-in and sign-up are simulated and passwordless** here (FEAT-001 and
>   FEAT-002 as prototypes). Production signs staff in with email, password
>   and a personal PIN (decision B1, ADR 0013); FEAT-001 is superseded. The
>   demo is not a model for authentication.
> - The public booking route here is `/boek/<slug>`; production uses
>   `https://reserve.guestit.com/book/<slug>` (decision B17).
> - The POS stand-in shows FEAT-008 as first specified (reservations and
>   benefits inside the POS). In V1 only walk-ins come in from the POS; the
>   POS-facing part is post-launch (decision B16).
>
> **Demo accounts** (fictional restaurant *Tatsu Haarlem 1*): `marco@tatsu.nl`
> (owner), `sanne@tatsu.nl` (manager), `youssef@tatsu.nl` (host) and
> `ming@tatsu.nl` (floor service). Enter an address; the sign-in code appears in
> the on-screen *Demo mailbox*. Everything is stored in the browser only.

**Status: non-normative.** This is the demo build shown to the customer: the
Netlify demo build, fourth edition, of 2026-11-06. It is a prototype — a single
HTML file whose server, mailbox, file storage, POS network and Google traffic run
or are simulated inside the browser. It shows the agreed behaviour of the
features specified in `../repository/docs/features/` and is the evidence cited
in their handover documents. It is **not** a handover, it changes no
implementation status, and none of its code is meant to be ported.

The handed-over prototype in `../repository/prototype/` (handover-001) is
unchanged; this demo is built on top of a copy of it.

The user interface is Dutch, like the handed-over prototype, whose tests assert
on its exact Dutch copy. The demo sources follow the prototype's code, so names
and comments are partly Dutch.

## Contents

| Path | What |
|---|---|
| `proto/guestit-reservations-round13.html` | The demo build: the round-13 prototype with FEAT-003 to FEAT-009 built in. Opens directly in Chromium; no server needed. |
| `proto/tests/` | The round-13 prototype suite plus the feature suites below. `proto/tests/README.md` explains the categories (Dutch). |
| `proto/docs/` | Test report, scan report and screenshots from the last runs. |
| `src/` | The feature sources the build injects: `features.*` (FEAT-003 to FEAT-006, and the DEF-002 search fix), `experiences.*` (FEAT-007 v1.1), `pos.*` (FEAT-008), `google.*` (FEAT-009), `poort.js` (the site's gate, including the public route `/boek/<slug>`). |
| `patch_proto.py`, `patch_bx.py`, `patch_pos.py`, `patch_google.py` | The build steps, applied in this order to the handed-over prototype. `patch_proto.py` also carries the demo-only fixes for DEF-003 and DEF-004. |
| `build_netlify.py`, `door/`, `vendor/guestit-login/` | The build of the Netlify site: a sign-up and sign-in page in front of the demo (FEAT-001 and FEAT-002 as prototype, both `Draft`). `vendor/guestit-login/` holds the two runtime files of the Guestit Login module, unchanged, as build input only; the module itself is the subject of FEAT-001 and is not handed over by this package. |
| `tests-site/t_site.py` | The site check: serves `site/` locally with the same rewrite rule as `netlify.toml` and clicks through sign-up, sign-in, the gate, the demo and the public Google route. |
| `guestit-reserveringen-netlify-v4.zip` | The site exactly as deployed for the customer. |
| `build.sh` | Rebuilds `proto/guestit-reservations-round13.html` and `site/` from `../repository/prototype/guestit-reservations-round13.html`. |

## Feature → demo sources → tests

| Feature | Demo sources | Browser suite | Engine suite |
|---|---|---|---|
| FEAT-003 to FEAT-006 | `src/features.*`, `patch_proto.py` | `e2e_klantwensen.py` | — |
| FEAT-007 v1.1 | `src/experiences.*`, `patch_bx.py` | `e2e_experiences.py` | `t_experiences.py` |
| FEAT-008 v1.0 | `src/pos.*`, `patch_pos.py` | `e2e_pos.py` | `t_pos.py` |
| FEAT-009 v1.0 | `src/google.*`, `patch_google.py`, `src/poort.js`, `build_netlify.py` | `e2e_google.py` | `t_google.py`; site: `tests-site/t_site.py` |
| FEAT-001, FEAT-002 (`Draft`) | `door/`, `vendor/guestit-login/` | `tests-site/t_site.py` | — |

The browser suites drive the interface only, as a user would; the engine suites
call the prototype's functions directly.

## Rebuild

```bash
./build.sh
```

Needs `python3` only (standard library). Measured on 2026-11-11 from this
package, the results are byte-identical to the build tested on 2026-11-06 and to
the files in `guestit-reserveringen-netlify-v4.zip`:

| File | sha256 |
|---|---|
| `proto/guestit-reservations-round13.html` | `0498bcd40fecbd6b50c2e88c65c952c0772aeedc8527bf255fbd6506823ff3ca` |
| `site/index.html` | `f4ddc3488970940b64c8d1cc2c96e6024a7fc7329d64430179234e4bf58b6008` |
| `site/reserveringen.html` | `2a660021eed30ac4e974a6f52752441ba2161e7ba4ba4462fdd9c61965006933` |
| `site/netlify.toml` | `330f863e2536e5d3c6689563443659a634563488d1a5b1120ec36ded11aafb18` |
| `site/robots.txt` | `331ea9090db0c9f6f597bd9840fd5b171830f6e0b3ba1cb24dfa91f0c95aedc1` |

## Run the tests

```bash
pip install playwright
playwright install chromium
cd proto/tests
python3 t_google.py              # one suite
python3 alles.py                 # everything; writes resultaat.json and ../docs/TEST-REPORT.md
cd ../../tests-site
python3 t_site.py                # needs site/: run ../build.sh first
```

`alles.py` also needs Node.js for one static check (`check.js`, the syntax of all
inline scripts). `gpad.py`
decides which HTML file the tests open: the first argument ending in `.html`,
then the environment variable `GUESTIT_HTML`, then
`../guestit-reservations-round13.html`. The browser clock is fixed to Saturday
19 September 2026, 20:00 (`klok.py`; set `GUESTIT_CLOCK` to change it).

## Results

Measured on 2026-11-11, run from this package's layout (headless Chromium
141, Node 22). `proto/tests/resultaat.json` and `proto/docs/TEST-REPORT.md`
hold this run.

| Suite | Result |
|---|---|
| Full prototype suite, `alles.py` (48 suites, 23 minutes) | **1812 passed, 12 failed** |
| `e2e_klantwensen` — FEAT-003 to FEAT-006, DEF-003, DEF-004 | 114 / 114 |
| `e2e_experiences` · `t_experiences` — FEAT-007 | 109 / 109 · 94 / 94 |
| `e2e_pos` · `t_pos` — FEAT-008 | 92 / 92 · 45 / 45 |
| `e2e_google` · `t_google` — FEAT-009 | 49 / 49 · 92 / 92 |
| `tests-site/t_site.py` — the site, run separately | 70 / 70 |

The 12 failures are environmental and the same as on the unmodified prototype:
five console errors in `tfase7` from an external resource this environment
cannot reach (`ERR_TUNNEL_CONNECTION_FAILED`), and seven repository documents
that `controleer_pakket` looks for one folder up (`../README.md`,
`../CLAUDE.md` and five more), which exist when the prototype sits inside the
repository but not next to this demo. The run on the same build on 2026-11-06
reported the same totals (register § 2).

## Limits — read before drawing conclusions

- **The server runs in the browser.** On the site, a booking made on the public
  page `/boek/<slug>` is processed by that restaurant's workplace, open in the
  same browser. Netlify's own rewrite was not tested; `t_site.py` emulates it
  with a local server.
- **Nothing is sent to Google.** Feeds, uploads, conversions, booking-server
  calls and real-time updates are simulations and say so on screen.
- **The POS screens stand in for the Guestit POS interface.** Network, devices
  and payment are simulated.
- **Mailbox, one-time codes and file storage run in the browser.** The sign-in
  simulation keeps its data in `localStorage` with a non-cryptographic hash.
  Never ship any of it.
- **Headless Chromium only**, at fixed viewport sizes (desktop, tablet widths
  and 390 px). Not tested on physical devices, Safari or Firefox.
- **Demo-only fixes.** DEF-002, DEF-003 and DEF-004 are fixed here, not in the
  handed-over prototype; see `../repository/docs/handover/HANDOVER-REGISTER.md`
  § 3.
