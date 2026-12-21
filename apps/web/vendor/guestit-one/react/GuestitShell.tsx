// guestit. one shell (OS-002, product owner 20-12-2026): the one top bar and floating navigation panel of every online Guestit
// app (Book first, then Teams, Control, HQ). Presentation only: the app passes its menu (shell-model.ts), its router's
// link, its access checks, its locations and its account menu; the shell sends nothing, fetches nothing and keeps only
// the user's own panel choice and favourites (through the app, see usePreferences in shell-model.ts).
// Colours only var(--g1-*) and var(--guestit-*); the chrome is the dark "bediening" style, the work area the app's own.
import {
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import texts from '../shell-texts.json'
import { GuestitMark } from './GuestitMark'
import {
  activeTrail,
  destinations,
  favouriteCandidates,
  pruneFavourites,
  resolveMenu,
  type ShellAccess,
  type ShellNavItem,
  type ShellResolvedItem,
} from './shell-model'

export * from './shell-model'

export type ShellLanguage = 'nl' | 'en' | 'de' | 'fr'
export type ShellTexts = (typeof texts)['nl']
/** wide: the floating panel, expanded or compact by choice; narrow (tablet portrait): always compact, the toggle opens
 *  the expanded menu over the page; phone: no panel, a bottom bar and the menu over the whole screen */
export type ShellLayout = 'wide' | 'narrow' | 'phone'

export interface ShellLinkProps {
  href: string
  className?: string
  'aria-current'?: 'page' | 'true'
  'aria-label'?: string
  onClick?: () => void
  children: ReactNode
}

export interface ShellApp {
  id: string
  /** the module name: Book, Teams, Control, HQ */
  name: string
  /** another app opens by its own address; the current app has none */
  href?: string
  icon?: ReactNode
}

export interface ShellContextOption {
  id: string
  name: string
}

export interface GuestitShellProps {
  /** the current app, e.g. { id: 'book', name: 'Book' } */
  app: ShellApp
  /** the apps this user may open (the current one included); one app shows its name without a menu */
  apps?: ShellApp[]
  lang: ShellLanguage
  texts?: Partial<ShellTexts>
  /** the app's menu, its translator and its access checks */
  menu: ShellNavItem[]
  t: (key: string) => string
  access: ShellAccess
  pathname: string
  /** the router's link; receives href */
  link: ComponentType<ShellLinkProps>
  /** draws an icon token from the menu */
  icon: (token: string) => ReactNode
  /** where the mark leads (the app's start page) */
  homeHref: string
  /** the location (or organisation) the user works in; choosing calls onSelect, the app checks the right and navigates */
  context?: { current: ShellContextOption; options: ShellContextOption[]; onSelect: (id: string) => void }
  /** help: a dialog with the app's own content (search, contact); close() closes it */
  help?: (close: () => void) => ReactNode
  /** the bell: a link with the number of unread items */
  notifications?: { href: string; count: number; label: string }
  /** the user's initials and name; menu holds the app's own items (role="menuitem"), the shell adds nothing */
  account: { name: string; initials: string; detail?: string; menu: ReactNode }
  /** something small beside the context in the top bar (a trial badge) */
  extra?: ReactNode
  /** 1.4.6: the middle of the top bar (room tabs): in the exact middle while both sides fit, otherwise beside the
   * wider side with 16 px space; full bar height (an indicator sits on the bottom edge); scrolls, never wraps */
  center?: ReactNode
  /** the panel choice and favourites (see readPreferences/writePreferences) */
  compact: boolean
  onCompactChange: (compact: boolean) => void
  favourites: string[]
  onFavouritesChange: (ids: string[]) => void
  /** the app's layout decision; default useShellLayout() */
  layout?: ShellLayout
  /** destinations (ids) on the phone's bottom bar, at most five */
  phoneTabs?: string[]
  /** called after a menu choice, e.g. to put the focus in the work area */
  onNavigate?: () => void
  mainRef?: RefObject<HTMLElement | null>
  /** id of the work area, the skip link's target (default g1s-main); an app keeps its own, e.g. main */
  mainId?: string
  /** above the page inside the work area (a trial banner) */
  banner?: ReactNode
  children: ReactNode
}

const PHONE = '(max-width: 560px)'
const NARROW = '(max-width: 900px)'
const query = (q: string) => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches
const currentLayout = (): ShellLayout => (query(PHONE) ? 'phone' : query(NARROW) ? 'narrow' : 'wide')

/** The default layout by window width: phone up to 560 px, narrow up to 900 px, wide above. An app with its own rule
 *  (Book: touch layout, landscape phone) passes `layout` instead. */
export function useShellLayout(): ShellLayout {
  const [layout, setLayout] = useState(currentLayout)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const update = () => setLayout(currentLayout())
    const lists = [window.matchMedia(PHONE), window.matchMedia(NARROW)]
    lists.forEach((l) => l.addEventListener('change', update))
    return () => lists.forEach((l) => l.removeEventListener('change', update))
  }, [])
  return layout
}

// ---- small drawn icons of the chrome itself (1.75 stroke, 24 grid) ----
const PATHS = {
  panel: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 5v14',
  chevron: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  help: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M9.2 9.2a2.8 2.8 0 0 1 5.5.8c0 1.9-2.7 2.5-2.7 4M12 17.5h.01',
  bell: 'M18 8.5a6 6 0 1 0-12 0c0 6-2.5 7.5-2.5 7.5h17S18 14.5 18 8.5zM13.7 20a2 2 0 0 1-3.4 0',
  location: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  star: 'M12 2.5l2.9 5.9 6.6.9-4.8 4.6 1.2 6.5L12 17.3 6.1 20.4l1.2-6.5L2.5 9.3l6.6-.9z',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
} as const
function Glyph({ name, filled = false }: { name: keyof typeof PATHS; filled?: boolean }) {
  return (
    <svg className="g1s-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const Divider = () => <span className="g1s-divider" aria-hidden="true" />

// ---- popovers: one open at a time per trigger, closed by Escape (focus back), a tap outside or a choice ----
function usePopover() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    const first = panel.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"]), a[href], button:not([disabled]), input')
    first?.focus()
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return { open, setOpen, trigger, panel, close: () => setOpen(false) }
}

/** A menu button opens with Down or Up as well (WAI-ARIA menu button); the popover then focuses its first item. */
function openKeys(pop: { open: boolean; setOpen: (open: boolean) => void }) {
  return (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (pop.open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    event.preventDefault()
    pop.setOpen(true)
  }
}

/** Up and down move between the items of a menu, Home and End to the ends. */
function menuKeys(event: ReactKeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"], [data-g1s-item]')].filter(
    (el) => !el.hasAttribute('disabled'),
  )
  if (!items.length) return
  event.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLElement)
  const next =
    event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
  items[next]!.focus()
}

/** Keeps a popover inside the window, next to its anchor: right of it (side) or under it (below). */
function usePlacement(open: boolean, anchor: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>, side: 'right' | 'below-start' | 'below-end') {
  const [style, setStyle] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    if (!open || !anchor.current || !panel.current) return setStyle(null)
    const place = () => {
      const a = anchor.current!.getBoundingClientRect()
      const p = panel.current!.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const gap = 8
      // 1.4.5: a sub-menu to the right keeps a small breathing space from the rail itself, not from the tile inside it
      const rail = side === 'right' ? (anchor.current!.closest('.g1s-panel') ?? anchor.current!).getBoundingClientRect() : a
      const breathe = 12
      let top = side === 'right' ? a.top : a.bottom + gap
      let left = side === 'right' ? rail.right + breathe : side === 'below-start' ? a.left : a.right - p.width
      if (side === 'right' && left + p.width > vw - gap) left = Math.max(gap, rail.left - breathe - p.width)
      left = Math.min(Math.max(gap, left), vw - p.width - gap)
      top = Math.min(Math.max(gap, top), vh - p.height - gap)
      setStyle({ top, left })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open, anchor, panel, side])
  return style ?? { top: -9999, left: -9999 }
}

const fill = (template: string, label: string) => template.replace('{label}', label)

export function GuestitShell(props: GuestitShellProps) {
  const { app, apps = [app], menu, t, access, pathname, link: Link, icon, compact, favourites, onFavouritesChange } = props
  const tx: ShellTexts = { ...texts[props.lang], ...props.texts }
  // 1.4.6: with a middle slot the two sides become groups; without one the top bar's DOM is unchanged
  const wrap = (className: string, children: ReactNode) => (props.center ? <div className={className}>{children}</div> : children)
  const ownLayout = useShellLayout()
  const layout = props.layout ?? ownLayout
  const items = useMemo(() => resolveMenu(menu, access, t), [menu, access, t])
  const trail = activeTrail(items, pathname)
  const validFavourites = useMemo(() => pruneFavourites(favourites, items), [favourites, items])
  // A destination without its own icon (a favourite, a phone tab) borrows its group's.
  const byId = useMemo(
    () =>
      new Map<string, ShellResolvedItem>(
        items.flatMap((group) =>
          [group, ...(group.children ? destinations(group.children) : [])]
            .filter((item) => item.to)
            .map((item): [string, ShellResolvedItem] => [item.id, { ...item, icon: item.icon ?? group.icon }]),
        ),
      ),
    [items],
  )
  const [drawer, setDrawer] = useState(false)
  const [editing, setEditing] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const ownMain = useRef<HTMLElement>(null)
  const main = props.mainRef ?? ownMain
  const panelId = useId()

  // 1.4.10 (Codex): a favourite that is not shown now (a layout that hides its page, a right that is gone) keeps its
  // place in the stored list and shows again when its page does. Only the user removes one; the shell never prunes
  // the stored list, so a phone width can no longer wipe the desktop favourites.
  // A layout change closes the menu over the page.
  useEffect(() => setDrawer(false), [layout])

  // 1.4.11: where the focus goes once the drawer is gone; set on closing, used after the rest is no longer inert.
  const focusAfterDrawer = useRef<HTMLElement | null>(null)
  const drawerClosed = useCallback(() => {
    focusAfterDrawer.current?.focus()
    focusAfterDrawer.current = null
  }, [])
  const chosen = () => {
    if (drawer) {
      focusAfterDrawer.current = main.current
      setDrawer(false)
    }
    props.onNavigate?.()
  }
  const toggleFavourite = (id: string) =>
    onFavouritesChange(favourites.includes(id) ? favourites.filter((f) => f !== id) : [...favourites, id])

  const panelMode: 'expanded' | 'compact' = layout === 'wide' && !compact ? 'expanded' : 'compact'
  const toggleLabel = layout === 'wide' ? (compact ? tx.expand : tx.collapse) : drawer ? tx.closeMenu : tx.openMenu

  return (
    <div className="g1s" data-layout={layout} data-panel={layout === 'phone' ? 'none' : panelMode}>
      <a className="g1s-skip" href={`#${props.mainId ?? 'g1s-main'}`}>
        {tx.skip}
      </a>
      <header className="g1s-top" data-guestit-style="bediening" data-center={props.center ? '' : undefined}>
        {wrap(
          'g1s-top-start',
          <>
        <button
          ref={toggle}
          type="button"
          className="g1s-icon-button g1s-panel-toggle"
          aria-label={toggleLabel}
          aria-expanded={layout === 'wide' ? !compact : drawer}
          aria-controls={layout === 'wide' ? panelId : drawer ? `${panelId}-drawer` : undefined}
          onClick={() => (layout === 'wide' ? props.onCompactChange(!compact) : setDrawer((open) => !open))}
        >
          <Glyph name="panel" />
        </button>
        <Link href={props.homeHref} className="g1s-home" aria-label={tx.home} onClick={chosen}>
          <GuestitMark width={layout === 'phone' ? 28 : 128} background="dark" label="" />
        </Link>
        <Divider />
        <AppSwitch app={app} apps={apps} tx={tx} />
        {props.context ? (
          <>
            <Divider />
            <ContextSwitch context={props.context} tx={tx} />
          </>
        ) : null}
          </>,
        )}
        {props.center ? <div className="g1s-center">{props.center}</div> : <span className="g1s-spacer" />}
        {wrap(
          'g1s-top-end',
          <>
        {props.extra ? <span className="g1s-extra">{props.extra}</span> : null}
        {layout !== 'phone' ? <FullscreenButton tx={tx} /> : null}
        {props.help ? <HelpButton tx={tx} content={props.help} /> : null}
        {props.notifications ? (
          <>
            <Divider />
            <Link href={props.notifications.href} className="g1s-icon-button g1s-bell" aria-label={props.notifications.label} onClick={chosen}>
              <Glyph name="bell" />
              {props.notifications.count ? (
                <span className="g1s-dot-count" aria-hidden="true">
                  {props.notifications.count > 99 ? '99+' : props.notifications.count}
                </span>
              ) : null}
            </Link>
          </>
        ) : null}
        <Divider />
        <AccountMenu account={props.account} tx={tx} />
          </>,
        )}
      </header>
      <div className="g1s-body">
        {layout !== 'phone' ? (
          <nav className="g1s-panel" id={panelId} data-mode={panelMode} data-guestit-style="bediening" aria-label={tx.navigation}>
            <PanelContent
              mode={panelMode}
              items={items}
              trail={trail}
              favourites={validFavourites}
              byId={byId}
              editing={editing}
              setEditing={setEditing}
              toggleFavourite={toggleFavourite}
              link={Link}
              icon={icon}
              tx={tx}
              onChosen={chosen}
            />
          </nav>
        ) : null}
        {drawer ? (
          <Drawer id={`${panelId}-drawer`} tx={tx} onClosed={drawerClosed} onClose={() => { focusAfterDrawer.current = toggle.current; setDrawer(false) }}>
            <PanelContent
              mode="expanded"
              items={items}
              trail={trail}
              favourites={validFavourites}
              byId={byId}
              editing={editing}
              setEditing={setEditing}
              toggleFavourite={toggleFavourite}
              link={Link}
              icon={icon}
              tx={tx}
              onChosen={chosen}
            />
          </Drawer>
        ) : null}
        <main ref={main as RefObject<HTMLElement>} className="g1s-main" id={props.mainId ?? 'g1s-main'} tabIndex={-1}>
          {props.banner}
          {props.children}
        </main>
      </div>
      {layout === 'phone' && props.phoneTabs?.length ? (
        <nav className="g1s-tabbar" data-guestit-style="bediening" aria-label={tx.navigation}>
          {props.phoneTabs
            .map((id) => byId.get(id))
            .filter((item): item is ShellResolvedItem => !!item?.to)
            .slice(0, 5)
            .map((item) => (
              <Link
                key={item.id}
                href={item.to!}
                className="g1s-tab"
                aria-current={trail.item === item.id || trail.group === item.id ? 'page' : undefined}
                aria-label={item.status?.name}
                data-emphasis={item.emphasis}
                data-tone={item.status?.tone}
                onClick={chosen}
              >
                {item.status ? <span className="g1s-tab-dot" aria-hidden="true" /> : item.icon ? icon(item.icon) : null}
                <span>{item.status ? item.status.label : item.shortLabel}</span>
                <Count item={item} />
              </Link>
            ))}
        </nav>
      ) : null}
    </div>
  )
}

// ---- the panel: main groups, favourites, Beheer apart at the bottom ----
interface PanelProps {
  mode: 'expanded' | 'compact'
  items: ShellResolvedItem[]
  trail: { group?: string; item?: string }
  favourites: string[]
  byId: Map<string, ShellResolvedItem>
  editing: boolean
  setEditing: (editing: boolean) => void
  toggleFavourite: (id: string) => void
  link: ComponentType<ShellLinkProps>
  icon: (token: string) => ReactNode
  tx: ShellTexts
  onChosen: () => void
}

function PanelContent(p: PanelProps) {
  const [open, setOpen] = useState<string | undefined>(p.trail.group)
  // The active group opens by itself when the route moves to another group (back/forward, a link in a page).
  useEffect(() => setOpen(p.trail.group), [p.trail.group])
  const main = p.items.filter((item) => item.placement !== 'admin')
  const admin = p.items.filter((item) => item.placement === 'admin')
  const canPin = favouriteCandidates(p.items).length > 0
  const group = (item: ShellResolvedItem) =>
    p.mode === 'expanded' ? (
      <ExpandedGroup key={item.id} item={item} open={open === item.id} onToggle={() => setOpen(open === item.id ? undefined : item.id)} {...p} />
    ) : (
      <CompactGroup key={item.id} item={item} {...p} />
    )
  return (
    <div className="g1s-panel-inner">
      <ul className="g1s-list" role="list">
        {main.map(group)}
      </ul>
      {canPin ? (
        <section className="g1s-favourites" aria-label={p.tx.favourites}>
          {p.mode === 'expanded' ? (
            <div className="g1s-favourites-head">
              <span>{p.tx.favourites}</span>
              <button
                type="button"
                className="g1s-icon-button g1s-small"
                aria-pressed={p.editing}
                aria-label={p.editing ? p.tx.doneFavourites : p.tx.editFavourites}
                onClick={() => p.setEditing(!p.editing)}
              >
                <Glyph name={p.editing ? 'check' : 'star'} />
              </button>
            </div>
          ) : (
            <span className="g1s-favourites-mark" aria-hidden="true">
              <Glyph name="star" />
            </span>
          )}
          {p.favourites.length ? (
            <ul className="g1s-list" role="list">
              {p.favourites.map((id) => {
                const item = p.byId.get(id)!
                const Link = p.link
                return (
                  <li key={id} className="g1s-li">
                    <Link
                      href={item.to!}
                      className={p.mode === 'expanded' ? 'g1s-row g1s-fav' : 'g1s-tile g1s-fav'}
                      aria-current={p.trail.item === id ? 'page' : undefined}
                      onClick={p.onChosen}
                    >
                      {item.icon ? <span className="g1s-icon">{p.icon(item.icon)}</span> : null}
                      <span className="g1s-label">{p.mode === 'expanded' ? item.label : item.shortLabel}</span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : p.mode === 'expanded' ? (
            <p className="g1s-hint">{p.tx.noFavourites}</p>
          ) : null}
        </section>
      ) : null}
      {admin.length ? (
        <ul className="g1s-list g1s-admin" role="list">
          {admin.map(group)}
        </ul>
      ) : null}
    </div>
  )
}

/** The accessible name of an entry with a live status: the destination first, then the state (Inklokken, Ingeklokt sinds 09:00). */
const statusName = (item: ShellResolvedItem) => (item.status ? `${item.label}, ${item.status.name}` : undefined)

function Status({ item }: { item: ShellResolvedItem }) {
  return item.status ? (
    <span className="g1s-status" aria-hidden="true">
      <span className="g1s-tab-dot" />
      {item.status.label}
    </span>
  ) : null
}

/** 1.4.8: alarm when the entry or one of its children is (the group shows that one of its pages needs action) */
const countTone = (item: ShellResolvedItem) =>
  item.countTone === 'alarm' || item.children?.some((child) => child.countTone === 'alarm') ? 'alarm' : undefined

function Count({ item }: { item: ShellResolvedItem }) {
  return item.count ? (
    <span className="g1s-count" data-tone={countTone(item)} aria-label={item.countLabel}>
      {item.count}
    </span>
  ) : null
}

/** 1.4.14: opening a group that is not the active one goes straight to its first destination. The shell has no router
 *  of its own, so it activates that destination's own link; `auto` tells the popover this was not the user's choice. */
function useOpenFirst(open: boolean, list: RefObject<HTMLElement | null>) {
  const wanted = useRef(false)
  const auto = useRef(false)
  useEffect(() => {
    if (!open || !wanted.current) return
    wanted.current = false
    auto.current = true
    list.current?.querySelector<HTMLAnchorElement>('a[href]')?.click()
    auto.current = false
  }, [open, list])
  return { wanted, auto }
}

function ExpandedGroup({ item, open, onToggle, ...p }: PanelProps & { item: ShellResolvedItem; open: boolean; onToggle: () => void }) {
  const Link = p.link
  const id = useId()
  const active = p.trail.group === item.id
  const sub = useRef<HTMLDivElement>(null)
  const first = useOpenFirst(open, sub)
  const toggle = () => {
    // not while favourites are being edited: the user opens a group to pin, not to leave the page
    first.wanted.current = !open && !active && !p.editing
    onToggle()
  }
  if (!item.children)
    return (
      <li className="g1s-li">
        <Link
          href={item.to!}
          className="g1s-row g1s-group"
          aria-current={active ? 'page' : undefined}
          aria-label={statusName(item)}
          data-tone={item.status?.tone}
          onClick={p.onChosen}
        >
          {item.icon ? <span className="g1s-icon">{p.icon(item.icon)}</span> : null}
          <span className="g1s-label">{item.label}</span>
          <Status item={item} />
          <Count item={item} />
        </Link>
      </li>
    )
  return (
    <li className="g1s-li">
      <button type="button" className="g1s-row g1s-group" data-active={active || undefined} aria-expanded={open} aria-controls={id} onClick={toggle}>
        {item.icon ? <span className="g1s-icon">{p.icon(item.icon)}</span> : null}
        <span className="g1s-label">{item.label}</span>
        <Count item={item} />
        <span className="g1s-chevron">
          <Glyph name={open ? 'chevron' : 'right'} />
        </span>
      </button>
      {open ? (
        <div ref={sub} id={id} className="g1s-sub">
          <SubList item={item} {...p} />
        </div>
      ) : null}
    </li>
  )
}

/** The destinations of a group, with their section headings; used in the tree and in the compact popover. */
function SubList({ item, ...p }: PanelProps & { item: ShellResolvedItem }) {
  // Consecutive destinations with the same section form one named group (screen readers announce "Hoofdkantoor, group").
  const segments: { section?: string; children: ShellResolvedItem[] }[] = []
  for (const child of item.children!) {
    const last = segments[segments.length - 1]
    if (last && last.section === child.section) last.children.push(child)
    else segments.push({ section: child.section, children: [child] })
  }
  return (
    <ul className="g1s-list" role="list">
      {segments.map((segment, index) =>
        segment.section ? (
          <li key={`section-${index}`} className="g1s-li">
            <div role="group" aria-label={segment.section}>
              <p className="g1s-section" aria-hidden="true">
                {segment.section}
              </p>
              <ul className="g1s-list" role="list">
                {segment.children.map((child) => (
                  <SubRow key={child.id} child={child} {...p} />
                ))}
              </ul>
            </div>
          </li>
        ) : (
          segment.children.map((child) => <SubRow key={child.id} child={child} {...p} />)
        ),
      )}
    </ul>
  )
}

function SubRow({ child, ...p }: PanelProps & { child: ShellResolvedItem }) {
  const Link = p.link
  const pinned = p.favourites.includes(child.id)
  const pinnable = (child.favorite ?? true) && !!child.to
  return (
    <li className="g1s-li">
      <div className="g1s-sub-row">
        <Link
          href={child.to!}
          className="g1s-row g1s-child"
          aria-current={p.trail.item === child.id ? 'page' : undefined}
          aria-label={statusName(child)}
          data-tone={child.status?.tone}
          onClick={p.onChosen}
        >
          <span className="g1s-label">{child.label}</span>
          <Status item={child} />
          <Count item={child} />
        </Link>
        {p.editing && pinnable && p.mode === 'expanded' ? (
          <button
            type="button"
            className="g1s-icon-button g1s-pin"
            aria-pressed={pinned}
            aria-label={fill(pinned ? p.tx.removeFavourite : p.tx.addFavourite, child.label)}
            onClick={() => p.toggleFavourite(child.id)}
          >
            <Glyph name="star" filled={pinned} />
          </button>
        ) : null}
      </div>
    </li>
  )
}

function CompactGroup({ item, ...p }: PanelProps & { item: ShellResolvedItem }) {
  const Link = p.link
  const pop = usePopover()
  const style = usePlacement(pop.open, pop.trigger, pop.panel, 'right')
  const active = p.trail.group === item.id
  const first = useOpenFirst(pop.open, pop.panel)
  if (!item.children)
    return (
      <li className="g1s-li">
        <Link
          href={item.to!}
          className="g1s-tile"
          aria-current={active ? 'page' : undefined}
          aria-label={statusName(item) ?? item.label}
          data-tone={item.status?.tone}
          onClick={p.onChosen}
        >
          {item.status ? (
            <span className="g1s-icon">
              <span className="g1s-tab-dot" aria-hidden="true" />
            </span>
          ) : item.icon ? (
            <span className="g1s-icon">{p.icon(item.icon)}</span>
          ) : null}
          <span className="g1s-label">{item.status ? item.status.label : item.shortLabel}</span>
          <Count item={item} />
        </Link>
      </li>
    )
  return (
    <li className="g1s-li">
      <button
        ref={pop.trigger}
        type="button"
        className="g1s-tile"
        data-active={active || undefined}
        aria-label={item.label}
        aria-haspopup="true"
        aria-expanded={pop.open}
        onClick={() => {
          first.wanted.current = !pop.open && !active
          pop.setOpen(!pop.open)
        }}
      >
        {item.icon ? <span className="g1s-icon">{p.icon(item.icon)}</span> : null}
        <span className="g1s-label">{item.shortLabel}</span>
        <Count item={item} />
      </button>
      {pop.open ? (
        <div
          ref={pop.panel}
          className="g1s-popover g1s-flyout"
          data-guestit-style="bediening"
          role="group"
          aria-label={item.label}
          style={style}
          onKeyDown={menuKeys}
          onClick={(event) => {
            if (!first.auto.current && (event.target as HTMLElement).closest('a')) pop.close()
          }}
        >
          <p className="g1s-popover-title">{item.label}</p>
          <SubList item={item} {...p} mode="compact" editing={false} />
        </div>
      ) : null}
    </li>
  )
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function Drawer({ id, tx, onClose, onClosed, children }: { id: string; tx: ShellTexts; onClose: () => void; onClosed?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  const closed = useRef(onClosed)
  useEffect(() => {
    close.current = onClose
    closed.current = onClosed
  })
  useEffect(() => {
    const drawer = ref.current
    drawer?.querySelector<HTMLElement>('a[href], button')?.focus()
    // 1.4.10 (Codex): aria-modal holds: while the menu is open the rest of the shell is inert, and Tab stays inside.
    const root = drawer?.closest('.g1s')
    const outside = root
      ? [...root.querySelectorAll<HTMLElement>(':scope > .g1s-skip, :scope > .g1s-top, :scope > .g1s-body > nav.g1s-panel, :scope > .g1s-body > .g1s-main, :scope > .g1s-tabbar')]
      : []
    for (const el of outside) el.setAttribute('inert', '')
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
      if (event.key !== 'Tab' || !drawer) return
      const items = [...drawer.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!items.length) return
      const first = items[0]!
      const last = items[items.length - 1]!
      const at = document.activeElement
      if (!drawer.contains(at)) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && at === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && at === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      for (const el of outside) el.removeAttribute('inert')
      // 1.4.11: only now can the menu button or the work area take the focus (an inert element refuses it)
      closed.current?.()
    }
  }, [])
  return (
    <>
      <div className="g1s-scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} id={id} className="g1s-panel g1s-drawer" data-mode="expanded" data-guestit-style="bediening" role="dialog" aria-modal="true" aria-label={tx.navigation}>
        <div className="g1s-drawer-head">
          <button type="button" className="g1s-icon-button" aria-label={tx.closeMenu} onClick={onClose}>
            <Glyph name="x" />
          </button>
        </div>
        <nav aria-label={tx.navigation}>{children}</nav>
      </div>
    </>
  )
}

// ---- the top bar's choosers ----
function AppSwitch({ app, apps, tx }: { app: ShellApp; apps: ShellApp[]; tx: ShellTexts }) {
  const pop = usePopover()
  const style = usePlacement(pop.open, pop.trigger, pop.panel, 'below-start')
  if (apps.length <= 1)
    return <span className="g1s-chooser g1s-app-name">{app.name}</span>
  return (
    <>
      <button ref={pop.trigger} type="button" className="g1s-chooser" aria-haspopup="menu" aria-expanded={pop.open} aria-label={`${app.name}, ${tx.apps}`} onClick={() => pop.setOpen(!pop.open)} onKeyDown={openKeys(pop)}>
        <span className="g1s-app-name">{app.name}</span>
        <Glyph name="chevron" />
      </button>
      {pop.open ? (
        <div ref={pop.panel} className="g1s-popover" data-guestit-style="bediening" role="menu" aria-label={tx.appsTitle} style={style} onKeyDown={menuKeys}>
          {apps.map((a) =>
            a.id === app.id ? (
              <span key={a.id} role="menuitem" tabIndex={-1} aria-current="true" aria-disabled="true" className="g1s-menu-item" data-current="">
                {a.icon}
                <span>{a.name}</span>
                <Glyph name="check" />
              </span>
            ) : (
              <a key={a.id} role="menuitem" href={a.href} className="g1s-menu-item" onClick={pop.close}>
                {a.icon}
                <span>{a.name}</span>
              </a>
            ),
          )}
        </div>
      ) : null}
    </>
  )
}

function ContextSwitch({ context, tx }: { context: NonNullable<GuestitShellProps['context']>; tx: ShellTexts }) {
  const pop = usePopover()
  const style = usePlacement(pop.open, pop.trigger, pop.panel, 'below-start')
  const single = context.options.length <= 1
  return (
    <>
      <button
        ref={pop.trigger}
        type="button"
        className="g1s-chooser g1s-context"
        aria-haspopup={single ? undefined : 'menu'}
        aria-expanded={single ? undefined : pop.open}
        aria-label={`${context.current.name}, ${tx.context}`}
        disabled={single}
        onClick={() => pop.setOpen(!pop.open)}
        onKeyDown={openKeys(pop)}
      >
        <Glyph name="location" />
        <span className="g1s-context-name">{context.current.name}</span>
        {single ? null : <Glyph name="chevron" />}
      </button>
      {pop.open ? (
        <div ref={pop.panel} className="g1s-popover g1s-scroll" data-guestit-style="bediening" role="menu" aria-label={tx.context} style={style} onKeyDown={menuKeys}>
          {context.options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={option.id === context.current.id}
              className="g1s-menu-item"
              onClick={() => {
                pop.close()
                if (option.id !== context.current.id) context.onSelect(option.id)
              }}
            >
              <span>{option.name}</span>
              {option.id === context.current.id ? <Glyph name="check" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </>
  )
}

function FullscreenButton({ tx }: { tx: ShellTexts }) {
  const supported = typeof document !== 'undefined' && !!document.fullscreenEnabled
  const [full, setFull] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement)
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  if (!supported) return null
  return (
    <button
      type="button"
      className="g1s-icon-button g1s-fullscreen"
      aria-label={full ? tx.exitFullscreen : tx.fullscreen}
      aria-pressed={full}
      onClick={() => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}
    >
      <Glyph name={full ? 'shrink' : 'expand'} />
    </button>
  )
}

function HelpButton({ tx, content }: { tx: ShellTexts; content: (close: () => void) => ReactNode }) {
  const pop = usePopover()
  const style = usePlacement(pop.open, pop.trigger, pop.panel, 'below-end')
  return (
    <>
      <span className="g1s-divider g1s-help-divider" aria-hidden="true" />
      <button ref={pop.trigger} type="button" className="g1s-icon-button" aria-label={tx.help} aria-expanded={pop.open} onClick={() => pop.setOpen(!pop.open)}>
        <Glyph name="help" />
      </button>
      {pop.open ? (
        <div ref={pop.panel} className="g1s-popover g1s-dialog" data-guestit-style="kantoor" role="dialog" aria-label={tx.help} style={style}>
          {content(() => {
            pop.close()
          })}
        </div>
      ) : null}
    </>
  )
}

function AccountMenu({ account, tx }: { account: GuestitShellProps['account']; tx: ShellTexts }) {
  const pop = usePopover()
  const style = usePlacement(pop.open, pop.trigger, pop.panel, 'below-end')
  return (
    <>
      <button
        ref={pop.trigger}
        type="button"
        className="g1s-account"
        aria-haspopup="menu"
        aria-expanded={pop.open}
        aria-label={tx.account}
        title={account.name}
        onClick={() => pop.setOpen(!pop.open)}
      >
        <span className="g1s-avatar" aria-hidden="true">
          {account.initials}
        </span>
      </button>
      {pop.open ? (
        <div
          ref={pop.panel}
          className="g1s-popover g1s-account-menu g1s-scroll"
          role="menu"
          aria-label={tx.account}
          style={style}
          onKeyDown={menuKeys}
          onClick={(event) => {
            const item = (event.target as HTMLElement).closest('[role^="menuitem"]')
            if (item && item.getAttribute('role') !== 'menuitemcheckbox') pop.close()
          }}
        >
          <div className="g1s-account-head" role="presentation">
            <b>{account.name}</b>
            {account.detail ? <span>{account.detail}</span> : null}
          </div>
          {account.menu}
        </div>
      ) : null}
    </>
  )
}
