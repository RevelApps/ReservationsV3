/**
 * The identity keys of a guest live in packages/backend since block B23 (the
 * worker's import analysis needs the same phone rule); one implementation,
 * re-exported here for the api's modules.
 */
export { emailKey, normalisePhone, type PhoneResult } from '@guestit/backend';
