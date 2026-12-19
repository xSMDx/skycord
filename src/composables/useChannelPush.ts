/**
 * Pushing a music channel's card in beside the channel list, and back.
 *
 * Shared by the call flyout and the phone sheet. The list and the card sit in
 * one clipped stage. While a card is open the list is parked beside it (out of
 * flow, at -100%), so the stage is as tall as the card and nothing animates a
 * height or a width.
 *
 * Open: list 0 -> -100% and card 100% -> 0, both on the page spring.
 * Back: the reverse as a tween, read from `--dur-3` (the token already shrinks
 * under the Motion setting; it is 1ms under reduced motion).
 * Reduced motion (the helpers' snap mode): the panes crossfade, no travel.
 *
 * A tap or back during a push cancels what is running and carries on from
 * where each pane is, so the panes never end up both shown or stuck.
 */
import { ref, nextTick, onBeforeUnmount } from 'vue'
import { springAnimate, motionMode, PALETTE, PAGE_IN, PAGE_OUT } from '@/motion'
import { toMs } from './queueDrag'

const OFF = 'translateX(-100%)'
const ON = 'translateX(100%)'

export const useChannelPush = () => {
  /** The channel whose card is mounted; null when the list is showing. */
  const openId = ref<string | null>(null)
  /** True from the start of a push to the end of a back: the list is unreachable. */
  const inertList = ref(false)
  const listEl = ref<HTMLElement | null>(null)
  const cardEl = ref<HTMLElement | null>(null)

  let opener: HTMLElement | null = null
  let running: Animation[] = []
  let run = 0

  const cancel = (): void => {
    run++
    running.forEach(a => a.cancel())
    running = []
  }

  /** Where a pane is drawn now, in px, so an interrupted move starts there. */
  const currentX = (el: HTMLElement | null, fallback: number): number => {
    if (!el) return fallback
    const t = getComputedStyle(el).transform
    return t && t !== 'none' ? new DOMMatrix(t).m41 : 0
  }

  const focusCard = (): void => {
    const target = cardEl.value?.querySelector<HTMLElement>('.mc-back')
    target?.focus({ preventScroll: true })
  }
  const focusOpener = (): void => {
    const row = opener && opener.isConnected ? opener : listEl.value?.querySelector<HTMLElement>('button:not(:disabled)')
    row?.focus({ preventScroll: true })
  }

  const settle = (anims: Animation[], done: () => void): void => {
    const mine = run
    running = anims
    Promise.allSettled(anims.map(a => a.finished)).then(() => { if (mine === run) done() })
  }

  const open = async (id: string, from?: HTMLElement | null): Promise<void> => {
    const startList = currentX(listEl.value, 0)
    const startCard = currentX(cardEl.value, 0)
    const wasOpen = openId.value !== null
    cancel()
    if (from) opener = from
    inertList.value = true
    openId.value = id
    await nextTick()
    const list = listEl.value
    const card = cardEl.value
    if (!list || !card) return
    // Before either branch: the opener is inert now, and reduced motion is who needs focus to land.
    focusCard()
    if (motionMode().snap) {
      // Reduced motion: the card fades over the list, which stays where it is.
      const fade = { duration: PAGE_IN.duration, easing: PAGE_IN.easing, fill: 'both' as const }
      settle([
        card.animate([{ opacity: 0 }, { opacity: 1 }], fade),
        list.animate([{ transform: 'none', opacity: 1 }, { transform: 'none', opacity: 0 }], { ...fade, duration: PAGE_OUT.duration, easing: PAGE_OUT.easing }),
      ], () => { running.forEach(a => a.cancel()); running = [] })
      return
    }
    const fromList = wasOpen ? `translateX(${startList}px)` : 'none'
    const fromCard = wasOpen ? `translateX(${startCard}px)` : ON
    settle([
      springAnimate(list, [{ transform: fromList }, { transform: OFF }], PALETTE.page, { fill: 'none' }),
      springAnimate(card, [{ transform: fromCard }, { transform: 'none' }], PALETTE.page, { fill: 'none' }),
    ], () => { running = [] })
  }

  const finishBack = (): void => {
    inertList.value = false
    openId.value = null
    running.forEach(a => a.cancel())
    running = []
    void nextTick(focusOpener)
  }

  const back = (): void => {
    const list = listEl.value
    const card = cardEl.value
    if (openId.value === null) return
    const cardX = currentX(card, 0)
    const listX = currentX(list, -(list?.offsetWidth ?? 0))
    cancel()
    if (!list || !card) { finishBack(); return }
    const dur = toMs(getComputedStyle(document.documentElement).getPropertyValue('--dur-3'))
    const tween = { duration: dur, easing: 'ease-out', fill: 'both' as const }
    if (motionMode().snap) {
      settle([
        card.animate([{ opacity: 1 }, { opacity: 0 }], { ...tween, duration: PAGE_OUT.duration }),
        list.animate([{ transform: 'none', opacity: 0 }, { transform: 'none', opacity: 1 }], { ...tween, duration: PAGE_IN.duration }),
      ], finishBack)
      return
    }
    settle([
      card.animate([{ transform: `translateX(${cardX}px)` }, { transform: ON }], tween),
      list.animate([{ transform: `translateX(${listX}px)` }, { transform: 'none' }], tween),
    ], finishBack)
  }

  /** Back to the list with nothing animated: the surface closed under the card. */
  const reset = (): void => {
    cancel()
    inertList.value = false
    openId.value = null
    opener = null
  }

  onBeforeUnmount(cancel)

  return { openId, inertList, listEl, cardEl, open, back, reset }
}
