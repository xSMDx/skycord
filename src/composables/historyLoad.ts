/**
 * Opening a conversation: load its newest messages, then keep the store
 * inside its memory limit.
 *
 * Lifted out of ChatApp, where the same three steps were written out once
 * each for DMs, groups and channels, so the sequence can be tested without
 * mounting the whole app.
 *
 * Loads finish in any order, and people click faster than history arrives.
 * So what a load does when it lands depends on two questions, asked then and
 * not when it started:
 *
 * - Is it still the newest load of its own conversation? If not, a later one
 *   has the say, and this one does nothing: an earlier answer must not
 *   replace a fresher copy, and an earlier error must not wipe it.
 * - Is its conversation the one on screen? Only then may it end the skeleton,
 *   scroll, or count as the conversation being read for the memory limit.
 *   A load for a conversation already left still stores its messages, and
 *   the limit is then applied around the one on screen.
 *
 * Before, every load ended the skeleton, scrolled, and ran the memory limit
 * for the conversation it started with. With the limit at one or three, a
 * load for the conversation just left landed last, kept that one and dropped
 * the one on screen: a blank chat that stayed blank, since nothing loads an
 * open conversation again.
 */
import { reactive, computed, nextTick } from 'vue'
import type { Message } from '@/types'
import type { ConvKind } from './useMessages'

export interface Conv { kind: ConvKind; id: string }
/** The newest page of a conversation, already in the client's shape. */
export interface NewestPage { messages: Message[]; hasOlder: boolean }

export interface HistoryLoadDeps {
  fetchNewest: (c: Conv) => Promise<NewestPage>
  setWindow: (kind: ConvKind, id: string, msgs: Message[], page: { hasOlder: boolean; hasNewer: boolean }) => void
  /** Empty a conversation's list, as a failed load leaves it. */
  clear: (c: Conv) => void
  touch: (kind: ConvKind, id: string) => void
  evict: (current: Conv | null) => void
  /** Show the newest message, once the list has drawn. */
  scrollToBottom: () => void
  /** The conversation on screen, read when a load lands. */
  onScreen: () => Conv | null
}

const keyOf = (c: Conv) => `${c.kind}:${c.id}`

export const createHistoryLoad = (d: HistoryLoadDeps) => {
  let counter = 0
  /** The newest load of each conversation still in flight, by number. */
  const newest = new Map<string, number>()
  /** Conversations with a load in flight. Reactive: the skeleton reads it. */
  const inFlight = reactive(new Set<string>())

  const isOnScreen = (c: Conv) => {
    const s = d.onScreen()
    return !!s && s.kind === c.kind && s.id === c.id
  }

  /** The skeleton: the conversation on screen is loading, whatever else is. */
  const loading = computed(() => {
    const s = d.onScreen()
    return !!s && inFlight.has(keyOf(s))
  })

  /**
   * Load a conversation's newest page into the store. True when it landed as
   * the newest load of the conversation on screen.
   */
  const load = async (c: Conv): Promise<boolean> => {
    const key = keyOf(c)
    const mine = ++counter
    newest.set(key, mine)
    inFlight.add(key)
    let page: NewestPage | null = null
    let error: unknown = null
    try { page = await d.fetchNewest(c) } catch (e) { error = e }

    if (newest.get(key) !== mine) return false
    newest.delete(key)
    inFlight.delete(key)
    // Always overwrite from the database. This is the newest page, so the window is live.
    if (page) d.setWindow(c.kind, c.id, page.messages, { hasOlder: page.hasOlder, hasNewer: false })
    else { console.error(`[history ${c.kind}]`, error); d.clear(c) }

    if (!isOnScreen(c)) return false
    await nextTick()
    d.scrollToBottom()
    return true
  }

  /**
   * Open: load, then apply the memory limit. After, not before: evicting
   * first could drop the conversation being opened. Around the conversation
   * on screen when the load lands, which is not always this one.
   */
  const open = async (c: Conv): Promise<void> => {
    if (await load(c)) d.touch(c.kind, c.id)
    d.evict(d.onScreen())
  }

  return { loading, load, open }
}
