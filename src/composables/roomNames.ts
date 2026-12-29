/**
 * Loading servers so that voice rooms have names (the Voice badge and tab): a
 * few at a time, each once, when the Voice tab's skeleton rows may go, and what
 * it says when it has no room to draw.
 *
 * Made per app view, not at module level: stop() at sign-out, or what is queued
 * would be asked for by the next account.
 */
import { ref } from 'vue'

export const createRoomNames = (d: {
  /** Whether this server still lacks something. Read reactively by waiting(). */
  needs: (serverId: string) => boolean
  load: (serverId: string) => Promise<unknown>
}) => {
  const AT_ONCE = 4
  const PATIENCE_MS = 4000
  const failed = ref(new Set<string>())
  /** The skeleton rows have gone, for good. */
  const settled = ref(false)
  /** The failed ones are being asked for again. */
  const retrying = ref(false)
  const queue: string[] = []
  const busy = new Set<string>()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const next = (): void => {
    while (!stopped && busy.size < AT_ONCE && queue.length) {
      const id = queue.shift()!
      // It may have arrived by another way while it waited.
      if (!d.needs(id)) continue
      busy.add(id)
      d.load(id)
        .catch(() => { failed.value = new Set(failed.value).add(id) })
        .finally(() => { busy.delete(id); next(); over() })
    }
  }
  const over = (): void => { if (!busy.size && !queue.length) retrying.value = false }

  const settle = (): void => { settled.value = true }

  const want = (ids: readonly string[]): void => {
    for (const id of ids) {
      if (!busy.has(id) && !queue.includes(id) && !failed.value.has(id) && d.needs(id)) queue.push(id)
    }
    next()
  }

  return {
    want,
    /** What failed is asked for again. */
    retry(ids: readonly string[]): void {
      if (stopped || !failed.value.size) return
      retrying.value = true
      failed.value = new Set()
      want(ids)
      over()
    },
    retrying: (): boolean => retrying.value,
    /**
     * With no room to draw: 'loading' while anything is on its way, however long;
     * 'failed' once nothing is and a server did not come; else there is none.
     * null: the list of servers has not come.
     */
    answer(ids: readonly string[] | null): 'loading' | 'failed' | 'empty' {
      if (retrying.value) return 'failed'
      if (ids === null || ids.some(id => d.needs(id) && !failed.value.has(id))) return 'loading'
      return ids.some(id => d.needs(id)) ? 'failed' : 'empty'
    },
    /** The Voice tab came up: what failed may be tried again, and the wait starts. */
    open(): void {
      if (stopped) return
      failed.value = new Set()
      timer ??= setTimeout(settle, PATIENCE_MS)
    },
    /** Whether skeleton rows are still due. null: the list of servers has not come. A failed one has answered. */
    waiting(ids: readonly string[] | null): boolean {
      return !settled.value && (ids === null || ids.some(id => d.needs(id) && !failed.value.has(id)))
    },
    settle,
    /**
     * The list of servers has come after all: the skeleton rows are due again.
     * `up`: the Voice tab is; else the wait starts when it comes up.
     */
    again(up: boolean): void {
      if (stopped) return
      settled.value = false
      clearTimeout(timer)
      timer = up ? setTimeout(settle, PATIENCE_MS) : undefined
    },
    stop(): void {
      stopped = true
      queue.length = 0
      clearTimeout(timer)
    },
  }
}
