/**
 * Topping up the open conversation after a lost connection: which messages to
 * ask after, and what to do when asking fails. Free of Vue and of the network,
 * so it is tested without either.
 */

/** How many messages of others are worth trying before the oldest. */
const CATCH_UP_TRIES = 5
/** A very long absence cannot loop. A window left short of the end stays non-live and offers "Jump to present". */
export const CATCH_UP_PAGES = 20
export const CATCH_UP_RETRY_MS = 2000

/**
 * The messages to ask after, best first: the newest that are not mine, then the
 * oldest in the list, which is what is left when all are mine. Mine, sent over
 * HTTP with the socket down, would hide what others wrote before it. More than
 * one, because a message deleted meanwhile can no longer be asked after.
 */
export const catchUpAnchors = (
  have: readonly { dbId?: string; authorId?: string }[], myId: string | undefined,
): string[] => {
  const sent = have.filter((m): m is { dbId: string; authorId?: string } => !!m.dbId)
  const anchors = sent.filter(m => !myId || m.authorId !== myId)
    .slice(-CATCH_UP_TRIES).reverse().map(m => m.dbId)
  const oldest = sent[0]?.dbId
  return oldest && !anchors.includes(oldest) ? [...anchors, oldest] : anchors
}

export interface CatchUpPage<M> { messages: M[]; hasNewer: boolean }

export const catchUp = async <M extends { dbId?: string }>(anchors: readonly string[], d: {
  /** Whether the conversation is still the one on screen. */
  onScreen: () => boolean
  /** Whether it is being loaded as it is. */
  loading: () => boolean
  /** Whether that message is still in the list. */
  has: (id: string) => boolean
  /** Whether the window reaches the present. */
  live: () => boolean
  fetchAfter: (id: string) => Promise<CatchUpPage<M>>
  merge: (page: CatchUpPage<M>) => void
  jumpToPresent: () => Promise<void>
}): Promise<void> => {
  const rest = [...anchors]
  let from = rest.shift()
  try {
    if (!from) {
      // Nothing to ask after: load it as if opened. Not over a load on its way,
      // which would lose the remembered spot and unsent messages.
      if (d.onScreen() && !d.loading()) await d.jumpToPresent()
      return
    }
    let retried = false
    /** On to the next starting point; with none left, load the newest. */
    const moveOn = async () => {
      from = rest.shift()
      retried = false
      if (!from) await d.jumpToPresent()
    }
    for (let pages = 0; from && pages < CATCH_UP_PAGES;) {
      let page: CatchUpPage<M>
      try { page = await d.fetchAfter(from) }
      catch (e) {
        if (!d.onScreen()) return
        // Deleted since: the server cannot say what came after it.
        if ((e as { status?: number }).status === 404) {
          await moveOn()
          continue
        }
        if (retried) throw e
        retried = true
        await new Promise(done => setTimeout(done, CATCH_UP_RETRY_MS))
        if (!d.onScreen()) return
        continue
      }
      if (!d.onScreen()) return
      // Gone from the list meanwhile. In a window at the present it was
      // deleted just then. Otherwise another part of the chat was loaded,
      // which pages for itself: merged there, the page would leave a gap.
      if (!d.has(from)) {
        if (!d.live()) return
        await moveOn()
        continue
      }
      d.merge(page)
      if (!page.hasNewer) return
      pages++
      retried = false
      from = page.messages[page.messages.length - 1]?.dbId
    }
  } catch (e) { console.error('[catchUp]', e) }
}
