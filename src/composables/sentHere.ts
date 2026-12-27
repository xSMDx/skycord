/**
 * Which messages were sent or edited on this device. Only this device answers
 * a server that asks about their YouTube links (previewAsk.ts).
 *
 * The question can arrive before the send has returned, so while a send is under
 * way "not known yet" is not "not mine". A send may also never return (the
 * connection dropped), so waiting ends on time, never on all sends being done.
 *
 * Imports nothing: useSocket's tests run without a page.
 */
const KEEP = 100

/** Oldest first. */
const ids = new Set<string>()
let pending = 0
/** Goes up at sign-out, so that a send from before it counts for nobody after it. */
let account = 0
const waiting = new Set<() => void>()

const learn = (id: unknown): void => {
  if (typeof id !== 'string' || !id) return
  ids.delete(id)
  ids.add(id)
  if (ids.size > KEEP) ids.delete(ids.values().next().value!)
}
const wake = (): void => { for (const go of [...waiting]) go() }

/** Hands the same promise back. `id` when it is known already (an edit). */
export const sentFromHere = <T>(sending: Promise<T>, id?: string): Promise<T> => {
  if (id) {
    learn(id)
    wake()
    return sending
  }
  pending++
  const mine = account
  const settled = (result?: unknown) => {
    if (mine !== account) return
    pending--
    learn((result as { message?: { _id?: unknown } } | null | undefined)?.message?._id)
    wake()
  }
  sending.then(settled, () => settled())
  return sending
}

/** Signing out: questions still waiting get their no, and the next account starts empty. */
export const resetSentHere = (): void => {
  account++
  ids.clear()
  pending = 0
  wake()
}

export const wasSentHere = async (messageId: string, waitMs = 5000): Promise<boolean> => {
  if (ids.has(messageId) || !pending) return ids.has(messageId)
  let late = false
  let go = () => {}
  const timer = setTimeout(() => { late = true; go() }, waitMs)
  while (!ids.has(messageId) && pending && !late) {
    await new Promise<void>(done => { go = done; waiting.add(done) })
    waiting.delete(go)
  }
  clearTimeout(timer)
  return ids.has(messageId)
}
