import { z } from 'zod';

const Instant = z.iso.datetime({ offset: true });

// FEAT-017, FEAT-014 item 7 (register DR-145, DR-155): guest conversations
// and staff replies at a location.

export const MessageChannel = z.enum(['sms', 'email']);
export type MessageChannel = z.infer<typeof MessageChannel>;

export const GuestMessage = z.object({
  id: z.uuid(),
  direction: z.enum(['in', 'out']),
  channel: MessageChannel,
  body: z.string(),
  occurredAt: Instant,
  /** Inbound: when someone at the location read it; null while unread. */
  readAt: Instant.nullable(),
  /** A reply: who wrote it (name now), and how its sending went. */
  sentBy: z.string().nullable(),
  status: z.enum(['received', 'queued', 'sent', 'delivered', 'failed', 'skipped']),
});
export type GuestMessage = z.infer<typeof GuestMessage>;

/** One conversation per guest at the location, newest first. */
export const Conversation = z.object({
  guestId: z.uuid(),
  name: z.string(),
  /** The guest's number, masked (DR-74 f). */
  address: z.string(),
  channel: MessageChannel,
  last: GuestMessage,
  unread: z.int().min(0),
});
export type Conversation = z.infer<typeof Conversation>;

export const ConversationList = z.object({ items: z.array(Conversation), unread: z.int().min(0) });
export type ConversationList = z.infer<typeof ConversationList>;

export const ConversationThread = z.object({
  guestId: z.uuid(),
  name: z.string(),
  address: z.string(),
  channel: MessageChannel,
  /** Whether a reply can go out now: SMS switched on at the location and the guest not opted out. */
  canReply: z.boolean(),
  replyBlocked: z.enum(['sms_off', 'opted_out']).nullable(),
  messages: z.array(GuestMessage),
  /** FEAT-024 P12: the guest at this location — visits, last finished visit, the profile's tags. */
  profile: z.object({ visits: z.int().min(0), lastVisit: z.iso.date().nullable(), tags: z.array(z.string()) }),
  /**
   * FEAT-024 P12: the reservation the conversation is about — the one the latest message names, else the
   * guest's next one at this location, else the latest; null without any.
   */
  reservation: z.object({ id: z.uuid(), date: z.iso.date() }).nullable(),
});
export type ConversationThread = z.infer<typeof ConversationThread>;

/** POST …/messages/:guestId/reply */
export const ReplyRequest = z.strictObject({ body: z.string().trim().min(1).max(1000) });
export type ReplyRequest = z.infer<typeof ReplyRequest>;
