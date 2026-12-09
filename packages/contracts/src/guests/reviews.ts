import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';

/**
 * FEAT-024 P10 (prototype v48 `SCR.reviews`; register DR-161 af): reviews
 * guests leave through the review request, collected by Guestit itself.
 */
export const REVIEW_TOPICS = ['service', 'food', 'waiting', 'atmosphere'] as const;
export const ReviewTopic = z.enum(REVIEW_TOPICS);
export type ReviewTopic = z.infer<typeof ReviewTopic>;
export const REVIEW_TEXT_MAX = 2000;

const Topics = z
  .array(ReviewTopic)
  .max(REVIEW_TOPICS.length)
  .refine((items) => new Set(items).size === items.length, { message: 'each topic once' });

export const Review = z.object({
  id: z.uuid(),
  reservationId: z.uuid(),
  guestId: z.uuid().nullable(),
  /** The name on the booking; null once the guest was anonymised. */
  guestName: z.string().nullable(),
  /** The visit's business date at the location. */
  visitDate: LocalDateString,
  score: z.int().min(1).max(5),
  liked: z.array(ReviewTopic),
  disliked: z.array(ReviewTopic),
  body: z.string().nullable(),
  reply: z.string().nullable(),
  repliedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Text and reply removed with the guest's data (retention or Delete); the score stays. */
  redacted: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
  version: z.int().min(1),
});
export type Review = z.infer<typeof Review>;

export const ReviewList = z.object({
  items: z.array(Review),
  summary: z.object({
    count: z.int().min(0),
    /** One decimal; null without reviews. */
    average: z.number().nullable(),
    /** Reviews per score, 1 star first (5 entries). */
    distribution: z.array(z.int().min(0)).length(5),
    topics: z.array(z.object({ topic: ReviewTopic, liked: z.int().min(0), disliked: z.int().min(0) })),
  }),
});
export type ReviewList = z.infer<typeof ReviewList>;

/** Staff's reply; null removes it. */
export const ReplyReviewRequest = z
  .object({
    reply: z.string().trim().min(1).max(REVIEW_TEXT_MAX).nullable(),
    version: z.int().min(1),
  })
  .strict();
export type ReplyReviewRequest = z.infer<typeof ReplyReviewRequest>;

/** The guest's review page behind the manage link. */
export const ManageReview = z.object({
  restaurant: z.string(),
  visitDate: LocalDateString,
  /** True once the visit is over and no review was left yet. */
  allowed: z.boolean(),
  review: z
    .object({
      score: z.int().min(1).max(5),
      liked: z.array(ReviewTopic),
      disliked: z.array(ReviewTopic),
      body: z.string().nullable(),
      reply: z.string().nullable(),
    })
    .nullable(),
  /** The restaurant's own review page (for example Google), offered after a review. */
  reviewLink: z.string().nullable(),
});
export type ManageReview = z.infer<typeof ManageReview>;

export const SubmitReviewRequest = z
  .object({
    score: z.int().min(1).max(5),
    liked: Topics,
    disliked: Topics,
    body: z.string().trim().max(REVIEW_TEXT_MAX).nullable(),
  })
  .strict()
  .refine((r) => !r.liked.some((topic) => r.disliked.includes(topic)), {
    message: 'a topic is good or could be better, not both',
    path: ['disliked'],
  });
export type SubmitReviewRequest = z.infer<typeof SubmitReviewRequest>;
