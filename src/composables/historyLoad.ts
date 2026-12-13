/**
 * Opening a conversation: load its newest messages, then keep the store
 * inside its memory limit.
 *
 * Lifted out of ChatApp, where the same three steps were written out once
 * each for DMs, groups and channels, so the sequence can be tested without
 * mounting the whole app.
 */
import { ref, nextTick } from 'vue'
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
}

export const createHistoryLoad = (d: HistoryLoadDeps) => {
  const loading = ref(false)

  /** Load a conversation's newest page into the store. */
  const load = async (c: Conv): Promise<void> => {
    loading.value = true
    try {
      const page = await d.fetchNewest(c)
      // Always overwrite from the database. This is the newest page, so the window is live.
      d.setWindow(c.kind, c.id, page.messages, { hasOlder: page.hasOlder, hasNewer: false })
    } catch (e) {
      console.error(`[history ${c.kind}]`, e)
      d.clear(c)
    } finally {
      loading.value = false
      await nextTick()
      d.scrollToBottom()
    }
  }

  /**
   * Open: load, then evict. After, not before: evicting first could drop the
   * conversation being opened, since it isn't "current" from the store's
   * point of view until now.
   */
  const open = async (c: Conv): Promise<void> => {
    await load(c)
    d.touch(c.kind, c.id)
    d.evict(c)
  }

  return { loading, load, open }
}
