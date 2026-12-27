/**
 * What the connection strip says, and where. On a phone it has a row of its own
 * under the head of the screen showing; over a full-screen surface, and on a
 * computer, it is the one strip at the top. ConnectionBanner draws both.
 */
import { ref, shallowRef } from 'vue'

export interface ConnectionNote { tone: 'ok' | 'wait' | 'bad'; text: string }

/** Null while there is nothing to say. Written by the app's own strip. */
export const connNote = shallowRef<ConnectionNote | null>(null)

/** True while the strip is in the rows. Written by the chat view. */
export const connInRows = ref(false)
