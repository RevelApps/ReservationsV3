import type { NotificationTemplateKey } from '@guestit/contracts';
import type { Locale } from '@guestit/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import type { JobQueue } from '../jobs/queue.ts';
import { maskEmail, maskPhone } from './render.ts';
import type { GiftCardTemplate, MarketingTemplate } from './email-design.ts';

/**
 * Notification intents (block B22b; decision B7; DR-74): what a change means
 * for the guest's messages, written in the transaction of that change. A
 * message due at once gets its send job in the same transaction (queued
 * within the commit, acceptance 5); a later one (the reminder) waits as a row
 * for the dispatch sweep. A rolled-back change leaves neither. Rows hold the
 * recipient masked only; the worker reads the address when it sends.
 *
 * SMS (DR-74 d; block B36): while the location's switch is off nothing is
 * queued for SMS at all; while it is on, the SMS is queued when an SMS
 * provider is configured and otherwise logged as skipped (`sms_unavailable`).
 * The opt-out is checked when it is sent (DR-100 b).
 */
export type NotificationIntent =
  /** A new reservation: the confirmation (or "request received") and the reminder. */
  | { kind: 'created'; reservationId: string }
  /** Staff confirmed a request: "request confirmed" and the reminder. */
  | { kind: 'request_confirmed'; reservationId: string }
  /** ZC item 6: staff proposed another time for a request; an unsent earlier proposal is replaced. */
  | { kind: 'time_proposed'; reservationId: string }
  /** The arrival moved: the planned reminder is replaced. */
  | { kind: 'moved'; reservationId: string }
  /** FEAT-019 item 7: staff moved a confirmed reservation; as `moved`, plus the "change" message. */
  | { kind: 'changed'; reservationId: string }
  /** FEAT-019 item 7: the visit ended; the review request three hours later, when the location asks for one. */
  | { kind: 'visited'; reservationId: string }
  /** FEAT-019 item 7: a finished visit reopened; a planned review request is dropped. */
  | { kind: 'reopened'; reservationId: string }
  /** Cancelled by the guest or staff: planned messages are dropped and the cancellation is sent. */
  | { kind: 'cancelled'; reservationId: string }
  /** FEAT-024 P5: staff send the confirmation (or "request received") once more. */
  | { kind: 'resend_confirmation'; reservationId: string }
  /** Marked as a no-show: planned messages are dropped. */
  | { kind: 'no_show'; reservationId: string }
  /** A waitlist guest is offered a table. */
  | { kind: 'waitlist_offered'; waitlistEntryId: string };

export interface IntentScope {
  organisationId: string;
  locationId: string;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** The default reminder lead: 24 hours before arrival. */
export const REMINDER_LEAD_MS = DAY;
/** ZC item 4: a location may set the lead in hours, from 1 to 168 (a week). */
export const REMINDER_MAX_LEAD_MS = 168 * HOUR;

interface Messaging {
  sms: boolean;
  reminder: boolean;
  reminderMinDays: number;
  /** ZC item 4: hours before arrival (default 24). */
  reminderHours: number;
  cancellation: boolean;
  waitlistOffer: boolean;
  change: boolean;
  review: boolean;
}

/** FEAT-019 item 7 (DR-148): the review request goes three hours after the guest left. */
export const REVIEW_REQUEST_DELAY_MS = 3 * 60 * 60 * 1000;

async function messaging(trx: Transaction<DB>, locationId: string): Promise<Messaging> {
  const row = await trx
    .selectFrom('location as l')
    .leftJoin('location_reservation_settings as s', 's.location_id', 'l.id')
    .select([
      'l.sms_enabled',
      's.reminder_enabled',
      's.reminder_min_days',
      's.reminder_hours',
      's.cancellation_email_enabled',
      's.waitlist_offer_email_enabled',
      's.change_email_enabled',
      's.review_request_enabled',
      's.review_link',
    ])
    .where('l.id', '=', locationId)
    .executeTakeFirstOrThrow();
  return {
    sms: row.sms_enabled,
    reminder: row.reminder_enabled ?? true,
    reminderMinDays: row.reminder_min_days ?? 2,
    reminderHours: row.reminder_hours ?? 24,
    cancellation: row.cancellation_email_enabled ?? true,
    waitlistOffer: row.waitlist_offer_email_enabled ?? true,
    change: row.change_email_enabled ?? true,
    review: Boolean(row.review_request_enabled && row.review_link),
  };
}

/**
 * The reminder's moment (DR-74 e): `leadMs` before arrival (24 hours unless the
 * location set its own, ZC item 4), only for a booking made N days ahead; else null.
 * N = 0 (ZC item 4, "always"): only the hours window counts.
 */
export function reminderDue(startAt: Date, bookedAt: Date, minDays: number, leadMs = REMINDER_LEAD_MS): Date | null {
  if (startAt.getTime() - bookedAt.getTime() < minDays * DAY) return null;
  const due = new Date(startAt.getTime() - leadMs);
  return due.getTime() > bookedAt.getTime() ? due : null;
}

interface Subject {
  reservationId?: string;
  waitlistEntryId?: string;
  /** FEAT-025: the gift card of a voucher e-mail. */
  giftCardId?: string;
  /** FEAT-026: the campaign recipient of a marketing e-mail. */
  marketingRecipientId?: string;
  language: Locale;
  email: string | null;
  phone: string | null;
}

export class NotificationPlanner {
  constructor(
    private readonly queue: JobQueue | null,
    /** Block B36: an SMS provider is configured (MESSAGING_PROVIDER). */
    private readonly options: { sms: boolean } = { sms: false },
  ) {}

  /**
   * FEAT-017, FEAT-014 item 7 (DR-155): a staff reply to a guest's text, sent
   * by the one sender as notification `staff_reply`, queued in the caller's
   * transaction. The text lives in `guest_message` (the caller writes it with
   * the returned id). Without an SMS provider it is recorded as skipped.
   */
  async reply(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: { reservationId: string; language: Locale; phone: string },
    now: Date,
  ): Promise<{ notificationId: string; skipped: boolean }> {
    const skip = this.options.sms ? null : 'sms_unavailable';
    const id = await this.row(
      trx,
      scope,
      { reservationId: subject.reservationId, language: subject.language, email: null, phone: subject.phone },
      'staff_reply',
      'sms',
      now,
      now,
      { toMasked: maskPhone(subject.phone), skip },
    );
    return { notificationId: id, skipped: skip !== null };
  }

  /**
   * FEAT-025 (DR-164, DR-168): the voucher e-mail of a gift card, sent at
   * once by the one sender as notification `gift_card_voucher`, queued in the
   * caller's transaction (the sale, or "resend"). The row holds the masked
   * address only; the worker reads the address and opens the sealed code when
   * it sends. Without an address it is recorded as skipped (`no_address`).
   */
  async voucher(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: { giftCardId: string; language: Locale; email: string | null },
    now: Date,
    /** Slice 3 (DR-170): the expiry reminder is the same message with a reminder text. */
    template: GiftCardTemplate = 'gift_card_voucher',
  ): Promise<{ notificationId: string; toMasked: string | null; skipped: boolean }> {
    const toMasked = subject.email ? maskEmail(subject.email) : null;
    const skip = subject.email ? null : 'no_address';
    const id = await this.row(
      trx,
      scope,
      { giftCardId: subject.giftCardId, language: subject.language, email: subject.email, phone: null },
      template,
      'email',
      now,
      now,
      { toMasked, skip },
    );
    return { notificationId: id, toMasked, skipped: skip !== null };
  }

  /**
   * FEAT-026 (DR-165, O5): one campaign e-mail (P2: or SMS) on the marketing stream, sent
   * by the one sender as notification `marketing_campaign`, queued in the
   * caller's transaction (the campaign's batch, or a test send). The row holds
   * the masked address only; the sender checks the guest's consent again and
   * reads the address when it sends. Without an address it is skipped.
   */
  async marketing(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: {
      marketingRecipientId: string;
      language: Locale;
      email: string | null;
      /** P2: an SMS campaign sends to the phone, with its counted segments. */
      channel?: 'email' | 'sms';
      phone?: string | null;
      segments?: number;
    },
    now: Date,
  ): Promise<{ notificationId: string; toMasked: string | null; skipped: boolean }> {
    const channel = subject.channel ?? 'email';
    const address = channel === 'sms' ? (subject.phone ?? null) : subject.email;
    const toMasked = address ? (channel === 'sms' ? maskPhone(address) : maskEmail(address)) : null;
    const skip = address ? null : 'no_address';
    const id = await this.row(
      trx,
      scope,
      {
        marketingRecipientId: subject.marketingRecipientId,
        language: subject.language,
        email: channel === 'email' ? subject.email : null,
        phone: channel === 'sms' ? address : null,
      },
      'marketing_campaign',
      channel,
      now,
      now,
      { toMasked, skip, segments: channel === 'sms' && !skip ? (subject.segments ?? null) : null },
    );
    return { notificationId: id, toMasked, skipped: skip !== null };
  }

  async plan(trx: Transaction<DB>, scope: IntentScope, intent: NotificationIntent, now: Date): Promise<void> {
    const settings = await messaging(trx, scope.locationId);
    if (intent.kind === 'waitlist_offered') {
      const entry = await trx
        .selectFrom('waitlist_entry')
        .select(['email', 'phone', 'language'])
        .where('location_id', '=', scope.locationId)
        .where('id', '=', intent.waitlistEntryId)
        .executeTakeFirstOrThrow();
      const subject: Subject = {
        waitlistEntryId: intent.waitlistEntryId,
        language: entry.language as Locale,
        email: entry.email,
        phone: entry.phone,
      };
      await this.message(trx, scope, subject, 'waitlist_offer', now, now, settings.waitlistOffer, settings.sms);
      return;
    }

    const reservation = await trx
      .selectFrom('reservation as r')
      .leftJoin('guest as g', 'g.id', 'r.guest_id')
      .select([
        'r.booking_status',
        'r.visit_status',
        'r.start_at',
        'r.left_at',
        'r.language',
        'r.guest_email',
        'r.guest_phone',
        'g.email as profile_email',
        'g.phone as profile_phone',
      ])
      .where('r.location_id', '=', scope.locationId)
      .where('r.id', '=', intent.reservationId)
      .executeTakeFirstOrThrow();
    const subject: Subject = {
      reservationId: intent.reservationId,
      language: reservation.language as Locale,
      email: reservation.guest_email ?? reservation.profile_email ?? null,
      phone: reservation.guest_phone ?? reservation.profile_phone ?? null,
    };
    const startAt = new Date(reservation.start_at);

    switch (intent.kind) {
      case 'created': {
        // A walk-in seated at once is here: no confirmation, no reminder.
        if (reservation.visit_status !== 'expected') return;
        const confirmed = reservation.booking_status === 'confirmed';
        await this.message(
          trx,
          scope,
          subject,
          confirmed ? 'confirmation' : 'request_received',
          now,
          now,
          true,
          settings.sms,
        );
        if (confirmed) await this.reminder(trx, scope, subject, startAt, now, settings);
        return;
      }
      case 'resend_confirmation': {
        if (reservation.visit_status !== 'expected') return;
        if (reservation.booking_status !== 'confirmed' && reservation.booking_status !== 'request') return;
        const template = reservation.booking_status === 'confirmed' ? 'confirmation' : 'request_received';
        await this.message(trx, scope, subject, template, now, now, true, settings.sms);
        return;
      }
      case 'time_proposed':
        if (reservation.booking_status !== 'request' || reservation.visit_status !== 'expected') return;
        await this.drop(trx, scope, intent.reservationId, 'replaced', ['time_proposal']);
        await this.message(trx, scope, subject, 'time_proposal', now, now, true, settings.sms);
        return;
      case 'request_confirmed':
        await this.message(trx, scope, subject, 'request_confirmed', now, now, true, settings.sms);
        await this.reminder(trx, scope, subject, startAt, now, settings);
        return;
      case 'moved':
      case 'changed': {
        await this.drop(trx, scope, intent.reservationId, 'replaced', ['reminder', 'change']);
        const live = reservation.booking_status === 'confirmed' && reservation.visit_status === 'expected';
        if (live && intent.kind === 'changed') {
          await this.message(trx, scope, subject, 'change', now, now, settings.change, settings.sms);
        }
        if (live) await this.reminder(trx, scope, subject, startAt, now, settings);
        return;
      }
      case 'visited': {
        if (reservation.booking_status !== 'confirmed' || reservation.visit_status !== 'done') return;
        // Not asked for: no row at all, so nothing is logged for every visit.
        if (!settings.review) return;
        const left = reservation.left_at ? new Date(reservation.left_at) : now;
        // At least a minute ahead: the dispatch sweep sends it, also after a late check-out.
        const due = new Date(Math.max(left.getTime() + REVIEW_REQUEST_DELAY_MS, now.getTime() + 60_000));
        await this.message(trx, scope, subject, 'review_request', due, now, true, false);
        return;
      }
      case 'reopened':
        await this.drop(trx, scope, intent.reservationId, 'replaced', ['review_request']);
        return;
      case 'cancelled':
        await this.drop(trx, scope, intent.reservationId, 'cancelled');
        await this.message(trx, scope, subject, 'cancellation', now, now, settings.cancellation, false);
        return;
      case 'no_show':
        await this.drop(trx, scope, intent.reservationId, 'cancelled');
        return;
    }
  }

  private async reminder(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: Subject,
    startAt: Date,
    now: Date,
    settings: Messaging,
  ): Promise<void> {
    if (!settings.reminder) return;
    const due = reminderDue(startAt, now, settings.reminderMinDays, settings.reminderHours * HOUR);
    if (!due) return;
    await this.message(trx, scope, subject, 'reminder', due, now, true, settings.sms);
  }

  /** Planned messages not yet sent are not sent any more (they stay in the log as skipped). */
  private async drop(
    trx: Transaction<DB>,
    scope: IntentScope,
    reservationId: string,
    reason: 'replaced' | 'cancelled',
    templates?: NotificationTemplateKey[],
  ): Promise<void> {
    let query = trx
      .updateTable('notification')
      .set({ status: 'skipped', skip_reason: reason })
      .where('location_id', '=', scope.locationId)
      .where('reservation_id', '=', reservationId)
      .where('status', '=', 'queued');
    if (templates) query = query.where('template', 'in', templates);
    await query.execute();
  }

  /** One e-mail row, plus an SMS row while the location's SMS switch is on. */
  private async message(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: Subject,
    template: NotificationTemplateKey,
    dueAt: Date,
    now: Date,
    enabled: boolean,
    sms: boolean,
  ): Promise<void> {
    const email = subject.email;
    await this.row(trx, scope, subject, template, 'email', dueAt, now, {
      toMasked: email ? maskEmail(email) : null,
      skip: !enabled ? 'turned_off' : !email ? 'no_address' : null,
    });
    if (sms && template !== 'cancellation') {
      const phone = subject.phone;
      await this.row(trx, scope, subject, template, 'sms', dueAt, now, {
        toMasked: phone ? maskPhone(phone) : null,
        skip: !enabled ? 'turned_off' : !phone ? 'no_address' : this.options.sms ? null : 'sms_unavailable',
      });
    }
  }

  private async row(
    trx: Transaction<DB>,
    scope: IntentScope,
    subject: Subject,
    template: NotificationTemplateKey | 'staff_reply' | GiftCardTemplate | MarketingTemplate,
    channel: 'email' | 'sms',
    dueAt: Date,
    now: Date,
    outcome: { toMasked: string | null; skip: string | null; segments?: number | null },
  ): Promise<string> {
    const dueNow = dueAt.getTime() <= now.getTime();
    const queued = outcome.skip === null;
    const row = await trx
      .insertInto('notification')
      .values({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        reservation_id: subject.reservationId ?? null,
        waitlist_entry_id: subject.waitlistEntryId ?? null,
        gift_card_id: subject.giftCardId ?? null,
        marketing_recipient_id: subject.marketingRecipientId ?? null,
        // O5 (DR-165): a campaign e-mail goes on the marketing stream, everything else on the transactional one.
        stream: template === 'marketing_campaign' ? 'marketing' : 'transactional',
        channel,
        template,
        language: subject.language,
        to_masked: outcome.toMasked,
        status: queued ? 'queued' : 'skipped',
        skip_reason: outcome.skip,
        // FEAT-026 P2: a campaign SMS counts its segments when queued (the budget); the sender sets the final count.
        segments: outcome.segments ?? null,
        due_at: dueAt,
        enqueued_at: queued && dueNow ? now : null,
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (!queued || !dueNow) return row.id;
    if (!this.queue) throw new Error('the job queue is not configured (DATABASE_URL)');
    await this.queue.enqueue(trx, 'notificationSend', {
      payload: { notificationId: row.id },
      scope: { organisationId: scope.organisationId, locationId: scope.locationId },
      singletonKey: row.id,
    });
    return row.id;
  }
}
