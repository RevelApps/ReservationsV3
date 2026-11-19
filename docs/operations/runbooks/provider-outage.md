# Provider outage

**Use when** an outside service fails: email, SMS, the malware scanner, the
external restaurant data, or a POS. Alerts: `notification-send-failures`,
`attachment-scan-failed`, `scanner-backlog`, `external-sync-failed`.

**Principle:** a provider outage never undoes or blocks a reservation
(notifications never undo a reservation; integrations are inbound only).
Work continues; what failed is retried or visible.

| Provider | What happens during the outage | What to do |
|---|---|---|
| Email (`EMAIL_PROVIDER`) | send jobs retry with back-off, then dead-letter and alert; the reservation stays confirmed; the notification log shows `failed` | check the provider's status page. Messages that ended `failed` are not sent again — V1 has no re-send action; the notification log (per reservation) shows them, and the restaurant contacts those guests itself |
| SMS (`MESSAGING_PROVIDER`) | as email; SMS is off in production until DR-06 | as email |
| Malware scanner (`MALWARE_SCANNER_URL`) | uploads stay in quarantine and cannot be opened; scan jobs retry for about a day, then the file is `failed` | restore the scanner (it is ours, `DEPLOYMENT-AND-OPERATIONS.md` § Topology); files that ended `failed` are uploaded again by the restaurant |
| External restaurant data (`EXTERNAL_DATA`) | the hourly sync fails; imported data stays and shows its last success | nothing urgent; if it lasts a day, inform the restaurants that use it. To stop the attempts: `EXTERNAL_DATA=off` |
| POS walk-ins (`POS_WALKINS`) | the POS cannot deliver; walk-ins are entered by hand | nothing on our side; a POS retries its own deliveries |

## Check
The alert stops; the queue of failed jobs no longer grows; the next send,
scan or sync succeeds.

## Record
Provider, start and end, what was delayed or failed, what was re-sent.
