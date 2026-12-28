/*
 * A join that waits for its server to open: which room it is, and whether the
 * person still wants it. The claim itself is useVoice's claimCall, which other
 * calls and hanging up end; this adds what only the app's screens know.
 */
import { computed, shallowRef } from 'vue'

export function createJoinWait(claim: () => () => boolean) {
  const waiting = shallowRef<{ id: string; stillWanted: () => boolean } | null>(null)
  return {
    /** The room whose pill says "Joining". */
    roomId: computed(() => waiting.value?.id ?? null),
    /** A second tap on that room changes nothing. */
    isWaiting: (id: string): boolean => waiting.value?.id === id && waiting.value.stillWanted(),
    /** Call what it returns when the join is over, however it ended. */
    begin(id: string, stillWanted: () => boolean): () => void {
      const mine = { id, stillWanted }
      waiting.value = mine
      return () => { if (waiting.value === mine) waiting.value = null }
    },
    /** The person opened something else. A claim taken and thrown away ends the join. */
    drop(): void {
      if (!waiting.value) return
      claim()
      waiting.value = null
    },
    /** A claim is not reactive: asked again when the call changes. */
    check(): void {
      if (waiting.value && !waiting.value.stillWanted()) waiting.value = null
    },
  }
}

/** The room as it is after the wait, or null when it must not be joined. */
export const joinable = <C extends { locked?: boolean }>(room: C | undefined, openFailed: boolean): C | null =>
  room && !room.locked && !openFailed ? room : null
