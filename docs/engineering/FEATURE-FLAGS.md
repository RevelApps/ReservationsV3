# Feature flags

Flags exist for controlled rollout, not for permanent postponement.

## Every flag has

| Field | Meaning |
|---|---|
| `key` | for example `reservations.optimizer.recommendations` |
| Owner | person or role allowed to change it |
| Purpose | internal test · per-location rollout · progressive rollout · kill switch |
| Default state | what applies without configuration (usually **off**) |
| Scope | platform · organisation · location |
| Removal condition | when do the flag *and* the old code disappear? |
| Expiry date | the deadline for that removal |

## Expected flags in V1

| Flag | Purpose | Default | Remove when |
|---|---|---|---|
| `reservations.optimizer.recommendations` | enable the optimizer per location | off | after baseline measurement and sign-off per location |
| `reservations.import.ai_mapping` | AI mapping during import | on | stays; kill switch for provider problems. Since block B23 it is the worker's `AI_PROVIDER`: unset or `off` switches the AI layer off and the mapping is manual; no real provider until DR-23 (register DR-101) |
| `reservations.sms` | SMS to guests for a location | off | stays; per-restaurant setting (decision B18). Since block B36 an SMS is sent only with a messaging provider configured (`MESSAGING_PROVIDER`, off in production until DR-06) and when the guest has not opted out (register DR-100) |
| `reservations.pos_walkins` | import POS walk-in events for a location | off | after the provider is verified (register DR-03). Since block B35 it is the environment switch `POS_WALKINS=on` of the api (register DR-99 a) |
| `reservations.external_data` | import from the third-party restaurant API | off | after the API is verified (register DR-02). Since block B34 it is the environment switch `EXTERNAL_DATA=on` of the api and the worker (register DR-98 d) |
| `reservations.predictions` | show predictions | off | after calibration per location |

There is deliberately no flag that sends unmasked personal identifiers to an
AI provider (decision B12), and no flag for an automatic optimizer mode
(decision B11).

## Rules

- A flag without an owner or removal condition is a finding (MINOR).
- Kill switches can **always** be flipped in production without a deploy.
- Removing a flag means removing the dead path too; a flag living past its
  expiry becomes an issue.
- Flags never bypass security: a disabled flag may never skip an authorization
  check.
