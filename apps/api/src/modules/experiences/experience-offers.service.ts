import { Inject, Injectable } from '@nestjs/common';
import type {
  ExperienceEventRequest,
  ExperienceOffer,
  ExperienceOfferQuery,
  ExperienceOffers,
} from '@guestit/contracts';
import type { Transaction } from 'kysely';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { loadAvailabilityInput } from '../availability/availability-records';
import { partyRoute, slotsAt, worldAround } from '../availability/availability-rules';
import { chooseSeat } from '../capacity/capacity.service';
import type { Candidate } from '../constraints/constraint-engine';
import { stayFor } from '../services/service-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { unknownExperience } from './experience-gate';
import { experiencesEnabled, experienceUsage, loadExperience, loadExperiences } from './experience-records';
import {
  appliesOn,
  candidateTimes,
  capReached,
  inNamedService,
  leadTimeHolds,
  manualScore,
  pickOffers,
  type Scored,
  smartScore,
} from './experience-rules';

/**
 * Booking Experience offers for the booking page (block B32; FEAT-007 P3,
 * P9, P13; § 6.3). INDICATIVE, like availability: read without a lock;
 * booking repeats the rule under the experience row lock (experience-gate.ts).
 * Every offered time passes exactly the availability check of a normal
 * booking (`slotsAt`), with the experience's table duration — there is no
 * second capacity calculation. Offer answers carry no guest data.
 */
@Injectable()
export class ExperienceOffersService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  /** The booking page shows the card only while the switch is on and an experience is published (P18). */
  showsOffers(trx: Transaction<DB>, locationId: string): Promise<boolean> {
    return experiencesEnabled(trx, locationId).then(async (enabled) =>
      enabled ? (await loadExperiences(trx, locationId, { activeOnly: true })).length > 0 : false,
    );
  }

  offers(scope: TenantContext, query: ExperienceOfferQuery): Promise<ExperienceOffers> {
    const locationId = scope.locationId!;
    const none: ExperienceOffers = { chosenTime: query.time, offers: [] };
    return this.inScope(scope, async (trx) => {
      if (!(await experiencesEnabled(trx, locationId))) return none;
      const experiences = await loadExperiences(trx, locationId, { activeOnly: true });
      if (experiences.length === 0) return none;
      const now = this.clock.now();
      const loaded = await loadAvailabilityInput(
        trx,
        scope,
        query.date,
        query.date,
        { partySize: query.pax, channel: 'online' },
        now,
      );
      // A large-party request is not a booking: no time-shift reward (O5; acceptance 3).
      if (partyRoute(loaded) !== 'book') return none;
      const input = { ...loaded, world: worldAround(loaded.world, query.date, loaded.timeZone) };
      const { world } = input;
      const usage = await experienceUsage(trx, locationId, query.date, { experienceIds: experiences.map((x) => x.id) });
      const chosenSlot = slotsAt(input, query.date, query.time)[0];
      const seatAt = (candidate: Candidate) => {
        try {
          return chooseSeat(world, candidate);
        } catch {
          return null;
        }
      };
      const candidateOf = (time: string, startAt: string, minutes: number): Candidate => ({
        date: query.date,
        time,
        startsAt: new Date(startAt),
        durationMinutes: minutes,
        partySize: query.pax,
        channel: 'online',
        requiredAttributes: [],
      });
      const scored: Scored<ExperienceOffer>[] = [];
      for (const experience of experiences) {
        if (appliesOn(experience, query.date, query.pax, false)) continue;
        if (capReached(experience, usage.get(experience.id) ?? { day: 0, total: 0 })) continue;
        // P9 needs tables to reason about; without them the experience behaves as manual (S11).
        const smart = experience.mode === 'smart' && world.tables.length > 0;
        for (const time of candidateTimes(experience, query.time)) {
          if (!inNamedService(experience, query.date, time, world.services, world.exceptions)) continue;
          const slot = slotsAt(input, query.date, time, {
            ...(experience.durationMinutes !== null ? { durationMinutes: experience.durationMinutes } : {}),
          })[0];
          // DR-191 (B), review round 3: an alternative must book at once; a request-only time is never offered (it
          // holds no table, so the offer's hold would fail).
          if (!slot || slot.route !== 'book' || !leadTimeHolds(experience, new Date(slot.startAt), now)) continue;
          let score = manualScore(experience, time);
          if (smart) {
            if (!chosenSlot) continue;
            score = smartScore(
              { world, seatAt, standardStayMinutes: stayFor(input.stay, query.pax, query.date, time) },
              candidateOf(query.time, chosenSlot.startAt, chosenSlot.durationMinutes),
              candidateOf(time, slot.startAt, slot.durationMinutes),
            );
            if (score <= 0) continue;
          }
          scored.push({
            experienceId: experience.id,
            time,
            score,
            value: {
              experienceId: experience.id,
              alternativeTime: time,
              occurrence: slot.occurrence,
              durationMinutes: slot.durationMinutes,
              title: experience.guestTitle,
              text: experience.guestText,
              reward: {
                label: experience.rewardLabel,
                basis: experience.rewardBasis,
                quantity: experience.rewardQuantity,
              },
              conditions: experience.guestConditions,
              translations: experience.translations,
            },
          });
        }
      }
      return { chosenTime: query.time, offers: pickOffers(scored, query.time).map((entry) => entry.value) };
    });
  }

  /** P13 (DR-19): once per widget session and offer; a repeat changes nothing. */
  event(scope: TenantContext, body: ExperienceEventRequest): Promise<void> {
    const locationId = scope.locationId!;
    return this.inScope(scope, async (trx) => {
      if (!(await loadExperience(trx, locationId, body.experienceId))) throw unknownExperience();
      await trx
        .insertInto('booking_experience_event')
        .values({
          organisation_id: scope.organisationId,
          location_id: locationId,
          experience_id: body.experienceId,
          session_id: body.sessionId,
          stat_date: body.date,
          chosen_time: body.chosenTime,
          alternative_time: body.alternativeTime,
          party_size: body.partySize,
          kind: body.kind,
          created_at: this.clock.now(),
        })
        .onConflict((conflict) => conflict.doNothing())
        .execute();
    });
  }

  /** The table duration a hold for this experience's offer takes (P8); undefined = the stay rules. */
  holdMinutes(scope: TenantContext, experienceId: string): Promise<number | undefined> {
    return this.inScope(scope, async (trx) => {
      const experience = await loadExperience(trx, scope.locationId!, experienceId);
      if (!experience) throw unknownExperience();
      return experience.durationMinutes ?? undefined;
    });
  }
}
