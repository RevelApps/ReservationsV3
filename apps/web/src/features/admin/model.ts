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
  /** Block B27b: verify external links (external_link.verify on a Guestit role). */
  verify: boolean;
  /** Block B27b: POS connection records for any restaurant (integration.manage on a Guestit role). */
  integrations: boolean;
  /** Trial conversion (trial.convert, block B28a): the Convert button after the password. */
  convert: boolean;
  /** Block B36: the SMS usage report for invoicing (trial.convert: the commercial permission; DR-100). */
  usage: boolean;
  /** FEAT-025 part 7: the AI import usage, failures, templates and switch (import.execute on a Guestit role). */
  imports: boolean;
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
    verify: held.has('external_link.verify'),
    integrations: held.has('integration.manage'),
    convert: held.has('trial.convert'),
    usage: held.has('trial.convert'),
    imports: held.has('import.execute'),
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

/** The links a location may get a new proposal for: none open (proposed or verified). */
export function linkableLocations<L extends { id: string; archived: boolean }>(
  locations: readonly L[],
  links: readonly { location: { id: string }; status: string }[],
): L[] {
  const open = new Set(
    links.filter((l) => l.status === 'proposed' || l.status === 'verified').map((l) => l.location.id),
  );
  return locations.filter((l) => !l.archived && !open.has(l.id));
}

/** Open links first (proposed, then verified), then the closed ones; newest first within each. */
export function sortLinks<T extends { status: string; createdAt: string }>(links: readonly T[]): T[] {
  const rank: Record<string, number> = { proposed: 0, verified: 1, rejected: 2, unlinked: 2 };
  return [...links].sort(
    (a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || b.createdAt.localeCompare(a.createdAt),
  );
}
