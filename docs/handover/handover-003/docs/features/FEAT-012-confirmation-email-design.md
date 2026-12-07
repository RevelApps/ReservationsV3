# FEAT-012 — Confirmation e-mail designed independently of the widget

Status: specified 2026-12-03 · handover-003
Reference: Widget editor → preview switch "Confirmation email"; screenshots `11-widgeteditor-mail-1440.png`, `24-widget-deutsch-mail.png`.

## Behaviour
1. The widget editor has a target switch: **Widget** / **Confirmation e-mail**. Settings shown in the editor apply only to the selected target.
2. The e-mail has its **own** logo, logo height, logo background, header bar and centring. Changing the widget logo size must not change the e-mail and vice versa. Colours and font are shared with the widget design.
3. E-mail content: optional custom heading and body text (empty = default text), the reservation details (date, time, party size, type, note), and an optional promotion card (photo, title, text, button with link).
4. **Always present, cannot be switched off:** the buttons **Change reservation** and **Cancel**. Cancel is red with white text. They link to the existing guest self-service pages.
5. The e-mail is sent in the guest's language (FEAT-019).
6. Draft / publish works as in FEAT-011 (one publish action covers widget and e-mail design).

## Acceptance criteria
- AC-1 Setting the e-mail logo height to a different value than the widget's keeps both values after reload.
- AC-2 A sent confirmation e-mail (staging mail catcher) contains both self-service buttons with working signed links, whatever the configuration.
- AC-3 Empty custom texts fall back to the default texts in the guest's language.
- AC-4 The promotion card appears only when switched on and complete.
- AC-5 The rendered e-mail passes a check in at least Gmail web, Apple Mail and Outlook web (manual check recorded in the pull request).
