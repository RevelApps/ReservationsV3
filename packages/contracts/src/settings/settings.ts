import { z } from 'zod';
import { translationsOf } from '../common/translations.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Settings and configuration inheritance (block B22a; HQ-003, SET-001,
 * SET-003, SET-004, SET-006, SET-007; registers DR-72, DR-73).
 *
 *   GET/PUT /orgs/{orgId}/settings                         HQ defaults (settings.modify, organisation scope)
 *   GET/PUT /orgs/{orgId}/locations/{locationId}/settings  effective values with their source (settings.modify)
 *   GET/POST /orgs/{orgId}/offers · PUT/DELETE /orgs/{orgId}/offers/{id}           organisation offers
 *   GET/POST /…/locations/{locationId}/offers · PUT/DELETE /…/offers/{id}          a location's offers
 *   PUT /…/locations/{locationId}/offers/{id}/state                                an HQ offer on or off here
 *   GET/POST /…/phases · PUT/DELETE /…/phases/{id} · PUT /…/phases/order           phase catalogue
 *   GET/POST /…/tags · PUT/DELETE /…/tags/{id}                                     attribute catalogues
 *
 * Inheritance: an inheritable value has an organisation default and an
 * optional explicit local override; null in an update means "from HQ" and
 * removes the override (acceptance 1). Never copied values.
 */

const Money = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, 'amount: up to two decimals');
const Currency = z.string().regex(/^[A-Z]{3}$/);
const Version = z.int().min(0);

export const WidgetStyle = z.enum(['classic', 'warm', 'modern', 'fresh']);
export const WidgetHeadings = z.enum(['serif', 'sans']);
export const WidgetCorners = z.union([z.literal(8), z.literal(12), z.literal(16)]);
export type WidgetStyle = z.infer<typeof WidgetStyle>;
export type WidgetHeadings = z.infer<typeof WidgetHeadings>;
export type WidgetCorners = z.infer<typeof WidgetCorners>;
export const HexColour = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'colour: #RRGGBB');

const LeadMinutes = z.int().min(0).max(10_080);
const HorizonDays = z.int().min(0).max(730);
const OnlineMaxParty = z.int().min(1).max(1000);
const CancelHours = z.int().min(0).max(720);

/** The inheritable values (DR-72 b), as HQ sets them. */
const InheritableFields = {
  leadMinutes: LeadMinutes,
  horizonDays: HorizonDays,
  onlineMaxParty: OnlineMaxParty,
  cancelHours: CancelHours,
  widgetStyle: WidgetStyle,
  widgetAccent: HexColour,
  widgetHeadings: WidgetHeadings,
  widgetCorners: WidgetCorners,
};

/** The organisation's defaults (HQ); version 0 while the built-in defaults apply. */
export const OrganisationSettings = z.object({ organisationId: z.uuid(), ...InheritableFields, version: Version });
export type OrganisationSettings = z.infer<typeof OrganisationSettings>;
export const UpdateOrganisationSettingsRequest = z.strictObject({ ...InheritableFields, version: Version });
export type UpdateOrganisationSettingsRequest = z.infer<typeof UpdateOrganisationSettingsRequest>;

/** One inheritable value at a location: the effective value, where it comes from, and HQ's value. */
const inherited = <T extends z.ZodType>(value: T) =>
  z.object({ value, source: z.enum(['organisation', 'location']), organisation: value });

export const NoShowFeeSetting = z.strictObject({ perGuest: Money, currency: Currency });
export const DepositSetting = z.strictObject({
  fromParty: z.int().min(1).max(1000),
  perGuest: Money,
  currency: Currency,
});

/** The values that are always the location's own (DR-72 b). */
const LocalFields = {
  groupRequestsEnabled: z.boolean(),
  /** Recorded at a no-show, never charged (RES-005); null = off. */
  noShowFee: NoShowFeeSetting.nullable(),
  /** Shown to the guest, never charged in V1 (decision B19); null = no deposit. */
  deposit: DepositSetting.nullable(),
  waitlistEnabled: z.boolean(),
  /** Null = not mentioned to the guest. */
  waitlistQuotedMinutes: z.int().min(1).max(240).nullable(),
  waitlistAnswerMinutes: z.int().min(1).max(120),
  walkinsEnabled: z.boolean(),
  /** The booking widget's requested fields (SET-003). */
  widgetAskPhone: z.boolean(),
  widgetAskOccasion: z.boolean(),
  widgetAskNote: z.boolean(),
  widgetAskMarketing: z.boolean(),
  widgetFullerTimesHint: z.boolean(),
  widgetShowOffers: z.boolean(),
  /**
   * Block B29 (FEAT-003 C1, P2): the guest must choose a reservation type on the
   * booking page. Off by default; switching it on needs an active type (422
   * `reservation_type_needed`).
   */
  widgetAskReservationType: z.boolean(),
  /**
   * Block B32 (FEAT-007 P18; DR-95 d): the Booking Experiences master switch.
   * On by default; offers appear only once an experience is published. Off:
   * no offers and the booking flow as without the feature; agreements stay.
   */
  widgetBookingExperiences: z.boolean(),
  /** Messages to guests (block B22b; DR-74 d, e). SMS is off for every new location (decision B18). */
  smsEnabled: z.boolean(),
  /**
   * The reminder: `reminderHours` before arrival, only for a booking made at least `reminderMinDays` ahead.
   * ZC item 4: `reminderMinDays` 0 = always, only the hours window counts (a booking for tonight made
   * before that window gets one too).
   */
  reminderEnabled: z.boolean(),
  reminderMinDays: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(7)]),
  /** ZC item 4: hours before arrival, 1 to 168 (default 24). Optional: left out of an update = unchanged. */
  reminderHours: z.int().min(1).max(168).optional(),
  cancellationEmailEnabled: z.boolean(),
  waitlistOfferEmailEnabled: z.boolean(),
};

/** An https address of at most 500 characters (the review page of the restaurant). */
export const ReviewLink = z
  .string()
  .trim()
  .max(500)
  .regex(/^https:\/\/\S+$/, 'reviewLink: an https address');

/**
 * FEAT-019 item 7 (DR-148): the "change" message (on by default) and the review
 * request three hours after the visit (off by default; switching it on needs a
 * review link: 422 `review_link_needed`). Left out of an update: unchanged.
 */
const MessageFields = {
  changeEmailEnabled: z.boolean(),
  reviewRequestEnabled: z.boolean(),
  reviewLink: ReviewLink.nullable(),
};

/**
 * ZC item 7: the most open waitlist entries (waiting or offered) one business
 * date may hold; a new entry beyond it is refused (409 WAITLIST_FULL). Null =
 * no limit. Optional in the response and the update (left out: unchanged).
 */
export const WaitlistMaxParties = z.int().min(1).max(500).nullable();

/**
 * ZC item 1 (late cancellation): guests may still cancel online after `cancelHours`; such a
 * cancellation is marked `cancelledLate`, never blocked or charged. Off by default; left out of an
 * update: unchanged.
 */
const LateCancelFields = {
  lateCancelOnline: z.boolean(),
};

/**
 * ZC item 11: the occasion and the note are required online, not only asked.
 * They apply only while the field is asked (`widgetAskOccasion` / `widgetAskNote`);
 * the public booking API refuses a booking without them (422 `occasion` / `note`
 * `required`). Off by default. Optional in the answer (older servers) and in an
 * update (left out: unchanged).
 */
const RequiredFieldFields = {
  widgetRequireOccasion: z.boolean().optional(),
  widgetRequireNote: z.boolean().optional(),
};

/**
 * ZC item 3: guests change their booking online up to this many hours before
 * arrival (Zenchef: 1 hour), apart from the cancellation window; null = the
 * same as `cancelHours`. Left out of an update: unchanged.
 */
export const ChangeHours = z.int().min(0).max(720);

export const LocationSettings = z.object({
  locationId: z.uuid(),
  inherited: z.object({
    leadMinutes: inherited(LeadMinutes),
    horizonDays: inherited(HorizonDays),
    onlineMaxParty: inherited(OnlineMaxParty),
    cancelHours: inherited(CancelHours),
    widgetStyle: inherited(WidgetStyle),
    widgetAccent: inherited(HexColour),
    widgetHeadings: inherited(WidgetHeadings),
    widgetCorners: inherited(WidgetCorners),
  }),
  ...LocalFields,
  ...MessageFields,
  waitlistMaxParties: WaitlistMaxParties.optional(),
  // Optional in the answer for older fixtures and clients; the server always sends it.
  lateCancelOnline: LateCancelFields.lateCancelOnline.optional(),
  ...RequiredFieldFields,
  changeHours: ChangeHours.nullable().optional(),
  version: Version,
});
export type LocationSettings = z.infer<typeof LocationSettings>;

/** The full set: an override is a value, null = from HQ (removes the override). */
export const UpdateLocationSettingsRequest = z.strictObject({
  overrides: z.strictObject({
    leadMinutes: LeadMinutes.nullable(),
    horizonDays: HorizonDays.nullable(),
    onlineMaxParty: OnlineMaxParty.nullable(),
    cancelHours: CancelHours.nullable(),
    widgetStyle: WidgetStyle.nullable(),
    widgetAccent: HexColour.nullable(),
    widgetHeadings: WidgetHeadings.nullable(),
    widgetCorners: WidgetCorners.nullable(),
  }),
  ...LocalFields,
  changeEmailEnabled: MessageFields.changeEmailEnabled.optional(),
  reviewRequestEnabled: MessageFields.reviewRequestEnabled.optional(),
  reviewLink: MessageFields.reviewLink.optional(),
  waitlistMaxParties: WaitlistMaxParties.optional(),
  lateCancelOnline: LateCancelFields.lateCancelOnline.optional(),
  ...RequiredFieldFields,
  changeHours: ChangeHours.nullable().optional(),
  version: Version,
});
export type UpdateLocationSettingsRequest = z.infer<typeof UpdateLocationSettingsRequest>;

/* ---------------------------------------------------------------- offers */

const Weekdays = z
  .array(z.int().min(1).max(7))
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'weekdays: each once');

/** FEAT-019 item 4: the offer as guests read it in another language; empty = the stored text. */
export const OfferTranslations = translationsOf({
  name: z.string().trim().max(100),
  description: z.string().trim().max(500),
});
export type OfferTranslations = z.infer<typeof OfferTranslations>;

const OfferFields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  /** ISO weekdays; empty = every day. */
  weekdays: Weekdays,
  /** The arrival window, both ends inclusive; may pass midnight (to before from); null = all day. */
  fromTime: LocalTimeOfDay.nullable(),
  toTime: LocalTimeOfDay.nullable(),
  minParty: z.int().min(1).max(1000),
  /** Null = no maximum. */
  maxParty: z.int().min(1).max(1000).nullable(),
  validFrom: LocalDateString.nullable(),
  validTo: LocalDateString.nullable(),
  active: z.boolean(),
  /** Bookable online; staff may always choose an active offer. */
  online: z.boolean(),
};
const offerRules = <
  T extends z.ZodType<{
    fromTime: unknown;
    toTime: unknown;
    minParty: number;
    maxParty: number | null;
    validFrom: string | null;
    validTo: string | null;
  }>,
>(
  schema: T,
) =>
  schema
    .refine((o) => (o.fromTime === null) === (o.toTime === null), {
      message: 'give both ends of the arrival window or none',
      path: ['toTime'],
    })
    .refine((o) => o.maxParty === null || o.maxParty >= o.minParty, {
      message: 'maxParty: at least minParty',
      path: ['maxParty'],
    })
    .refine((o) => o.validFrom === null || o.validTo === null || o.validFrom <= o.validTo, {
      message: 'validTo: not before validFrom',
      path: ['validTo'],
    });

export const CreateOfferRequest = offerRules(
  z.strictObject({ ...OfferFields, translations: OfferTranslations.optional() }),
);
export type CreateOfferRequest = z.infer<typeof CreateOfferRequest>;
export const UpdateOfferRequest = offerRules(
  z.strictObject({
    ...OfferFields,
    translations: OfferTranslations.optional(),
    archived: z.boolean(),
    version: z.int().min(1),
  }),
);
export type UpdateOfferRequest = z.infer<typeof UpdateOfferRequest>;

export const Offer = z.object({
  id: z.uuid(),
  /** organisation: set by HQ for every location (read only at a location); location: the location's own. */
  scope: z.enum(['organisation', 'location']),
  locationId: z.uuid().nullable(),
  ...OfferFields,
  translations: OfferTranslations,
  archived: z.boolean(),
  /** At a location: whether an HQ offer applies here (always true for the location's own). */
  enabledHere: z.boolean(),
  /** Live reservations linked to it: from today on, and in total. */
  usage: z.object({
    upcoming: z.int(),
    total: z.int(),
    /**
     * FEAT-024 P9: live reservations whose business date falls in the current
     * month at their location (the prototype's "Month" column). Optional for older readers.
     */
    month: z.int().optional(),
  }),
  version: z.int().min(1),
});
export type Offer = z.infer<typeof Offer>;
export const OfferList = z.object({ items: z.array(Offer) });
export const OfferStateRequest = z.strictObject({ enabled: z.boolean() });
export type OfferStateRequest = z.infer<typeof OfferStateRequest>;

/* ---------------------------------------------------------------- phases */

export const PhaseStage = z.enum(['before', 'seated']);
export type PhaseStage = z.infer<typeof PhaseStage>;
export const PhaseIcon = z.enum([
  'check',
  'help',
  'phoneoff',
  'keypad',
  'halfclock',
  'star',
  'hourglass',
  'seatedic',
  'bowl',
  'cloche',
  'icecream',
  'receipt',
  'money',
  'droplet',
]);
export type PhaseIcon = z.infer<typeof PhaseIcon>;
const PhaseFields = {
  stage: PhaseStage,
  icon: PhaseIcon,
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300).nullable(),
  active: z.boolean(),
};
export const CreatePhaseRequest = z.strictObject(PhaseFields);
export type CreatePhaseRequest = z.infer<typeof CreatePhaseRequest>;
export const UpdatePhaseRequest = z.strictObject({ ...PhaseFields, version: z.int().min(1) });
export type UpdatePhaseRequest = z.infer<typeof UpdatePhaseRequest>;
/** Every phase of the location, in the new order (within and across stages). */
export const ReorderPhasesRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) });
export type ReorderPhasesRequest = z.infer<typeof ReorderPhasesRequest>;
export const Phase = z.object({
  id: z.uuid(),
  ...PhaseFields,
  position: z.int(),
  usage: z.int(),
  version: z.int().min(1),
});
export type Phase = z.infer<typeof Phase>;
export const PhaseList = z.object({ items: z.array(Phase) });

/* ------------------------------------------------------------------ tags */

export const TagKind = z.enum(['reservation', 'guest']);
export type TagKind = z.infer<typeof TagKind>;
const TagFields = {
  name: z.string().trim().min(1).max(40),
  colour: HexColour,
  description: z.string().trim().min(1).max(200).nullable(),
  active: z.boolean(),
};
export const CreateTagRequest = z.strictObject({ kind: TagKind, ...TagFields });
export type CreateTagRequest = z.infer<typeof CreateTagRequest>;
/** A rename rewrites the name on every reservation or guest of the location that carries it. */
export const UpdateTagRequest = z.strictObject({ ...TagFields, version: z.int().min(1) });
export type UpdateTagRequest = z.infer<typeof UpdateTagRequest>;
export const TagQuery = z.strictObject({ kind: TagKind });
export const TagDefinition = z.object({
  id: z.uuid(),
  kind: TagKind,
  ...TagFields,
  usage: z.int(),
  version: z.int().min(1),
});
export type TagDefinition = z.infer<typeof TagDefinition>;
export const TagList = z.object({ items: z.array(TagDefinition) });
