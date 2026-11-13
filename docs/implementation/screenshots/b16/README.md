# Block B16 screenshots

Screenshots of every screen block B16 adds, in Dutch (`.nl.png`) and English
(`.en.png`), for the product owner's visual review (register DR-28). They are
made from the built web app against the real api on a throwaway database with
fixture people (no real names or addresses), 1440 × 900:

```
E2E_SCREENSHOTS=1 npm run test:e2e
```

| File | Screen |
|---|---|
| `01-sign-in` | Sign in with email and password |
| `02-forgot-password` | Forgot password |
| `03-reset-password` | New password from the emailed link |
| `04-accept-invitation` | Accept an invitation |
| `05-pin-not-trusted` | PIN screen on a device that is not trusted |
| `06-select-location` | "Where are you working today?" for an organisation administrator |
| `07-day-view-empty` | Workspace shell with the empty day view |
| `08-location-switch-open` | Location switch opened |
| `09-user-menu-open` | User menu opened |
| `10-account` | My account |
| `11-step-up-inline` | Inline step-up while trusting this device |
| `12-pin-switch` | PIN switch on a trusted device |
| `13-not-found` | Page not found |
