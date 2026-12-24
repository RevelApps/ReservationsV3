/**
 * @guestit/backend — server-side building blocks shared by api and worker
 * (block B07). Every piece exists once: the database types and tenant
 * context, link tokens, the job catalogue with transactional enqueue and
 * the job runtime, email delivery, audit partitions, audit retention and guest retention.
 */
export * from './database/database.ts';
export * from './database/tenant-context.ts';
export * from './links/links.ts';
export * from './crypto/sealed.ts';
export * from './gift-cards/voucher.ts';
export * from './gift-cards/sweep.ts';
export * from './gift-cards/order-sweep.ts';
export * from './jobs/catalogue.ts';
export * from './jobs/boss.ts';
export * from './jobs/queue.ts';
export * from './jobs/runtime.ts';
export * from './jobs/scoped-job.ts';
export * from './email/texts.ts';
export * from './exports/texts.ts';
export * from './email/layout.ts';
export * from './email/transport.ts';
export * from './email/delivery.ts';
export * from './audit/maintenance.ts';
export * from './guests/consent-keys.ts';
export * from './guests/retention.ts';
export * from './services/auto-checkout.ts';
export * from './capacity/hold-expiry.ts';
export * from './idempotency/purge.ts';
export * from './trials/lifecycle.ts';
export * from './integrations/external-restaurant/index.ts';
export * from './reservations/check-out-due.ts';
export * from './decisions/outcome.ts';
export * from './time/time.ts';
export * from './notifications/render.ts';
export * from './notifications/email-design.ts';
export * from './notifications/templates.ts';
export * from './notifications/intents.ts';
export * from './notifications/sender.ts';
export * from './notifications/messaging.ts';
export * from './notifications/cm-sms.ts';
export * from './notifications/cm-webhook.ts';
export * from './notifications/sms-usage.ts';
// FEAT-026: marketing campaigns — the pure rules, the sender-domain port, the audience reader and the batch job.
export * from './marketing/rules.ts';
export * from './marketing/sender-domain.ts';
export * from './marketing/audience.ts';
export * from './marketing/message.ts';
export * from './marketing/campaign-send.ts';
export * from './marketing/automation.ts';
export * from './files/object-store.ts';
export * from './files/malware-scanner.ts';
export * from './files/attachment-jobs.ts';
export * from './files/widget-asset-jobs.ts';
export * from './files/menu-jobs.ts';
export * from './guests/identity-keys.ts';
export * from './guests/matching.ts';
// Block B24: the service rules and their readers, shared by the api and the import dry run (worker).
export * from './services/service-rules.ts';
export * from './services/service-records.ts';
export * from './imports/errors.ts';
export * from './imports/source.ts';
export * from './imports/formats.ts';
export * from './imports/zenchef-service-list.ts';
export * from './imports/extraction.ts';
export * from './imports/document-store.ts';
export * from './imports/batch-link.ts';
export * from './imports/categories.ts';
export * from './imports/ai-switch.ts';
export * from './imports/schema.ts';
export * from './imports/normalise.ts';
export * from './imports/location-columns.ts';
export * from './imports/dry-run-dependencies.ts';
export { jobErased } from './imports/erasure.ts';
export * from './imports/consent.ts';
export * from './imports/masking.ts';
export * from './imports/ai.ts';
export * from './imports/anthropic.ts';
export * from './reporting/advice-wording.ts';
export * from './imports/mapping.ts';
export * from './imports/templates.ts';
export * from './imports/template-store.ts';
export * from './imports/analyze.ts';
export * from './imports/rows.ts';
export * from './imports/plan.ts';
export * from './imports/dry-run.ts';
export * from './imports/fill.ts';
