/**
 * What a framed picture (one with a real crop) needs to draw itself: the size
 * of the box that clips it and its own size. A picture without a frame takes in
 * neither, so it is drawn once.
 *
 * The box comes from a ResizeObserver, which reports after layout and before
 * the frame is drawn. Asking the element for it while the picture is being put
 * in would lay out the whole page, once per picture.
 */
import { shallowRef, watch, onScopeDispose, type Ref } from 'vue'

export const useFramedBox = (el: Ref<HTMLImageElement | null>, framed: Ref<boolean>) => {
  const box = shallowRef({ w: 0, h: 0 })
  const natural = shallowRef({ w: 0, h: 0 })
  const take = (to: typeof box, w: number, h: number) => {
    // 0 is a picture that is hidden or not there yet: what is known stays.
    if (w && h && (w !== to.value.w || h !== to.value.h)) to.value = { w, h }
  }
  /** The picture's load, and a picture already there when its frame is. */
  const loaded = () => {
    if (framed.value && el.value) take(natural, el.value.naturalWidth, el.value.naturalHeight)
  }

  let sizes: ResizeObserver | null = null
  const stop = () => { sizes?.disconnect(); sizes = null }
  watch([el, framed], () => {
    stop()
    const parent = el.value?.parentElement
    if (!framed.value || !parent) return
    loaded()
    if (typeof ResizeObserver === 'undefined') return
    // The layout box, in the whole pixels clientWidth gives. Not the drawn
    // rect, which an ancestor's scale (the settings card coming in) changes.
    sizes = new ResizeObserver(([e]) => take(box, Math.round(e.contentRect.width), Math.round(e.contentRect.height)))
    sizes.observe(parent)
  }, { flush: 'post' })
  onScopeDispose(stop)

  return { box, natural, loaded }
}
