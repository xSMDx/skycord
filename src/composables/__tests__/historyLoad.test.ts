import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import type { Message } from '@/types'
import type { Conv, NewestPage, AroundPage } from '../historyLoad'

/*
 * Switching conversations faster than their history arrives.
 *
 * Each open starts a load, and nothing says the loads finish in the order the
 * clicks were made. Whatever a load does after it lands must not reach the
 * conversation on screen unless it is that conversation's own newest load.
 * Before this, a late load for the conversation just left ran the memory
 * limit as if it were still open, emptying the one on screen; a late error
 * wiped a fresher copy; and the first load to land took the skeleton away
 * from a conversation that was still loading.
 *
 * Runs on the real message store and memory limits, stubbed as in
 * messageEviction.test.ts: usePerformance touches browser globals at load.
 */
vi.mock('../materialScheme', () => ({ SCHEME_TOKEN_KEYS: [], buildSchemeTokens: () => ({}) }))

let useMessages: typeof import('../useMessages').useMessages
let createHistoryLoad: typeof import('../historyLoad').createHistoryLoad
let setPerfLevel: typeof import('../usePerformance').setPerfLevel
let setPerfOverride: typeof import('../usePerformance').setPerfOverride

beforeAll(async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} } as unknown as Storage
  const inertEl = () => ({ style: {}, setAttribute() {}, removeAttribute() {} })
  globalThis.document = {
    documentElement: { dataset: {} }, createElement: inertEl, querySelector: () => null, head: inertEl(),
  } as unknown as Document
  globalThis.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
  ;({ useMessages } = await import('../useMessages'))
  ;({ createHistoryLoad } = await import('../historyLoad'))
  ;({ setPerfLevel, setPerfOverride } = await import('../usePerformance'))
})

const msg = (n: number, text = `m${n}`): Message => ({
  id: n, author: 'M', authorId: 'u1', content: text, time: '12:00', timestamp: n, avatar: '', reactions: [], dbId: `db${n}`,
})
const page = (...msgs: Message[]): NewestPage => ({ messages: msgs, hasOlder: false })

interface Pending { conv: Conv; resolve: (p: NewestPage) => void; reject: (e: unknown) => void }
interface PendingAround { conv: Conv; id: string; resolve: (p: AroundPage) => void; reject: (e: unknown) => void }

/** The app as these tests see it: a store, a screen, and loads that land when told. */
const setup = () => {
  const m = useMessages()
  const pending: Pending[] = []
  const around: PendingAround[] = []
  /** The message each conversation was left scrolled up at (scrollMemory.ts). */
  const spots = new Map<string, string>()
  const scrolls: number[] = []
  let screen: Conv | null = null
  const history = createHistoryLoad({
    fetchNewest: conv => new Promise<NewestPage>((resolve, reject) => { pending.push({ conv, resolve, reject }) }),
    fetchAround: (conv, id) => new Promise<AroundPage>((resolve, reject) => { around.push({ conv, id, resolve, reject }) }),
    spotOf: c => spots.get(`${c.kind}:${c.id}`) ?? null,
    forgetSpot: c => { spots.delete(`${c.kind}:${c.id}`) },
    setWindow: m.setWindow,
    clear: c => (c.kind === 'dm' ? m.initDM : c.kind === 'group' ? m.initGroup : m.initChannel)(c.id, []),
    touch: m.touchConversation,
    evict: m.evict,
    scrollToBottom: () => { scrolls.push(1) },
    onScreen: () => screen,
  })
  const listOf = (c: Conv) =>
    c.kind === 'dm' ? m.getDMMessages(c.id) : c.kind === 'group' ? m.getGroupMessages(c.id) : m.getChannelMessages(c.id)
  /** What ChatApp does on a click: point the screen at it, then open it. */
  const open = (c: Conv) => { screen = c; return history.open(c) }
  /** The nth load made for a conversation, in the order they were made. */
  const loadFor = (c: Conv, nth = 0) => pending.filter(p => p.conv.kind === c.kind && p.conv.id === c.id)[nth]
  const settle = () => new Promise<void>(r => setTimeout(r, 0))
  const leftAt = (c: Conv, id: string) => spots.set(`${c.kind}:${c.id}`, id)
  const spotLeft = (c: Conv) => spots.get(`${c.kind}:${c.id}`) ?? null
  return { m, history, open, loadFor, listOf, settle, onScreen: () => screen, around, leftAt, spotLeft, scrolls }
}

const A: Conv = { kind: 'dm', id: 'dmA' }
const B: Conv = { kind: 'dm', id: 'dmB' }
const C: Conv = { kind: 'channel', id: 'chC' }
const D: Conv = { kind: 'group', id: 'grD' }

describe('switching conversations while history is loading', () => {
  beforeEach(() => {
    const m = useMessages()
    for (const c of [A, B]) m.initDM(c.id, [])
    m.initChannel(C.id, [])
    m.initGroup(D.id, [])
    setPerfLevel('max')
  })

  it.each([
    ['Max', () => setPerfLevel('max')],
    ['Light', () => setPerfLevel('light')],
    ['three kept', () => { setPerfLevel('max'); setPerfOverride('keepConversations', 3) }],
  ])('a late load for the conversation left does not empty the one on screen (%s)', async (_name, level) => {
    level()
    const t = setup()
    const a = t.open(A)
    const b = t.open(B)
    t.loadFor(B).resolve(page(msg(2, 'from B')))
    await b
    t.loadFor(A).resolve(page(msg(1, 'from A')))
    await a
    expect(t.listOf(B).map(x => x.content)).toEqual(['from B'])
  })

  it('keeps the conversation on screen through four quick opens landing in reverse, with three kept', async () => {
    setPerfOverride('keepConversations', 3)
    const t = setup()
    const opens = [A, B, C, D].map(c => t.open(c))
    for (const [i, c] of [[3, D], [2, C], [1, B], [0, A]] as const) {
      t.loadFor(c).resolve(page(msg(10 + i, `from ${c.id}`)))
      await opens[i]
    }
    expect(t.onScreen()).toEqual(D)
    expect(t.listOf(D).map(x => x.content)).toEqual(['from grD'])
  })

  it('shows the skeleton until the conversation on screen has loaded, not until the first load lands', async () => {
    const t = setup()
    const a = t.open(A)
    void t.open(B)
    t.loadFor(A).resolve(page(msg(1)))
    await a
    expect(t.history.loading.value).toBe(true)
    t.loadFor(B).resolve(page(msg(2)))
    await t.settle()
    expect(t.history.loading.value).toBe(false)
  })

  it('a late error for an earlier load does not wipe the copy a newer load brought', async () => {
    const t = setup()
    const first = t.open(A)
    void t.open(B)
    const again = t.open(A)
    t.loadFor(A, 1).resolve(page(msg(1, 'fresh')))
    await again
    t.loadFor(A, 0).reject(new Error('timed out'))
    await first.catch(() => {})
    expect(t.listOf(A).map(x => x.content)).toEqual(['fresh'])
  })

  it('a late answer for an earlier load does not replace the copy a newer load brought', async () => {
    const t = setup()
    const first = t.open(A)
    void t.open(B)
    const again = t.open(A)
    t.loadFor(A, 1).resolve(page(msg(1, 'old'), msg(2, 'new')))
    await again
    t.loadFor(A, 0).resolve(page(msg(1, 'old')))
    await first
    expect(t.listOf(A).map(x => x.content)).toEqual(['old', 'new'])
  })

  it('still stores a conversation whose load lands after it was left, for the next visit', async () => {
    const t = setup()
    const a = t.open(A)
    void t.open(B)
    t.loadFor(A).resolve(page(msg(1, 'from A')))
    await a
    expect(t.listOf(A).map(x => x.content)).toEqual(['from A'])
  })

  it('a load the person did not ask for does not take the skeleton from the conversation they opened', async () => {
    // e.g. a server's landing channel, loaded in the background after a DM was opened.
    const t = setup()
    void t.open(A)
    const background = t.history.load(C)
    t.loadFor(C).resolve(page(msg(3)))
    await background
    expect(t.history.loading.value).toBe(true)
    t.loadFor(A).resolve(page(msg(1, 'from A')))
    await t.settle()
    expect(t.history.loading.value).toBe(false)
    expect(t.listOf(A).map(x => x.content)).toEqual(['from A'])
  })

  it('a failed load of the conversation on screen still leaves it empty, as before', async () => {
    const t = setup()
    t.m.setWindow('dm', A.id, [msg(1, 'cached')], { hasOlder: false, hasNewer: false })
    const a = t.open(A)
    t.loadFor(A).reject(new Error('offline'))
    await a
    expect(t.listOf(A)).toEqual([])
    expect(t.history.loading.value).toBe(false)
  })
})

describe('coming back to a conversation left scrolled up', () => {
  beforeEach(() => {
    const m = useMessages()
    for (const c of [A, B]) m.initDM(c.id, [])
    setPerfLevel('max')
  })
  const newestPage = (): NewestPage => ({ messages: [msg(8), msg(9)], hasOlder: true })
  const aroundOld: AroundPage = { messages: [msg(1), msg(2), msg(3)], hasOlder: false, hasNewer: true }

  it('loads the page around the message left at, when it is older than the newest page', async () => {
    const t = setup()
    t.leftAt(A, 'db2')
    const a = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await t.settle()
    expect(t.around.map(x => x.id)).toEqual(['db2'])
    expect(t.history.loading.value).toBe(true)
    t.around[0].resolve(aroundOld)
    await a
    expect(t.listOf(A).map(x => x.dbId)).toEqual(['db1', 'db2', 'db3'])
    expect(t.m.windowOf('dm', A.id)).toMatchObject({ live: false, hasOlder: false })
    expect(t.history.loading.value).toBe(false)
    expect(t.spotLeft(A)).toBe('db2')
  })

  it('asks for nothing more when the newest page has that message', async () => {
    const t = setup()
    t.leftAt(A, 'db8')
    const a = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await a
    expect(t.around).toEqual([])
    expect(t.listOf(A).map(x => x.dbId)).toEqual(['db8', 'db9'])
  })

  it('leaves the scrolling to the list, which knows where the message is drawn', async () => {
    const t = setup()
    const a = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await a
    expect(t.scrolls).toEqual([])
  })

  it('shows the newest page when the message left at is gone', async () => {
    const t = setup()
    t.leftAt(A, 'db2')
    const a = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await t.settle()
    // As useApi throws it: the server's body and the status.
    t.around[0].reject({ status: 404, message: 'That message is no longer here' })
    await a
    expect(t.listOf(A).map(x => x.dbId)).toEqual(['db8', 'db9'])
    expect(t.m.windowOf('dm', A.id).live).toBe(true)
    expect(t.spotLeft(A)).toBeNull()
  })

  it('keeps the spot for next time when the page around it could not be fetched', async () => {
    const t = setup()
    t.leftAt(A, 'db2')
    const a = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await t.settle()
    t.around[0].reject(new TypeError('Failed to fetch'))
    await a
    expect(t.listOf(A).map(x => x.dbId)).toEqual(['db8', 'db9'])
    expect(t.spotLeft(A)).toBe('db2')
  })

  it('goes to the newest message, and forgets the spot, when that was asked for', async () => {
    const t = setup()
    void t.open(A)
    t.leftAt(A, 'db2')
    const present = t.history.load(A, { latest: true })
    t.loadFor(A, 1).resolve(newestPage())
    await present
    expect(t.around).toEqual([])
    expect(t.spotLeft(A)).toBeNull()
    expect(t.scrolls).toEqual([1])
  })

  it('a newer load still wins while the page around the spot is on its way', async () => {
    const t = setup()
    t.leftAt(A, 'db2')
    const first = t.open(A)
    t.loadFor(A).resolve(newestPage())
    await t.settle()
    const present = t.history.load(A, { latest: true })
    t.loadFor(A, 1).resolve(newestPage())
    await present
    t.around[0].resolve(aroundOld)
    await first
    expect(t.listOf(A).map(x => x.dbId)).toEqual(['db8', 'db9'])
    expect(t.m.windowOf('dm', A.id).live).toBe(true)
  })
})
