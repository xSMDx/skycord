/**
 * The height of whatever element `of` gives, its bottom margin with it, as it
 * comes, grows and goes; 0 with none, and for one that is put away.
 */
import { onScopeDispose, ref, watch } from 'vue'

export const useBoxHeight = (of: () => HTMLElement | null) => {
  const height = ref(0)
  let sizes: ResizeObserver | null = null
  const stop = () => { sizes?.disconnect(); sizes = null }
  watch(of, el => {
    stop()
    const read = () => { height.value = el?.offsetHeight ? el.offsetHeight + (parseFloat(getComputedStyle(el).marginBottom) || 0) : 0 }
    read()
    if (!el || typeof ResizeObserver === 'undefined') return
    sizes = new ResizeObserver(read)
    sizes.observe(el)
  }, { immediate: true, flush: 'post' })
  onScopeDispose(stop)
  return height
}
