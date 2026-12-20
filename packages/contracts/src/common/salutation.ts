import { z } from 'zod';

/**
 * FEAT-023 (DR-160 b): Mr, Mrs, Fam., Company — display only. Shared by the
 * booking contact (reservations), the guest profile and the import (DR-189),
 * so none of them imports another's module for it.
 */
export const Salutation = z.enum(['mr', 'mrs', 'family', 'company']);
export type Salutation = z.infer<typeof Salutation>;
