/**
 * When a hover card is open, and for which anchor.
 *
 * One controller for every card that opens from something you rest the
 * pointer on: the LIVE card on a sharer's row, the server rail card, and a
 * stream's "+N" list (spec, Parts 1 and 3). The component draws; this decides.
 *
 * - Closed: resting on an anchor for `openDelay` opens the card for it. A
 *   pointer passing over opens nothing, which is also what keeps a card that
 *   fetches (the LIVE card's preview) from asking the server for anything.
 * - Open: another anchor takes the card at once; the component glides it.
 * - It stays open while the pointer is on the anchor or on the card, and
 *   closes `closeGrace` after it has left both, so the gap between them can
 *   be crossed.
 * - `close()` (Esc, an outside click, a scroll) and `anchorGone(key)` for the
 *   anchor it belongs to (the row unmounted, the share ended) close it at
 *   once, and cancel an open that is still waiting.
 *
 * Timers are injected so it runs under test without a clock.
 */
export type HoverCardState<K> = { key: K | null; open: boolean }

export type HoverCard<K> = {
  enterAnchor(key: K): void
  leaveAnchor(): void
  enterCard(): void
  leaveCard(): void
  close(): void
  anchorGone(key: K): void
  state(): HoverCardState<K>
}

export function createHoverCard<K>(deps: {
  openDelay: number
  closeGrace: number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
  onChange: (s: HoverCardState<K>) => void
}): HoverCard<K> {
  let key: K | null = null
  let open = false
  let pending: K | null = null        // the anchor an open is waiting on
  let openTimer: unknown = null
  let closeTimer: unknown = null

  const set = (k: K | null, o: boolean) => {
    if (k === key && o === open) return
    key = k; open = o
    deps.onChange({ key, open })
  }
  const stopOpen = () => { if (openTimer !== null) { deps.clearTimer(openTimer); openTimer = null } pending = null }
  const stopClose = () => { if (closeTimer !== null) { deps.clearTimer(closeTimer); closeTimer = null } }
  const shut = () => { stopOpen(); stopClose(); set(null, false) }
  const scheduleClose = () => {
    stopClose()
    closeTimer = deps.setTimer(() => { closeTimer = null; set(null, false) }, deps.closeGrace)
  }

  return {
    enterAnchor(k) {
      stopClose()
      if (open) { stopOpen(); set(k, true); return }
      if (pending === k) return
      stopOpen()
      if (deps.openDelay <= 0) { set(k, true); return }
      pending = k
      openTimer = deps.setTimer(() => { openTimer = null; pending = null; set(k, true) }, deps.openDelay)
    },
    leaveAnchor() {
      stopOpen()
      if (open) scheduleClose()
    },
    enterCard() { stopClose() },
    leaveCard() { if (open) scheduleClose() },
    close: shut,
    anchorGone(k) {
      if (pending === k) stopOpen()
      if (key === k) shut()
    },
    state: () => ({ key, open }),
  }
}
