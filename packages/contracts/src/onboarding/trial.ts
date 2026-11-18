import { z } from 'zod';

/**
 * The trial of an organisation (block B28a; decisions B5, B9;
 * docs/database/DATA-MODEL.md § TrialState; register DR-81). A self-registered
 * organisation starts `trial` when its address is verified; every other
 * organisation is `active`. Block B28b moves the states over time: `trial`
 * → `grace` at the trial's end → `read_only` at the grace period's end →
 * `deletion_scheduled` when the deletion date passes → `deleted` only when
 * the deletion job is switched on (register DR-81 b, DR-83).
 */

/** Trial length and the periods after it (decisions B5, B9). */
export const TRIAL_DAYS = 30;
export const GRACE_DAYS = 7;
export const DELETION_AFTER_GRACE_DAYS = 90;

/**
 * The notices to an organisation's administrators (block B28b; DR-83 b), each
 * sent once: days before the trial ends, when grace and read-only start, and
 * days before deletion (only while the deletion job is switched on).
 */
export const TRIAL_ENDING_NOTICE_DAYS = 7;
export const DELETION_NOTICE_DAYS = [30, 7] as const;
export const TrialNotice = z.enum(['trial_ending', 'grace_started', 'read_only_started', 'deletion_30', 'deletion_7']);
export type TrialNotice = z.infer<typeof TrialNotice>;

/** States in which staff may read but not change and public booking is closed (DR-83 a). */
export const READ_ONLY_TRIAL_STATES = ['read_only', 'deletion_scheduled', 'deleted'] as const;
/** States a platform_admin can still convert to a customer. */
export const CONVERTIBLE_TRIAL_STATES = ['trial', 'grace', 'read_only', 'deletion_scheduled'] as const;

/** Error codes of the trial lifecycle (block B28b). */
export const TrialErrorCode = z.enum(['TRIAL_READ_ONLY', 'TRIAL_NOT_CONVERTIBLE', 'PUBLIC_BOOKING_CLOSED']);

export const TrialStateName = z.enum(['trial', 'grace', 'read_only', 'active', 'deletion_scheduled', 'deleted']);
export type TrialStateName = z.infer<typeof TrialStateName>;

/** A trial in the staff app (GET /me): only organisations that are not `active`. */
export const MeTrial = z.object({
  organisationId: z.uuid(),
  state: TrialStateName,
  trialEndsAt: z.iso.datetime({ offset: true }),
  graceEndsAt: z.iso.datetime({ offset: true }),
});
export type MeTrial = z.infer<typeof MeTrial>;

/** The trial of an organisation in the Guestit Admin console. */
export const AdminTrial = z.object({
  state: TrialStateName,
  trialEndsAt: z.iso.datetime({ offset: true }).nullable(),
  graceEndsAt: z.iso.datetime({ offset: true }).nullable(),
  deletionDueAt: z.iso.datetime({ offset: true }).nullable(),
  convertedAt: z.iso.datetime({ offset: true }).nullable(),
  /** A self-registered restaurant created although it resembled an existing one (DR-81 c). */
  duplicateReason: z.string().nullable(),
  version: z.int().min(1),
});
export type AdminTrial = z.infer<typeof AdminTrial>;

/** POST /admin/organisations/:o/convert (trial.convert, step-up): the version last read. */
export const ConvertTrialRequest = z.strictObject({ version: z.int().min(1) });
export type ConvertTrialRequest = z.infer<typeof ConvertTrialRequest>;
