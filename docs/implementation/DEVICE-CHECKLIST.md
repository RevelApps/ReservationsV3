# Device and browser checklist

Block B26 (register DR-25, DR-106 d). Automated: the end-to-end suite runs on
Chromium in every pull request and on Chromium, Firefox, WebKit (Safari's
engine) and the installed Chrome and Edge before release
(`npm run test:e2e:browsers`). What automation cannot show is checked by hand
on real devices against **staging**, as a launch step
(`../operations/GO-NO-GO.md`). Record per row: PASS / FAIL, device, OS and
browser version, tester, date.

## Devices
| # | Device | Browser | Orientation | Main users |
|---|---|---|---|---|
| D1 | iPad (current iPadOS) | Safari | landscape | host stand, floor |
| D2 | iPad (one major iPadOS version older) | Safari | landscape | host stand |
| D3 | iPhone (current iOS) | Safari | portrait | guests, managers on the go |
| D4 | Android phone | Chrome | portrait | guests |
| D5 | Windows laptop | Edge | — | office, HQ |
| D6 | Mac | Safari | — | office, HQ |
| D7 | Mac or Windows | Firefox | — | office |

## Staff app (D1, D2, D5, D6, D7; D3 for the 390 px layout)
- [ ] Sign in; the language switch; sign out.
- [ ] Trust the device, then switch person with a PIN; 5 wrong PINs disable
      PIN switching for that person on that device.
- [ ] Day view with a busy service: scrolling, the header pills wrap at
      1024 px (DR-104), no horizontal page scroll.
- [ ] Time matrix: drag a reservation to another time and table, resize its
      stay — by touch on D1/D2 (never automated: register DR-25).
- [ ] Walk-in in three taps from the floor overview.
- [ ] "To be assigned" list: one tap with undo; lock a table.
- [ ] Attachments: take a photo with the camera (D1, D3); **paste a
      screenshot from the clipboard** in Safari, Edge and Firefox (the
      automated test cannot use Firefox's real clipboard); open it after the
      scan; delete it.
- [ ] On-screen keyboard does not hide the field being typed in (D1, D3).
- [ ] Rotation from landscape to portrait and back keeps the screen usable.
- [ ] A tablet that went to sleep for an hour: the session continues or asks
      to sign in again; nothing is lost silently.

## Public booking pages (D3, D4, D1, D6)
- [ ] Book a table: date, time, party size, details; the confirmation email
      arrives and its manage link opens on the same phone.
- [ ] Cancel through the manage link before and after the deadline.
- [ ] A large party sends a request without a table.
- [ ] The captcha challenge, when triggered, can be completed on a phone.
- [ ] Dutch and English, chosen from the browser's language.
- [ ] Zoom to 200 %: still usable; VoiceOver (D3) reads the form labels.
- [ ] Contrast: text and buttons meet WCAG AA (4.5:1 for text) in the
      default style and in each style preset, checked with a contrast tool on
      the staff screens and the booking page (no automated test measures it).

## Time and daylight saving (staging, any device)
- [ ] A service past midnight shows its late arrivals in the right service.
- [ ] A booking on the last Sunday of March and of October (both DST
      transitions): a non-existent time is refused; an ambiguous one asks
      which occurrence (ADR 0016).
