/**
 * DEMO ONLY — quiet answers for the screens around the gift card feature, so
 * the staff app's menus, Reports, HQ settings and the reservation editor open
 * without errors: empty lists and neutral figures. They are not what the
 * preview shows off.
 */
import {
  ActivityPage,
  ChannelReport,
  ExperienceReport,
  FeasibleDraftList,
  FeasibleList,
  NotificationLocale,
  NotificationLog,
  NotificationTemplateKey,
  NotificationTemplateList,
  TEMPLATE_PLACEHOLDERS,
  OfferList,
  OptimizerKpis,
  OrganisationSettings,
  PhaseList,
  Predictions,
  ReservationTypeCounts,
  ReviewList,
  SetupSteps,
  TagList,
} from '@guestit/contracts';
import { type Ctx, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import { addDays, ORG, today } from './ids';
import { RESERVATION_TYPES } from './reservations';

const LOC = `/orgs/${SEG}/locations/${SEG}`;

const range = (ctx: Ctx) => {
  const to = ctx.query.get('to') ?? today();
  return { from: ctx.query.get('from') ?? addDays(to, -6), to };
};

const orgSettings = persisted('org-settings', () => ({
  organisationId: ORG,
  leadMinutes: 60,
  horizonDays: 90,
  onlineMaxParty: 8,
  cancelHours: 24,
  widgetStyle: 'classic' as const,
  widgetAccent: '#7D7B57',
  widgetHeadings: 'serif' as const,
  widgetCorners: 12 as const,
  version: 1,
}));

const zeroRate = { count: 0, of: 0, rate: null };

/** HQ's e-mail texts: the built-in default of every message in every language. */
function templates() {
  return NotificationTemplateKey.options.flatMap((key) =>
    NotificationLocale.options.map((locale) => {
      const subject = '{restaurant}: {date} om {time}';
      const body = 'Beste {name},\n\nTot ziens op {date} om {time} met {party} personen.\n\n{restaurant}';
      return {
        key,
        locale,
        subject,
        body,
        source: 'default' as const,
        inherited: { subject, body },
        placeholders: [...TEMPLATE_PLACEHOLDERS[key]],
        version: 0,
      };
    }),
  );
}

export const quietRoutes: Route[] = [
  route('GET', `${LOC}/phases`, () => ok({ items: [] }), PhaseList),
  route('GET', `${LOC}/offers`, () => ok({ items: [] }), OfferList),
  route('GET', `${LOC}/tags`, () => ok({ items: [] }), TagList),
  route('GET', `${LOC}/notifications`, () => ok({ items: [], nextBefore: null }), NotificationLog),
  route('GET', `${LOC}/messages`, () => ok({ items: [] })),
  route(
    'GET',
    `${LOC}/setup-steps`,
    () =>
      ok({
        items: (['zones', 'hours', 'widget', 'emails', 'users'] as const).map((key) => ({
          key,
          done: true,
          manual: key === 'widget' || key === 'emails',
          doneAt: key === 'widget' || key === 'emails' ? '2025-03-02T10:00:00.000Z' : null,
        })),
        done: 5,
        total: 5,
      }),
    SetupSteps,
  ),
  route(
    'GET',
    `${LOC}/reviews`,
    () =>
      ok({
        items: [],
        summary: { count: 0, average: null, distribution: [0, 0, 0, 0, 0], topics: [] },
      }),
    ReviewList,
  ),
  route(
    'GET',
    `${LOC}/reports/reservation-types`,
    (ctx) => {
      const { from, to } = range(ctx);
      const counts = [118, 23, 6];
      return ok({
        from,
        to,
        total: 212,
        items: [
          ...RESERVATION_TYPES.map((t, i) => ({
            reservationTypeId: t.id,
            name: t.name,
            colour: t.colour,
            active: t.active,
            count: counts[i] ?? 0,
          })),
          { reservationTypeId: null, name: null, colour: null, active: true, count: 65 },
        ],
      });
    },
    ReservationTypeCounts,
  ),
  route(
    'GET',
    `${LOC}/reports/optimizer`,
    (ctx) => {
      const { from, to } = range(ctx);
      return ok({
        locationId: ctx.params[1]!,
        from,
        to,
        seatUtilization: { guests: 0, seats: 0, rate: null, stays: 0 },
        fragmentation: { hours: 0, services: 0, perService: null },
        turnEfficiency: { measuredMinutes: 0, plannedMinutes: 0, ratio: null, stays: 0 },
        rejectedDemand: zeroRate,
        capacityUtilization: { plannedSeatHours: 0, availableSeatHours: 0, rate: null },
        durationError: { meanAbsoluteMinutes: null, stays: 0 },
        acceptance: zeroRate,
        overrides: zeroRate,
        capacityUnlocked: { seats: 0, moves: 0 },
        noShowCalibration: { predictions: 0, buckets: [] },
        modelVersions: [],
      });
    },
    OptimizerKpis,
  ),
  route(
    'GET',
    `${LOC}/predictions`,
    (ctx) => {
      const date = ctx.query.get('date') ?? today();
      return ok({
        locationId: ctx.params[1]!,
        date,
        modelVersion: 'preview',
        reservations: [],
        demand: [],
        expected: { reservations: 0, noShows: null, cancellations: null },
        baseline: {
          historyFrom: addDays(date, -56),
          historyTo: addDays(date, -1),
          noShow: { rate: null, settled: 0 },
          cancellation: { rate: null, booked: 0 },
          durations: [],
        },
      });
    },
    Predictions,
  ),
  route(
    'POST',
    `${LOC}/assignments/feasible`,
    (ctx) => ok({ reservationId: (ctx.body as { reservationId?: string }).reservationId, items: [], reasons: [] }),
    FeasibleList,
  ),
  route(
    'POST',
    `${LOC}/assignments/feasible-draft`,
    () => ok({ items: [], reasons: [], durationMinutes: 120 }),
    FeasibleDraftList,
  ),
  route('GET', `${LOC}/activity`, () => ok({ items: [], nextCursor: null }), ActivityPage),
  route('GET', `${LOC}/activity/people`, () => ok({ items: [] })),
  // HQ settings (organisation scope).
  route('GET', `/orgs/${SEG}/settings`, () => ok(orgSettings), OrganisationSettings),
  route(
    'PUT',
    `/orgs/${SEG}/settings`,
    (ctx) => {
      const { version: _version, ...body } = (ctx.body ?? {}) as Record<string, unknown>;
      Object.assign(orgSettings, body, { version: orgSettings.version + 1 });
      return ok(orgSettings);
    },
    OrganisationSettings,
  ),
  route('GET', `/orgs/${SEG}/offers`, () => ok({ items: [] }), OfferList),
  route('GET', `/orgs/${SEG}/notification-templates`, () => ok({ items: templates() }), NotificationTemplateList),
  route(
    'GET',
    `${LOC}/reports/booking-experiences`,
    (ctx) => ok({ ...range(ctx), items: [], evenings: [] }),
    ExperienceReport,
  ),
  route(
    'GET',
    `${LOC}/reports/channels`,
    (ctx) =>
      ok({
        ...range(ctx),
        origins: [],
        weekdays: [0, 0, 0, 0, 0, 0, 0],
        hours: Array.from({ length: 24 }, () => 0),
        allReservations: 0,
        revenue: null,
      }),
    ChannelReport,
  ),
];
