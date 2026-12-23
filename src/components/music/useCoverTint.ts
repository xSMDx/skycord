/**
 * The card's wash, as a CSS background or null. The colour is read from a
 * small canvas once per picture; the contrast cap is applied to the surface
 * and text colour the card is really drawn with, and again when the theme
 * changes.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { capTint, coverTint, parseColor, tintImage, type Rgb } from './musicTint'

/** By picture. A cover is read once, however often the channel's state changes. */
const seen = new Map<string, Rgb | null>()
const KEEP = 100

const read = (src: string): Promise<Rgb | null> =>
  new Promise(resolve => {
    const img = new Image()
    // A picture from another site loads only if that site allows reading it.
    img.crossOrigin = 'anonymous'
    img.onerror = () => resolve(null)
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 48 // colour, not detail (coverTheme's size)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, 48, 48)
        resolve(coverTint(ctx.getImageData(0, 0, 48, 48).data))
      } catch {
        resolve(null)
      }
    }
    img.src = src
  })

/** The first solid background at or above the card: the flyout's, or the sheet's. */
const surfaceOf = (el: Element): Rgb | null => {
  for (let p: Element | null = el; p; p = p.parentElement) {
    const c = parseColor(getComputedStyle(p).backgroundColor)
    if (c) return c
  }
  return null
}

export const useCoverTint = (
  src: Ref<string | null>,
  root: Ref<HTMLElement | null>,
): ComputedRef<string | null> => {
  const colour = shallowRef<Rgb | null>(null)
  watch(src, async now => {
    if (!now) { colour.value = null; return }
    if (!seen.has(now)) {
      const found = await read(now)
      if (seen.size >= KEEP) seen.delete(seen.keys().next().value!)
      seen.set(now, found)
    }
    // A later song's picture has taken over while this one was being read.
    if (src.value === now) colour.value = seen.get(now) ?? null
  }, { immediate: true })

  const theme = ref(0)
  let observer: MutationObserver | null = null
  onMounted(() => {
    if (typeof MutationObserver === 'undefined') return
    observer = new MutationObserver(() => { theme.value++ })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] })
  })
  onBeforeUnmount(() => { observer?.disconnect(); observer = null })

  return computed(() => {
    void theme.value
    const el = root.value
    if (!colour.value || !el) return null
    const surface = surfaceOf(el)
    const style = getComputedStyle(el)
    const ink = parseColor(style.getPropertyValue('--text-3'))
    // The Listening button: --accent-text on the accent at .16 (.mc-join.on).
    const text = parseColor(style.getPropertyValue('--accent-text'))
    const fill = parseColor(`rgb(${style.getPropertyValue('--accent-rgb')})`)
    const button = text && fill ? { ink: text, fill, alpha: 0.16 } : undefined
    const capped = surface && ink ? capTint(colour.value, surface, ink, button) : null
    return capped ? tintImage(capped) : null
  })
}
