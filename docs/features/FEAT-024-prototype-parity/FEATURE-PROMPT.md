# FEAT-024 — The whole staff app as in the prototype v48

Status: approved by the product owner on 2026-12-09 ("go ahead, do them all -
don't ask me anything - everything has to be as on the Netlify Prototype - all
has to be working").
Reference: prototype v48 (`../../handover/handover-003/reference-demo/reserveringen.html`,
the same file as https://guestit-reservations.netlify.app/reserveringen.html).
Gap audit (2026-12-09, about 150 items): `audit/A-shell-operations.md`,
`audit/B-guests-reports-org.md`, `audit/C-settings-restaurant-capacity.md`,
`audit/D-settings-guest-comms.md`. FEAT-023 (the quick panel) came first.

## v2.0 decision update (2026-12-09)

Register DR-161 applies and overrides the audit texts where they differ. The
prototype is the specification for look and behaviour. Earlier choices that
differ are reversed: DR-27 and DR-116 (slide-overs with Save → docked right
panes with autosave), DR-121 (black accent → olive `#7D7B57`), DR-73 (settings
left out), DR-74 (plain-text e-mail), DR-111 (b, c) (tag colours and
descriptions hidden). The rules of CLAUDE.md § 7 stay; where the prototype
would break one, the screen is built and the unsafe part is done the safe way:

- **PINs** stay hashed. The prototype's PIN field becomes "Set a new PIN",
  shown once.
- **Integrations are inbound only.** Outbound parts (POS bills, replies to
  reviews on Google, Instagram, TheFork, payment providers) are built as
  screens with their switch off and the reason shown.
- **Delete** of a guest anonymises. Delete of a reservation cancels it and
  hides it (it stays in the history).
- **Autosave** sends each change as its own version-checked, idempotent,
  audited request; a conflict reloads and says so.
- Our extras the prototype lacks (head office, imports, message log, admin
  console, optimizer cards, PIN switch) stay, placed where they do not change
  the prototype's look.

## Work packages (status kept current here)

| # | Package | Status |
|---|---|---|
| P1 | Shell: olive accent, top bar (location left, trial badge, Help, bell, name + role), flat rail with badges (Today, Bookings, Assign, Tables, POS, Waiting list, Guests, Messages, Reports, Settings), no second-level panel or breadcrumb bar outside Settings, labels; small bugs (report empty text twice, POS card clipped, widget tab overflow, e-mail texts `change` and `review_request` not editable) | done (2026-12-09) |
| P2 | Bookings toolbar and matrix: Day/Week/Month switch, date picker with relative label, expanding search, Filters popover (view, orientation, counts), full-screen planning, "N without table" pill; blocks in the type colour, icons (offer, note, tag, seated), turnaround stripe, legend, zone in-use count, undo after a move, table swap, vertical matrix, slot step | done (2026-12-09; part 1 toolbar and blocks, part 2 table swap, vertical matrix, list rows) |
| P3 | Week and Month views with a per-day summary endpoint | done (2026-12-09) |
| P4 | Docked right pane with empty state and fold rail; autosave pattern; used on Assign, Tables, Waiting list, Guests, Messages, Staff and every settings list | done (2026-12-09; the pane and fold rail on Assign, Tables, Waiting list, Guests and every settings list including Staff; Messages in P12, autosave per editor in P5, P8, P9, P11) |
| P5 | Reservation editor: tabs General / Guest / History, chips for table/status/visit/phase/source/tags, ± steppers, autosave, Message / Resend confirmation / To waiting list / Delete, reminder line, guest history, agreements and benefits | part 1 done (2026-12-09: tabs, chips, steppers, autosave, header, Guest tab); part 2 done (2026-12-09: resend confirmation, to waiting list, delete as cancel-and-hide, reminder line); part 3 done (2026-12-09: agreements and benefits) |
| P6 | Guests: table with visits, last visit, tags; profile editor with tags, team note, visit history, invoice details, delete (anonymise) | done (2026-12-09) |
| P7 | Today: date picker, setup banner, 5 KPI tiles, occupancy details card, six more charts | done (2026-12-09; the setup banner moves to P10 with the setup steps) |
| P8 | Settings, restaurant and capacity: nav order and labels; General parts list; Opening hours (channels, capacity, copy, +1, closing days with name, part-day, widget notice, note); Bookability calendar and exceptions; Tables & zones tabs with combinations; Length of stay grid and custom rules; Arrival week grid; Reservation rules parts | done (part 1, 2026-12-09: Tables & zones tabs, combinations editor, priority, shape, inline switches, autosave; booking priority not yet used by the engine, DR-163 · part 2, 2026-12-09: Opening hours — services per day, Close/Open per day, last seating, service editor with channels, limit and copy, closing days with name, part-day, widget notice and note (backend) — and Bookability — exceptions list, availability calendar, exception editor · part 3, 2026-12-09: Length of stay — 1–14 grid, min–max ranges, custom rules, bulk change, explanation — and Arrival management — upper limit, week grid, window editor with copy · part 4, 2026-12-09: General and Reservation rules as parts lists with summaries, per-zone overbooking margin, settings this version lacks labelled "Not available yet" (DR-161 u)) |
| P9 | Settings, guest and communication: tag catalogues with colour and description; phases; offers; Booking Experiences; Menus (PDF); widget overview and editor details; E-mails list, own templates, no-show e-mail, test to myself | done (2026-12-09; part 1: guest and reservation tags with colour, explanation, active switch, usage lists, autosave; DR-161 v · part 2, 2026-12-09: phases in fixed groups, explanation, editor with where it appears, autosave; DR-161 w · part 3, 2026-12-09: offers with month counts, row switches, problems banner, usage, archive, autosave; DR-161 x · part 4, 2026-12-09: Booking Experiences with the header switch, reward phrases, row switches, explanation, autosave, results; DR-161 y · part 5, 2026-12-09: booking widget overview, widget editor as its own entry; DR-161 z · part 6: E-mails list and docked autosaving editor; own templates, no-show e-mail and test-send not built, DR-161 aa · part 7: Menus with PDF upload, virus scan, publishing, booking-page buttons and monthly opens; DR-161 ab · part 8: reservation types with today's counts, explanation, autosaving editor, today's list; DR-161 ac) |
| P10 | New screens: Setup steps (5, kept on the server), Integrations overview, More from Guestit, Reviews, POS | done (part 1, 2026-12-09: the five setup steps on the server, the Getting started screen, the badge, the home banner; DR-161 ad · part 2: Integrations overview with real states, More from Guestit, the Google crumb; DR-161 ae · part 3: Reviews collected through the review request, the guest review page, Settings → Reviews, the Today tile; DR-161 af · part 4: the kitchen-screen link; the simulated Kassa screen not built; DR-161 ag) |
| P11 | Staff: add (invite), active switch, edit, delete, new PIN | done (2026-12-09: the v48 list with the Active switch and "no PIN", the autosaving editor, a new PIN shown once, Delete with a confirmation, the invitation; membership status `suspended`; DR-161 ah) |
| P12 | Reports and Messages: right pane, export, segmented periods, type colours; conversation pane, quick replies, linked reservation | done (2026-12-10; DR-161 ai, aj) |

Each package is committed on its own (`FEAT-024 Pn: …`) on branch
`feature/FEAT-024-prototype-parity`, with tests, and `DEVELOPMENT-STATUS.md`
says which packages are done.
