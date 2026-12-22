/**
 * The music panel's rules that do not need a page: what its second line says,
 * which cover to show, and when the parked channel list may be hidden.
 */

import { Pause, Play, Plus, SkipForward, X } from 'lucide-vue-next'
import type { MenuItem, MenuAnchor } from '@/composables/useContextMenu'
import type { MusicChannelView } from '@/composables/useMusic'
import { isPaused } from '@/composables/musicPause'

interface NowLike { title: string | null; artist: string | null }

/** "<title> · <artist>", with "Paused · " in front while it is held. */
export const nowLine = (now: NowLike | null, paused: boolean): string => {
  const title = now?.title || (now ? 'A linked track' : 'Nothing playing')
  const artist = now?.title && now.artist ? ` · ${now.artist}` : ''
  return `${paused ? 'Paused · ' : ''}${title}${artist}`
}

/** The path to fetch behind the sign-in: only for a row on screen with no inline cover. */
export const coverPathToLoad = (onScreen: boolean, cover: string | null, path: string | null): string | null =>
  onScreen && !cover ? path : null

/** The inline cover, else a picture that has loaded, else nothing (the glyph). */
export const coverToShow = (cover: string | null, src: string | null, state: 'none' | 'loading' | 'ready'): string | null =>
  cover || (state === 'none' ? null : src)

export interface PushParkDeps {
  /** useChannelPush's open and back. */
  open(id: string, from: HTMLElement): Promise<void>
  back(): void
  /** Resolves when the list's animations have ended (finished or cancelled). */
  settled(): Promise<void>
  openId(): string | null
  setParked(parked: boolean): void
}

/**
 * The list, parked beside an open card, must not be seen at all once the push
 * has finished: its selection ring would show as a 1 px line at the card's left
 * edge. It stays visible while it moves, so it is hidden only when the move has
 * ended, and shown again at once by any open or back. `token` makes a move that
 * was cut short forget itself.
 */
export const createPushPark = (d: PushParkDeps) => {
  let token = 0
  return {
    openCard: async (id: string, from: HTMLElement): Promise<void> => {
      const mine = ++token
      d.setParked(false)
      await d.open(id, from)
      await d.settled()
      if (mine === token && d.openId() === id) d.setParked(true)
    },
    goBack: (): void => {
      token++
      d.setParked(false)
      d.back()
    },
  }
}

/* ---- the row menu ---------------------------------------------------- */

/**
 * Whether a Pause or Resume picked from the menu still has something to do,
 * asked as it is picked: the channel may have closed, or someone else may have
 * done it, while the menu was open. Sent anyway it would get no new state back,
 * and the pause controls would wait dimmed until they give up.
 */
export const pauseDue = (channels: readonly MusicChannelView[], id: string, wantPaused: boolean): boolean => {
  const c = channels.find(x => x.id === id)
  return !!c && isPaused(c) !== wantPaused
}

export interface ChannelMenuInput {
  name: string
  paused: boolean
  /** The music service can pause and resume this channel. */
  pausable: boolean
  pausePending: boolean
  canControl: boolean
  canSkip: boolean
  canClose: boolean
}
export interface ChannelMenuActions { pause(): void; resume(): void; skip(): void; add(): void; close(): void }

/**
 * What a channel row's menu offers this person. What they may not do is left
 * out, as the queue rows' menu does; no items means no menu. Close comes last
 * and apart, and only asks: the confirm closes the channel.
 *
 * The items are a snapshot, so Pause and Resume each do what they read: a
 * toggle would undo someone else's press made while the menu was open.
 */
export const channelMenuItems = (i: ChannelMenuInput, a: ChannelMenuActions): MenuItem[] => {
  const items: MenuItem[] = []
  if (i.pausable && i.canControl) {
    items.push({ label: i.paused ? 'Resume for everyone' : 'Pause for everyone', icon: i.paused ? Play : Pause, disabled: i.pausePending, onSelect: i.paused ? a.resume : a.pause })
  }
  if (i.canSkip) items.push({ label: 'Skip', icon: SkipForward, onSelect: a.skip })
  if (i.canControl) items.push({ label: 'Add a link…', icon: Plus, onSelect: a.add })
  if (i.canClose) {
    if (items.length) items.push({ sep: true })
    items.push({ label: 'Close for everyone…', icon: X, danger: true, onSelect: a.close })
  }
  return items
}

export interface LinkFormDeps {
  /** The channel whose add-a-link form is open, if any. */
  openFor(): string | null
  /** Open this channel's form, empty. */
  open(id: string): void
  tick(): Promise<unknown>
  focus(): void
}

/**
 * "Add a link…" from the menu only ever opens: a form already open on this
 * channel stays, with what was typed. The field is focused once it is drawn,
 * which is after the closing menu has given focus back to the ⋯.
 */
export const openLinkForm = async (d: LinkFormDeps, id: string): Promise<void> => {
  if (d.openFor() !== id) d.open(id)
  await d.tick()
  d.focus()
}

/** The menu a row opened: its channel, and the items the menu took. */
export interface OwnMenu { id: string; items: unknown }

/** Whether the menu on screen is the one this row opened (another opening replaces its items). */
export const rowMenuShows = (own: OwnMenu | null, menu: { open: boolean; items: unknown }, id: string): boolean =>
  menu.open && own?.id === id && own.items === menu.items

/** The confirm shown before a channel is closed for everyone. */
export const closeCopy = (name: string): { title: string; message: string; confirm: string } => ({
  title: `Close ${name} for everyone?`,
  message: 'It stops for everyone listening and drops its queue.',
  confirm: 'Close for everyone',
})

interface MenuEventLike extends MenuAnchor {
  type: string
  detail: number
  currentTarget: unknown
}
/**
 * Where a row menu opens. A click from the keyboard reports 0,0, so the menu
 * hangs off the control that was activated instead.
 */
export const menuAnchorFor = (ev: MenuEventLike): MenuAnchor => {
  const fromKeyboard = (ev.type === 'click' && ev.detail === 0) || (!ev.clientX && !ev.clientY)
  const t = ev.currentTarget as { getBoundingClientRect?: () => { left: number; bottom: number } } | null
  const from = t?.getBoundingClientRect?.() ?? null
  if (!fromKeyboard || !from) return ev
  return {
    clientX: from.left,
    clientY: from.bottom,
    preventDefault: () => ev.preventDefault(),
    stopPropagation: () => ev.stopPropagation(),
  }
}

/**
 * Whether a right-click on a row opens its menu. Not for a long press on touch,
 * which keeps its own line of icons, and not inside the link form, whose input
 * needs the browser's menu to paste into.
 */
export const opensRowMenu = (coarsePointer: boolean, inLinkForm: boolean): boolean => !coarsePointer && !inLinkForm
