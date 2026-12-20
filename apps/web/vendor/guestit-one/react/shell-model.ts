// guestit. one shell: the menu contract every Guestit app registers with (OS-002, product owner 20-12-2026), and the pure rules the
// shell applies to it. No React, no router, no storage of its own: an app declares its menu once, the shell filters it
// by the app's own permission and feature checks, finds the active route and keeps the user's favourites valid.
// The server still enforces every right; hiding an entry is a convenience, never the protection.

/** One entry of an app's menu: a main group (top level) or a destination inside it. */
export interface ShellNavItem {
  /** stable id, never shown and never renamed: favourites and tests refer to it */
  id: string
  /** the app's translation key; the app's `t` turns it into words */
  labelKey: string
  /** a shorter label for the compact panel (a translation key as well); defaults to labelKey */
  shortLabelKey?: string
  /** an icon token the app's `icon` function draws (the shell has no icon set of its own) */
  icon?: string
  /** the route this entry opens; a group with children may leave it out */
  to?: string
  /** destinations inside a main group, shown as the tree (wide) or a popover (compact) */
  children?: ShellNavItem[]
  /** a heading above this child, starting a sub-section inside the group (e.g. Beheer › Restaurant) */
  sectionKey?: string
  /** 'prefix' (default): /reports also covers /reports/2026; 'exact': only the route itself */
  match?: 'exact' | 'prefix'
  /** the app's permission name; the entry shows only when access.can(permission) */
  permission?: string
  /** the app's feature flag; the entry shows only when access.feature(flag) */
  feature?: string
  /** may be pinned as a favourite (destinations only); default true for a destination with a route */
  favorite?: boolean
  /** where a main group stands: the normal list, or apart at the bottom (Beheer) */
  placement?: 'main' | 'admin'
  /** a number on the entry (unread messages, open tasks) with its spoken label */
  count?: number
  countLabel?: string
  /** 1.4.8: the count asks for action now (POS: a pickup order almost late, a printer alarm). Drawn in the error
   *  colour at the same size, so nothing moves; a group's count turns alarm when one of its children is. Colour is
   *  never the only signal: say it in countLabel too ("2 orders, 1 almost late"). */
  countTone?: 'alarm'
  /** a live state of a phone tab (Teams: clocked in). Its word replaces the label in the bar, with a static dot
   *  instead of the icon, never a timer; `name` is the tab's accessible name and starts with that word (WCAG 2.5.3).
   *  Words, not keys: the app fills them in, like countLabel. */
  status?: { label: string; name: string; tone: 'live' }
  /** the one main action in the middle of the phone bar (Teams: Inklokken): a filled pill at every moment */
  emphasis?: 'primary'
}

export interface ShellAccess {
  can?: (permission: string) => boolean
  feature?: (flag: string) => boolean
}

/** An entry after filtering: words filled in, children filtered, empty groups gone. */
export interface ShellResolvedItem extends Omit<ShellNavItem, 'children'> {
  label: string
  shortLabel: string
  section?: string
  children?: ShellResolvedItem[]
}

const allowed = (item: ShellNavItem, access: ShellAccess) =>
  (!item.permission || (access.can?.(item.permission) ?? false)) && (!item.feature || (access.feature?.(item.feature) ?? false))

/** Filters the menu by the user's access and fills in the words. A group left without children and without a route
 *  of its own disappears, so nobody sees an empty heading. */
export function resolveMenu(items: ShellNavItem[], access: ShellAccess, t: (key: string) => string): ShellResolvedItem[] {
  const out: ShellResolvedItem[] = []
  for (const item of items) {
    if (!allowed(item, access)) continue
    const { children, ...rest } = item
    const kids = children ? resolveMenu(children, access, t) : undefined
    if (children && !kids!.length && !item.to) continue
    out.push({
      ...rest,
      label: t(item.labelKey),
      shortLabel: t(item.shortLabelKey ?? item.labelKey),
      ...(item.sectionKey ? { section: t(item.sectionKey) } : {}),
      ...(kids && kids.length ? { children: kids } : {}),
    })
  }
  return out
}

/** Every place the menu can open, groups with their own route included, in menu order. */
export function destinations(items: ShellResolvedItem[]): ShellResolvedItem[] {
  return items.flatMap((item) => [...(item.to ? [item] : []), ...(item.children ? destinations(item.children) : [])])
}

const matches = (item: ShellResolvedItem, pathname: string) =>
  !!item.to && (pathname === item.to || ((item.match ?? 'prefix') === 'prefix' && pathname.startsWith(`${item.to}/`)))

/** The active main group and destination for a path: the longest matching route wins, so /settings/zones selects
 *  Zones and not the Beheer overview at /settings. */
export function activeTrail(items: ShellResolvedItem[], pathname: string): { group?: string; item?: string } {
  let best: { group: string; item: string; length: number } | undefined
  for (const group of items) {
    for (const item of [group, ...(group.children ? destinations(group.children) : [])]) {
      if (matches(item, pathname) && (!best || item.to!.length > best.length))
        best = { group: group.id, item: item.id, length: item.to!.length }
    }
  }
  return best ? { group: best.group, item: best.item } : {}
}

/** The leaf a favourite may point at: a destination with a route that allows it. */
export function favouriteCandidates(items: ShellResolvedItem[]): ShellResolvedItem[] {
  return destinations(items).filter((item) => item.favorite ?? true)
}

/** Keeps only favourites the user can still open (rights change, a feature goes off), in their own order, once. */
export function pruneFavourites(ids: readonly string[], items: ShellResolvedItem[]): string[] {
  const open = new Set(favouriteCandidates(items).map((item) => item.id))
  return [...new Set(ids)].filter((id) => open.has(id))
}

/** Where the shell keeps a user's choices (compact panel, favourites): per product, tenant and user, nothing else.
 *  A temporary local fallback until a central preference service exists (OS-002); it holds ids, never guest data. */
export interface ShellPreferenceScope {
  product: string
  tenantId: string
  userId: string
}
export interface ShellPreferences {
  compact: boolean
  favourites: string[]
}
export const preferenceKey = (scope: ShellPreferenceScope) =>
  `guestit-one.shell.v1.${scope.product}.${scope.tenantId}.${scope.userId}`

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>

export function readPreferences(store: KeyValueStore | undefined, scope: ShellPreferenceScope, defaults: ShellPreferences): ShellPreferences {
  try {
    const raw = store?.getItem(preferenceKey(scope))
    if (!raw) return defaults
    const data = JSON.parse(raw) as Partial<ShellPreferences>
    return {
      compact: typeof data.compact === 'boolean' ? data.compact : defaults.compact,
      favourites: Array.isArray(data.favourites) ? data.favourites.filter((id): id is string => typeof id === 'string') : defaults.favourites,
    }
  } catch {
    return defaults
  }
}

export function writePreferences(store: KeyValueStore | undefined, scope: ShellPreferenceScope, prefs: ShellPreferences): void {
  try {
    store?.setItem(preferenceKey(scope), JSON.stringify({ compact: prefs.compact, favourites: prefs.favourites }))
  } catch {
    // private mode or a full store: the choice lasts for this visit only
  }
}
