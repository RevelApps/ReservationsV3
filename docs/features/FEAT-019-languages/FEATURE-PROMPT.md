# FEAT-019 — Four languages; the guest chooses

> Handover-003 `FEAT-019`. Copied from `../../handover/handover-003/docs/features/FEAT-019-languages.md`; decisions on 2026-12-03 in the register (DR-132 to DR-147) override this text where they differ. The handover IDs FEAT-010, FEAT-011 and FEAT-012 inside the text mean FEAT-020, FEAT-021 and FEAT-022.


Status: specified 2026-12-03 · handover-003 · **changes decisions B18 / T15 / T17** (was: Dutch and English)
Reference: user menu → language; widget footer NL · EN · DE · FR; `reference-demo/i18n/*.json`; screenshots `14`–`16`, `19`–`24`.

## v2.0 decision update (2026-12-03)

Handed over in handover-003 and approved by the product owner on 2026-12-03 ("do everything as on this new handover"). These register decisions apply and override the text below where they differ: DR-138 (decisions B7, B18, T17 and block B16 change; ICU plurals; location default language; switch in the user menu; change and review-request messages in scope), DR-132 (native DE/FR review before release).

## Decision (product owner, 3 December 2026)
Guestit Book supports **Dutch, English, German and French**, and **the guest chooses the language**.

## Behaviour
1. **Staff app**: language switch in the user menu with the four languages, each written in its own language. Stored per user; default = the location's default language. Changing it re-renders without losing the current screen or unsaved form input.
2. **Guest widget and guest pages** (booking, change, cancel, waiting list): a visible language choice NL · EN · DE · FR. Initial language: `lang` parameter of the embed → browser language if supported → location default.
3. **Messages to the guest** (confirmation, reminder, change, cancellation, waiting list, review request; e-mail and text) are sent in the language the guest chose; it is stored on the reservation and on the guest profile.
4. **Restaurant-authored texts** (package names and descriptions, custom widget and e-mail texts, offers, menus): the restaurant can enter a translation per language; a missing translation falls back to the location's default language. Nothing is machine-translated silently.
5. Dates, times, numbers and currency are formatted with the locale of the active language (for example German "6. Dezember", French "6 décembre").
6. Sign-in and account pages are available in the same four languages.
7. Exports (CSV) use the staff member's language for headers.

## Implementation rules
- Use keyed message catalogues (block B16), one per language, with ICU plurals. **Do not copy the prototype's approach** (it rewrites rendered Dutch text). No user-visible string may be hard-coded.
- The prototype's `i18n/en.json`, `de.json` and `fr.json` (Dutch text → translation, about 1,740 entries each) are a **glossary to start from**. German and French were written in one pass and **have not been reviewed by a native speaker**; a review is required before release.
- A CI check fails on missing keys in any language.
- Layout must hold with the longest language (see FEAT-018 AC-1).

## Acceptance criteria
- AC-1 Every staff screen and every guest page renders in the four languages with no untranslated key (automated check).
- AC-2 A guest who books in French receives the confirmation and the reminder in French; staff see the language on the reservation.
- AC-3 A package without a German description shows the default-language description in the German widget.
- AC-4 Switching the staff language keeps the current screen and open panel.
- AC-5 The decision register and block B16 are updated to four languages.
