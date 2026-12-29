/**
 * A phone's list that was up stays made, hidden with v-show, so that coming
 * back to it does not build all its rows anew. A computer makes a list only
 * while it shows it.
 */
import { computed, ref, watch, type Ref } from 'vue'

export const useKeptList = (phone: Ref<boolean>, shown: () => boolean) => {
  const been = ref(false)
  // At once: a list shown for one moment has been shown.
  watch([phone, shown], ([p, up]) => { been.value = p && (been.value || up) }, { immediate: true, flush: 'sync' })
  return computed(() => shown() || been.value)
}
