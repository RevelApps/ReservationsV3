# Onboarding a Guestit Admin

**Use when** a person needs Guestit Admin rights (the `platform_admin` role:
the Guestit Admin console, decision B4), or loses them. Keep the number of
admins strictly limited (`../../security/AUTHORIZATION-MATRIX.md`). Block B26,
register DR-110.

The application cannot change these rights; an operator runs a command with
the **migration connection** (`DATABASE_MIGRATION_URL`). Every change writes
the platform audit trail (`platform.admin_granted`, `platform.admin_revoked`)
with the operator and the reason.

## Grant
1. The person has a Guestit account: an invitation they accepted, or a
   sign-up. The command never creates accounts or passwords.
2. Written agreement of the product owner, naming the person and why.
3. Run, from a checkout of the released version:
   ```
   DATABASE_MIGRATION_URL=… npm run admin:grant -- --email <address> --operator "<your name>" --reason "<why>"
   ```
   It prints `granted (account <id>)`, or `already_admin` when nothing was
   needed. It refuses an unknown or disabled account, and a reason shorter
   than 10 characters.
4. The person signs in again; the Guestit Admin console appears. Sensitive
   console actions ask for step-up. A second factor for these accounts is
   still open (DR-17).

## Revoke
```
DATABASE_MIGRATION_URL=… npm run admin:revoke -- --email <address> --operator "<your name>" --reason "<why>"
```
Prints `revoked` or `not_admin`. The last Guestit Admin cannot be revoked:
grant a successor first. The person's open sessions lose console access at
once (permissions are checked on every request).

## Check
`SELECT action, occurred_at, reason FROM platform_audit_event WHERE action LIKE 'platform.admin_%' ORDER BY occurred_at DESC LIMIT 5;`

## Record
Who, granted or revoked, by whom, why, the product owner's agreement.
