# Authorization matrix

Authentication says **who** you are (`AUTHENTICATION.md`); authorization says
**what** you may do. Permissions are capability-based; roles are bundles. The
backend authorizes every action; hiding something in the frontend is never
sufficient.

## Scopes

| Scope | Meaning |
|---|---|
| `own_location` | the location of the membership |
| `selected_locations` | an explicit list of locations within the organisation |
| `organisation` | all locations of the organisation |
| `platform` | all organisations (Guestit internal only) |

## Standard roles

| Role | For whom | Scope | Core |
|---|---|---|---|
| `host` | host staff | own_location | run the day, not configure |
| `reservation_manager` | shift lead | own_location | plus adjusting capacity and overbooking |
| `location_manager` | location manager | own_location | plus settings, team, import |
| `organisation_admin` | HQ administration | organisation | all locations, HQ configuration |
| `read_only` | trainee, accountant | own_location or organisation | read only |
| `support` | Guestit support | platform, temporary and audited | read plus limited assist actions |
| `platform_admin` | Guestit internal | platform | everything, a strictly limited number of people |

An organisation may compose its own roles from the same permissions.

## Matrix (role × permission)

Legend: ● = allowed · ○ = not allowed · ◐ = allowed with a reason (audit
mandatory)

| Permission | host | reservation_manager | location_manager | organisation_admin | read_only | support | platform_admin |
|---|---|---|---|---|---|---|---|
| `reservation.read` | ● | ● | ● | ● | ● | ● | ● |
| `reservation.create` | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.modify` | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.cancel` | ● | ● | ● | ● | ○ | ○ | ● |
| `reservation.overbook` | ○ | ◐ | ◐ | ◐ | ○ | ○ | ◐ |
| `table.assign` | ● | ● | ● | ● | ○ | ○ | ● |
| `capacity.modify` | ○ | ● | ● | ● | ○ | ○ | ● |
| `settings.modify` | ○ | ○ | ● | ● | ○ | ○ | ● |
| `guest.read` | ● | ● | ● | ● | ● | ● | ● |
| `guest.modify` | ● | ● | ● | ● | ○ | ○ | ● |
| `guest.export` | ○ | ○ | ● | ● | ○ | ○ | ◐ |
| `guest.merge` | ○ | ○ | ● | ● | ○ | ○ | ◐ |
| `table.lock` | ● | ● | ● | ● | ○ | ○ | ● |
| `optimizer.configure` | ○ | ○ | ● | ● | ○ | ○ | ● |
| `prediction.read` | ● | ● | ● | ● | ● | ● | ● |
| `import.execute` | ○ | ○ | ● | ● | ○ | ○ | ● |
| `user.manage` | ○ | ○ | ● | ● | ○ | ○ | ● |
| `location.manage` | ○ | ○ | ○ | ● | ○ | ○ | ● |
| `report.read` | ● | ● | ● | ● | ● | ● | ● |
| `audit.read` | ○ | ○ | ● | ● | ○ | ● | ● |

`guest.merge` covers merging guest profiles, including when an import
proposes one: the import never performs an uncertain merge by itself.
`table.lock` fixes a table assignment so the optimizer cannot move it.
`optimizer.configure` controls weights, cutoff and the mode (advice or
automatic) per location.

Scope per role applies on top of the permission: a `location_manager` with
`settings.modify` may change only their **own** location; an
`organisation_admin` may change every location of that organisation.

## Enforcement in code

- Every protected route declares its permission and scope; a route without a
  declaration fails the automated route scan (B06).
- The check happens **before** loading the object; out of scope returns 404.
- Effective permissions are cached per session and invalidated immediately on
  a role or membership change.
- Role or scope sent in the request body is ignored (no mass assignment).

## Support access

`support` is time-bound (maximum 8 hours), requires a reason, is fully
audited, and never grants `settings.modify` or `guest.export` without an
explicit, separately audited elevation.

## Audit

Every permission change writes `auth.role_changed` with before/after. Every
use of a `◐` permission writes its own record including the reason.
