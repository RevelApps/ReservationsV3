import { z } from 'zod';

/**
 * Menu cards (FEAT-024 P9, prototype v48 `SCR.menus`; register DR-161 ab):
 * a PDF per card, shown as a button on the booking page while published.
 * The file is scanned before anyone sees it; only a card with a clean file
 * can be published (the server and the database refuse anything else).
 */

export const MENU_LIMITS = { fileBytes: 10 * 1024 * 1024, perLocation: 30 } as const;

export const MenuScanStatus = z.enum(['quarantined', 'clean', 'infected', 'failed']);
export type MenuScanStatus = z.infer<typeof MenuScanStatus>;

export const MenuFile = z.object({
  /** The name the file was uploaded with: a label only, never a path. */
  name: z.string(),
  sizeBytes: z.int(),
  scanStatus: MenuScanStatus,
  uploadedAt: z.iso.datetime({ offset: true }),
});
export type MenuFile = z.infer<typeof MenuFile>;

export const Menu = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  position: z.int(),
  published: z.boolean(),
  file: MenuFile.nullable(),
  /** Guest opens of the file in the location's current calendar month. */
  viewsMonth: z.int(),
  updatedAt: z.iso.datetime({ offset: true }),
  version: z.int(),
});
export type Menu = z.infer<typeof Menu>;

export const MenuList = z.object({ items: z.array(Menu) });
export type MenuList = z.infer<typeof MenuList>;

const MenuName = z.string().trim().min(1).max(80);
/** An empty line is stored as none. */
const MenuDescription = z.string().trim().max(200).nullable();

export const CreateMenuRequest = z.strictObject({ name: MenuName, description: MenuDescription.optional() });
export type CreateMenuRequest = z.infer<typeof CreateMenuRequest>;

export const UpdateMenuRequest = z.strictObject({
  name: MenuName,
  description: MenuDescription,
  published: z.boolean(),
  version: z.int().min(1),
});
export type UpdateMenuRequest = z.infer<typeof UpdateMenuRequest>;

export const ReorderMenusRequest = z.strictObject({ ids: z.array(z.uuid()).max(MENU_LIMITS.perLocation) });
export type ReorderMenusRequest = z.infer<typeof ReorderMenusRequest>;

/** A published card with a clean file, as the booking page shows it. */
export const PublicMenu = z.object({ id: z.uuid(), name: z.string(), description: z.string().nullable() });
export type PublicMenu = z.infer<typeof PublicMenu>;
