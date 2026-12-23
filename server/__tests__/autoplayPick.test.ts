/**
 * What Autoplay plays next. Rules only: who goes with whom, the search and the
 * popular songs are tables of invented singers here, and `random` is scripted.
 */
import { describe, expect, it, vi } from 'vitest'
import { MAX_SEARCHES, NoAnswer, pickNext, type PickContext, type PickDeps } from '../utils/autoplayPick'
import { songKey } from '../utils/songNames'
import type { ProviderTrack } from '../utils/musicService'
import type { SimilarSinger } from '../utils/similarMusic'
import type { Seed } from '../sockets/musicRules'

const seed = (artist: string, over: Partial<Seed> = {}): Seed => ({ artist, latinArtist: null, artistId: null, ...over })
const singer = (name: string, titles: string[] = [], names: string[] = [name]): SimilarSinger => ({ name, names, titles })
let n = 0
const track = (artist: string, title: string, over: Partial<ProviderTrack> = {}): ProviderTrack => ({
  id: `${artist}/${title}`.toLowerCase().replace(/\s+/g, '-') || `t${n++}`, title, artist, artistId: `id-${artist}`,
  album: null, durationSec: 200, hasCover: false, data: null, ...over,
})

interface World {
  similar?: Record<string, SimilarSinger[] | null>
  /** query -> results */
  found?: Record<string, ProviderTrack[] | null>
  top?: Record<string, ProviderTrack[] | null>
  memory?: Record<string, string | null>
  /** Used in order, then 0 for ever. */
  random?: number[]
}
const setup = (w: World) => {
  const memory = new Map(Object.entries(w.memory ?? {}))
  const rolls = [...(w.random ?? [])]
  const d = {
    similar: vi.fn(async (s: Seed) => (w.similar && s.artist in w.similar ? w.similar[s.artist] : [])),
    search: vi.fn(async (q: string) => (w.found && q in w.found ? w.found[q] : [])),
    top: vi.fn(async (id: string) => (w.top && id in w.top ? w.top[id] : [])),
    memory: { get: (k: string) => memory.get(k), set: (k: string, v: string | null) => void memory.set(k, v) },
    random: () => rolls.shift() ?? 0,
  } satisfies PickDeps
  return { d, memory }
}
const ctx = (over: Partial<PickContext> = {}): PickContext => ({
  seeds: [seed('Nazm Example', { artistId: 'id-nazm' })],
  recentArtists: [], skippedArtists: [], playedIds: new Set(), playedSongs: new Set(), maxDurationSec: 1_800, ...over,
})

describe('the suggested song', () => {
  it('is played when the source has it by that singer', async () => {
    const want = track('Dara', 'First Rain')
    const { d, memory } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain (Official Video)'])] },
      found: { 'Dara First Rain': [track('Someone', 'First Rain'), track('Dara', 'Other'), want] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)
    expect(d.search.mock.calls).toEqual([['Dara First Rain']])
    expect(d.top).not.toHaveBeenCalled()
    expect(memory.get('Dara')).toBe('id-Dara')
  })

  it('is recognised by its names in Latin letters', async () => {
    const want = track('دارا', 'باران اول', { latinTitle: 'Frist Rain Again', latinArtist: 'Dara' })
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain Again'])] },
      found: { 'Dara First Rain Again': [want] },
      top: { 'id-دارا': [] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)
  })

  it('an equal name wins over a near one', async () => {
    const near = track('John Lemmon', 'Window'), right = track('John Lennon', 'Window')
    const { d } = setup({ similar: { 'Nazm Example': [singer('John Lennon', ['Window'])] }, found: { 'John Lennon Window': [near, right] } })
    expect(await pickNext(ctx(), d)).toEqual(right)
  })

  it('a singer our source knows by a shorter name is found', async () => {
    const want = track('Dara', 'First Rain')
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara Example', ['First Rain'], ['Dara Example', 'Dara'])] },
      found: { 'Dara Example First Rain': [want] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)
  })

  it('a song they sing first with someone else counts, and one where they are the guest does not', async () => {
    const guest = track('Mina, Dara', 'First Rain'), lead = track('Dara, Mina', 'First Rain')
    const { d } = setup({ similar: { 'Nazm Example': [singer('Dara', ['First Rain'])] }, found: { 'Dara First Rain': [guest, lead] } })
    expect(await pickNext(ctx(), d)).toEqual(lead)
  })
})

describe('when the source does not have that song', () => {
  it('plays one of the singer\'s popular ones', async () => {
    const popular = Array.from({ length: 30 }, (_, i) => track('Dara', `Hit ${i}`))
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['Rare One'])] },
      found: { 'Dara Rare One': [track('Dara', 'Nothing Like It')] },
      top: { 'id-Dara': popular }, random: [0, 0.999],
    })
    // One of the first twenty, by the last roll the last of them.
    expect(await pickNext(ctx(), d)).toEqual(popular[19])
    expect(d.search).toHaveBeenCalledTimes(1)
  })

  it('searches the name alone when the title led nowhere, and remembers who is not there', async () => {
    const want = track('Dara', 'Hit')
    const { d, memory } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['Rare One'])] },
      found: { 'Dara Rare One': [track('Stranger', 'Rare One')], Dara: [want] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)   // no popular list: from the results in hand
    expect(d.search.mock.calls.map(c => c[0])).toEqual(['Dara Rare One', 'Dara'])

    const none = setup({ similar: { 'Nazm Example': [singer('Dara', ['Rare One'])] }, top: { 'id-nazm': [track('Nazm Example', 'Own')] } })
    expect((await pickNext(ctx(), none.d))?.title).toBe('Own')
    expect(none.memory.get('Dara')).toBeNull()
  })

  it('never plays a result whose singer does not agree', async () => {
    const strangers = [track('Stranger', 'First Rain'), track('Daria', 'First Rain'), track('', 'Dara First Rain')]
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain'])] },
      found: { 'Dara First Rain': strangers, Dara: strangers, 'Nazm Example': strangers },
    })
    expect(await pickNext(ctx({ seeds: [seed('Nazm Example')] }), d)).toBeNull()
  })

  it('singers it already knows cost no search, and those known to be missing are passed over', async () => {
    const want = track('Mina', 'Window')
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain']), singer('Mina', ['Window'])] },
      memory: { Dara: null, Mina: 'id-mina' }, top: { 'id-mina': [track('Mina', 'Hit'), want] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)
    expect(d.search).not.toHaveBeenCalled()
  })

  it('stops at four searches', async () => {
    const many = Array.from({ length: 10 }, (_, i) => singer(`Unknown Number ${i}x${i}`, ['A Song']))
    const { d } = setup({ similar: { 'Nazm Example': many }, top: { 'id-nazm': [track('Nazm Example', 'Own')] } })
    expect((await pickNext(ctx(), d))?.title).toBe('Own')
    expect(MAX_SEARCHES).toBe(4)
    expect(d.search).toHaveBeenCalledTimes(4)
  })

  it('out of searches, a singer it already knows can still be played, and nobody is called missing half-asked', async () => {
    const { d, memory } = setup({
      similar: { 'Nazm Example': [...['One', 'Two'].map(x => singer(`Unknown ${x}`, ['A Song'])), singer('Unknown Three', ['A Song']), singer('Mina', ['Window'])] },
      memory: { Mina: 'id-mina' }, top: { 'id-mina': [track('Mina', 'Hit')] }, random: [0, 0.999, 0.999, 0.999],
    })
    // Three searches are left for others here: the third singer is asked about only by title.
    expect((await pickNext(ctx({ seeds: [seed('Nazm Example')] }), d))?.artist).toBe('Mina')
    expect(d.search).toHaveBeenCalledTimes(3)
    expect(memory.get('Unknown One')).toBeNull()
    expect(memory.has('Unknown Two')).toBe(false)
  })

  it('keeps one of the four back when the singer people chose has to be searched for', async () => {
    const many = Array.from({ length: 10 }, (_, i) => singer(`Unknown Number ${i}x${i}`, ['A Song']))
    const { d } = setup({ similar: { 'Nazm Example': many }, found: { 'Nazm Example': [track('Nazm Example', 'Own')] } })
    expect((await pickNext(ctx({ seeds: [seed('Nazm Example')] }), d))?.title).toBe('Own')
    expect(d.search).toHaveBeenCalledTimes(4)
    expect(d.search.mock.lastCall).toEqual(['Nazm Example'])
  })
})

describe('what is left out', () => {
  const two = { 'Nazm Example': [singer('Dara', ['First Rain']), singer('Mina', ['Window'])] }

  it('the singers of the last songs, by any of their names', async () => {
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara Example', ['First Rain'], ['Dara Example', 'دارا']), singer('Mina', ['Window'])] },
      found: { 'Mina Window': [track('Mina', 'Window')], 'Dara Example First Rain': [track('دارا', 'First Rain')] },
    })
    expect((await pickNext(ctx({ recentArtists: ['دارا, کسی'] }), d))?.artist).toBe('Mina')
    expect(d.search).toHaveBeenCalledTimes(1)
  })

  it('a recent singer found out only by the song is left out too', async () => {
    // Nobody has said yet that "Dara Example" is written دارا.
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara Example', ['First Rain']), singer('Mina', ['Window'])] },
      found: { 'Mina Window': [track('Mina', 'Window')], 'Dara Example First Rain': [track('دارا', 'First Rain', { latinArtist: 'Dara Example' })] },
      top: { 'id-دارا': [track('دارا', 'Hit')] },
    })
    expect((await pickNext(ctx({ recentArtists: ['دارا'] }), d))?.artist).toBe('Mina')
  })

  it('skipped singers', async () => {
    const { d } = setup({ similar: two, found: { 'Mina Window': [track('Mina', 'Window')], 'Dara First Rain': [track('Dara', 'First Rain')] } })
    expect((await pickNext(ctx({ skippedArtists: ['dara'] }), d))?.artist).toBe('Mina')
  })

  it('songs played lately and songs that are too long, but not ones of unknown length', async () => {
    const songs = [track('Dara', 'First Rain'), track('Dara', 'Long', { durationSec: 1_801 }), track('Dara', 'Unknown', { durationSec: null })]
    const { d } = setup({ similar: two, found: { 'Dara First Rain': songs }, top: { 'id-Dara': songs } })
    expect((await pickNext(ctx({ playedIds: new Set([songs[0].id]) }), d))?.title).toBe('Unknown')
  })

  it('another copy of a song played lately: the same title by the same singer', async () => {
    const other = track('Dara', 'Window')
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain'])] }, memory: { Dara: 'id-Dara' },
      top: { 'id-Dara': [track('Dara', 'First Rain', { id: 'the-album-copy' }), track('Dara & Mina', 'First Rain (Live)', { id: 'a-third' }), other] },
    })
    expect(await pickNext(ctx({ playedSongs: new Set([songKey('First Rain', 'Dara')]) }), d)).toEqual(other)
  })

  it('a singer whose every song was played is passed over, once', async () => {
    const all = [track('Dara', 'First Rain'), track('Dara', 'Second Rain')]
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain', 'Second Rain']), singer('Mina', ['Window'])] },
      found: { 'Dara First Rain': all, 'Dara Second Rain': all, 'Mina Window': [track('Mina', 'Window')] }, top: { 'id-Dara': all },
      // Leave the pairs in the order given.
      random: [0, 0.999, 0.999],
    })
    expect((await pickNext(ctx({ playedIds: new Set(all.map(t => t.id)) }), d))?.artist).toBe('Mina')
    expect(d.search.mock.calls.map(c => c[0])).toEqual(['Dara First Rain', 'Mina Window'])
  })

  it('versions, unless there is nothing else', async () => {
    const live = track('Dara', 'First Rain (Live)'), remix = track('Dara', 'بی کلام', { latinTitle: 'First Rain Instrumental' }), other = track('Dara', 'Other')
    const w = (songs: ProviderTrack[]): World => ({ similar: { 'Nazm Example': [singer('Dara', ['First Rain'])] }, found: { 'Dara First Rain': songs }, top: { 'id-Dara': songs } })
    expect(await pickNext(ctx(), setup(w([live, remix, other])).d)).toEqual(other)
    expect(await pickNext(ctx(), setup(w([live, remix])).d)).toEqual(live)
  })
})

describe('where it starts', () => {
  it('from the newest songs more often, by weights of 5 to 1', async () => {
    const seeds = ['A A', 'B B', 'C C', 'D D', 'E E'].map(s => seed(s))
    const start = async (roll: number) => {
      const { d } = setup({ similar: Object.fromEntries(seeds.map(s => [s.artist, [singer(`Friend Of ${s.artist}`)]])), random: [roll] })
      await pickNext(ctx({ seeds }), d)
      return d.similar.mock.calls[0][0].artist
    }
    const counts: Record<string, number> = {}
    for (let i = 0; i < 15; i++) { const s = await start((i + 0.5) / 15); counts[s] = (counts[s] ?? 0) + 1 }
    expect(counts).toEqual({ 'A A': 5, 'B B': 4, 'C C': 3, 'D D': 2, 'E E': 1 })
  })

  it('goes to another starting song when nobody is known beside the first', async () => {
    const { d } = setup({
      similar: { One: null, Two: [], Three: [singer('Mina', ['Window'])] },
      found: { 'Mina Window': [track('Mina', 'Window')] },
    })
    expect((await pickNext(ctx({ seeds: [seed('One'), seed('Two'), seed('Three')] }), d))?.artist).toBe('Mina')
  })

  it('with nobody similar it plays the same singer, even one just heard', async () => {
    const { d } = setup({ top: { 'id-nazm': [track('Nazm Example', 'Own')] } })
    expect((await pickNext(ctx({ recentArtists: ['Nazm Example'] }), d))?.title).toBe('Own')
    expect(d.search).not.toHaveBeenCalled()
  })

  it('but not one who was skipped', async () => {
    const { d } = setup({ top: { 'id-nazm': [track('Nazm Example', 'Own')] }, found: { 'Nazm Example': [track('Nazm Example', 'Own')] } })
    expect(await pickNext(ctx({ skippedArtists: ['Nazm Example'] }), d)).toBeNull()
    expect(d.search).not.toHaveBeenCalled()
  })

  it('looks at the other starting songs before giving up', async () => {
    const { d } = setup({ top: { 'id-two': [track('Two', 'Own')] } })
    expect((await pickNext(ctx({ seeds: [seed('One', { artistId: 'id-one' }), seed('Two', { artistId: 'id-two' })] }), d))?.artist).toBe('Two')
  })

  it('no starting songs is nothing, and asks nothing', async () => {
    const { d } = setup({})
    expect(await pickNext(ctx({ seeds: [] }), d)).toBeNull()
    for (const f of [d.similar, d.search, d.top]) expect(f).not.toHaveBeenCalled()
  })
})

describe('a source with no popular songs to give', () => {
  it('goes on from what a search finds, song after song', async () => {
    const names = ['Dara', 'Mina', 'Nima']
    const songs = names.flatMap(a => [1, 2, 3].map(i => track(a, `${a} Song ${i}`)))
    const { d } = setup({
      similar: { 'Nazm Example': names.map(a => singer(a, [`${a} Song 1`])) },
      found: Object.fromEntries(names.flatMap(a => {
        const theirs = songs.filter(s => s.artist === a)
        return [[a, theirs], [`${a} ${a} Song 1`, theirs]]
      })),
    })
    const played: ProviderTrack[] = []
    for (let i = 0; i < 9; i++) {
      const next = await pickNext(ctx({ playedIds: new Set(played.map(t => t.id)), recentArtists: played.slice(-2).map(t => t.artist) }), d)
      expect(next, `pick ${i + 1}`).not.toBeNull()
      played.push(next!)
    }
    expect(new Set(played.map(t => t.id)).size).toBe(9)
  })

  it('keeps a search for the singer people chose, when nobody beside them is there', async () => {
    const own = track('Nazm Example', 'Own')
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain']), singer('Mina', ['Window'])] }, found: { 'Nazm Example': [own] },
    })
    expect(await pickNext(ctx(), d)).toEqual(own)
    expect(d.search).toHaveBeenCalledTimes(MAX_SEARCHES)
  })
})

describe('a singer the source writes another way', () => {
  it('is looked for again once their other names are known, and only then', async () => {
    const want = track('دارا', 'باران')
    const w: World = { similar: { 'Nazm Example': [singer('Dara Example')] }, found: { 'Dara Example': [want] }, top: { 'id-nazm': [track('Nazm Example', 'Own')] } }
    const { d } = setup(w)
    expect((await pickNext(ctx(), d))?.title).toBe('Own')
    await pickNext(ctx(), d)
    expect(d.search).toHaveBeenCalledTimes(1)
    w.similar!['Nazm Example'] = [singer('Dara Example', [], ['Dara Example', 'دارا'])]
    expect(await pickNext(ctx(), d)).toEqual(want)
  })
})

describe('when the source cannot be asked', () => {
  it('a search without an answer ends the pick, says so, and nobody is remembered as missing', async () => {
    const { d, memory } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain']), singer('Mina', ['Window'])] }, random: [0, 0.999], found: { 'Dara First Rain': null },
    })
    await expect(pickNext(ctx(), d)).rejects.toBeInstanceOf(NoAnswer)
    expect(d.search).toHaveBeenCalledTimes(1)
    expect([...memory.values()]).not.toContain(null)
  })

  it('popular songs without an answer are done without: a search finds something', async () => {
    const want = track('Dara', 'First Rain')
    const { d } = setup({
      similar: { 'Nazm Example': [singer('Dara', ['First Rain'])] }, memory: { Dara: 'id-Dara' }, top: { 'id-Dara': null }, found: { 'Dara First Rain': [want] },
    })
    expect(await pickNext(ctx(), d)).toEqual(want)
  })
})
