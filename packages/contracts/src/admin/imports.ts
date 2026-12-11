import { z } from 'zod';
import { ImportAiOutcome, ImportFailure, ImportSourceType } from '../imports/imports.ts';

/**
 * The AI import in the Guestit Admin console (FEAT-025 part 7; DR-164; ADR
 * 0020). Platform routes, import.execute on a platform grant (platform_admin):
 *
 *   GET /admin/imports/usage?days        imports, AI calls, tokens and estimated cost per organisation
 *   GET /admin/imports/failed            the latest failed imports (codes, no file name)
 *   GET /admin/imports/templates         learned templates (structure only)
 *   GET /admin/imports/settings          the AI import switch
 *   PUT /admin/imports/settings          turn the AI import off or on (step-up; audited)
 *
 * Never a file name, a value or a guest: counts, tokens, cost, codes, structure.
 */

export const AdminImportUsageQuery = z.object({
  days: z.coerce.number().int().min(1).max(366).default(30),
});
export type AdminImportUsageQuery = z.infer<typeof AdminImportUsageQuery>;

export const AdminImportUsage = z.object({
  organisationId: z.uuid(),
  organisationName: z.string(),
  imports: z.int().nonnegative(),
  failed: z.int().nonnegative(),
  aiCalls: z.int().nonnegative(),
  inputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(),
  /** The estimate in US dollars of the calls with a known price. */
  costUsd: z.number().nonnegative(),
  /** Calls without a known price (not in costUsd). */
  unpricedCalls: z.int().nonnegative(),
  lastImportAt: z.iso.datetime({ offset: true }).nullable(),
});
export type AdminImportUsage = z.infer<typeof AdminImportUsage>;

export const AdminImportUsageList = z.object({
  since: z.iso.datetime({ offset: true }),
  items: z.array(AdminImportUsage),
  totals: z.object({
    imports: z.int().nonnegative(),
    aiCalls: z.int().nonnegative(),
    inputTokens: z.int().nonnegative(),
    outputTokens: z.int().nonnegative(),
    costUsd: z.number().nonnegative(),
  }),
});
export type AdminImportUsageList = z.infer<typeof AdminImportUsageList>;

export const AdminFailedImport = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  locationId: z.uuid(),
  locationName: z.string(),
  sourceType: ImportSourceType,
  failure: ImportFailure.nullable(),
  aiOutcome: ImportAiOutcome.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type AdminFailedImport = z.infer<typeof AdminFailedImport>;
export const AdminFailedImportList = z.object({ items: z.array(AdminFailedImport) });
export type AdminFailedImportList = z.infer<typeof AdminFailedImportList>;

export const AdminImportTemplate = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  version: z.int().min(1),
  status: z.enum(['active', 'retired']),
  platform: z.string().nullable(),
  columns: z.int().nonnegative(),
  mappedColumns: z.int().nonnegative(),
  uses: z.int().nonnegative(),
  lastUsedAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type AdminImportTemplate = z.infer<typeof AdminImportTemplate>;
export const AdminImportTemplateList = z.object({ items: z.array(AdminImportTemplate) });
export type AdminImportTemplateList = z.infer<typeof AdminImportTemplateList>;

/** The AI import kill switch: off = no AI call for any import (mapping by hand, no document extraction). */
export const ImportAiSetting = z.object({
  aiEnabled: z.boolean(),
  version: z.int().min(1),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ImportAiSetting = z.infer<typeof ImportAiSetting>;

export const UpdateImportAiSettingRequest = z.strictObject({
  aiEnabled: z.boolean(),
  version: z.int().min(1),
});
export type UpdateImportAiSettingRequest = z.infer<typeof UpdateImportAiSettingRequest>;
