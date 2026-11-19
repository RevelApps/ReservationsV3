import { config } from 'zod';

/**
 * The pages run under a Content-Security-Policy without `unsafe-eval` (block
 * B26; register DR-108). Zod would otherwise probe `new Function` on its first
 * parse — caught, but reported by the browser as a policy violation — and
 * compile schemas with it. Jitless: no probe, no compiled schemas. Imported
 * first by both entry points, before anything parses.
 */
config({ jitless: true });
