# Secret rotation

**Use when** a secret may have leaked, a person with access leaves, or on the
yearly schedule. Secrets live only in the secret store of each environment,
never in the repository (`DEPLOYMENT-AND-OPERATIONS.md` § Configuration).

| Secret | Effect of rotating | Steps |
|---|---|---|
| `DATABASE_URL` / `DATABASE_MIGRATION_URL` passwords | none for users | set a new password on the login, update the secret, restart api and worker one instance at a time |
| `ATTACHMENT_LINK_SECRET` | open download links (5 minutes) stop working | new random value (≥ 32 characters), restart api |
| `GIFT_CARD_CODE_SECRET` | every sold gift card code stops being found (lookup answers 404) | **do not rotate** while cards are valid; only after a leak, with a re-keying plan agreed with the product owner (FEAT-025) |
| `MESSAGING_WEBHOOK_SECRET`, `EMAIL_WEBHOOK_SECRET` | webhooks with the old signature are refused | rotate at the provider and here at the same time |
| `ENCRYPTION_KEY` | stored POS signing secrets become unreadable: those connections answer 401 until the restaurant issues a new secret; the voucher of every sold gift card can no longer be resent or printed (redeeming still works) | only when it leaked; plan with the restaurants that use a POS |
| Provider API keys (email, SMS, storage, AI) | none if done in order | create the new key at the provider, update the secret, restart, then revoke the old key |
| Error-monitoring DSN | none | new DSN at the vendor, update, restart api and worker |
| A person's access | they can no longer act for the restaurant | an organisation administrator revokes their membership (users screen; `DELETE /memberships/{id}`); a password reset through the forgot-password link ends every session of that account |

After any rotation because of a leak: `incident-response.md` (security).

## Check
api and worker start (an invalid or short secret stops start-up with a clear
message); the affected feature works.

## Record
Which secret, why, when, who — never the value.
