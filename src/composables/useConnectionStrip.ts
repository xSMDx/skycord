/**
 * What the connection strip says, and where. On a phone it has a row of its own
 * under the head of the screen showing; over a full-screen surface, and on a
 * computer, it is the one strip at the top. ConnectionBanner draws both.
 */
import { ref, shallowRef } from 'vue'
import type { ConnState } from '@/composables/useSocket'

export interface ConnectionNote { tone: 'ok' | 'wait' | 'bad'; text: string }

/** Silent while connected, except for the moment after it came back. */
export const noteFor = (state: ConnState, justReconnected: boolean): ConnectionNote | null => {
  if (justReconnected) return { tone: 'ok', text: 'Back online' }
  if (state === 'connected') return null
  return state === 'connecting' ? { tone: 'wait', text: 'Reconnecting…' } : { tone: 'bad', text: 'Can’t reach Skycord' }
}

/** Null while there is nothing to say. Written by the app's own strip. */
export const connNote = shallowRef<ConnectionNote | null>(null)

/** True while the strip is in the rows. Written by the chat view. */
export const connInRows = ref(false)
