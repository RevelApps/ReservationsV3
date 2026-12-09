import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  MANUAL_SETUP_STEPS,
  type ManualSetupStep,
  SetupStepKey,
  type SetupStepKey as StepKey,
  type SetupSteps,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * The five setup steps of a location (FEAT-024 P10, prototype v48
 * `SCR.setup`; register DR-161 ad), always in the prototype's order:
 *   zones  — done once the location has a table that is not archived;
 *   hours  — done once it has an active opening-hours service;
 *   widget — marked by hand (the widget is placed on the restaurant's site);
 *   emails — marked by hand (the guest e-mails are checked);
 *   users  — done once someone besides one person has (or is invited to)
 *            access to the location.
 * The data steps are read live, so they follow the location without a job;
 * the hand marks are stored and never removed.
 */
@Injectable()
export class SetupService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<SetupSteps> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return this.steps(trx, scope);
    });
  }

  /** Marks a manual step; a second mark keeps the first one (idempotent by nature). */
  mark(scope: TenantContext, step: string, actor: AuditActor): Promise<SetupSteps> {
    const parsed = SetupStepKey.safeParse(step);
    if (!parsed.success) throw ApiError.notFound();
    if (!(MANUAL_SETUP_STEPS as readonly string[]).includes(parsed.data)) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'validation',
        'SETUP_STEP_AUTOMATIC',
        'This step is read from the location’s data and cannot be marked by hand.',
        [{ field: 'step', code: 'automatic' }],
      );
    }
    const key = parsed.data as ManualSetupStep;
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const inserted = await trx
        .insertInto('location_setup_step')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          step: key,
          done_at: this.clock.now(),
          done_by: actor.actorType === 'staff' ? actor.actorId : null,
        })
        .onConflict((oc) => oc.columns(['location_id', 'step']).doNothing())
        .returning('step')
        .executeTakeFirst();
      if (inserted) {
        await this.audit.tenant(
          trx,
          {
            organisationId: scope.organisationId,
            locationId: location,
            ...actor,
            action: 'setup.step_done',
            entityType: 'location',
            entityId: location,
            after: { step: key },
          },
          this.clock.now(),
        );
      }
      return this.steps(trx, scope);
    });
  }

  private async steps(trx: Transaction<DB>, scope: TenantContext): Promise<SetupSteps> {
    const location = locationOf(scope);
    const org = scope.organisationId;
    const [tables, services, people, marks] = await Promise.all([
      trx
        .selectFrom('floor_table')
        .select(sql<boolean>`true`.as('any'))
        .where('organisation_id', '=', org)
        .where('location_id', '=', location)
        .where('archived_at', 'is', null)
        .limit(1)
        .executeTakeFirst(),
      trx
        .selectFrom('service')
        .select(sql<boolean>`true`.as('any'))
        .where('organisation_id', '=', org)
        .where('location_id', '=', location)
        .where('archived_at', 'is', null)
        .where('active', '=', true)
        .limit(1)
        .executeTakeFirst(),
      trx
        .selectFrom('membership')
        .select(sql<number>`count(DISTINCT user_id)::int`.as('n'))
        .where('organisation_id', '=', org)
        .where('status', 'in', ['active', 'invited'])
        .where((eb) => eb.or([eb('location_id', 'is', null), eb('location_id', '=', location)]))
        .executeTakeFirstOrThrow(),
      trx
        .selectFrom('location_setup_step')
        .select(['step', 'done_at'])
        .where('organisation_id', '=', org)
        .where('location_id', '=', location)
        .execute(),
    ]);
    const marked = new Map(marks.map((m) => [m.step, new Date(m.done_at as Date | string).toISOString()]));
    const derived: Record<Exclude<StepKey, ManualSetupStep>, boolean> = {
      zones: Boolean(tables),
      hours: Boolean(services),
      users: people.n > 1,
    };
    const items = SetupStepKey.options.map((key) => {
      const manual = (MANUAL_SETUP_STEPS as readonly string[]).includes(key);
      const doneAt = manual ? (marked.get(key) ?? null) : null;
      return {
        key,
        manual,
        done: manual ? doneAt !== null : derived[key as keyof typeof derived],
        doneAt,
      };
    });
    return { items, done: items.filter((s) => s.done).length, total: 5 };
  }
}

async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const location = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('setup steps need a location scope');
  return scope.locationId;
}
