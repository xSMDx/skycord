/**
 * useViewport — one source of truth for "are we on a phone", how much of the
 * screen the OS has taken, and where the keyboard is.
 *
 * A singleton: every consumer shares the same listeners. Mounting a matchMedia
 * listener per component would mean dozens of them answering the same question.
 */
import { ref, computed, readonly } from 'vue'
import { appBridge } from './desktopBridge'

/** Below this, the desktop three-column shell can't work: the rail (68px) plus
 *  the sidebar (234px) alone eat 302px before any conversation is shown. */
const MOBILE_MAX = 768

const mq = (q: string) => (typeof window === 'undefined' ? null : window.matchMedia(q))

const mobileQuery     = mq(`(max-width: ${MOBILE_MAX}px)`)
const standaloneQuery = mq('(display-mode: standalone)')
const coarseQuery     = mq('(pointer: coarse)')

const isMobile  = ref(!!mobileQuery?.matches)
const isCoarse  = ref(!!coarseQuery?.matches)

/**
 * Installed to the home screen, rather than running in a browser tab.
 *
 * This decides whether we may claim the left-edge swipe. In a Safari tab the
 * OS owns that edge for its own back-navigation, and fighting it loses; once
 * installed, the edge is ours. iOS exposes this through a non-standard
 * navigator.standalone, so both are checked.
 */
const isStandalone = ref(
  !!standaloneQuery?.matches || (typeof navigator !== 'undefined' && (navigator as any).standalone === true),
)

/** Height of the on-screen keyboard, in px. 0 when it's closed. */
const keyboardHeight = ref(0)

/*
 * The Android app pads its page by the keyboard, so there the page itself gets
 * lower and visualViewport sees no overlap. The keyboard is told from a focused
 * text field and how much lower the window is than it has been at this width.
 * Nothing is covered, so --keyboard-h stays 0.
 */
const APP_KEYBOARD_MIN = 120
/** The tallest the window has been at this width, since it was last this wide. */
export interface AppWindow { width: number; tallest: number }
/**
 * `resized`: the window changed size, rather than the focus. A change of size
 * with no field focused is the window's own (split screen, rotation), and is
 * what the next keyboard is measured from. A change of focus forgets nothing,
 * as it passes from one field to the next with the keyboard up.
 */
export const appKeyboard = (
  seen: AppWindow | null, now: { width: number; height: number; field: boolean; resized: boolean },
): { seen: AppWindow; open: boolean } => {
  const afresh = !seen || seen.width !== now.width || (now.resized && !now.field)
  const tallest = afresh ? now.height : Math.max(seen.tallest, now.height)
  return { seen: { width: now.width, tallest }, open: now.field && tallest - now.height > APP_KEYBOARD_MIN }
}

const NOT_TYPED = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])
/** Whether focusing it brings the keyboard up. */
export const isTextField = (el: Element | null): boolean => {
  if (!el) return false
  const field = el as HTMLInputElement
  if (el.tagName === 'INPUT') return !field.readOnly && !NOT_TYPED.has(field.type)
  if (el.tagName === 'TEXTAREA') return !field.readOnly
  return !!(el as HTMLElement).isContentEditable
}

const appKeyboardOpen = ref(false)

if (typeof window !== 'undefined') {
  /*
   * Re-read the queries rather than trusting `e.matches`, and drive it from
   * BOTH the matchMedia change event and window resize.
   *
   * The change event alone is not reliable enough to be the only signal: it was
   * observed not firing on a viewport change during testing, which left the app
   * stuck in mobile layout at 1280px — desktop with the server rail hidden. A
   * fresh load at the same width was correct, so the initial read was fine and
   * only the notification was missing. Rotating a phone or dragging a window is
   * the same code path, so this is worth being defensive about.
   *
   * Resize fires a lot, so the read is coalesced to one per frame.
   */
  let queued = false
  const sync = () => {
    queued = false
    isMobile.value     = !!mobileQuery?.matches
    isCoarse.value     = !!coarseQuery?.matches
    isStandalone.value = !!standaloneQuery?.matches
      || (navigator as any).standalone === true
  }
  /*
   * Coalesced to one read per frame — but NEVER on requestAnimationFrame
   * alone. rAF doesn't run in a hidden or throttled tab, so a resize while
   * backgrounded left `queued` stuck true, and from then on every scheduleSync
   * returned early at the guard: the viewport state wedged permanently, and
   * stayed wedged after the tab came back. That is the real cause of the
   * "stuck in mobile layout at desktop width" bug, which an earlier fix
   * misattributed to the matchMedia change event and tried to solve by adding
   * a resize listener — which routes through this same scheduler and so
   * changed nothing.
   *
   * A timer is the backstop: timers are throttled in hidden tabs but they do
   * still fire. Whichever callback wins runs sync(), the loser sees queued
   * already false and no-ops.
   */
  const scheduleSync = () => {
    if (queued) return
    queued = true
    const run = () => { if (queued) sync() }
    requestAnimationFrame(run)
    setTimeout(run, 100)
  }

  mobileQuery?.addEventListener('change', scheduleSync)
  coarseQuery?.addEventListener('change', scheduleSync)
  standaloneQuery?.addEventListener('change', scheduleSync)
  window.addEventListener('resize', scheduleSync, { passive: true })
  window.addEventListener('orientationchange', scheduleSync, { passive: true })

  /*
   * The keyboard doesn't resize the layout viewport on iOS — it slides over the
   * top of it. So a composer pinned to the bottom ends up underneath the
   * keyboard, and no amount of CSS notices. visualViewport is the only thing
   * that reports the actually-visible area, and the difference between it and
   * the layout viewport IS the keyboard.
   */
  const vv = window.visualViewport
  if (vv) {
    const sync = () => {
      const overlap = window.innerHeight - vv.height - vv.offsetTop
      // Small deltas are the URL bar collapsing, not a keyboard.
      keyboardHeight.value = overlap > 80 ? Math.round(overlap) : 0
      document.documentElement.style.setProperty('--keyboard-h', `${keyboardHeight.value}px`)
    }
    vv.addEventListener('resize', sync)
    vv.addEventListener('scroll', sync)
    sync()
  }

  if (appBridge()?.platform === 'android') {
    let seen: AppWindow | null = null
    const look = (resized: boolean) => {
      const next = appKeyboard(seen, {
        width: window.innerWidth, height: window.innerHeight,
        field: isTextField(document.activeElement), resized,
      })
      seen = next.seen
      appKeyboardOpen.value = next.open
    }
    window.addEventListener('resize', () => look(true), { passive: true })
    document.addEventListener('focusin', () => look(false))
    // A tick later: between two fields nothing has the focus for a moment.
    document.addEventListener('focusout', () => setTimeout(() => look(false)))
    look(false)
  }
}

export const useViewport = () => ({
  isMobile:     readonly(isMobile),
  isStandalone: readonly(isStandalone),
  isCoarse:     readonly(isCoarse),
  keyboardHeight: readonly(keyboardHeight),
  /** Only claim the back-swipe where the platform isn't already using it. */
  canOwnEdgeSwipe: computed(() => isMobile.value && isStandalone.value),
  keyboardOpen:    computed(() => keyboardHeight.value > 0 || appKeyboardOpen.value),
})
