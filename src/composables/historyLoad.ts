/**
 * Opening a conversation: load its newest messages — or, where you had
 * scrolled up further back than those, the page around the message you left
 * at (scrollMemory.ts) — then keep the store inside its memory limit.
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
/** A page around one message, which may stop short of the present. */
export interface AroundPage extends NewestPage { hasNewer: boolean }

export interface HistoryLoadDeps {
  fetchNewest: (c: Conv) => Promise<NewestPage>
  fetchAround: (c: Conv, id: string) => Promise<AroundPage>
  /** The dbId of the message this conversation was left scrolled up at, if it was. */
  spotOf: (c: Conv) => string | null
  forgetSpot: (c: Conv) => void
  setWindow: (kind: ConvKind, id: string, msgs: Message[], page: { hasOlder: boolean; hasNewer: boolean }) => void
  /** Empty a conversation's list, as a failed load leaves it. */
  clear: (c: Conv) => void
  touch: (kind: ConvKind, id: string) => void
  evict: (current: Conv | null) => void
  /** Show the newest message, once the list has drawn. Only when that was
   *  asked for: otherwise the list goes where the conversation was left. */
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
  /** Set by `stop`: the app that asked is gone, and the store may be the next account's. */
  let stopped = false
  const current = (key: string, mine: number) => !stopped && newest.get(key) === mine

  const isOnScreen = (c: Conv) => {
    const s = d.onScreen()
    return !!s && s.kind === c.kind && s.id === c.id
  }

  /** The skeleton: the conversation on screen is loading, whatever else is. */
  const loading = computed(() => {
    const s = d.onScreen()
    return !!s && inFlight.has(keyOf(s))
  })

  /** The newest page, or the page around the spot left at when that is older. */
  const fetchFor = async (c: Conv, isNewest: () => boolean): Promise<AroundPage> => {
    const page = { ...await d.fetchNewest(c), hasNewer: false }
    const spot = d.spotOf(c)
    if (!spot || page.messages.some(m => m.dbId === spot)) return page
    try { return await d.fetchAround(c, spot) }
    catch (e) {
      // Deleted since: forget it. Anything else (a lost connection), the newest
      // for now and the spot again next time.
      if ((e as { status?: number })?.status === 404 && isNewest()) d.forgetSpot(c)
      return page
    }
  }

  /**
   * Load a conversation's page into the store. True when it landed as the
   * newest load of the conversation on screen. `latest` asks for the newest
   * messages whatever was left behind: "Jump to present", a send.
   */
  const load = async (c: Conv, { latest = false } = {}): Promise<boolean> => {
    if (stopped) return false
    const key = keyOf(c)
    const mine = ++counter
    newest.set(key, mine)
    inFlight.add(key)
    if (latest) d.forgetSpot(c)
    let page: AroundPage | null = null
    let error: unknown = null
    try { page = latest ? { ...await d.fetchNewest(c), hasNewer: false } : await fetchFor(c, () => current(key, mine)) } catch (e) { error = e }

    if (!current(key, mine)) return false
    newest.delete(key)
    inFlight.delete(key)
    // Always overwrite from the database. The newest page makes the window live;
    // one around an older spot does not reach the present.
    if (page) d.setWindow(c.kind, c.id, page.messages, { hasOlder: page.hasOlder, hasNewer: page.hasNewer })
    else { console.error(`[history ${c.kind}]`, error); d.clear(c) }

    if (!isOnScreen(c)) return false
    await nextTick()
    if (latest) d.scrollToBottom()
    return true
  }

  /**
   * Open: load, then apply the memory limit. After, not before: evicting
   * first could drop the conversation being opened. Around the conversation
   * on screen when the load lands, which is not always this one.
   */
  const open = async (c: Conv): Promise<void> => {
    if (await load(c)) d.touch(c.kind, c.id)
    if (!stopped) d.evict(d.onScreen())
  }

  /** For good: no load on its way, or asked for later, writes anything. */
  const stop = () => { stopped = true }

  return { loading, load, open, stop }
}
