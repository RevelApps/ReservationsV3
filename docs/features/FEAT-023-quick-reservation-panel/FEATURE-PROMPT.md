# FEAT-023 — Quick "New reservation" panel, as in the prototype

Status: specified 2026-12-09 · approved by the product owner on 2026-12-09
("everything on our app has to match this netlify version")
Reference: prototype v48 (`../../handover/handover-003/reference-demo/reserveringen.html`,
the same file as https://guestit-reservations.netlify.app/reserveringen.html),
function `qpHTML` and helpers (`GB-QUICK`, `GB-V12`); changelog
`../../handover/handover-003/reference-demo/CHANGELOG-NL.md`, entry
2026-12-01 "snelle Nieuwe reservering".

This is the first feature of the prototype-parity work (register DR-160). The
prototype is the reference for behaviour and look; it is never copied (no code,
no translation layer, no simulated sign-in). The server keeps deciding
availability, capacity, the table and permissions.


## v2.0 decision update (2026-12-09)

Approved by the product owner on 2026-12-09. Register DR-160 applies and overrides the text below where they differ: phone required in the panel only (c); the automatic table never overbooks (d).

## Behaviour

1. **Opening.** "+ Reservation" in the Bookings toolbar, a tap on an empty slot
   in the time matrix and a tap on a time in the time header open a floating
   panel at the right edge of the planner — not the full editor and without a
   dark layer: the planner stays visible and usable. The phone version keeps
   its full-screen editor (FEAT-017).
2. **While the panel is open**, a tap on another empty slot moves only the
   draft's date, time and table; everything already typed stays. Escape closes
   the panel; a close button (×) closes it without saving. Nothing is stored
   until Save.
3. **Top row**: close (×) · a Walk-in / Reservation switch (Walk-in only when
   walk-ins are on and the user may place one; it closes the panel and opens
   the existing walk-in flow) · **Save**.
4. **Type**: a full-width picker coloured in the reservation type's colour
   ("No type" in dark grey). Types not offered on the chosen date are listed
   but disabled with "only <days>"; times outside a chosen type's windows are
   disabled in the time list with "not for <type>". The server still checks
   (FEAT-020).
5. **Date and time**: two pickers on one row. Date: today ("Today · Thu 9
   Dec"), tomorrow ("Tomorrow · …") and the next 26 days; a date outside that
   range that the draft already has is added at the top. Time: only times
   inside a service of that date, in the location's slot step; the default is
   the next time inside a service (never a closed time).
6. **Persons**: − / count / +, default 2.
7. **Status line** under persons, always visible and announced politely:
   `17:30–19:30 · table T4 (automatic)`, or `· no table free, assigning can be
   done later`, or `· table assigned later`, or the server's reason why this
   time cannot be booked. The end time comes from the location's stay rules.
8. **Salutation**: four toggle buttons Mr / Mrs / Fam. / Company (none chosen
   by default; a second tap clears). **Company** shows a "Company name" field
   (required while Company is chosen) and adds "Business invoice" under
   Advanced.
9. **Name**: First name (optional) and **Last name (required)** side by side.
   From 2 characters in the last name, up to 5 existing guests of the
   organisation are suggested (matching name, e-mail prefix or ≥ 4 digits of
   the phone), most visits first, each with phone, e-mail, visits and labels.
   Choosing one fills name, phone and e-mail, links the guest and shows a card
   "Existing guest · N visits · labels" plus the guest note (e.g. an allergy).
   Editing the name afterwards unlinks the guest.
10. **Phone (required)** and **E-mail (optional)**. Save with a missing last
    name, company name or phone (fewer than 8 digits) keeps the panel open,
    marks the field red, says why and puts the cursor there.
11. **Advanced** (collapsed; its summary shows a chip such as `table T4 ·
    automatic · note · 1 attachment · business invoice`):
    - **Table**: "Automatic · T4" (default: the best table the server finds
      for this date, time, party and type, re-chosen whenever those change),
      up to 8 tables that fit, and "No table · assign later". Choosing a table
      ends the automatic choice. With no table free the server keeps the
      booking without a table only while the zone has room; otherwise it
      refuses (never an overbooking).
    - **Note** ("For example allergy, birthday, high chair").
    - **Add attachment** (FEAT-005 rules; uploaded after the reservation is
      saved).
    - With Company: a **Business invoice** switch showing the invoice fields
      of FEAT-006, pre-filled with company name, e-mail and contact.
    - **Open all options**: switches to the existing full editor with
      everything typed so far.
12. **Save** creates the reservation through the existing create endpoint
    (idempotent, audited, server-checked). A refusal (time taken, outside
    service, type not offered) keeps the panel open with the server's reason.
    Success closes the panel, announces the result and shows the new block.
13. **Names as the team sees them** everywhere a reservation name is shown
    (matrix block, list, editor title, floor overview): `Mrs Bakker`,
    `Fam. de Vries`, `Aegon (Jan Jansen)` for a company; without a salutation
    the name as it is.
14. All texts in nl, en, de and fr.

## Acceptance criteria

- AC-1 "+ Reservation", a tap on an empty slot and a tap on a time in the
  header open the floating panel; the planner stays usable; Escape closes it.
- AC-2 With the panel open, a tap on another slot changes only date, time and
  table; typed fields stay.
- AC-3 A reservation saved with salutation, first name, last name, company,
  phone, e-mail, type, note and an automatic table is stored with all of them,
  and the matrix shows the composed name.
- AC-4 Typing 2 characters of an existing guest's name suggests that guest;
  choosing them links the reservation to that profile (no duplicate profile).
- AC-5 Missing last name or phone blocks Save in the panel. The API and the
  full editor keep the phone optional, as the prototype's full editor does
  (DR-160 c); the online booking page is unchanged.
- AC-6 "Automatic" picks the best table the server's engine finds. When no
  table may be proposed but the zone still has room, the reservation is saved
  without a table; when the zone is full the server refuses it (409, no
  overbooking) and the panel stays open with the reason (DR-160 d).
- AC-7 "Open all options" opens the full editor with the draft's values.
- AC-8 Keyboard only and a screen reader can complete AC-3 (dialog name,
  labelled fields, live status line).
