/**
 * The small decisions behind the search page in Your music and the phone's
 * search pane, as pure functions so a test can fail for each of them.
 */

export type EscapeStep = 'clear' | 'back' | 'pass'

/** Escape (and Android's Back) with a search pane: text first, then the pane, else the surround's own. */
export const escapeStep = (o: { paneOpen: boolean; hasText: boolean }): EscapeStep =>
  !o.paneOpen ? 'pass' : o.hasText ? 'clear' : 'back'

/**
 * Escape in the room. On the Search page text clears, and an empty field with a
 * bulk run going returns to the library (where the run and its Stop show); else
 * it is the room's. A held key (`repeat`) never reaches a run: 'hold' uses it
 * up, so it neither stops the run nor closes the room.
 */
export const roomEscapeStep = (o: { searching: boolean; hasText: boolean; running: boolean; repeat?: boolean }): EscapeStep | 'hold' =>
  o.searching && o.hasText ? 'clear' : o.running && o.repeat ? 'hold' : o.searching && o.running ? 'back' : 'pass'

/** Search is the top rail item, so moving to it is moving up the nav: -1, and +1 out of it. */
export const pageDirection = (toSearch: boolean): -1 | 1 => (toSearch ? -1 : 1)

/** The page switch's direction, or null when there is none (a phone: as the settings pages do). */
export const pageSwitchPlan = (o: { phone: boolean; toSearch: boolean }): -1 | 1 | null =>
  o.phone ? null : pageDirection(o.toSearch)

/** A leaving page keeps the box it had, not the full height of what it holds. */
export const pinStyle = (height: number): { height: string; maxHeight: string; overflow: string } => ({
  height: `${height}px`, maxHeight: `${height}px`, overflow: 'hidden',
})

/** The Queue button: it never leaves the person looking at Search with a drawer that shows nothing. */
export const queueClick = (s: { searching: boolean; showQueue: boolean }): { searching: boolean; showQueue: boolean } =>
  s.searching ? { searching: false, showQueue: true } : { searching: false, showQueue: !s.showQueue }

/** Where a list was scrolled to, kept while something is pushed over it. */
export const scrollMemory = (): { save: (n: number) => void; take: () => number; pending: () => boolean } => {
  let at = 0
  let kept = false
  return { save: (n) => { at = n; kept = true }, take: () => { const n = at; at = 0; kept = false; return n }, pending: () => kept }
}

/**
 * The phone sheet scrolls as one body, and the list is parked beside the pane
 * over it. A pane opens at the body's top with the list's height held until
 * the slide is done; Back puts height and scroll back as it starts.
 *
 * Every open and every Back is a new run. A release belongs to the open that
 * asked for it: a cancelled slide also settles, and must not drop the height a
 * Back has just restored.
 */
export const createPaneScroll = (d: {
  body: () => { scrollTop: number } | null
  listHeight: () => number
  /** Keep the stage at least this tall; 0 lets go. */
  hold: (px: number) => void
  /** Resolves when the list's slide ends, or is cancelled. */
  slid: () => Promise<unknown>
  tick: () => Promise<unknown>
}): { open: (alreadyOpen: boolean) => () => Promise<void>; back: () => void; closed: () => void; drop: () => void } => {
  const memory = scrollMemory()
  let height = 0
  let run = 0
  const back = (): void => {
    run++
    if (!memory.pending()) return
    d.hold(height)
    const at = memory.take()
    // After the stage has grown back: a scroll set before it would be clamped to the pane's short height.
    void d.tick().then(() => { const body = d.body(); if (body) body.scrollTop = at })
  }
  return {
    open: (alreadyOpen) => {
      if (!alreadyOpen) {
        const body = d.body()
        memory.save(body?.scrollTop ?? 0)
        height = d.listHeight()
        d.hold(height)
        if (body) body.scrollTop = 0
      }
      const mine = ++run
      return async () => {
        await d.tick()
        await d.slid()
        if (mine === run) d.hold(0)
      }
    },
    back,
    /** A pane that closed with no slide (control lost, sheet closed): the same restore, once the list is back in flow. */
    closed: () => { void d.tick().then(() => { back(); d.hold(0) }) },
    /** What it was over is gone too: nothing to restore, only the held height to let go. */
    drop: () => { run++; memory.take(); d.hold(0) },
  }
}

/** The library's place on return from Search: scrolled back to, or kept for when an open queue drawer closes. */
export const libraryReturn = (saved: number, queueOpen: boolean): { scrollTop: number; drawerKeeps: number | null } =>
  queueOpen ? { scrollTop: 0, drawerKeeps: saved } : { scrollTop: saved, drawerKeeps: null }

export const lostNote = (channel: string, closed = false): string =>
  closed ? `${channel} was closed.` : `You can no longer add songs to ${channel}.`
