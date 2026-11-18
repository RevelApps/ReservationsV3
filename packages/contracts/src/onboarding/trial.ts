import { z } from 'zod';

/**
 * The trial of an organisation (block B28a; decisions B5, B9;
 * docs/database/DATA-MODEL.md § TrialState; register DR-81). A self-registered
 * organisation starts `trial` when its address is verified; every other
 * organisation is `active`. Block B28b moves the states over time.
 */

/** Trial length and the periods after it (decisions B5, B9). */
export const TRIAL_DAYS = 30;
export const GRACE_DAYS = 7;
export const DELETION_AFTER_GRACE_DAYS = 90;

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
