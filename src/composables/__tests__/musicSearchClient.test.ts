import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const emit = vi.fn()
vi.mock('../useSocket', () => ({ getSocket: () => ({ emit }) }))
// The call itself, which needs a browser to load. Nobody here is in one.
vi.mock('../useVoice', () => ({ voice: { connected: false, activeConvId: null, participants: [] } }))

import { useApi, type Hit } from '../useApi'
import { useAuth, type PublicUser } from '../useAuth'
import {
  library, likedTracks, saveCatalog, likeTrack, trackAudioUrl, hitToLibTrack, hitSource, classifyInput, lengthText,
  type LibTrack,
} from '../useMusicLibrary'
import { queueMusic, createMusicChannel, setMusicTarget } from '../useMusic'

/**
 * Searching, from the client's side of the wire: what is asked of the server,
 * what a hit becomes, and how the personal player treats a song that is
 * streamed for one member at a time.
 */

const track = (id: string, over: Partial<LibTrack> = {}): LibTrack => ({
  id, title: id, artist: 'Band', album: '', durationSec: 200, bytes: 1000, cover: null, coverPath: null,
  source: 'upload', scan: 'clean', likedAt: null, createdAt: '2026-12-01T00:00:00.000Z', ...over,
})
/** A song saved from the private music db. */
const saved = (id: string, over: Partial<LibTrack> = {}): LibTrack =>
  track(id, { source: 'catalog', scan: 'skipped', bytes: 0, coverPath: `/music/cover/catalog/${id}`, ...over })
const hit = (over: Partial<Hit> = {}): Hit => ({
  source: 'catalog', id: 'cat-1', title: 'Chera Rafti', artist: 'Homayoun Shajarian', durationSec: 252,
  cover: null, coverPath: '/music/cover/catalog/cat-1', ...over,
})

const { user, accessToken } = useAuth()
const realFetch = globalThis.fetch
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
/** Every request answered the same way, and what was asked. */
const answering = (reply: () => Response) => {
  const f = vi.fn(async (_path: string, _init?: RequestInit) => reply())
  globalThis.fetch = f as unknown as typeof fetch
  return f
}

beforeEach(() => {
  emit.mockClear()
  user.value = { id: 'u1', username: 'u1' } as PublicUser
  accessToken.value = 'token-1'
  library.tracks = []
  library.open = null
  library.usage = { tracks: 0, bytes: 0 }
})
afterEach(() => {
  user.value = null
  accessToken.value = null
  globalThis.fetch = realFetch
})

describe('what is asked of the server', () => {
  it('searchMusic sends the words, and the scope and type only when given', async () => {
    const answer = { library: [], catalog: [hit()], catalogStatus: 'ready' }
    const f = answering(() => json(answer))
    expect(await useApi().searchMusic(' chera & rafti ')).toEqual(answer)
    await useApi().searchMusic('chera', { scope: 'catalog', type: 'songs' })
    expect(f.mock.calls.map(c => c[0])).toEqual([
      '/music/search?q=chera+%26+rafti',
      '/music/search?q=chera&scope=catalog&type=songs',
    ])
  })

  it('a hit is queued by its id alone, beside the kind of call it is in', () => {
    setMusicTarget(null)
    setMusicTarget({ conversationId: 'c1', kind: 'channel' })
    queueMusic('m1', hitSource(hit()), 'next')
    expect(emit).toHaveBeenCalledWith('music:queue', {
      conversationId: 'c1', kind: 'channel', channelId: 'm1', source: { kind: 'catalog', id: 'cat-1' }, at: 'next',
    })
    createMusicChannel('Chill', hitSource(hit()))
    expect(emit).toHaveBeenLastCalledWith('music:create', {
      conversationId: 'c1', kind: 'channel', name: 'Chill', source: { kind: 'catalog', id: 'cat-1' },
    })
    expect(hitSource(hit({ source: 'library', id: 't1' }))).toEqual({ trackId: 't1' })
    setMusicTarget(null)
  })
})

describe('what a hit becomes', () => {
  it('a private music db hit plays by its own id, and says it is not saved', () => {
    expect(hitToLibTrack(hit())).toMatchObject({
      id: 'cat-1', title: 'Chera Rafti', artist: 'Homayoun Shajarian', durationSec: 252,
      cover: null, coverPath: '/music/cover/catalog/cat-1', source: 'catalog', likedAt: null, hit: true,
    })
  })

  it('a song of yours is never marked as one: its id is a library id', () => {
    const own = hitToLibTrack(hit({ source: 'library', id: 't1', coverPath: null }))
    expect(own).not.toHaveProperty('hit')
    expect(own.source).toBe('upload')
    // A cover path is what only a saved private music db song has.
    expect(hitToLibTrack(hit({ source: 'library', id: 't2' }))).toMatchObject({ source: 'catalog' })
  })

  it('what the provider left out is empty, not null', () => {
    expect(hitToLibTrack(hit({ title: null, artist: null, durationSec: null })))
      .toMatchObject({ title: 'Untitled', artist: '', durationSec: 0 })
  })

  it('its audio is at the catalog address, a library song’s at the library one', () => {
    expect(trackAudioUrl('t1')).toBe('/music/tracks/t1/audio')
    expect(trackAudioUrl('t1', { hit: undefined })).toBe('/music/tracks/t1/audio')
    expect(trackAudioUrl('cat-1', { hit: true })).toBe('/music/catalog/cat-1/audio')
  })

  it('a length nobody gave is no length, never 0:00', () => {
    expect(lengthText(252)).toBe('4:12')
    for (const unknown of [0, null, undefined, 0.4]) expect(lengthText(unknown)).toBe('')
  })
})

describe('classifyInput', () => {
  it('classifyInput treats a pasted link as a link and never as a query', () => {
    expect(classifyInput('https://x.test/a.mp3')).toEqual({ kind: 'link', url: 'https://x.test/a.mp3' })
    expect(classifyInput('  HTTP://x.test/a b.mp3\n')).toEqual({ kind: 'link', url: 'HTTP://x.test/a b.mp3' })
  })
  it('anything else is words to search for, trimmed', () => {
    expect(classifyInput('  chera rafti ')).toEqual({ kind: 'query', q: 'chera rafti' })
    expect(classifyInput('http and https')).toEqual({ kind: 'query', q: 'http and https' })
    expect(classifyInput('   ')).toEqual({ kind: 'query', q: '' })
  })
})

describe('saving and liking', () => {
  it('saves by id, likes only when asked, and the song is in your library at once', async () => {
    const f = answering(() => json({ track: saved('s1') }))
    expect(await saveCatalog('cat-1')).toMatchObject({ id: 's1', source: 'catalog' })
    expect(f.mock.calls[0][0]).toBe('/music/tracks/catalog')
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ id: 'cat-1' })
    expect(library.tracks.map(t => t.id)).toEqual(['s1'])
    expect(library.usage.tracks).toBe(1)
  })

  it('with a search in the library, the list and the count are read again: only the server knows if the song is new or matches', async () => {
    vi.resetModules()
    const m = await import('../useMusicLibrary')
    let mine = [track('blue')]
    let count = 9
    const f = vi.fn(async (path: string, _init?: RequestInit) =>
      path === '/music/tracks/catalog' ? json({ track: saved('s1') })
      : path.startsWith('/music/tracks') ? json({ tracks: mine, usage: { tracks: count, bytes: 0 }, caps: null })
      : json({ sources: ['library'], import: [], catalog: 'absent' }))
    globalThis.fetch = f as unknown as typeof fetch
    const reads = () => f.mock.calls.map(c => c[0]).filter(p => p.startsWith('/music/tracks?'))
    await m.loadLibrary('blue')

    // Yours already, and not a match: nothing to add and nothing to count.
    await m.saveCatalog('cat-1')
    await vi.waitFor(() => expect(m.library.loading).toBe(false))
    expect(m.library.tracks.map(t => t.id)).toEqual(['blue'])
    expect(m.library.usage.tracks).toBe(9)
    expect(reads()).toEqual(['/music/tracks?q=blue', '/music/tracks?q=blue'])

    // New, and a match.
    mine = [saved('s1'), track('blue')]
    count = 10
    await m.saveCatalog('cat-1')
    await vi.waitFor(() => expect(m.library.tracks.map(t => t.id)).toEqual(['s1', 'blue']))
    expect(m.library.usage.tracks).toBe(10)

    // Listed already: its card is all that changes.
    await m.saveCatalog('cat-1')
    expect(reads()).toHaveLength(3)
  })

  it('a second tap on the heart keeps one song, with the heart on it', async () => {
    library.tracks = [saved('s1'), track('t2')]
    library.usage = { tracks: 2, bytes: 1000 }
    const f = answering(() => json({ track: saved('s1', { likedAt: '2026-12-21T10:00:00.000Z' }) }))
    await saveCatalog('cat-1', true)
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ id: 'cat-1', like: true })
    expect(library.tracks.map(t => t.id)).toEqual(['s1', 't2'])
    expect(library.usage.tracks).toBe(2)
    expect(likedTracks.value.map(t => t.id)).toEqual(['s1'])
  })

  it('a heart shows everywhere the song does, and comes off again', async () => {
    library.tracks = [track('t1'), track('t2')]
    library.open = { id: 'p1', name: 'Mix', description: '', trackIds: ['t1', 't1'], count: 2, updatedAt: '', tracks: [track('t1'), track('t1')] }
    const f = answering(() => json({ track: track('t1', { likedAt: '2026-12-21T10:00:00.000Z' }) }))
    expect((await likeTrack('t1', true)).likedAt).toBe('2026-12-21T10:00:00.000Z')
    expect(f.mock.calls[0]).toMatchObject(['/music/tracks/t1', { method: 'PATCH', body: '{"liked":true}' }])
    expect(likedTracks.value.map(t => t.id)).toEqual(['t1'])
    expect(library.open?.tracks?.every(t => t.likedAt)).toBe(true)

    const off = answering(() => json({ track: track('t1') }))
    await likeTrack('t1', false)
    expect(off.mock.calls[0][1]?.body).toBe('{"liked":false}')
    expect(likedTracks.value).toEqual([])
  })

  it('likedTracks has the last one you liked first', () => {
    library.tracks = [
      track('a', { likedAt: '2026-12-01T00:00:00.000Z' }), track('b'), track('c', { likedAt: '2026-12-20T00:00:00.000Z' }),
    ]
    expect(likedTracks.value.map(t => t.id)).toEqual(['c', 'a'])
    // The library keeps its own order.
    expect(library.tracks.map(t => t.id)).toEqual(['a', 'b', 'c'])
  })

  it('a refusal reaches the caller in the server’s words, and changes nothing', async () => {
    answering(() => json({ message: "That song isn't available." }, 404))
    await expect(saveCatalog('cat-9')).rejects.toMatchObject({ status: 404, message: "That song isn't available." })
    expect(library.tracks).toEqual([])
  })

  it('an answer that comes after signing out is not the next person’s', async () => {
    answering(() => { user.value = { id: 'u2', username: 'u2' } as PublicUser; return json({ track: saved('s1') }) })
    await saveCatalog('cat-1')
    expect(library.tracks).toEqual([])
  })
})

// ── modules that keep state of their own, fresh for each test ───────────────

class FakeAudio {
  static made: FakeAudio[] = []
  /** Songs it cannot decode: it says so before play() is turned down. */
  static broken = false
  src = ''
  currentTime = 0
  duration = NaN
  volume = 1
  preload = ''
  paused = true
  /** Every address it was told to play, in order. */
  played: string[] = []
  private on = new Map<string, (() => void)[]>()
  constructor() { FakeAudio.made.push(this) }
  addEventListener(name: string, fn: () => void): void { this.on.set(name, [...(this.on.get(name) ?? []), fn]) }
  fire(name: string): void { for (const fn of this.on.get(name) ?? []) fn() }
  async play(): Promise<void> {
    if (FakeAudio.broken) { this.fire('error'); throw new DOMException('no', 'NotSupportedError') }
    this.paused = false; this.played.push(this.src); this.fire('play'); this.fire('playing')
  }
  pause(): void { if (!this.paused) { this.paused = true; this.fire('pause') } }
  removeAttribute(name: string): void { if (name === 'src') this.src = '' }
  load(): void {}
}

/** A server that answers when the test says so. */
interface Asked { url: string; aborted: boolean; answer: (r: Response) => void; fail: (e: Error) => void }
const holding = (): Asked[] => {
  const asked: Asked[] = []
  globalThis.fetch = ((url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
    const a: Asked = { url, aborted: false, answer: resolve, fail: reject }
    init?.signal?.addEventListener('abort', () => { a.aborted = true; reject(new DOMException('Aborted', 'AbortError')) })
    asked.push(a)
  })) as unknown as typeof fetch
  return asked
}
const audio = () => new Response(new Blob(['la'], { type: 'audio/webm' }), { status: 200 })
/** Begun, then dropped: what a stream the server cuts looks like from here. */
const brokenOff = () => new Response(new ReadableStream({
  start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.error(new TypeError('terminated')) },
}), { status: 200 })
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)) }

const freshPlayer = async () => {
  vi.resetModules()
  FakeAudio.made = []
  FakeAudio.broken = false
  vi.stubGlobal('Audio', FakeAudio)
  const p = await import('../useMusicPlayer')
  const { toasts } = await import('../useToasts')
  const { musicWorld } = await import('../musicCommandWorld')
  const { runMusicCommand } = await import('../musicCommands')
  const { useAuth: freshAuth } = await import('../useAuth')
  /** A command as the chat box runs it, on a server with music. */
  const say = (cmd: string, arg = '') => runMusicCommand(cmd, arg, { ...musicWorld(), available: true })
  return { ...p, toasts, musicWorld, say, user: freshAuth().user, el: () => FakeAudio.made[0] }
}
const LIBRARY = { key: 'library', label: 'All tracks' }

describe('one download at a time in the personal player', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('a queue edit fetches nothing while the current song is downloading, and the next one once it is in', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
    await settle()
    expect(asked.map(a => a.url)).toEqual(['/music/tracks/a/audio'])

    p.playNext(saved('c'))
    p.addToQueue(saved('d'))
    p.toggleShuffle()
    await settle()
    // A second stream would end the first: the server allows a member one.
    expect(asked.map(a => a.url)).toEqual(['/music/tracks/a/audio'])
    expect(asked[0].aborted).toBe(false)

    asked[0].answer(audio())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    // The queue as it is now, not as it was when the song was asked for.
    expect(asked[1].url).toBe('/music/tracks/c/audio')
    expect(p.player.paused).toBe(false)
  })

  it('a queue edit still fetches at once when the current song is in', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.player.loadingId).toBeNull())
    p.playNext(saved('c'))
    expect(asked.at(-1)?.url).toBe('/music/tracks/c/audio')
  })

  it('a song you choose while the next one is being fetched has the stream to itself', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b'), saved('c')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    void p.jumpTo({ kind: 'context', orderIndex: 2 })
    await settle()
    expect(asked.map(a => [a.url, a.aborted])).toEqual([
      ['/music/tracks/a/audio', false], ['/music/tracks/b/audio', true], ['/music/tracks/c/audio', false],
    ])
  })

  it('the next song, reached before its early download is done, keeps that download', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    void p.next()
    await settle()
    expect(asked).toHaveLength(2)
    expect(asked[1].aborted).toBe(false)
    asked[1].answer(audio())
    await vi.waitFor(() => expect(p.el().played).toHaveLength(2))
  })
})

const taken = () => new Response('Another song was started.', { status: 409 })
const texts = (p: { toasts: { value: { text: string }[] } }) => p.toasts.value.map(t => t.text)

describe('a private music db song taken over by another of your devices', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('a queue edit on the stopped player asks for nothing: it would take the song from the other device', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
    await settle()
    asked[0].answer(taken())
    await vi.waitFor(() => expect(p.player.error).toBe('Playing somewhere else now.'))
    p.playNext(saved('c'))
    p.addToQueue(saved('d'))
    p.toggleShuffle()
    p.cycleRepeat()
    await settle()
    expect(asked).toHaveLength(1)
  })

  for (const [name, first, url] of [
    ['a saved song', saved('a'), '/music/tracks/a/audio'],
    ['an unsaved hit', hitToLibTrack(hit()), '/music/catalog/cat-1/audio'],
  ] as const) {
    it(`${name} answered 409 stops the player and skips nothing`, async () => {
      const asked = holding()
      const p = await freshPlayer()
      void p.playFrom([first, saved('b')], 0, LIBRARY)
      await settle()
      expect(asked.map(a => a.url)).toEqual([url])
      asked[0].answer(taken())
      await vi.waitFor(() => expect(p.player.error).toBe('Playing somewhere else now.'))
      await settle()
      expect(texts(p)).toEqual(['Playing somewhere else now.'])
      expect(asked).toHaveLength(1)
      expect(p.player.current?.id).toBe(first.id)
      expect(p.player.paused).toBe(true)
      expect(p.player.loadingId).toBeNull()
    })
  }

  it('one that breaks off after it began stops too, with the usual words', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a', { title: 'Chera Rafti' }), saved('b')], 0, LIBRARY)
    await settle()
    asked[0].answer(brokenOff())
    await vi.waitFor(() => expect(p.player.error).toBe('“Chera Rafti” could not be played.'))
    await settle()
    expect(texts(p)).toEqual(['“Chera Rafti” could not be played.'])
    expect(asked).toHaveLength(1)
    expect(p.player.current?.id).toBe('a')
  })

  it('play again asks for the same song again, not for the one before it', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    const first = p.el().src
    void p.next()
    asked[1].answer(taken())
    await vi.waitFor(() => expect(p.player.error).toBe('Playing somewhere else now.'))
    // The song before is unloaded, or play would carry on with it under b's name.
    expect(p.el().src).toBe('')

    void p.toggle()
    await settle()
    expect(asked.map(a => a.url).slice(2)).toEqual(['/music/tracks/b/audio'])
    asked[2].answer(audio())
    await vi.waitFor(() => expect(p.el().played).toHaveLength(2))
    expect(p.el().played[1]).not.toBe(first)
    expect(p.player.error).toBe('')
  })

  it('an early download that is taken over says nothing: nobody is waiting for it yet', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    asked[1].answer(taken())
    await settle()
    expect(p.player.error).toBe('')
    expect(p.player.paused).toBe(false)
    expect(texts(p)).toEqual([])
    // Asked for again when it is reached.
    void p.next()
    await settle()
    expect(asked.map(a => a.url)).toEqual(['/music/tracks/a/audio', '/music/tracks/b/audio', '/music/tracks/b/audio'])
  })

  it('every other failure still skips to the next song', async () => {
    for (const fail of [
      (a: Asked) => a.answer(json({ message: "That song isn't available." }, 404)),
      (a: Asked) => a.answer(json({ message: 'Too many people' }, 503)),
      (a: Asked) => a.fail(new TypeError('Failed to fetch')),
    ]) {
      const asked = holding()
      const p = await freshPlayer()
      void p.playFrom([saved('a'), saved('b')], 0, LIBRARY)
      await settle()
      fail(asked[0])
      await vi.waitFor(() => expect(asked).toHaveLength(2))
      expect(asked[1].url).toBe('/music/tracks/b/audio')
      expect(texts(p)).toEqual([])
    }
  })

  it('a stored song keeps today’s behaviour for both', async () => {
    for (const bad of [taken, brokenOff]) {
      const asked = holding()
      const p = await freshPlayer()
      void p.playFrom([track('a'), track('b')], 0, LIBRARY)
      await settle()
      asked[0].answer(bad())
      await vi.waitFor(() => expect(asked).toHaveLength(2))
      expect(p.player.current?.id).toBe('b')
    }
  })

  it('closing the player lets go of a song still on its way: it neither starts nor complains', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a')], 0, LIBRARY)
    await settle()
    p.stop()
    expect(asked[0].aborted).toBe(true)
    expect(p.player.loadingId).toBeNull()
    await settle()
    expect(p.el().played).toEqual([])
    expect(p.player.error).toBe('')
    expect(texts(p)).toEqual([])
  })
})

describe('a hit played on your own, from a command', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('is not taken for the first song of your library', async () => {
    const asked = holding()
    const p = await freshPlayer()
    const w = p.musicWorld()
    void w.act.playSolo([track('t1'), track('t2')], 0)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.player.paused).toBe(false))
    void w.act.playSolo([hitToLibTrack(hit())], 0)
    await settle()
    // Same place in "the library" would read as the pause button for what is on.
    expect(p.player.current?.id).toBe('cat-1')
    expect(asked.at(-1)?.url).toBe('/music/catalog/cat-1/audio')
    expect(p.queue.context).toEqual({ key: 'catalog:cat-1', label: 'Private music db' })
  })

  it('answers with what became of the song', async () => {
    const asked = holding()
    const p = await freshPlayer()
    const w = p.musicWorld()
    const refused = w.act.playSolo([hitToLibTrack(hit())], 0)
    await settle()
    asked[0].answer(taken())
    expect(await refused).toEqual({ how: 'taken', why: 'Playing somewhere else now.' })
    const broke = w.act.playSolo([hitToLibTrack(hit())], 0)
    await settle()
    asked[1].answer(brokenOff())
    expect(await broke).toEqual({ how: 'cut', why: '“Chera Rafti” could not be played.' })
    const started = w.act.playSolo([hitToLibTrack(hit())], 0)
    await settle()
    asked[2].answer(audio())
    expect(await started).toEqual({ how: 'playing' })
  })

  it('reads the library once a command, however often it is asked for', async () => {
    const f = answering(() => json({ tracks: [track('t1')], usage: {}, caps: {} }))
    const p = await freshPlayer()
    const w = p.musicWorld()
    await w.library()
    expect((await w.library()).map(t => t.id)).toEqual(['t1'])
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('/play just for you says what really happened', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const PLAYING = 'Playing “Chera Rafti” just for you.'
  const NOT_PLAYED = '“Chera Rafti” could not be played.'
  const FULL = 'Too many people are playing private music db songs on their own right now. Try again soon.'
  const isAudio = (url: string) => url.endsWith('/audio')
  /** A server with this library and one private music db song. Audio is answered by hand. */
  const serving = (mine: LibTrack[] = [], catalog: Hit[] = [hit()]) => {
    const asked = holding()
    const byHand = globalThis.fetch
    globalThis.fetch = (async (url: string, init?: RequestInit) =>
      isAudio(url) ? byHand(url, init)
      : url.startsWith('/music/search') ? json({ library: [], catalog, catalogStatus: 'ready' })
      : json({ tracks: mine, usage: { tracks: mine.length, bytes: 0 }, caps: null })) as unknown as typeof fetch
    return asked
  }
  /** Types /play, and answers the one request for audio it makes. */
  const playing = async (p: Awaited<ReturnType<typeof freshPlayer>>, asked: Asked[], answer: (a: Asked) => void, words = 'chera') => {
    const before = asked.length
    const note = p.say('play', words)
    await vi.waitFor(() => expect(asked).toHaveLength(before + 1))
    answer(asked[before])
    return note
  }

  it('a song that starts is playing', async () => {
    const asked = serving()
    const p = await freshPlayer()
    expect(await playing(p, asked, a => a.answer(audio()))).toBe(PLAYING)
    expect(p.player.paused).toBe(false)
    expect(p.el().played).toHaveLength(1)
  })

  for (const [name, answer, said] of [
    ['a song that is gone', (a: Asked) => a.answer(json({ message: "That song isn't available." }, 404)), "That song isn't available."],
    ['a full server', (a: Asked) => a.answer(json({ message: FULL }, 503)), FULL],
    ['a refusal without a reason', (a: Asked) => a.answer(new Response('<html>Bad gateway</html>', { status: 503 })), NOT_PLAYED],
    // Written for the app, not for the person: they are signed in as far as they can see.
    ['a sign-in that ran out', (a: Asked) => a.answer(json({ message: 'Invalid or expired token' }, 401)), NOT_PLAYED],
    ['a dead connection', (a: Asked) => a.fail(new TypeError('Failed to fetch')), NOT_PLAYED],
  ] as const) {
    it(`${name}: says so, plays nothing, and does not ask again by itself`, async () => {
      const asked = serving()
      const p = await freshPlayer()
      expect(await playing(p, asked, answer)).toBe(said)
      await settle()
      expect(asked).toHaveLength(1)
      expect(p.el().played).toEqual([])
      expect(p.player).toMatchObject({ paused: true, loadingId: null, error: said, current: { id: 'cat-1' } })
      // Nothing on screen shows player.error: a click in a list has only this.
      expect(texts(p)).toEqual([said])

      // Still in the player, so play asks for it again.
      void p.toggle()
      await vi.waitFor(() => expect(asked).toHaveLength(2))
      asked[1].answer(audio())
      await vi.waitFor(() => expect(p.player.paused).toBe(false))
      expect(p.player.error).toBe('')
    })
  }

  it('a song that fails leaves nothing of the one before it for play to carry on with', async () => {
    const asked = serving()
    const p = await freshPlayer()
    void p.playFrom([track('a')], 0, LIBRARY)
    await settle()
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.player.paused).toBe(false))
    expect(await playing(p, asked, a => a.answer(json({ message: FULL }, 503)))).toBe(FULL)
    expect(p.el().src).toBe('')
  })

  it('a song the browser cannot play says so, whichever way it hears of it first', async () => {
    const asked = serving()
    const p = await freshPlayer()
    FakeAudio.broken = true
    expect(await playing(p, asked, a => a.answer(audio()))).toBe(NOT_PLAYED)
    await settle()
    expect(asked).toHaveLength(1)
    expect(p.player.paused).toBe(true)
  })

  it('the player closed while it downloads: it did not start', async () => {
    const asked = serving()
    const p = await freshPlayer()
    expect(await playing(p, asked, () => p.stop())).toBe('“Chera Rafti” did not start.')
    expect(p.player.current).toBeNull()
    expect(p.el().played).toEqual([])
    expect(texts(p)).toEqual([])
  })

  it('another song chosen while it downloads: it did not start', async () => {
    const asked = serving()
    const p = await freshPlayer()
    expect(await playing(p, asked, () => { void p.playFrom([track('a')], 0, LIBRARY) })).toBe('“Chera Rafti” did not start.')
    expect(p.player.current?.id).toBe('a')
  })

  it('the same song asked for twice while it downloads: both are told how it went', async () => {
    for (const [answer, said] of [[audio, PLAYING], [() => json({ message: FULL }, 503), FULL]] as const) {
      const asked = serving()
      const p = await freshPlayer()
      const first = p.say('play', 'chera')
      await vi.waitFor(() => expect(asked).toHaveLength(1))
      const second = p.say('play', 'chera')
      await settle()
      expect(asked).toHaveLength(1)
      asked[0].answer(answer())
      expect([await first, await second]).toEqual([said, said])
    }
  })

  it('a song of yours that fails is what the note is about, though the next one goes on', async () => {
    const asked = serving([saved('a', { title: 'Khaar' }), saved('b')])
    const p = await freshPlayer()
    expect(await playing(p, asked, a => a.answer(json({ message: "That song isn't available." }, 404)), 'khaar'))
      .toBe("That song isn't available.")
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    expect(asked[1].url).toBe('/music/tracks/b/audio')
  })

  it('never pauses: the song already playing plays on, and it says so', async () => {
    const asked = serving()
    const p = await freshPlayer()
    await playing(p, asked, a => a.answer(audio()))
    for (const [cmd, arg] of [['play', 'chera'], ['play', 'Chera Rafti'], ['p', 'chera']]) {
      expect(await p.say(cmd, arg), `${cmd} ${arg}`).toBe('“Chera Rafti” is already playing.')
      expect(p.player.paused).toBe(false)
    }
    await p.say('search', 'chera')
    expect(await p.say('pick', '1')).toBe('“Chera Rafti” is already playing.')
    expect(p.player.paused).toBe(false)
    expect(asked).toHaveLength(1)
    expect(p.el().played).toHaveLength(1)
  })

  it('the song loaded and paused resumes, where it was, with the usual note', async () => {
    const asked = serving()
    const p = await freshPlayer()
    await playing(p, asked, a => a.answer(audio()))
    p.el().currentTime = 61
    for (const cmd of ['play', 'pick']) {
      p.pause()
      if (cmd === 'pick') await p.say('search', 'chera')
      expect(await p.say(cmd, cmd === 'pick' ? '1' : 'chera'), cmd).toBe('Playing “Chera Rafti” just for you.')
      expect(p.player.paused).toBe(false)
      expect(p.el().currentTime).toBe(61)
    }
    expect(asked).toHaveLength(1)
  })

  it('a song of yours playing from another list plays on in that list', async () => {
    const khaar = track('t3', { title: 'Khaar' })
    const asked = serving([track('t1'), khaar])
    const p = await freshPlayer()
    void p.playFrom([khaar, track('t9')], 0, { key: 'liked', label: 'Liked songs' })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.player.paused).toBe(false))
    expect(await p.say('play', 'khaar')).toBe('“Khaar” is already playing.')
    expect(p.queue.context?.key).toBe('liked')
    p.pause()
    expect(await p.say('play', 'khaar')).toBe('Playing “Khaar” just for you.')
    expect(p.queue.context?.key).toBe('liked')
    expect(p.queue.tracks.map(t => t.id)).toEqual(['t3', 't9'])
  })

  it('the song stopped by a refusal is asked for again', async () => {
    const asked = serving()
    const p = await freshPlayer()
    expect(await playing(p, asked, a => a.answer(taken()))).toBe('Playing somewhere else now.')
    expect(await playing(p, asked, a => a.answer(audio()))).toBe('Playing “Chera Rafti” just for you.')
    expect(p.player.paused).toBe(false)
  })

  it('a click on its row still pauses it', async () => {
    const asked = serving()
    const p = await freshPlayer()
    await playing(p, asked, a => a.answer(audio()))
    await p.playFrom([hitToLibTrack(hit())], 0, { key: 'catalog:cat-1', label: 'Private music db' })
    expect(p.player.paused).toBe(true)
  })

  it('a list that is all broken stops after three, never on the same song twice in a row', async () => {
    const asked = serving()
    const p = await freshPlayer()
    void p.playFrom(['a', 'b', 'c', 'd'].map(id => track(id)), 0, LIBRARY)
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(asked).toHaveLength(i + 1))
      asked[i].fail(new TypeError('Failed to fetch'))
    }
    await settle()
    expect(asked.map(a => a.url)).toEqual(['/music/tracks/a/audio', '/music/tracks/b/audio', '/music/tracks/c/audio'])
    expect(p.player).toMatchObject({ paused: true, loadingId: null, error: '“c” could not be played.' })
  })
})

describe('a click on a row', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const LIKED = { key: 'liked', label: 'Liked songs' }
  /** A list of stored songs with one of them playing. Every song answers at once. */
  const listening = async (ids: string[], at: number, context = LIKED) => {
    answering(() => audio())
    const p = await freshPlayer()
    const list = ids.map(id => track(id))
    await p.playFrom(list, at, context)
    expect(p.player).toMatchObject({ paused: false, current: { id: ids[at] } })
    return p
  }
  const on = (p: Awaited<ReturnType<typeof freshPlayer>>) => [p.player.current?.id, p.player.paused, p.queue.order[p.queue.pos]]

  it('plays the song in it, when the list has moved up since', async () => {
    const p = await listening(['b', 'd', 'a'], 1)
    // b loses its heart: a is now where d was.
    await p.playFrom([track('d'), track('a')], 1, LIKED)
    expect(on(p)).toEqual(['a', false, 1])
  })

  it('plays the song in it, when the list has moved down since', async () => {
    const p = await listening(['b', 'd', 'a'], 1)
    await p.playFrom(['e', 'b', 'd', 'a'].map(id => track(id)), 1, LIKED)
    expect(on(p)).toEqual(['b', false, 1])
  })

  it('on the playing song itself, moved, keeps it playing in the list as it is now', async () => {
    const p = await listening(['b', 'd', 'a'], 1)
    const now = [track('d'), track('a')]
    await p.playFrom(now, 0, LIKED)
    expect(on(p)).toEqual(['d', false, 0])
    expect(p.queue.tracks.map(t => t.id)).toEqual(['d', 'a'])
    // Its row is the pause button again.
    await p.playFrom(now, 0, LIKED)
    expect(on(p)).toEqual(['d', true, 0])
  })

  it('is the pause button of the song it plays, and of that copy only', async () => {
    const p = await listening(['x', 'y', 'x'], 2, { key: 'playlist:p1', label: 'Mix' })
    const list = ['x', 'y', 'x'].map(id => track(id))
    const MIX = { key: 'playlist:p1', label: 'Mix' }
    await p.playFrom(list, 2, MIX)
    expect(on(p)).toEqual(['x', true, 2])
    await p.playFrom(list, 2, MIX)
    expect(on(p)).toEqual(['x', false, 2])
    await p.playFrom(list, 0, MIX)
    expect(on(p)).toEqual(['x', false, 0])
  })

  it('/play goes by the song too: a new upload on top of the library is not the one that was there', async () => {
    let mine = [track('t1', { title: 'Khaar' })]
    globalThis.fetch = (async (url: string) =>
      url.endsWith('/audio') ? audio() : json({ tracks: mine, usage: {}, caps: null })) as unknown as typeof fetch
    const p = await freshPlayer()
    expect(await p.say('play', 'khaar')).toBe('Playing “Khaar” just for you.')
    mine = [track('t2', { title: 'Bluebird' }), ...mine]
    expect(await p.say('play', 'bluebird')).toBe('Playing “Bluebird” just for you.')
    expect(on(p)).toEqual(['t2', false, 0])
  })
})

describe('where a song is', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const KEY = 'sykord_music_player:u7'
  /** Signed in again with a song left at 2:30, not loaded yet. */
  const leftAt = async (tracks: LibTrack[]) => {
    const store: Record<string, string> = {
      [KEY]: JSON.stringify({
        v: 1, volume: 0.8, muted: false, shuffle: false, repeat: 'off',
        resume: { context: LIBRARY, tracks, order: tracks.map((_, i) => i), pos: 0, manual: [], current: tracks[0], fromManual: false, at: 150 },
      }),
    }
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v }, removeItem: (k: string) => { delete store[k] },
    })
    const p = await freshPlayer()
    p.user.value = { id: 'u7', username: 'u7' } as PublicUser
    await settle()
    expect(p.player).toMatchObject({ at: 150, paused: true, current: { id: tracks[0].id } })
    return { p, store }
  }
  const loaded = (p: Awaited<ReturnType<typeof freshPlayer>>, sec: number) => { p.el().duration = sec; p.el().fire('loadedmetadata') }

  it('a queue edit before a restored song is played downloads nothing', async () => {
    const asked = holding()
    const { p } = await leftAt([saved('a'), saved('b')])
    p.playNext(saved('c'))
    p.toggleShuffle()
    await settle()
    expect(asked).toEqual([])
  })

  for (const [name, refuse] of [
    ['a takeover', taken],
    ['a full server', () => json({ message: 'Too many people' }, 503)],
  ] as const) {
    it(`${name} before the song ever loaded keeps the place you left it at, also after a reload`, async () => {
      const asked = holding()
      const { p, store } = await leftAt([saved('a')])
      void p.toggle()
      await vi.waitFor(() => expect(asked).toHaveLength(1))
      delete store[KEY]
      asked[0].answer(refuse())
      await vi.waitFor(() => expect(p.player.error).not.toBe(''))
      expect(p.player.at).toBe(150)
      await vi.waitFor(() => expect(JSON.parse(store[KEY] ?? '{}').resume?.at).toBe(150))

      void p.toggle()
      await vi.waitFor(() => expect(asked).toHaveLength(2))
      asked[1].answer(audio())
      await vi.waitFor(() => expect(p.el().played).toHaveLength(1))
      expect(p.player.at).toBe(150)
      loaded(p, 200)
      expect(p.el().currentTime).toBe(150)
    })
  }

  it('the place belongs to that song: another one starts at the beginning', async () => {
    const asked = holding()
    const { p } = await leftAt([saved('a'), saved('b')])
    void p.next()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.el().played).toHaveLength(1))
    loaded(p, 200)
    expect(p.el().currentTime).toBe(0)
  })

  it('nor does it wait for another one that is refused first', async () => {
    const asked = holding()
    const { p } = await leftAt([saved('a'), saved('b')])
    void p.next()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    asked[0].answer(taken())
    await vi.waitFor(() => expect(p.player.error).not.toBe(''))
    expect(p.player).toMatchObject({ at: 0, current: { id: 'b' } })
    void p.toggle()
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    asked[1].answer(audio())
    await vi.waitFor(() => expect(p.el().played).toHaveLength(1))
    loaded(p, 200)
    expect(p.el().currentTime).toBe(0)
  })

  it('closing the player still forgets the place', async () => {
    holding()
    const { p } = await leftAt([saved('a')])
    p.stop()
    expect(p.player.at).toBe(0)
  })

  it('a length the browser found out is kept when the song plays again, and is not lent to the next one', async () => {
    const asked = holding()
    const p = await freshPlayer()
    void p.playFrom([saved('a', { durationSec: 0 }), saved('b', { durationSec: 0 })], 0, LIBRARY)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    asked[0].answer(audio())
    await vi.waitFor(() => expect(p.el().played).toHaveLength(1))
    loaded(p, 252)
    expect(p.player.duration).toBe(252)
    await p.jumpTo({ kind: 'context', orderIndex: 0 })
    expect(p.el().played).toHaveLength(2)
    expect(p.player.duration).toBe(252)

    await vi.waitFor(() => expect(asked).toHaveLength(2))
    asked[1].answer(audio())
    await settle()
    await p.next()
    expect(p.player.current?.id).toBe('b')
    expect(p.player.duration).toBe(0)
  })
})

const freshLibrary = async () => { vi.resetModules(); return import('../useMusicLibrary') }

describe('reading the library', () => {
  const list = (...ids: string[]) => json({ tracks: ids.map(id => track(id)), usage: { tracks: ids.length, bytes: 0 }, caps: null })
  /** The requests for the list, answered by hand; what else the room asks is answered at once. */
  const byHand = async () => {
    const asked = holding()
    const hold = globalThis.fetch
    globalThis.fetch = (async (url: string, init?: RequestInit) => url.startsWith('/music/tracks')
      ? hold(url, init)
      : json({ sources: ['library'], import: [], catalog: 'absent' })) as unknown as typeof fetch
    return { asked, m: await freshLibrary() }
  }
  const ids = (m: Awaited<ReturnType<typeof freshLibrary>>) => m.library.tracks.map(t => t.id)

  it('the newest request wins, and each is told whether its answer is the one shown', async () => {
    const { asked, m } = await byHand()
    const search = m.loadLibrary('blue')
    const all = m.loadLibrary('')
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    asked[1].answer(list('a', 'b', 'c'))
    expect(await all).toBe(true)
    asked[0].answer(list('b'))
    expect(await search).toBe(false)
    expect(ids(m)).toEqual(['a', 'b', 'c'])
    expect(m.library.usage.tracks).toBe(3)
  })

  it('an old answer that comes first is not shown either, and the list is still loading', async () => {
    const { asked, m } = await byHand()
    const search = m.loadLibrary('blue')
    const all = m.loadLibrary('')
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    asked[0].answer(list('b'))
    expect(await search).toBe(false)
    expect(ids(m)).toEqual([])
    expect(m.library.loading).toBe(true)
    asked[1].answer(list('a', 'b'))
    expect(await all).toBe(true)
    expect(ids(m)).toEqual(['a', 'b'])
    expect(m.library.loading).toBe(false)
  })

  it('a request that fails says so, unless a newer one has taken over', async () => {
    const { asked, m } = await byHand()
    const alone = m.loadLibrary('')
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    asked[0].answer(json({ message: 'Try later.' }, 500))
    expect(await alone).toBe(false)
    expect(m.library).toMatchObject({ error: 'Try later.', loading: false })

    const old = m.loadLibrary('blue')
    const now = m.loadLibrary('')
    await vi.waitFor(() => expect(asked).toHaveLength(3))
    asked[2].answer(list('a'))
    expect(await now).toBe(true)
    asked[1].fail(new TypeError('Failed to fetch'))
    expect(await old).toBe(false)
    expect(m.library).toMatchObject({ error: '', loading: false })
    expect(ids(m)).toEqual(['a'])
  })
})

describe('musicSources', () => {
  const tracks = { tracks: [], usage: { tracks: 0, bytes: 0 }, caps: null }
  const sources = { sources: ['library', 'catalog'], import: [], catalog: 'ready' }
  const asksForSources = (f: ReturnType<typeof answering>) => f.mock.calls.filter(c => c[0] === '/music/sources').length
  const server = (ok: () => boolean) => {
    const f = vi.fn(async (path: string, _init?: RequestInit) =>
      path !== '/music/sources' ? json(tracks) : ok() ? json(sources) : json({ message: 'no' }, 502))
    globalThis.fetch = f as unknown as typeof fetch
    return f
  }

  it('is null until music opens, then asked for once', async () => {
    const f = server(() => true)
    const m = await freshLibrary()
    expect(m.musicSources.value).toBeNull()
    await m.loadLibrary()
    await vi.waitFor(() => expect(m.musicSources.value).toEqual(sources))
    await m.loadLibrary('blue')
    await Promise.all([m.loadMusicSources(), m.loadMusicSources()])
    expect(asksForSources(f)).toBe(1)
  })

  it('a failure leaves it null, breaks nothing, and is asked again the next time', async () => {
    let up = false
    const f = server(() => up)
    const m = await freshLibrary()
    await m.loadLibrary()
    await m.loadMusicSources()
    expect(m.musicSources.value).toBeNull()
    expect(m.library.error).toBe('')
    up = true
    await m.loadMusicSources()
    expect(m.musicSources.value).toEqual(sources)
    expect(asksForSources(f)).toBeGreaterThan(1)
  })
})
