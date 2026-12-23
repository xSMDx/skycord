import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  runMusicCommand, resolveCommand, parseTime, findTrack, suggestTracks, MUSIC_COMMANDS,
  type CommandWorld,
} from '../musicCommands'
import type { MusicChannelView } from '../useMusic'
import type { Played } from '../useMusicPlayer'
import { trackAudioUrl, type LibTrack } from '../useMusicLibrary'
import type { Hit } from '../useApi'
import { refusals } from '@/components/music/musicSearchLogic'

const track = (id: string, title: string, artist = 'Band', durationSec = 200) =>
  ({ id, title, artist, album: '', durationSec, bytes: 1, cover: null, source: 'upload', scan: 'clean', createdAt: '' }) as LibTrack

const LIB = [
  track('t1', 'Blue Monday', 'New Order'),
  track('t2', 'Bluebird', 'Wings'),
  track('t3', 'Khaar', 'Kourosh Yaghmaei', 409),
  track('t4', 'True Blue', 'Madonna'),
]

const hit = (over: Partial<Hit> = {}): Hit => ({
  source: 'catalog', id: 'cat-1', title: 'Chera Rafti', artist: 'Homayoun Shajarian', durationSec: 252,
  cover: null, coverPath: '/music/cover/catalog/cat-1', ...over,
})
/** What a search answers: nothing at all, unless the test says otherwise. */
const found = (over: { library?: Hit[]; catalog?: Hit[]; catalogStatus?: string } = {}) =>
  vi.fn(async (_q: string) => ({ library: [], catalog: [], catalogStatus: 'ready', ...over }))

const channel = (over: Partial<MusicChannelView> = {}): MusicChannelView => ({
  id: 'c1', name: 'Chill', queue: [], queued: 0, listeners: ['u1'], previous: false, createdBy: 'u1', shuffle: false, loop: 'off' as const, fairOrder: true, control: 'listeners' as const, vote: null, lastChange: null,
  now: {
    id: 'e0', kind: 'library', title: 'Khaar', artist: 'Kourosh', durationSec: 409,
    addedBy: 'u2', pinned: false, url: null, cover: null, elapsedMs: 0,
  },
  ...over,
})

/** A world where every effect is a spy and nothing is playing anywhere. */
const world = (over: Partial<Omit<CommandWorld, 'act' | 'solo'>> & {
  solo?: Partial<CommandWorld['solo']>
  elapsedSec?: number
} = {}): CommandWorld & { act: Record<keyof CommandWorld['act'], ReturnType<typeof vi.fn>> } => {
  const act = {
    queue: vi.fn(), queueAt: vi.fn(), create: vi.fn(), listen: vi.fn(), skip: vi.fn(), previous: vi.fn(),
    close: vi.fn(), seek: vi.fn(), pause: vi.fn(), resume: vi.fn(), setChannelVolume: vi.fn(),
    playSolo: vi.fn(async (): Promise<Played> => ({ how: 'playing' })), soloPlayNext: vi.fn(), soloNext: vi.fn(async () => {}), soloPrevious: vi.fn(async () => {}),
    soloToggle: vi.fn(async (): Promise<Played> => ({ how: 'playing' })), soloPause: vi.fn(), soloStop: vi.fn(), soloSeek: vi.fn(),
    soloVolume: vi.fn(), soloShuffle: vi.fn(), soloRepeat: vi.fn(),
  }
  const { solo, elapsedSec, ...rest } = over
  return {
    inCall: false, available: true, channels: [], tuned: null,
    elapsed: () => elapsedSec ?? 0,
    nameOf: (id: string) => (id === 'u1' ? 'you' : id === 'u2' ? 'Ana' : 'someone'),
    me: { name: 'SMD' },
    library: async () => LIB,
    search: found(),
    solo: { current: null, paused: true, at: 0, duration: 0, upNext: () => [], shuffle: false, repeat: 'off', ...solo },
    ...rest,
    act,
  } as never
}

const run = (cmd: string, arg: string, w: CommandWorld) => runMusicCommand(cmd, arg, w)

// ── parsing ─────────────────────────────────────────────────────────────────

describe('names', () => {
  it('knows every listed command and its aliases', () => {
    for (const c of MUSIC_COMMANDS) {
      expect(resolveCommand(c.name)).toBe(c.name)
      for (const a of c.aliases) expect(resolveCommand(a)).toBe(c.name)
    }
    expect(resolveCommand('PLAY')).toBe('play')
    expect(resolveCommand('back')).toBe('prev')
    expect(resolveCommand('nope')).toBeNull()
  })
})

describe('parseTime', () => {
  it('reads seconds, m:ss and h:mm:ss', () => {
    expect(parseTime('90')).toBe(90)
    expect(parseTime('1:30')).toBe(90)
    expect(parseTime(' 0:05 ')).toBe(5)
    expect(parseTime('1:02:03')).toBe(3723)
  })
  it('refuses anything else', () => {
    for (const bad of ['', 'soon', '1:3', '1:60', '-5', '1.5', '1:2:3']) expect(parseTime(bad)).toBeNull()
  })
})

describe('findTrack', () => {
  it('prefers an exact title, then a title start, then contains, then artist', () => {
    expect(findTrack('bluebird', LIB)?.id).toBe('t2')
    // Exact beats an earlier title that merely starts the same way.
    expect(findTrack('blue', [...LIB, track('t5', 'Blue', 'Joni')])?.id).toBe('t5')
    expect(findTrack('blue', LIB)?.id).toBe('t1')                // starts-with, first in library order
    expect(findTrack('monday', LIB)?.id).toBe('t1')              // contains
    expect(findTrack('madonna', LIB)?.id).toBe('t4')             // artist
    expect(findTrack('zzz', LIB)).toBeNull()
    expect(findTrack('  ', LIB)).toBeNull()
  })
  it('takes an exact id first — what picking a suggestion sends', () => {
    // Two songs can share a title; a picked suggestion must play the one picked.
    const twins = [track('a1', 'Blue', 'Joni'), track('a2', 'Blue', 'Eiffel 65')]
    expect(findTrack('a2', twins)?.artist).toBe('Eiffel 65')
  })

  it('takes a letter however it is written: accents, and Arabic or Persian yeh and kaf', () => {
    const lib = [track('c1', 'Café'), track('p1', '\u06CC\u06A9\u06CC')]
    expect(findTrack('cafe', lib)?.id).toBe('c1')
    expect(findTrack('\u064A\u0643', lib)?.id).toBe('p1')
    expect(suggestTracks('caf\u00E9', lib).map(t => t.id)).toEqual(['c1'])
  })

  it('suggests in the same order', () => {
    expect(suggestTracks('blue', LIB).map(t => t.id)).toEqual(['t1', 't2', 't4'])
    expect(suggestTracks('', LIB, 2).map(t => t.id)).toEqual(['t1', 't2'])
  })
})

// ── the rules ───────────────────────────────────────────────────────────────

describe('when music is off for the server', () => {
  it('every command says so and does nothing', async () => {
    for (const c of MUSIC_COMMANDS) {
      const w = world({ available: false })
      expect(await run(c.name, 'blue', w)).toMatch(/isn’t switched on/)
      for (const fn of Object.values(w.act)) expect(fn).not.toHaveBeenCalled()
    }
  })
})

describe('/play', () => {
  it('tuned in: adds the song to the channel you hear, and you stay', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('play', 'blue', w)).toBe('Added “Blue Monday” to Chill.')
    expect(w.act.queue).toHaveBeenCalledWith('c1', { trackId: 't1' })
    expect(w.act.listen).not.toHaveBeenCalled()
  })

  it('tuned into a quiet channel: says it is playing, not queued', async () => {
    const c = channel({ now: null })
    expect(await run('play', 'khaar', world({ inCall: true, channels: [c], tuned: c }))).toBe('Playing “Khaar” in Chill.')
  })

  it('a link goes on the channel as a link', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('p', 'https://x.test/a.mp3', w)).toBe('Added that link to Chill.')
    expect(w.act.queue).toHaveBeenCalledWith('c1', { url: 'https://x.test/a.mp3' })
  })

  it('in a call with one channel, not tuned: adds and tunes you in', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c] })
    expect(await run('play', 'blue', w)).toBe('Added “Blue Monday” to Chill — you’re listening.')
    expect(w.act.queue).toHaveBeenCalledWith('c1', { trackId: 't1' })
    expect(w.act.listen).toHaveBeenCalledWith('c1')
  })

  it('in a call with no music: starts a channel named for you', async () => {
    const w = world({ inCall: true })
    expect(await run('play', 'khaar', w)).toBe('Started SMD\'s music with “Khaar” — you’re listening.')
    expect(w.act.create).toHaveBeenCalledWith("SMD's music", { trackId: 't3' })
  })

  it('in a call with several channels: asks which, and does nothing', async () => {
    const w = world({ inCall: true, channels: [channel(), channel({ id: 'c2', name: 'Loud' })] })
    expect(await run('play', 'blue', w)).toMatch(/2 music channels: Chill, Loud\. Pick one with \/join/)
    expect(w.act.queue).not.toHaveBeenCalled()
    expect(w.act.create).not.toHaveBeenCalled()
  })

  it('no call: plays it just for you, from your library', async () => {
    const w = world()
    expect(await run('play', 'true blue', w)).toBe('Playing “True Blue” just for you.')
    expect(w.act.playSolo).toHaveBeenCalledWith(LIB, 3)
  })

  it('no call and a link: explains there is nowhere to play it', async () => {
    const w = world()
    expect(await run('play', 'https://x.test/a.mp3', w)).toMatch(/Links play in a call/)
    expect(w.act.playSolo).not.toHaveBeenCalled()
  })

  it('a song you do not have', async () => {
    const w = world({ inCall: true })
    expect(await run('play', 'zzz', w)).toBe("Nothing found for 'zzz'")
    expect(w.act.create).not.toHaveBeenCalled()
  })

  it('with nothing after it resumes your own paused song', async () => {
    const w = world({ solo: { current: LIB[2], paused: true } })
    expect(await run('play', '', w)).toBe('Playing “Khaar”.')
    expect(w.act.soloToggle).toHaveBeenCalled()
  })

  it('with nothing after it while tuned in, asks what', async () => {
    const c = channel()
    expect(await run('play', '', world({ inCall: true, channels: [c], tuned: c }))).toMatch(/Say what to play.*Chill/)
  })
})

describe('/play, past your library', () => {
  it('/play falls back to the private music db when the library has nothing', async () => {
    const c = channel()
    const search = found({ catalog: [hit(), hit({ id: 'cat-2', title: 'Another' })] })
    const w = world({ inCall: true, channels: [c], tuned: c, search })
    expect(await run('play', 'chera rafti', w)).toBe('Added “Chera Rafti” to Chill.')
    expect(search).toHaveBeenCalledWith('chera rafti')
    // The id and nothing else: the server fills in what the song is.
    expect(w.act.queue).toHaveBeenCalledWith('c1', { source: { kind: 'catalog', id: 'cat-1' } })
  })

  describe('with songs of yours and songs of the private music db', () => {
    const asHit = (t: LibTrack): Hit => hit({ source: 'library', id: t.id, title: t.title, artist: t.artist, coverPath: null })
    /** What /play queues for these words, with these songs of yours, and what it searched for. */
    const played = async (words: string, mine: LibTrack[], catalog: Hit[] = [hit()], more: Partial<CommandWorld> = {}) => {
      const c = channel()
      const search = found({ library: mine.map(asHit), catalog })
      const w = world({ inCall: true, channels: [c], tuned: c, library: async () => mine, search, ...more })
      await run('play', words, w)
      expect(w.act.queue).toHaveBeenCalledTimes(1)
      return { put: w.act.queue.mock.calls[0][1], searched: search.mock.calls.length }
    }
    const theirs = (id = 'cat-1') => ({ source: { kind: 'catalog', id } })
    const END = hit({ id: 'cat-end', title: 'The End', artist: 'The Doors' })

    it('one of yours holding every word as a whole word wins, without a search', async () => {
      const mine = [track('t9', 'City Lights', 'Someone'), track('t8', 'Blinding Lights', 'Band'), track('t7', 'Blinding Lights', 'Cover')]
      expect(await played('LIGHTS blinding', mine)).toEqual({ put: { trackId: 't8' }, searched: 0 })
      // Of several, the one the room's own order puts first: an exact title.
      expect((await played('khaar', [track('k1', 'Khaar Live'), track('k2', 'Khaar')])).put).toEqual({ trackId: 'k2' })
    })

    it('a word in the title and a word in the artist are both held', async () => {
      const khaar = [track('t3', 'Khaar', 'Kourosh Yaghmaei')]
      expect((await played('yaghmaei khaar', khaar)).put).toEqual({ trackId: 't3' })
      // The dash people put between the two is not a word.
      expect((await played('Kourosh Yaghmaei - Khaar', khaar)).put).toEqual({ trackId: 't3' })
    })

    it('one of yours holding only one of two words loses to the private music db', async () => {
      // The server finds a song by any one word, newest first.
      expect((await played('blinding lights', [track('t9', 'City Lights', 'Someone')])).put).toEqual(theirs())
    })

    it('part of a word is not the word: the private music db’s “The End” beats your “Another End”', async () => {
      expect((await played('the end', [track('t9', 'Another End')], [END])).put).toEqual(theirs('cat-end'))
      // Nor when the letters are all there in a row.
      const mine = [track('t9', 'Breathe Endlessly')]
      expect((await played('the end', mine, [END])).put).toEqual(theirs('cat-end'))
      // Its best hit only: one further down that holds every word is not what it means by them.
      expect((await played('the end', mine, [hit(), END])).put).toEqual({ trackId: 't9' })
    })

    it('half a word still finds yours, when the private music db’s best is not that word', async () => {
      expect(await played('khaa', LIB)).toEqual({ put: { trackId: 't3' }, searched: 1 })
      expect((await played('khaa', LIB, [hit({ id: 'cat-k', title: 'Khaa' })])).put).toEqual(theirs('cat-k'))
    })

    it('with nothing in the private music db, the first of yours still plays, however loose', async () => {
      expect((await played('blinding lights', [track('t9', 'City Lights', 'Someone'), track('t6', 'Lights Out', 'Band')], [])).put)
        .toEqual({ trackId: 't9' })
    })

    it('case, accents and the two ways to write yeh and kaf make no difference', async () => {
      expect((await played('cafe', [track('c1', 'Café')])).put).toEqual({ trackId: 'c1' })
      expect((await played('CAFÉ', [track('c1', 'Cafe del Mar')])).put).toEqual({ trackId: 'c1' })
      // Arabic yeh and kaf typed for the Persian ones, and the other way round.
      expect((await played('\u064A\u0643\u06CC', [track('p1', '\u06CC\u06A9\u06CC')])).put).toEqual({ trackId: 'p1' })
      expect((await played('\u06CC\u06A9', [track('p2', '\u064A\u0643')])).put).toEqual({ trackId: 'p2' })
      // The private music db's side of it too.
      expect((await played('cafe', [track('x', 'Cafeteria')], [hit({ id: 'cat-c', title: 'Café' })])).put).toEqual(theirs('cat-c'))
    })

    it('a picked suggestion wins outright, whatever else its id would find', async () => {
      const mine = [track('t9', 't2 t2', 't2'), track('t2', 'Bluebird', 'Wings')]
      expect(await played('t2', mine)).toEqual({ put: { trackId: 't2' }, searched: 0 })
    })

    it('typing no word at all is not every song holding every word', async () => {
      expect((await played('!!', LIB)).put).toEqual(theirs())
      expect((await played('!!', [...LIB, track('t9', 'Chk Chk Chk (!!!)')])).put).toEqual({ trackId: 't9' })
    })

    it('a search that fails leaves your library to answer', async () => {
      const dead = vi.fn(async () => { throw new TypeError('Failed to fetch') })
      const refused = vi.fn(async () => { throw { status: 400, message: 'No.' } })
      for (const search of [dead, refused, found({ catalogStatus: 'rate-limited' })]) {
        expect((await played('monday blue', LIB, [], { search })).put).toEqual({ trackId: 't1' })
        expect(search).not.toHaveBeenCalled()
        expect((await played('khaa', LIB, [], { search })).put).toEqual({ trackId: 't3' })
        expect(search).toHaveBeenCalledTimes(1)
      }
    })
  })

  it('/play <link> never searches', async () => {
    const search = found({ catalog: [hit()] })
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c, search })
    await run('play', 'https://x.test/a.mp3', w)
    await run('play', 'HTTPS://x.test/a.mp3', w)
    await run('play', 'https://x.test/a.mp3', world({ search }))
    expect(search).not.toHaveBeenCalled()
    expect(w.act.queue).toHaveBeenCalledTimes(2)
  })

  it('/play with no call plays a private music db hit on your own through its hit audio address', async () => {
    const w = world({ search: found({ catalog: [hit()] }) })
    expect(await run('play', 'chera', w)).toBe('Playing “Chera Rafti” just for you.')
    const [tracks, index] = w.act.playSolo.mock.calls[0] as unknown as [LibTrack[], number]
    expect(index).toBe(0)
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ id: 'cat-1', title: 'Chera Rafti', source: 'catalog', hit: true })
    expect(trackAudioUrl(tracks[0].id, { hit: tracks[0].hit })).toBe('/music/catalog/cat-1/audio')
  })

  it('no call: says what became of the song, and that it is playing only when it is', async () => {
    const SAID: [Played, string][] = [
      [{ how: 'playing' }, 'Playing “Chera Rafti” just for you.'],
      [{ how: 'already' }, '“Chera Rafti” is already playing.'],
      // Paused by you while it was starting: never "Paused" — /play does not pause.
      [{ how: 'paused' }, '“Chera Rafti” did not start.'],
      [{ how: 'replaced' }, '“Chera Rafti” did not start.'],
      [{ how: 'taken', why: 'Playing somewhere else now.' }, 'Playing somewhere else now.'],
      [{ how: 'cut', why: '“Chera Rafti” could not be played.' }, '“Chera Rafti” could not be played.'],
      [{ how: 'failed', why: "That song isn't available." }, "That song isn't available."],
    ]
    for (const [outcome, said] of SAID) {
      const w = world({ search: found({ catalog: [hit()] }) })
      w.act.playSolo.mockResolvedValue(outcome)
      expect(await run('play', 'chera', w), outcome.how).toBe(said)
    }
  })

  it('your own paused song, resumed: the same, for /play and for /resume', async () => {
    for (const cmd of ['play', 'resume']) {
      const w = world({ solo: { current: LIB[2], paused: true } })
      w.act.soloToggle.mockResolvedValue({ how: 'taken', why: 'Playing somewhere else now.' })
      expect(await run(cmd, '', w), cmd).toBe('Playing somewhere else now.')
      w.act.soloToggle.mockResolvedValue({ how: 'replaced' })
      expect(await run(cmd, '', w), cmd).toBe('“Khaar” did not start.')
    }
  })

  it('no call and a song of yours the search found: plays it from your library', async () => {
    const own = hit({ source: 'library', id: 't3', title: 'Khaar', coverPath: null })
    const w = world({ search: found({ library: [own] }) })
    expect(await run('play', 'yaghmaei khaar', w)).toBe('Playing “Khaar” just for you.')
    expect(w.act.playSolo).toHaveBeenCalledWith(LIB, 2)
  })

  it('in a call with no music: starts a channel with it', async () => {
    const w = world({ inCall: true, search: found({ catalog: [hit()] }) })
    expect(await run('play', 'chera', w)).toBe('Started SMD\'s music with “Chera Rafti” — you’re listening.')
    expect(w.act.create).toHaveBeenCalledWith("SMD's music", { source: { kind: 'catalog', id: 'cat-1' } })
  })

  it('in a call, not tuned: listens before it queues, as the server judges a queue by who is listening', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c] })
    await run('play', 'blue', w)
    expect(w.act.listen.mock.invocationCallOrder[0]).toBeLessThan(w.act.queue.mock.invocationCallOrder[0])
  })

  it('says why there is nothing, when it is not that nothing matched', async () => {
    const say = (catalogStatus: string) => run('play', 'zzz', world({ search: found({ catalogStatus }) }))
    expect(await say('ready')).toBe("Nothing found for 'zzz'")
    // No private music db here at all: nothing is missing, so nothing is said of it.
    expect(await say('absent')).toBe("Nothing found for 'zzz'")
    expect(await say('unavailable')).toBe("The private music db isn't available on this server right now")
    expect(await say('rate-limited')).toBe('Searching too fast, try again in a moment.')
  })

  it('a search the server refuses is answered in its words; one that never got there is not', async () => {
    const refused = vi.fn(async () => { throw { status: 400, message: 'That search is too long — 100 characters at most.' } })
    expect(await run('play', 'zzz', world({ search: refused }))).toBe('That search is too long — 100 characters at most.')
    const dead = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    await expect(run('play', 'zzz', world({ search: dead }))).rejects.toThrow('Failed to fetch')
  })
})

describe('/search, /pick and /picknext', () => {
  const RESULTS = [
    hit({ source: 'library', id: 't3', title: 'Khaar', artist: 'Kourosh Yaghmaei', durationSec: 409, coverPath: null }),
    hit(),
    hit({ id: 'cat-2', title: 'Chera', artist: null, durationSec: null }),
    hit({ id: 'cat-3', title: 'Rafti', artist: 'Someone', durationSec: 0 }),
  ]
  const results = () => found({ library: RESULTS.slice(0, 1), catalog: RESULTS.slice(1) })
  const LIST = [
    "Results for 'chera':",
    '1. Khaar · Kourosh Yaghmaei · 6:49',
    '2. Chera Rafti · Homayoun Shajarian · 4:12',
    // A length nobody gave is left out, never 0:00.
    '3. Chera',
    '4. Rafti · Someone',
  ].join('\n')

  beforeEach(async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    // A search that finds nothing leaves nothing to pick from.
    await run('search', 'nothing', world())
  })
  afterEach(() => { vi.useRealTimers() })

  it('lists them with the words the plan gives them', () => {
    const of = (name: string) => MUSIC_COMMANDS.find(m => m.name === name)
    expect(of('search')).toMatchObject({ usage: '/search <words>', description: 'Find songs to play' })
    expect(of('pick')).toMatchObject({ usage: '/pick <n>', description: 'Play a song from your last search' })
    expect(of('picknext')).toMatchObject({ usage: '/picknext <n>', description: 'Play a song from your last search next' })
  })

  it('lists what it found, your own first, and plays nothing', async () => {
    const w = world({ search: results() })
    expect(await run('search', ' chera ', w)).toBe(LIST)
    expect(w.search).toHaveBeenCalledWith('chera')
    for (const fn of Object.values(w.act)) expect(fn).not.toHaveBeenCalled()
  })

  it('shows ten at most, and picks only from what it showed', async () => {
    const many = Array.from({ length: 14 }, (_, i) => hit({ id: `m${i}`, title: `Song ${i + 1}` }))
    const out = await run('search', 'song', world({ search: found({ catalog: many }) }))
    expect(out.split('\n')).toHaveLength(11)
    expect(out).toMatch(/\n10\. Song 10 · /)
    expect(await run('pick', '11', world())).toBe('Pick a number from 1 to 10.')
  })

  it('gives your own songs at most five of the ten, unless the private music db cannot fill the rest', async () => {
    const mine = Array.from({ length: 14 }, (_, i) => hit({ source: 'library', id: `l${i + 1}`, title: `Mine ${i + 1}`, coverPath: null }))
    const theirs = Array.from({ length: 14 }, (_, i) => hit({ id: `c${i + 1}`, title: `Theirs ${i + 1}` }))
    for (const [own, other, shows] of [
      [14, 14, [5, 5]], [14, 5, [5, 5]], [14, 3, [7, 3]], [14, 0, [10, 0]],
      [6, 3, [6, 3]], [2, 14, [2, 8]], [2, 3, [2, 3]], [0, 14, [0, 10]],
    ] as const) {
      const search = found({ library: mine.slice(0, own), catalog: theirs.slice(0, other) })
      const lines = (await run('search', 'song', world({ search }))).split('\n').slice(1)
      const [a, b] = shows
      const want = [...mine.slice(0, a), ...theirs.slice(0, b)].map((h, i) => `${i + 1}. ${h.title} · `)
      expect(lines.map(l => l.replace(/Homayoun.*/, '')), `${own} and ${other}`).toEqual(want)
    }
  })

  it('/pick numbers follow the list as printed', async () => {
    const mine = Array.from({ length: 9 }, (_, i) => hit({ source: 'library', id: `l${i + 1}`, title: `Mine ${i + 1}`, coverPath: null }))
    const theirs = Array.from({ length: 9 }, (_, i) => hit({ id: `c${i + 1}`, title: `Theirs ${i + 1}` }))
    await run('search', 'song', world({ search: found({ library: mine, catalog: theirs }) }))
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    for (const [n, src] of [['5', { trackId: 'l5' }], ['6', { source: { kind: 'catalog', id: 'c1' } }], ['10', { source: { kind: 'catalog', id: 'c5' } }]] as const) {
      await run('pick', n, w)
      expect(w.act.queue, n).toHaveBeenLastCalledWith('c1', src)
    }
    expect(await run('pick', '11', w)).toBe('Pick a number from 1 to 10.')
  })

  it('a search that could not be made leaves the list you had; one that found nothing clears it', async () => {
    const kept = async (search: CommandWorld['search']) => {
      await run('search', 'chera', world({ search: results() }))
      await run('search', 'zzz', world({ search })).catch(() => '')
      return await run('pick', '9', world()) === 'Pick a number from 1 to 4.'
    }
    expect(await kept(found({ catalogStatus: 'rate-limited' }))).toBe(true)
    expect(await kept(found({ catalogStatus: 'unavailable' }))).toBe(true)
    expect(await kept(vi.fn(async () => { throw { status: 400, message: 'That search is too long' } }))).toBe(true)
    expect(await kept(vi.fn(async () => { throw new TypeError('Failed to fetch') }))).toBe(true)
    expect(await kept(found())).toBe(false)
    // A server with no private music db looked everywhere it has.
    expect(await kept(found({ catalogStatus: 'absent' }))).toBe(false)
    // What it did find is a new list, whatever could not be asked.
    await run('search', 'chera', world({ search: results() }))
    await run('search', 'khaar', world({ search: found({ library: RESULTS.slice(0, 1), catalogStatus: 'rate-limited' }) }))
    expect(await run('pick', '9', world())).toBe('Pick a number from 1 to 1.')
  })

  it('says so when the private music db could not be asked, under your own songs', async () => {
    const own = RESULTS.slice(0, 1)
    const out = (catalogStatus: string) => run('search', 'khaar', world({ search: found({ library: own, catalogStatus }) }))
    const line = '1. Khaar · Kourosh Yaghmaei · 6:49'
    expect(await out('absent')).toBe(`Results for 'khaar':\n${line}`)
    expect(await out('rate-limited')).toBe(`Results for 'khaar':\n${line}\nSearching too fast, try again in a moment.`)
    expect(await out('unavailable'))
      .toBe(`Results for 'khaar':\n${line}\nThe private music db isn't available on this server right now`)
  })

  it('nothing found, nothing typed, and a link, which is never searched for', async () => {
    const search = found()
    expect(await run('search', 'zzz', world({ search }))).toBe("Nothing found for 'zzz'")
    search.mockClear()
    expect(await run('search', '', world({ search }))).toMatch(/\/search <words>/)
    expect(await run('search', 'https://x.test/a.mp3', world({ search }))).toMatch(/\/play/)
    expect(search).not.toHaveBeenCalled()
  })

  it('/pick without a search asks for one', async () => {
    expect(await run('pick', '1', world())).toBe('Search first: /search <words>.')
    expect(await run('picknext', '1', world())).toBe('Search first: /search <words>.')
  })

  it('/pick out of range, or not a number, says which there are', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => hit({ id: `m${i}` }))
    await run('search', 'chera', world({ search: found({ catalog: seven }) }))
    for (const bad of ['0', '8', '-1', '1.5', 'two', '']) {
      expect(await run('pick', bad, world()), bad).toBe('Pick a number from 1 to 7.')
    }
  })

  it('/pick puts the song where /play would', async () => {
    await run('search', 'chera', world({ search: results() }))
    const c = channel()
    const tuned = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('pick', '2', tuned)).toBe('Added “Chera Rafti” to Chill.')
    expect(tuned.act.queue).toHaveBeenCalledWith('c1', { source: { kind: 'catalog', id: 'cat-1' } })
    expect(await run('pick', '1', tuned)).toBe('Added “Khaar” to Chill.')
    expect(tuned.act.queue).toHaveBeenLastCalledWith('c1', { trackId: 't3' })

    const alone = world()
    expect(await run('pick', '1', alone)).toBe('Playing “Khaar” just for you.')
    expect(alone.act.playSolo).toHaveBeenCalledWith(LIB, 2)

    const several = world({ inCall: true, channels: [channel(), channel({ id: 'c2', name: 'Loud' })] })
    expect(await run('pick', '2', several)).toMatch(/then \/pick again\.$/)
  })

  it('a song of yours deleted since the search is not available', async () => {
    await run('search', 'chera', world({ search: results() }))
    const w = world({ library: async () => [] })
    expect(await run('pick', '1', w)).toBe("That song isn't available.")
    expect(w.act.playSolo).not.toHaveBeenCalled()
  })

  it('/picknext queues next when tuned', async () => {
    await run('search', 'chera', world({ search: results() }))
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('picknext', '2', w)).toBe('“Chera Rafti” plays next in Chill.')
    expect(w.act.queueAt).toHaveBeenCalledWith('c1', { source: { kind: 'catalog', id: 'cat-1' } }, 'next')
    expect(w.act.queue).not.toHaveBeenCalled()
  })

  it('/picknext with no call goes next in your own queue, or plays when nothing is on', async () => {
    await run('search', 'chera', world({ search: results() }))
    const playing = world({ solo: { current: LIB[0], paused: false } })
    expect(await run('picknext', '2', playing)).toBe('“Chera Rafti” plays next, just for you.')
    expect(playing.act.soloPlayNext).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-1', hit: true }))
    expect(playing.act.playSolo).not.toHaveBeenCalled()
    expect(await run('picknext', '1', playing)).toBe('“Khaar” plays next, just for you.')
    expect(playing.act.soloPlayNext).toHaveBeenLastCalledWith(LIB[2])

    const quiet = world()
    expect(await run('picknext', '2', quiet)).toBe('Playing “Chera Rafti” just for you.')
    expect(quiet.act.playSolo).toHaveBeenCalled()
  })

  it('keeps the list for thirty minutes, and the last search only', async () => {
    await run('search', 'chera', world({ search: results() }))
    vi.advanceTimersByTime(30 * 60_000 - 1)
    expect(await run('pick', '9', world())).toBe('Pick a number from 1 to 4.')
    vi.advanceTimersByTime(1)
    expect(await run('pick', '1', world())).toBe('Search first: /search <words>.')

    await run('search', 'chera', world({ search: results() }))
    await run('search', 'zzz', world())
    expect(await run('pick', '1', world())).toBe('Search first: /search <words>.')
  })

  it('is not the next person’s to pick from', async () => {
    await run('search', 'chera', world({ me: { id: 'u1', name: 'SMD' }, search: results() }))
    expect(await run('pick', '9', world({ me: { id: 'u1', name: 'SMD' } }))).toBe('Pick a number from 1 to 4.')
    expect(await run('pick', '1', world({ me: { id: 'u2', name: 'Ana' } }))).toBe('Search first: /search <words>.')
  })
})

describe('/skip and /next', () => {
  it('tuned in: skips for everyone', async () => {
    for (const cmd of ['skip', 'next', 's']) {
      const c = channel()
      const w = world({ inCall: true, channels: [c], tuned: c })
      expect(await run(cmd, '', w)).toBe('Skipped “Khaar” for everyone in Chill.')
      expect(w.act.skip).toHaveBeenCalledWith('c1')
      expect(w.act.soloNext).not.toHaveBeenCalled()
    }
  })

  it('your own music: next in your queue', async () => {
    const w = world({ solo: { current: LIB[0], paused: false } })
    expect(await run('next', '', w)).toBe('Skipped “Blue Monday”.')
    expect(w.act.soloNext).toHaveBeenCalled()
    expect(w.act.skip).not.toHaveBeenCalled()
  })

  it('nothing for you, but music in the call: points at it', async () => {
    const w = world({ inCall: true, channels: [channel()] })
    expect(await run('skip', '', w)).toBe('Nothing is playing for you. /join to listen to Chill.')
    expect(w.act.skip).not.toHaveBeenCalled()
  })

  it('a tuned channel with nothing on', async () => {
    const c = channel({ now: null })
    expect(await run('skip', '', world({ inCall: true, channels: [c], tuned: c }))).toBe('Nothing is playing in Chill.')
  })
})

describe('/prev', () => {
  it('tuned in, early in the song: back one for everyone', async () => {
    const c = channel({ previous: true })
    const w = world({ inCall: true, channels: [c], tuned: c, elapsedSec: 1 })
    expect(await run('prev', '', w)).toBe('Back one song for everyone in Chill.')
    expect(w.act.previous).toHaveBeenCalledWith('c1')
  })

  it('tuned in, past three seconds: back to the start for everyone', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c, elapsedSec: 40 })
    expect(await run('back', '', w)).toBe('Back to the start of “Khaar” for everyone.')
    expect(w.act.previous).toHaveBeenCalledWith('c1')
  })

  it('tuned in with nothing before: says so and sends nothing', async () => {
    const c = channel({ previous: false, createdBy: 'u1', shuffle: false, loop: 'off' as const, fairOrder: true, control: 'listeners' as const, vote: null, lastChange: null })
    const w = world({ inCall: true, channels: [c], tuned: c, elapsedSec: 1 })
    expect(await run('previous', '', w)).toBe('Nothing played before this in Chill.')
    expect(w.act.previous).not.toHaveBeenCalled()
  })

  it('your own music', async () => {
    const early = world({ solo: { current: LIB[0], at: 1 } })
    expect(await run('prev', '', early)).toBe('Back one song.')
    const late = world({ solo: { current: LIB[0], at: 30 } })
    expect(await run('prev', '', late)).toBe('Back to the start of “Blue Monday”.')
    expect(late.act.soloPrevious).toHaveBeenCalled()
  })
})

describe('/stop', () => {
  it('tuned in: stops the channel for everyone', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('stop', '', w)).toBe('Stopped Chill for everyone.')
    expect(w.act.close).toHaveBeenCalledWith('c1')
  })
  it('your own music', async () => {
    const w = world({ solo: { current: LIB[0], paused: false } })
    expect(await run('stop', '', w)).toBe('Stopped.')
    expect(w.act.soloStop).toHaveBeenCalled()
  })
  it('nothing at all', async () => {
    expect(await run('stop', '', world())).toBe('Nothing is playing. /play <song> to start.')
  })
})

describe('/pause and /resume', () => {
  it('/pause pauses the tuned channel and refuses when not tuned', async () => {
    const c = channel({ pausable: true })
    const tuned = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('pause', '', tuned)).toBe('Paused “Khaar” for everyone in Chill.')
    expect(tuned.act.pause).toHaveBeenCalledWith('c1')
    expect(tuned.act.soloPause).not.toHaveBeenCalled()

    // Not tuned in, with nothing of your own playing: refused the way /skip
    // refuses, pointing at the music you could join. Nothing is paused.
    const notTuned = world({ inCall: true, channels: [c], tuned: null })
    expect(await run('pause', '', notTuned)).toBe(await run('skip', '', world({ inCall: true, channels: [c] })))
    expect(await run('pause', '', notTuned)).toBe('Nothing is playing for you. /join to listen to Chill.')
    expect(notTuned.act.pause).not.toHaveBeenCalled()
  })

  it('/resume resumes the tuned channel for everyone', async () => {
    const c = channel({ pausable: true, paused: true })
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('resume', '', w)).toBe('Resumed “Khaar” for everyone in Chill.')
    expect(w.act.resume).toHaveBeenCalledWith('c1')
    expect(w.act.soloToggle).not.toHaveBeenCalled()
  })

  it('says when the tuned channel is already where you asked', async () => {
    const paused = channel({ pausable: true, paused: true })
    const w1 = world({ inCall: true, channels: [paused], tuned: paused })
    expect(await run('pause', '', w1)).toBe('“Khaar” is already paused.')
    const playing = channel({ pausable: true, paused: false })
    const w2 = world({ inCall: true, channels: [playing], tuned: playing })
    expect(await run('resume', '', w2)).toBe('“Khaar” is already playing.')
    for (const w of [w1, w2]) {
      expect(w.act.pause).not.toHaveBeenCalled()
      expect(w.act.resume).not.toHaveBeenCalled()
    }
  })

  it('says so plainly when the server cannot pause this music, and offers /leave', async () => {
    // An older server or music service sends no `pausable`.
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('pause', '', w)).toBe('This music can’t be paused here. /leave stops it for you.')
    // Never paused, so there is nothing to resume: it is playing.
    expect(await run('resume', '', w)).toBe('“Khaar” is already playing.')
    expect(w.act.pause).not.toHaveBeenCalled()
    expect(w.act.resume).not.toHaveBeenCalled()
    expect(w.act.soloPause).not.toHaveBeenCalled()
  })

  it('points /join at a channel that is playing, not one that is held', async () => {
    const held = channel({ id: 'h', name: 'Held', pausable: true, paused: true })
    const live = channel({ id: 'l', name: 'Live' })
    const w = world({ inCall: true, channels: [held, live] })
    expect(await run('pause', '', w)).toBe('Nothing is playing for you. /join to listen to Live.')
    expect(await run('skip', '', w)).toBe('Nothing is playing for you. /join to listen to Live.')
    // Held music is still music: with nothing else, it is the one to join.
    expect(await run('skip', '', world({ inCall: true, channels: [held] })))
      .toBe('Nothing is playing for you. /join to listen to Held.')
  })

  it('has nothing to pause in a tuned channel with no song', async () => {
    const c = channel({ pausable: true, now: null })
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('pause', '', w)).toBe('Nothing is playing in Chill.')
    expect(await run('resume', '', w)).toBe('Nothing is playing in Chill.')
    expect(w.act.pause).not.toHaveBeenCalled()
  })

  it('lists them as pausing the music, for everyone in a shared channel', () => {
    const pause = MUSIC_COMMANDS.find(m => m.name === 'pause')!
    const resume = MUSIC_COMMANDS.find(m => m.name === 'resume')!
    expect(pause.description).toBe('Pause the music (a shared channel pauses for everyone)')
    expect(resume.description).toBe('Resume the music (a shared channel resumes for everyone)')
  })
  it('pauses and resumes your own', async () => {
    const playing = world({ solo: { current: LIB[0], paused: false } })
    expect(await run('pause', '', playing)).toBe('Paused “Blue Monday”.')
    expect(playing.act.soloPause).toHaveBeenCalled()
    const paused = world({ solo: { current: LIB[0], paused: true } })
    expect(await run('resume', '', paused)).toBe('Playing “Blue Monday”.')
    expect(paused.act.soloToggle).toHaveBeenCalled()
  })
  it('says when there is nothing to do', async () => {
    expect(await run('pause', '', world({ solo: { current: LIB[0], paused: true } }))).toMatch(/already paused/)
    expect(await run('resume', '', world({ solo: { current: LIB[0], paused: false } }))).toMatch(/already playing/)
  })
})

describe('/seek', () => {
  it('tuned in: moves the song for everyone', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('seek', '1:30', w)).toBe('Moved “Khaar” to 1:30 for everyone.')
    expect(w.act.seek).toHaveBeenCalledWith('c1', 90)
  })
  it('refuses past the end, and nonsense', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('seek', '7:00', w)).toBe('“Khaar” is only 6:49 long.')
    expect(await run('seek', 'later', w)).toMatch(/Say where/)
    expect(w.act.seek).not.toHaveBeenCalled()
  })
  it('your own music', async () => {
    const w = world({ solo: { current: LIB[0], duration: 200 } })
    expect(await run('seek', '45', w)).toBe('Moved “Blue Monday” to 0:45.')
    expect(w.act.soloSeek).toHaveBeenCalledWith(45)
  })
})

describe('/np and /queue', () => {
  it('tuned in: the song, the time and who added it', async () => {
    const c = channel()
    expect(await run('np', '', world({ inCall: true, channels: [c], tuned: c, elapsedSec: 18 })))
      .toBe('Chill: “Khaar” by Kourosh — 0:18 / 6:49, added by Ana.')
  })
  it('tuned in, paused: says so beside the held time', async () => {
    const c = channel({ pausable: true, paused: true })
    expect(await run('np', '', world({ inCall: true, channels: [c], tuned: c, elapsedSec: 18 })))
      .toBe('Chill: “Khaar” by Kourosh — 0:18 / 6:49, paused, added by Ana.')
  })
  it('a song nobody added is from Autoplay, playing or waiting', async () => {
    const c = channel()
    const own = { ...c, now: { ...c.now!, addedBy: null }, queue: [{ id: 'e1', kind: 'catalog' as const, title: 'Bluebird', artist: null, durationSec: 200, addedBy: null, pinned: true }] }
    expect(await run('np', '', world({ inCall: true, channels: [own], tuned: own, elapsedSec: 18 })))
      .toBe('Chill: “Khaar” by Kourosh — 0:18 / 6:49, from Autoplay.')
    expect(await run('q', '', world({ inCall: true, channels: [own], tuned: own }))).toBe('Up next in Chill:\n1. Bluebird — Autoplay')
  })
  it('your own music, paused', async () => {
    expect(await run('nowplaying', '', world({ solo: { current: LIB[0], at: 5, duration: 200, paused: true } })))
      .toBe('“Blue Monday” by New Order — 0:05 / 3:20, paused.')
  })
  it('your own music, with a length nobody gave: leaves it out rather than say 0:00', async () => {
    const t = track('s1', 'Chera Rafti', 'Homayoun Shajarian', 0)
    expect(await run('np', '', world({ solo: { current: t, at: 5, duration: 0, paused: false } })))
      .toBe('“Chera Rafti” by Homayoun Shajarian — 0:05.')
  })
  it('the channel queue, with who added each', async () => {
    const c = channel({
      queue: [
        { id: 'e1', kind: 'library', title: 'Bluebird', artist: null, durationSec: 200, addedBy: 'u1', pinned: false },
        { id: 'e2', kind: 'link', title: null, artist: null, durationSec: null, addedBy: 'u2', pinned: false },
      ],
    })
    expect(await run('q', '', world({ inCall: true, channels: [c], tuned: c })))
      .toBe('Up next in Chill:\n1. Bluebird — you\n2. A linked track — Ana')
  })
  it('an empty channel queue', async () => {
    const c = channel()
    expect(await run('queue', '', world({ inCall: true, channels: [c], tuned: c }))).toMatch(/Nothing queued in Chill/)
  })
  it('your own queue, capped at ten', async () => {
    const many = Array.from({ length: 12 }, (_, i) => track(`m${i}`, `Song ${i}`, ''))
    const out = await run('queue', '', world({ solo: { current: LIB[0], upNext: () => many } }))
    expect(out.split('\n')).toHaveLength(12)                // heading + 10 + "and 2 more"
    expect(out).toMatch(/…and 2 more$/)
  })
})

describe('/join and /leave', () => {
  it('needs a call', async () => {
    expect(await run('join', '', world())).toMatch(/Join a voice channel first/)
  })
  it('joins the only channel, or one by name', async () => {
    const only = world({ inCall: true, channels: [channel()] })
    expect(await run('join', '', only)).toBe('Listening to Chill — “Khaar”.')
    expect(only.act.listen).toHaveBeenCalledWith('c1')
    const two = world({ inCall: true, channels: [channel(), channel({ id: 'c2', name: 'Loud Room', now: null })] })
    expect(await run('join', 'loud', two)).toBe('Listening to Loud Room.')
    expect(two.act.listen).toHaveBeenCalledWith('c2')
  })
  it('asks which when there are several, and names them', async () => {
    const w = world({ inCall: true, channels: [channel(), channel({ id: 'c2', name: 'Loud' })] })
    expect(await run('join', '', w)).toBe('This call has 2 music channels: Chill, Loud. /join <name>.')
    expect(await run('join', 'jazz', w)).toBe('No music channel called “jazz”. This call has: Chill, Loud.')
    expect(w.act.listen).not.toHaveBeenCalled()
  })
  it('already there', async () => {
    const c = channel()
    expect(await run('join', '', world({ inCall: true, channels: [c], tuned: c }))).toMatch(/already listening/)
  })
  it('leave', async () => {
    const c = channel()
    const w = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('leave', '', w)).toBe('Left Chill. It keeps playing for everyone else.')
    expect(w.act.listen).toHaveBeenCalledWith(null)
    expect(await run('leave', '', world())).toBe('You’re not in a music channel.')
  })
})

describe('/volume, /shuffle, /loop', () => {
  it('volume goes to whatever you hear', async () => {
    const c = channel()
    const tuned = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('vol', '40', tuned)).toBe('Chill at 40% for you.')
    expect(tuned.act.setChannelVolume).toHaveBeenCalledWith(0.4)
    const solo = world()
    expect(await run('volume', '75%', solo)).toBe('Volume 75%.')
    expect(solo.act.soloVolume).toHaveBeenCalledWith(0.75)
    expect(await run('volume', '150', solo)).toMatch(/0 to 100/)
    expect(await run('volume', 'loud', solo)).toMatch(/0 to 100/)
  })
  it('shuffle and loop are for your own queue', async () => {
    const c = channel()
    const tuned = world({ inCall: true, channels: [c], tuned: c })
    expect(await run('shuffle', '', tuned)).toMatch(/for your own queue/)
    expect(tuned.act.soloShuffle).not.toHaveBeenCalled()
    expect(await run('shuffle', '', world({ solo: { shuffle: false } }))).toBe('Shuffle is on.')
    expect(await run('loop', '', world({ solo: { repeat: 'off' } }))).toBe('Repeating the list.')
    expect(await run('repeat', '', world({ solo: { repeat: 'all' } }))).toBe('Repeating this song.')
    expect(await run('loop', '', world({ solo: { repeat: 'one' } }))).toBe('Repeat is off.')
  })
})

describe('a chat command claims no refusal by itself', () => {
  afterEach(() => { refusals.cleared() })
  const owner = (): unknown => { refusals.arrived(); return refusals.owner.value }
  const inCall = () => world({ inCall: true, channels: [channel()], tuned: channel() })

  it('after /play with no match, the next refusal is nobody\'s, so the card shows it', async () => {
    await run('play', 'nomatchxyz', inCall())
    expect(owner()).toBeNull()
  })
  it('a command that did send claims nothing either', async () => {
    for (const [cmd, arg] of [['play', 'blue monday'], ['skip', ''], ['pause', '']]) {
      await run(cmd, arg, inCall())
      expect(owner()).toBeNull()
    }
  })
})
