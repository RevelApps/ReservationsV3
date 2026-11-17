import type { Me, PermissionKey } from '@guestit/contracts';

/**
 * Pure helpers for the Guestit Admin console (block B27a; register DR-79).
 * What a screen shows follows the platform memberships of GET /me; the
 * server decides every request.
 */
export interface ConsoleRights {
  /** Any platform membership: the console opens. */
  member: boolean;
  read: boolean;
  create: boolean;
  access: boolean;
  manage: boolean;
}

export function consoleRights(me: Me | undefined): ConsoleRights {
  const held = new Set<PermissionKey>();
  let member = false;
  for (const m of me?.memberships ?? []) {
    if (m.scope !== 'platform') continue;
    member = true;
    for (const key of m.permissions) held.add(key);
  }
  return {
    member,
    read: held.has('organisation.read'),
    create: held.has('organisation.create'),
    access: held.has('support.access'),
    manage: held.has('support.manage'),
  };
}

/** Only platform memberships (a Guestit user without a restaurant membership): the console is home. */
export function consoleOnly(me: Me): boolean {
  return me.memberships.length > 0 && me.memberships.every((m) => m.scope === 'platform');
}

/** A URL-safe slug from a name: lower case, a–z, 0–9 and single hyphens (the contracts' Slug). */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
}

/** The durations offered for support access, in minutes; at most 8 hours (decision B5). */
export const SUPPORT_DURATIONS = [30, 60, 120, 240, 480] as const;

/** Minutes left until an instant, rounded up; 0 when it has passed. */
export function minutesLeft(expiresAt: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 60_000));
}

/** A written reason is at least 5 characters without the surrounding spaces (as the server checks). */
export const reasonOk = (reason: string) => reason.trim().length >= 5 && reason.length <= 500;
