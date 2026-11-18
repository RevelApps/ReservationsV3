import { z } from 'zod';

/**
 * Reservation attachments (block B30; FEAT-005; decisions B13, T12; register
 * DR-91). Staff only; no guest uploads.
 *
 *   GET    /orgs/{orgId}/locations/{locationId}/reservations/{id}/attachments                 list (reservation.read)
 *   POST   /orgs/{orgId}/locations/{locationId}/reservations/{id}/attachments?filename        upload the raw bytes (reservation.modify)
 *   GET    /orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}/link               a short-lived link (reservation.read)
 *   GET    /orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}/content?token      the file, clean only (reservation.read)
 *   DELETE /orgs/{orgId}/locations/{locationId}/attachments/{attachmentId}                    soft delete (reservation.modify)
 *
 * An upload lands in quarantine; only a clean malware scan makes it
 * downloadable; a scanner failure keeps it there (fail closed). The type is
 * decided by the bytes (JPEG, PNG, WebP, PDF), image metadata is removed
 * before storing, and nothing in a file is interpreted.
 */

/** Decision B13 (FEAT-005 O2). */
export const ATTACHMENT_LIMITS = {
  /** Bytes per file. */
  fileBytes: 10 * 1024 * 1024,
  /** Files per reservation (deleted ones do not count). */
  perReservation: 10,
  /** Bytes per location (deleted ones do not count). */
  locationBytes: 2 * 1024 * 1024 * 1024,
} as const;

/** How long a download link works. */
export const ATTACHMENT_LINK_SECONDS = 300;

/** FEAT-005 P3 without HEIC/HEIF (DR-91 a). */
export const AttachmentType = z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
export type AttachmentType = z.infer<typeof AttachmentType>;

/** `quarantined` until scanned; `failed` when the scanner could not judge it after its retries. */
export const AttachmentScanStatus = z.enum(['quarantined', 'clean', 'infected', 'failed']);
export type AttachmentScanStatus = z.infer<typeof AttachmentScanStatus>;

export const Attachment = z.object({
  id: z.uuid(),
  reservationId: z.uuid(),
  filename: z.string(),
  contentType: AttachmentType,
  sizeBytes: z.int(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  scanStatus: AttachmentScanStatus,
  uploadedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});
export type Attachment = z.infer<typeof Attachment>;

export const AttachmentList = z.object({
  items: z.array(Attachment),
  limits: z.object({ fileBytes: z.int(), perReservation: z.int(), locationBytes: z.number() }),
  /** Bytes the location's attachments use now. */
  locationBytes: z.number(),
});
export type AttachmentList = z.infer<typeof AttachmentList>;

export const AttachmentUploadQuery = z.strictObject({
  /** The original name; a pasted screenshot has none and gets one (FEAT-005 P4). */
  filename: z.string().max(255).optional(),
});
export type AttachmentUploadQuery = z.infer<typeof AttachmentUploadQuery>;

/** 201 for a new file; 200 with the existing one when the same bytes are already on the reservation. */
export const AttachmentUploadResult = z.object({ attachment: Attachment, duplicate: z.boolean() });
export type AttachmentUploadResult = z.infer<typeof AttachmentUploadResult>;

export const AttachmentLink = z.object({
  /** Relative to the API base; works for this user only, until `expiresAt`. */
  url: z.string(),
  expiresAt: z.iso.datetime(),
});
export type AttachmentLink = z.infer<typeof AttachmentLink>;

export const AttachmentContentQuery = z.strictObject({ token: z.string().min(20).max(400) });
export type AttachmentContentQuery = z.infer<typeof AttachmentContentQuery>;
