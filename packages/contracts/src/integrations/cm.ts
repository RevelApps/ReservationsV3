import { z } from 'zod';
import { MessagingWebhookResult } from './messaging.ts';

/**
 * CM.com's callbacks (FEAT-026 P3, part B; DR-177). CM.com signs nothing, so
 * Guestit's route carries a secret path token (CM_WEBHOOK_TOKEN), optionally
 * an IP allowlist (CM_WEBHOOK_ALLOWED_IPS) and the public rate limit. The body
 * is a hint: a status only changes a message Guestit sent (matched by our own
 * `reference`, the notification id), and a reply only acts as STOP.
 *
 * Shapes as documented at developers.cm.com (checked 2026-12-12):
 * - status report (POST JSON):
 *   `{"messages":{"msg":{"received","to","reference","status":{"code","errorCode","errorDescription"},"operator"}}}`;
 *   codes 0 accepted by the operator, 1 rejected, 2 delivered, 3 failed,
 *   4 read (not SMS); `received` is local time (CET/CEST) without an offset;
 * - incoming message (POST JSON):
 *   `{"from":{"number","name"},"to":{"number"},"message":{"text","media","custom"},"reference","groupings","timeUtc","channel"}`.
 * Not confirmed and therefore accepted loosely: whether `msg` can be an array,
 * whether numbers come as `0031…`, `31…` or `+31…`, and the exact types of
 * `code` and `errorCode` (number or string). XML status reports are not accepted.
 */

const Code = z.union([z.int(), z.string().regex(/^\d{1,4}$/)]).transform((value) => Number(value));

export const CmStatusMessage = z.looseObject({
  received: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  reference: z.string().max(200).optional(),
  status: z.looseObject({
    code: Code,
    errorCode: z
      .union([z.int(), z.string().max(20)])
      .nullable()
      .optional(),
    errorDescription: z.string().max(500).nullable().optional(),
  }),
});
export type CmStatusMessage = z.infer<typeof CmStatusMessage>;

export const CmStatusReport = z.looseObject({
  messages: z.looseObject({
    msg: z.union([CmStatusMessage, z.array(CmStatusMessage).max(100)]),
  }),
});
export type CmStatusReport = z.infer<typeof CmStatusReport>;

/** CM.com status codes; only 1, 2 and 3 change anything. */
export const CM_STATUS = { accepted: 0, rejected: 1, delivered: 2, failed: 3, read: 4 } as const;

export const CmInboundMessage = z.looseObject({
  from: z.looseObject({ number: z.string().max(40) }),
  to: z.looseObject({ number: z.string().max(40) }).optional(),
  message: z.looseObject({ text: z.string().max(1600).nullable().optional() }),
  reference: z.string().max(200).nullable().optional(),
  timeUtc: z.string().max(40).nullable().optional(),
  channel: z.string().max(40).nullable().optional(),
});
export type CmInboundMessage = z.infer<typeof CmInboundMessage>;

/** What became of each event in the callback (a status report can carry several). */
export const CmWebhookResponse = z.object({ results: z.array(MessagingWebhookResult) });
export type CmWebhookResponse = z.infer<typeof CmWebhookResponse>;
