/** What the server accepts as a file on a reservation (FEAT-005: JPEG, PNG, WebP, PDF). */
export const ATTACHMENT_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf';

/** Refused before sending; some browsers give no type, then the extension counts. The server checks the content. */
export function isAttachable(file: File): boolean {
  return file.type
    ? /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)
    : /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
}
