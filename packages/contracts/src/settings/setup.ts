import { z } from 'zod';

/**
 * FEAT-024 P10 (prototype v48 `SCR.setup`; register DR-161 ad): the five
 * setup steps of a location, in the prototype's order. `zones`, `hours` and
 * `users` are worked out by the server from the location's data; `widget`
 * and `emails` are marked by hand (`manual`).
 */
export const SetupStepKey = z.enum(['zones', 'hours', 'widget', 'emails', 'users']);
export type SetupStepKey = z.infer<typeof SetupStepKey>;

/** The steps the restaurant marks as done itself. */
export const MANUAL_SETUP_STEPS = ['widget', 'emails'] as const satisfies readonly SetupStepKey[];
export const ManualSetupStep = z.enum(MANUAL_SETUP_STEPS);
export type ManualSetupStep = z.infer<typeof ManualSetupStep>;

export const SetupStep = z
  .object({
    key: SetupStepKey,
    done: z.boolean(),
    manual: z.boolean(),
    /** When a manual step was marked; null for the steps read from the data. */
    doneAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
export type SetupStep = z.infer<typeof SetupStep>;

export const SetupSteps = z
  .object({
    items: z.array(SetupStep).length(5),
    done: z.int().min(0).max(5),
    total: z.literal(5),
  })
  .strict();
export type SetupSteps = z.infer<typeof SetupSteps>;
