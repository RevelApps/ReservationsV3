import type { PermissionKey } from '@guestit/contracts';
import type { IconName } from '../../ui/Icon';

/**
 * The settings menu (block B22a; the prototype's SETNAV, register DR-73 a):
 * only the screens of documented settings, grouped as in the prototype. Each
 * screen names the permission that opens it; a screen the user may read but
 * not change shows read only (DR-73 d 3). E-mails and the message log arrive
 * with block B22b (DR-74); reservation types with block B29 (DR-78).
 * Booking Experiences arrive with block B32; Google Reservations, the first
 * integration, with block B33 (FEAT-009); the POS walk-in import with block
 * B35 (POS-001; integration.manage); the data import with block B23
 * (AIMIG-001..004; import.execute); staff with FEAT-015 (user.manage). Reviews arrive with
 * FEAT-024 P10 (DR-161 af).
 */
export type SectionKey =
  | 'general'
  | 'hours'
  | 'avail'
  | 'zones'
  | 'stay'
  | 'arrival'
  | 'rules'
  | 'gtags'
  | 'rtags'
  | 'phases'
  | 'rtypes'
  | 'offers'
  | 'bx'
  | 'gcards'
  | 'menus'
  | 'widget'
  | 'wed'
  | 'emails'
  | 'messages'
  | 'mkt'
  | 'google'
  | 'pos'
  | 'intg'
  | 'more'
  | 'reviews'
  | 'import'
  | 'staff'
  | 'setup'
  | 'hq';

export interface Section {
  key: SectionKey;
  icon: IconName;
  /** Opens the screen (read). */
  read: PermissionKey;
  /** Changes on the screen; without it the screen is read only. */
  write: PermissionKey;
}

export const SETTINGS_GROUPS: { group: string; sections: Section[] }[] = [
  {
    group: 'restaurant',
    sections: [
      { key: 'general', icon: 'gear', read: 'settings.modify', write: 'settings.modify' },
      { key: 'hours', icon: 'clock', read: 'settings.modify', write: 'settings.modify' },
      { key: 'avail', icon: 'cal', read: 'settings.modify', write: 'settings.modify' },
    ],
  },
  {
    group: 'capacity',
    sections: [
      { key: 'zones', icon: 'seat', read: 'settings.modify', write: 'settings.modify' },
      { key: 'stay', icon: 'hourglass', read: 'settings.modify', write: 'settings.modify' },
      { key: 'arrival', icon: 'hourglass', read: 'capacity.modify', write: 'capacity.modify' },
      { key: 'rules', icon: 'sliders', read: 'capacity.modify', write: 'capacity.modify' },
    ],
  },
  {
    group: 'guest',
    sections: [
      { key: 'gtags', icon: 'tag', read: 'reservation.read', write: 'settings.modify' },
      { key: 'rtags', icon: 'tag', read: 'reservation.read', write: 'settings.modify' },
      { key: 'rtypes', icon: 'tag', read: 'reservation.read', write: 'settings.modify' },
      { key: 'phases', icon: 'check', read: 'reservation.read', write: 'settings.modify' },
      { key: 'offers', icon: 'pct', read: 'settings.modify', write: 'settings.modify' },
      { key: 'bx', icon: 'gift', read: 'settings.modify', write: 'settings.modify' },
      // FEAT-025 § 4 (P1 slice 3b): what the location sells as gift cards and packages.
      { key: 'gcards', icon: 'gift', read: 'giftcard.manage', write: 'giftcard.manage' },
      // FEAT-024 P9 (DR-161 ab): menu cards as PDF, as in v48.
      { key: 'menus', icon: 'clip', read: 'settings.modify', write: 'settings.modify' },
    ],
  },
  {
    group: 'communication',
    sections: [
      { key: 'widget', icon: 'monitor', read: 'settings.modify', write: 'settings.modify' },
      // FEAT-024 P9: as in v48, the visual widget editor is its own entry after the overview.
      { key: 'wed', icon: 'palette', read: 'settings.modify', write: 'settings.modify' },
      { key: 'emails', icon: 'inbox', read: 'settings.modify', write: 'settings.modify' },
      // FEAT-024 P10 (DR-161 af): reviews guests leave through the review request.
      { key: 'reviews', icon: 'star', read: 'guest.read', write: 'guest.modify' },
      { key: 'messages', icon: 'list', read: 'reservation.read', write: 'reservation.read' },
      // FEAT-026 (DR-175): the organisation's campaign sender, quiet hours, frequency cap and approval step.
      { key: 'mkt', icon: 'mail', read: 'marketing.settings', write: 'marketing.settings' },
    ],
  },
  {
    // FEAT-015: Settings → Staff (the reference's Beheer → Organisatie → Medewerkers). FEAT-024: the prototype's order.
    group: 'organisation',
    sections: [{ key: 'staff', icon: 'users', read: 'user.manage', write: 'user.manage' }],
  },
  {
    group: 'integrations',
    sections: [
      // FEAT-024 P10: the prototype's Integrations overview and More from Guestit lead this group.
      { key: 'intg', icon: 'plug', read: 'settings.modify', write: 'settings.modify' },
      { key: 'google', icon: 'location', read: 'settings.modify', write: 'settings.modify' },
      { key: 'pos', icon: 'receipt', read: 'integration.manage', write: 'integration.manage' },
      { key: 'more', icon: 'spark', read: 'settings.modify', write: 'settings.modify' },
    ],
  },
  {
    group: 'data',
    sections: [{ key: 'import', icon: 'file', read: 'import.execute', write: 'import.execute' }],
  },
  {
    // FEAT-024 P10: the prototype's "Getting started" group with the five setup steps.
    group: 'start',
    sections: [{ key: 'setup', icon: 'spark', read: 'settings.modify', write: 'settings.modify' }],
  },
];

/** HQ's defaults: only for an organisation (or platform) membership with settings.modify. */
export const HQ_SECTION: Section = { key: 'hq', icon: 'users', read: 'settings.modify', write: 'settings.modify' };

export const ALL_SECTIONS: Section[] = [...SETTINGS_GROUPS.flatMap((g) => g.sections), HQ_SECTION];

/** What everyone on the floor holds: enough for the day, no reason to see Management. */
const EVERYDAY: readonly PermissionKey[] = ['reservation.read', 'guest.modify'];

/**
 * Management is for who may change something of the location (DR-202). Others do
 * not see it at all, also not through a direct address.
 */
export const canManage = (can: (permission: PermissionKey) => boolean): boolean =>
  ALL_SECTIONS.some((s) => !EVERYDAY.includes(s.write) && can(s.write));
