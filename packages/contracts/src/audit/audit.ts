import { z } from 'zod';

/**
 * Audit search (block B07; AUDIT-002; docs/api/API-CONTRACT.md):
 * GET /orgs/:orgId/audit?entity&actor&locationId&from&to&limit&cursor.
 * Permission `audit.read`. A user with organisation-wide audit.read sees every
 * event of the organisation; one with audit.read at some locations sees only
 * the events of those locations, never organisation-level events (product
 * owner 2026-11-13, register DR-48). Newest first; the window defaults to
 * the last 30 days and may span at most 366 days (partition pruning).
 */
const Instant = z.iso.datetime({ offset: true });

export const AUDIT_PAGE_DEFAULT = 50;
export const AUDIT_PAGE_MAX = 200;
export const AUDIT_WINDOW_DEFAULT_DAYS = 30;
export const AUDIT_WINDOW_MAX_DAYS = 366;

export const AuditQuery = z.strictObject({
  /** Events about this entity (its id). */
  entity: z.uuid().optional(),
  /** Events by this actor (a user id). */
  actor: z.uuid().optional(),
  locationId: z.uuid().optional(),
  from: Instant.optional(),
  to: Instant.optional(),
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).optional(),
  /** The `nextCursor` of the previous page. */
  cursor: z.string().min(1).max(200).optional(),
});
export type AuditQuery = z.infer<typeof AuditQuery>;

export const AuditActorType = z.enum(['staff', 'guest', 'system', 'import']);

/** How a staff actor reached the change (block B22c; DR-75 b); null for other actors and older rows. */
export const AuditActorScope = z.enum(['location', 'organisation', 'platform']);

export const AuditEvent = z.object({
  id: z.uuid(),
  occurredAt: Instant,
  action: z.string(),
  actorType: AuditActorType,
  actorId: z.uuid().nullable(),
  /** `organisation`: through an organisation-wide membership (HQ). */
  actorScope: AuditActorScope.nullable(),
  locationId: z.uuid().nullable(),
  entityType: z.string().nullable(),
  entityId: z.uuid().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  reason: z.string().nullable(),
  correlationId: z.string().nullable(),
});
export type AuditEvent = z.infer<typeof AuditEvent>;

export const AuditPage = z.object({
  items: z.array(AuditEvent),
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type AuditPage = z.infer<typeof AuditPage>;
