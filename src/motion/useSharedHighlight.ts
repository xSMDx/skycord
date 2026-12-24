/**
 * One surface that glides to whichever item of a group is hovered (lists,
 * menus, settings nav) or selected (tabs, nav with `hover: false`).
 * Owner-approved on M-02, O-04, N-09, K-04: spring 500/40, fades in when
 * nothing was lit, fades out 200ms after the pointer leaves, mouse only.
 *
 * Style it from the group: the surface reads `--hl-bg` and `--hl-radius`
 * (defaults: --hover and --edge-md), and items need `position: relative;
 * z-index: 1` to sit above it.
 */
import { shallowRef, watch, onScopeDispose, type Ref } from 'vue'
import { createSpring, type SpringHandle } from './spring'
import { PALETTE, type Spring } from './springs'
import { motionMode } from './mode'

export type HighlightAction = 'jump-fade-in' | 'spring' | 'schedule-fade-out' | 'ignore'

export const nextHighlightAction = (
  state: { shown: boolean },
  ev: { type: 'enter' | 'leave'; pointerType: string },
): HighlightAction => {
  if (ev.pointerType === 'touch') return 'ignore'
  if (ev.type === 'leave') return state.shown ? 'schedule-fade-out' : 'ignore'
  return state.shown ? 'spring' : 'jump-fade-in'
}

type Box = { left: number; top: number; width: number; height: number }
/**
 * An item's place inside its group, in the group's own pixels, measured from
 * inside the group's border (where an absolutely positioned surface starts).
 * A scale on the group or an ancestor (a modal zooming in) is undone, so a
 * surface measured mid-zoom still fits once the zoom ends.
 */
export const relativeRect = (
  g: { rect: Box; offsetWidth: number; offsetHeight: number; scrollLeft: number; scrollTop: number; clientLeft?: number; clientTop?: number },
  r: Box,
): number[] => {
  const sx = g.offsetWidth ? g.rect.width / g.offsetWidth : 1
  const sy = g.offsetHeight ? g.rect.height / g.offsetHeight : 1
  return [
    (r.left - g.rect.left) / sx - (g.clientLeft ?? 0) + g.scrollLeft,
    (r.top - g.rect.top) / sy - (g.clientTop ?? 0) + g.scrollTop,
    r.width / sx, r.height / sy,
  ]
}

export function useSharedHighlight(
  group: Ref<HTMLElement | null>,
  itemSelector: string,
  opts: { spring?: Spring; exitDelay?: number; hover?: boolean; onFrame?: (rect: number[]) => void } = {},
) {
  const { spring = PALETTE.highlight, exitDelay = 200, hover = true, onFrame } = opts
  const el = shallowRef<HTMLElement | null>(null)
  /** The item the surface is on, or null once it has faded or been hidden. */
  const current = shallowRef<Element | null>(null)
  let shown = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let sp: SpringHandle | null = null

  const rectOf = (item: Element): number[] => {
    const g = group.value!
    return relativeRect({ rect: g.getBoundingClientRect(), offsetWidth: g.offsetWidth, offsetHeight: g.offsetHeight, scrollLeft: g.scrollLeft, scrollTop: g.scrollTop, clientLeft: g.clientLeft, clientTop: g.clientTop }, item.getBoundingClientRect())
  }
  const fade = (on: boolean) => el.value?.animate([{ opacity: on ? 0 : 1 }, { opacity: on ? 1 : 0 }],
    { duration: motionMode().snap ? 1 : 200 * motionMode().timeScale, easing: 'ease', fill: 'forwards' })
  // A surface that is not shown takes no room. It is positioned inside the
  // group, often a scroller, so wherever it is left can still be scrolled to.
  const collapse = () => sp?.jump([0, 0, 0, 0])

  const act = (action: HighlightAction, item?: Element) => {
    if (!el.value || !sp) return
    if (action === 'jump-fade-in' && item) { clearTimeout(timer); current.value = item; sp.jump(rectOf(item)); shown = true; fade(true) }
    else if (action === 'spring' && item) { clearTimeout(timer); current.value = item; void sp.to(rectOf(item)) }
    else if (action === 'schedule-fade-out') {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!shown) return
        shown = false
        current.value = null
        // Once it has faded out, unless the pointer came back meanwhile.
        void fade(false)?.finished?.then(() => { if (!shown) collapse() }, () => {})
      }, exitDelay * motionMode().timeScale)
    }
  }
  /** Drop the surface at once (a channel switch: the rows under it are gone). */
  const hide = () => {
    clearTimeout(timer)
    shown = false
    current.value = null
    el.value?.getAnimations?.().forEach(a => a.cancel())
    if (el.value) el.value.style.opacity = '0'
    collapse()
  }
  /**
   * Re-measure after rows moved under the surface (a page loaded above, an
   * image grew, a reaction was added), or let go if its row left the list.
   */
  const refresh = () => {
    const item = current.value
    if (!item || !sp) return
    if (!(item as Element & { isConnected?: boolean }).isConnected) { hide(); return }
    void sp.to(rectOf(item))
  }

  /** Move to an item from code (keyboard, selection). */
  const to = (item: Element) => act(nextHighlightAction({ shown }, { type: 'enter', pointerType: 'mouse' }), item)
  const leave = () => act(nextHighlightAction({ shown }, { type: 'leave', pointerType: 'mouse' }))
  /** Put the surface on an item without gliding there (keyboard moves in a list).
   *  It still fades in if nothing was lit. */
  const jump = (item: Element) => {
    if (!el.value || !sp) return
    clearTimeout(timer)
    current.value = item
    sp.jump(rectOf(item))
    if (!shown) { shown = true; fade(true) }
  }

  const onOver = (e: PointerEvent) => {
    const item = (e.target as Element | null)?.closest?.(itemSelector)
    if (!item || !group.value?.contains(item)) return
    act(nextHighlightAction({ shown }, { type: 'enter', pointerType: e.pointerType }), item)
  }
  const onLeave = (e: PointerEvent) => act(nextHighlightAction({ shown }, { type: 'leave', pointerType: e.pointerType }))

  // Attach whenever the group element appears, not only at mount: a modal
  // renders its nav after an open flag flips, and may re-render it.
  const attach = (g: HTMLElement) => {
    if (getComputedStyle(g).position === 'static') g.style.position = 'relative'
    const hl = document.createElement('div')
    hl.className = 'shared-hl'
    hl.setAttribute('aria-hidden', 'true')
    Object.assign(hl.style, {
      position: 'absolute', left: '0', top: '0', width: '0', height: '0', opacity: '0', zIndex: '0',
      pointerEvents: 'none', background: 'var(--hl-bg)', borderRadius: 'var(--hl-radius)',
      willChange: 'transform',
    })
    g.prepend(hl)
    el.value = hl
    shown = false
    sp = createSpring(spring, v => {
      const [x, y, w, h] = v as number[]
      hl.style.transform = `translate(${x}px, ${y}px)`
      hl.style.width = `${w}px`
      hl.style.height = `${h}px`
      onFrame?.([x, y, w, h])
    }, [0, 0, 0, 0], { restDelta: 0.05 })
    if (hover) {
      g.addEventListener('pointerover', onOver)
      g.addEventListener('pointerleave', onLeave)
    }
  }
  const detach = (g: HTMLElement) => {
    clearTimeout(timer)
    sp?.stop()
    sp = null
    g.removeEventListener('pointerover', onOver)
    g.removeEventListener('pointerleave', onLeave)
    el.value?.remove()
    el.value = null
    current.value = null
    shown = false
  }
  watch(group, (g, _old, onCleanup) => {
    if (!g) return
    attach(g)
    onCleanup(() => detach(g))
  }, { immediate: true, flush: 'post' })
  onScopeDispose(() => { if (group.value && el.value) detach(group.value) })

  return { to, jump, leave, hide, refresh, current, el }
}
