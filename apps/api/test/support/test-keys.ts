import { randomBytes } from 'node:crypto';

/**
 * The encryption key of a test run (FEAT-025; DR-168): the test app seals gift
 * card codes with it and the test worker opens them with it, as api and worker
 * share ENCRYPTION_KEY in production. Random per run, never a real key.
 */
export const TEST_ENCRYPTION_KEY = randomBytes(32);
