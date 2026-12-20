import {
  blockingIssues,
  type ExceptionCause,
  type GuestAction,
  type IdentityResolution,
  type OccupancyChoice,
  type ReservationAction,
  type RowIssue,
} from '@guestit/contracts';
import type { MatchSignal } from '../guests/matching.ts';
import type { Occurrence } from '../time/time.ts';
import type { FillSources } from './fill.ts';
import type { RowValues } from './rows.ts';
import { consentCauses } from './consent.ts';

/**
 * The plan of one import row (block B24; AI-MIGRATION-ARCHITECTURE § 6–8):
 * what the commit (block B25) will do with its guest and its reservation.
 * Pure: the dry run computes the facts once (the match, the readings of the
 * time, the table, a clash); this function turns facts and a person's
 * decisions into the plan, so the dry run and every later decision produce
 * the plan the same way, and the preview counts the stored plans.
 */

/** A profile the group points at, as far as filling empty fields needs it. */
export interface CandidateProfile {
  guestId: string;
  hasEmail: boolean;
  hasPhone: boolean;
  hasLanguage: boolean;
  hasNotes: boolean;
  /** DR-189: the FEAT-023 fields; absent in facts stored before DR-189 (then the commit decides alone). */
  hasSalutation?: boolean;
  hasFirstName?: boolean;
  hasLastName?: boolean;
  hasCompanyName?: boolean;
  /** DR-189 (part 2). */
  hasCountry?: boolean;
  hasBirthday?: boolean;
  hasInvoiceDetails?: boolean;
  tags: string[];
  /** Which of the group's keys the profile shares. */
  signals: MatchSignal[];
}

/** The group's match against existing profiles (the same on every row of the group). */
export interface GroupFacts {
  outcome: 'new' | 'match' | 'conflict' | 'ambiguous';
  /** The matched profile (outcome match). */
  guestId: string | null;
  signals: MatchSignal[];
  candidates: CandidateProfile[];
}

/** One reading of the row's local date and time (two when the time occurs twice). */
export interface Reading {
  occurrence: Occurrence | null;
  at: string;
  endsAt: string;
  businessDate: string;
  /** Before the location's current business date: history. */
  history: boolean;
  /** A future arrival outside every service (SERVICE_TIME_CONFLICT). */
  serviceConflict: boolean;
  /** The named table is taken, blocked or does not fit the party at this time. */
  clash: boolean;
}

export interface RecordFacts {
  group: GroupFacts | null;
  /**
   * DR-187 (review 2026-12-19): whether the row supplies the email its group's
   * new profile ends up with (sameContact, groupEmails). A row whose consent
   * yes comes without that email gives no consent. Absent in facts of dry runs
   * made before; the commit checks the rule itself.
   */
  ownEmail?: boolean;
  /** DR-189: as ownEmail, the phone its group's new profile ends up with (groupPhones), for marketing SMS. */
  ownPhone?: boolean;
  /**
   * Review 2026-12-19, DR-194 (h): the row's yes is not dated after an opt-out
   * of its email from marketing on another profile (consentOptOuts,
   * optOutBars): the yes is not recorded. Absent in facts of dry runs made before; the commit checks it.
   */
  emailOptedOut?: boolean;
  /** As emailOptedOut, for the marketing-SMS yes and the row's phone. */
  phoneOptedOut?: boolean;
  /** DR-194 (h): as emailOptedOut, for the review e-mail yes (`review_email` opt-outs). */
  reviewEmailOptedOut?: boolean;
  /** DR-194 (h): as phoneOptedOut, for the review SMS yes (`review_sms` opt-outs). */
  reviewSmsOptedOut?: boolean;
  /** Empty: no reservation, or a row that is invalid. */
  readings: Reading[];
  /** The source named a table or area. */
  tableNamed: boolean;
  tableId: string | null;
  zoneId: string | null;
  /** The row number of the first row with the same reservation external id. */
  duplicateOf: number | null;
  /**
   * DR-189: the row's last activity (guest.lastActivityAt) lies before the
   * guest retention cutoff; counted for a new profile in the preview.
   */
  retentionDue?: boolean;
  /** DR-189: the sources of the row's values (never the values), to mark the row again after a decision. */
  fill?: FillSources;
}

export interface GroupDecision {
  resolution: IdentityResolution;
  guestId: string | null;
  mergeGuestId: string | null;
}

export interface PlanInput {
  rowNumber: number;
  values: RowValues;
  issues: RowIssue[];
  hasGuest: boolean;
  hasReservation: boolean;
  group: string | null;
  facts: RecordFacts;
  decision: GroupDecision | null;
  occurrence: Occurrence | null;
}

export interface PlanOptions {
  occupancy: OccupancyChoice;
  /** Dietary values are imported (the job carries the permission). */
  dietary: boolean;
}

export interface RowPlan {
  guestAction: GuestAction;
  reservationAction: ReservationAction;
  causes: ExceptionCause[];
  plan: {
    guest: {
      action: GuestAction;
      group: string | null;
      guestId: string | null;
      mergeGuestId: string | null;
      /** Empty profile fields the row fills (never overwrites). */
      fill: string[];
      dietary: boolean;
      /** DR-194: the row's allergies reach the guest (a new profile, with the dietary permission). */
      allergy?: boolean;
    };
    reservation: {
      action: ReservationAction;
      occurrence: Occurrence | null;
      at: string | null;
      endsAt: string | null;
      businessDate: string | null;
      history: boolean;
      tableId: string | null;
      zoneId: string | null;
      status: string | null;
      partySize: number | null;
    };
  };
}

/** DR-194: the row gives allergies (EU allergens or text). */
export const hasAllergy = (values: RowValues) => Boolean(values.allergens?.length || values.allergyText);

function fillFor(values: RowValues, profile: CandidateProfile | undefined, dietary: boolean): string[] {
  if (!profile) return [];
  const fill: string[] = [];
  if (values.email && !profile.hasEmail) fill.push('email');
  if (values.phone && !profile.hasPhone) fill.push('phone');
  if (values.language && !profile.hasLanguage) fill.push('language');
  if (values.notes && !profile.hasNotes) fill.push('notes');
  // DR-189 (values of records stored before DR-189 lack these keys).
  if (values.salutation && !profile.hasSalutation) fill.push('salutation');
  if (values.firstName && !profile.hasFirstName) fill.push('first_name');
  if (values.lastName && !profile.hasLastName) fill.push('last_name');
  if (values.companyName && !profile.hasCompanyName) fill.push('company_name');
  // DR-189 (part 2): country, birthday (day and month together) and invoice details, only where empty.
  if (values.country && !profile.hasCountry) fill.push('country');
  if (values.birthday && !profile.hasBirthday) fill.push('birthday');
  if (values.invoiceDetails && !profile.hasInvoiceDetails) fill.push('invoice_details');
  if (values.tags.some((tag) => !profile.tags.includes(tag))) fill.push('tags');
  if (dietary && values.dietary) fill.push('dietary');
  return fill;
}

export function planRow(input: PlanInput, options: PlanOptions): RowPlan {
  const { values, facts } = input;
  const dietary = options.dietary && values.dietary !== null;
  const causes: ExceptionCause[] = [];
  const reading =
    facts.readings.length === 1
      ? facts.readings[0]!
      : (facts.readings.find((r) => r.occurrence !== null && r.occurrence === input.occurrence) ?? null);

  let guestAction: GuestAction = 'none';
  let guestId: string | null = null;
  let mergeGuestId: string | null = null;
  let fill: string[] = [];
  let reservationAction: ReservationAction = input.hasReservation ? 'create' : 'none';

  if (blockingIssues(input.issues).length > 0) {
    causes.push('invalid');
    return finish(input.hasGuest ? 'skip' : 'none', input.hasReservation ? 'error' : 'none');
  }

  if (input.hasGuest) {
    const group = facts.group;
    if (!input.group || !group) {
      guestAction = values.name ? 'contact_only' : 'none';
    } else if (group.outcome === 'new') {
      guestAction = 'new';
    } else if (group.outcome === 'match') {
      guestId = group.guestId;
      fill = fillFor(
        values,
        group.candidates.find((c) => c.guestId === guestId),
        dietary,
      );
      guestAction = fill.length > 0 ? 'update' : 'existing';
    } else {
      causes.push(group.outcome === 'conflict' ? 'identity_conflict' : 'identity_ambiguous');
      const decision = input.decision;
      if (!decision) guestAction = 'pending';
      else if (decision.resolution === 'new') guestAction = 'new';
      else if (decision.resolution === 'skip') guestAction = 'skip';
      else {
        guestId = decision.guestId;
        if (decision.resolution === 'merge') {
          mergeGuestId = decision.mergeGuestId;
          guestAction = 'merge';
        } else {
          fill = fillFor(
            values,
            group.candidates.find((c) => c.guestId === guestId),
            dietary,
          );
          guestAction = fill.length > 0 ? 'update' : 'existing';
        }
      }
    }
    // DR-194: allergies too wait for the dry run's dietary permission (health data); without it they are skipped.
    if ((values.dietary || hasAllergy(values) || values.dietarySkipped) && !options.dietary) {
      causes.push('dietary_skipped');
    }
    causes.push(...consentCauses(guestAction, values, facts));
  }

  if (input.hasReservation) {
    if (facts.readings.length === 2) causes.push('ambiguous_time');
    if (facts.duplicateOf !== null) causes.push('duplicate');
    if (reading?.clash) causes.push('occupancy_clash');
    if (facts.tableNamed && !facts.tableId && !facts.zoneId) causes.push('table_not_found');
    // Both readings of a double hour share the local time, so the service conflict holds before a choice too.
    if ((reading ?? facts.readings[0])?.serviceConflict) causes.push('service_time_conflict');

    if (facts.duplicateOf !== null) reservationAction = 'duplicate';
    else if (guestAction === 'skip') reservationAction = 'skip';
    else if (guestAction === 'pending' || reading === null) reservationAction = 'pending';
    else if (reading.clash) reservationAction = options.occupancy === 'skip' ? 'skip' : 'create_without_table';
    else if (facts.tableNamed && !facts.tableId && !facts.zoneId) reservationAction = 'create_without_table';
    else reservationAction = 'create';
  }
  return finish(guestAction, reservationAction);

  function finish(guest: GuestAction, reservation: ReservationAction): RowPlan {
    const placed = reservation === 'create' || reservation === 'create_without_table';
    const keepTable = reservation === 'create' && reading !== null && !reading.clash;
    return {
      guestAction: guest,
      reservationAction: reservation,
      causes,
      plan: {
        guest: {
          action: guest,
          group: input.group,
          guestId,
          mergeGuestId,
          fill,
          dietary: dietary && (guest === 'new' || fill.includes('dietary')),
          allergy: options.dietary && guest === 'new' && hasAllergy(values),
        },
        reservation: {
          action: reservation,
          occurrence: reading?.occurrence ?? null,
          at: placed ? (reading?.at ?? null) : null,
          endsAt: placed ? (reading?.endsAt ?? null) : null,
          businessDate: placed ? (reading?.businessDate ?? null) : null,
          history: placed ? (reading?.history ?? false) : false,
          tableId: keepTable ? facts.tableId : null,
          zoneId: keepTable ? facts.zoneId : null,
          status: input.hasReservation ? values.status : null,
          partySize: values.partySize,
        },
      },
    };
  }
}
