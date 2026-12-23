import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  createSearch, highlightParts, ordinal, addedText, findAdded, entryIds, heartPlan, pressHeart, savedTrackOf, catalogIdFromPath, createHeartTracker, wantOf, enterAllowed, newChannelName, linkPlan, linkNote,
  sourceChips, SOURCE_LABELS, undoable, createSendGuard, createRefusals, forgetAll, forgetTrack, snapshotSaves, refreshSaves, cardShowsRefusal, placeholderFor, artistLine, hitHeart, handleEscape, escapeStep, SEARCH_DEBOUNCE_MS, type HeartDeps, type SearchRun,
} from '../musicSearchLogic'
import { createRefusalWindow } from '@/components/chat/commandNoteRules'
import type { Hit, MusicSearchResponse } from '@/composables/useApi'
import type { LibTrack } from '@/composables/useMusicLibrary'

const hit = (id: string, source: Hit['source'] = 'library', over: Partial<Hit> = {}): Hit =>
  ({ source, id, title: `T${id}`, artist: 'A', durationSec: 100, cover: null, coverPath: null, ...over })
const answer = (library: Hit[], catalog: Hit[], catalogStatus = 'ready'): MusicSearchResponse => ({ library, catalog, catalogStatus })

/** A search whose answers the test releases by hand, in any order. */
const gated = () => {
  const calls: { q: string; done: (r: MusicSearchResponse | Error) => void }[] = []
  const run: SearchRun = q => new Promise((res, rej) => {
    calls.push({ q, done: r => (r instanceof Error ? rej(r) : res(r)) })
  })
  return { run, calls }
}
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('search: debounce and what is never searched', () => {
  it('waits 250 ms after the last key, then asks once with the trimmed words', async () => {
    const run = vi.fn<SearchRun>().mockResolvedValue(answer([hit('1')], []))
    const s = createSearch(run)
    expect(SEARCH_DEBOUNCE_MS).toBe(250)
    s.setText('sha'); vi.advanceTimersByTime(200)
    s.setText(' shajarian '); vi.advanceTimersByTime(249)
    expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); await flush()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('shajarian')
    expect(s.view.value).toBe('results')
  })
  it('never searches a text of only spaces', async () => {
    const run = vi.fn<SearchRun>()
    const s = createSearch(run)
    s.setText('   '); vi.advanceTimersByTime(1000)
    expect(await s.submit()).toBeNull()
    expect(run).not.toHaveBeenCalled()
    expect(s.view.value).toBe('idle')
  })
  it('never sends a pasted link to search; Enter hands the link back', async () => {
    const run = vi.fn<SearchRun>()
    const s = createSearch(run)
    s.setText(' https://example.com/watch?v=1 '); vi.advanceTimersByTime(1000)
    expect(run).not.toHaveBeenCalled()
    expect(s.view.value).toBe('link')
    expect(await s.submit()).toEqual({ kind: 'link', url: 'https://example.com/watch?v=1' })
    expect(run).not.toHaveBeenCalled()
  })
  it('clearing brings the idle view back and forgets the hits', async () => {
    const run = vi.fn<SearchRun>().mockResolvedValue(answer([hit('1')], []))
    const s = createSearch(run)
    s.setText('a'); vi.advanceTimersByTime(250); await flush()
    expect(s.shown.value).toHaveLength(1)
    s.setText('')
    expect(s.view.value).toBe('idle')
    expect(s.shown.value).toHaveLength(0)
  })
})

describe('search: a stale answer never replaces a newer one', () => {
  it('drops the first answer when it arrives after the second', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('ab'); vi.advanceTimersByTime(250)
    s.setText('abc'); vi.advanceTimersByTime(250)
    expect(g.calls.map(c => c.q)).toEqual(['ab', 'abc'])
    g.calls[1].done(answer([hit('new')], []))
    await flush()
    g.calls[0].done(answer([hit('old')], []))
    await flush()
    expect(s.library.value.map(h => h.id)).toEqual(['new'])
    expect(s.answered.value).toBe('abc')
  })
  it('drops an answer that lands after the box was cleared, or became a link', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('ab'); vi.advanceTimersByTime(250)
    s.setText('')
    g.calls[0].done(answer([hit('old')], []))
    await flush()
    expect(s.view.value).toBe('idle')
    expect(s.library.value).toEqual([])

    s.setText('cd'); vi.advanceTimersByTime(250)
    s.setText('https://x.test/a')
    g.calls[1].done(answer([hit('old2')], []))
    await flush()
    expect(s.view.value).toBe('link')
    expect(s.library.value).toEqual([])
  })
  it('keeps the older hits only as long as the newer search is out; a failure of the old one is ignored', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('ab'); vi.advanceTimersByTime(250)
    s.setText('abc'); vi.advanceTimersByTime(250)
    g.calls[0].done(new Error('late'))
    await flush()
    expect(s.view.value).toBe('loading')
  })
})

describe('search: Enter adds the top result', () => {
  it('takes your own first hit, else the first of the private music db', async () => {
    const run = vi.fn<SearchRun>().mockResolvedValue(answer([hit('own')], [hit('c1', 'catalog')]))
    const s = createSearch(run)
    s.setText('x'); vi.advanceTimersByTime(250); await flush()
    expect(await s.submit()).toEqual({ kind: 'hit', hit: hit('own') })
    const r2 = vi.fn<SearchRun>().mockResolvedValue(answer([], [hit('c1', 'catalog')]))
    const s2 = createSearch(r2)
    s2.setText('x'); vi.advanceTimersByTime(250); await flush()
    expect(await s2.submit()).toEqual({ kind: 'hit', hit: hit('c1', 'catalog') })
  })
  it('pressed before the pause is over, it asks now and adds the answer for what is typed', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('bidad')
    const pending = s.submit()
    await flush()
    expect(g.calls).toHaveLength(1)
    g.calls[0].done(answer([], [hit('c1', 'catalog')]))
    expect(await pending).toEqual({ kind: 'hit', hit: hit('c1', 'catalog') })
    vi.advanceTimersByTime(1000)
    expect(g.calls).toHaveLength(1)
  })
  it('adds nothing when more was typed while it waited', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('bid')
    const pending = s.submit()
    await flush()
    s.setText('bidad')
    g.calls[0].done(answer([hit('old')], []))
    expect(await pending).toBeNull()
  })
  it('adds nothing when there are no hits, or the search failed', async () => {
    const run = vi.fn<SearchRun>().mockResolvedValue(answer([], []))
    const s = createSearch(run)
    s.setText('zzz'); vi.advanceTimersByTime(250); await flush()
    expect(await s.submit()).toBeNull()
    const bad = createSearch(() => Promise.reject(new Error('down')))
    bad.setText('zzz'); vi.advanceTimersByTime(250); await flush()
    expect(bad.view.value).toBe('failed')
    expect(await bad.submit()).toBeNull()
  })
  it('respects the chip: the top of what is shown', async () => {
    const run = vi.fn<SearchRun>().mockResolvedValue(answer([hit('own')], [hit('c1', 'catalog')]))
    const s = createSearch(run)
    s.setText('x'); vi.advanceTimersByTime(250); await flush()
    s.source.value = 'catalog'
    expect(await s.submit()).toEqual({ kind: 'hit', hit: hit('c1', 'catalog') })
  })
})

describe('search: groups and states', () => {
  it('shows "In your music" then "Private music db", each only when it has rows', async () => {
    const run = vi.fn<SearchRun>()
      .mockResolvedValueOnce(answer([hit('1')], [hit('c', 'catalog')]))
      .mockResolvedValueOnce(answer([], [hit('c', 'catalog')]))
    const s = createSearch(run)
    s.setText('a'); vi.advanceTimersByTime(250); await flush()
    expect(s.shown.value.map(g => g.label)).toEqual(['In your music', 'Private music db'])
    s.setText('ab'); vi.advanceTimersByTime(250); await flush()
    expect(s.shown.value.map(g => g.label)).toEqual(['Private music db'])
  })
  it('says why the private music db has nothing, with the exact sentences', async () => {
    const run = vi.fn<SearchRun>()
      .mockResolvedValueOnce(answer([hit('1')], [], 'unavailable'))
      .mockResolvedValueOnce(answer([], [], 'rate-limited'))
      .mockResolvedValueOnce(answer([hit('1')], [], 'absent'))
    const s = createSearch(run)
    s.setText('a'); vi.advanceTimersByTime(250); await flush()
    expect(s.notice.value).toBe("The private music db isn't available on this server right now")
    expect(s.shown.value).toHaveLength(1)
    s.setText('ab'); vi.advanceTimersByTime(250); await flush()
    expect(s.notice.value).toBe('Searching too fast, try again in a moment.')
    s.setText('abc'); vi.advanceTimersByTime(250); await flush()
    expect(s.notice.value).toBe('')
  })
  it('reads a refused request (429) as rate limited', async () => {
    const s = createSearch(() => Promise.reject(Object.assign(new Error('x'), { status: 429 })))
    s.setText('a'); vi.advanceTimersByTime(250); await flush()
    expect(s.view.value).toBe('results')
    expect(s.notice.value).toBe('Searching too fast, try again in a moment.')
  })
})

describe('chips, placeholder and the artist line', () => {
  it('draws chips from musicSources: All plus one per source that is not your library, none when there is none', () => {
    expect(sourceChips(null)).toEqual([])
    expect(sourceChips({ sources: ['library'] })).toEqual([])
    expect(sourceChips({ sources: ['library', 'catalog', 'other-a', 'other-b'] }).map(c => c.label)).toEqual(['All', 'Private music db', 'other-a', 'other-b'])
    expect(sourceChips({ sources: ['library', 'other-a', 'other-b'] }).map(c => c.label)).toEqual(['All', 'other-a', 'other-b'])
  })
  it('names only the source this phase offers; another one reads as its id', () => {
    expect(Object.keys(SOURCE_LABELS)).toHaveLength(1)
    expect(SOURCE_LABELS.catalog).toBe('Private music db')
  })
  it('draws none with one outside source: your music and the private music db (screen C) has no chips', () => {
    expect(sourceChips({ sources: ['library', 'catalog'] })).toEqual([])
    expect(sourceChips({ sources: ['library', 'other-a'] })).toEqual([])
  })
  it('words the placeholder by whether the private music db is a source', () => {
    expect(placeholderFor({ sources: ['library', 'catalog'] })).toBe('Search the private music db or paste a link')
    expect(placeholderFor({ sources: ['library'] })).toBe('Search your music or paste a link')
    expect(placeholderFor(null)).toBe('Search your music or paste a link')
  })
  it('adds the source to the artist line only while chips show', () => {
    expect(artistLine(hit('1', 'catalog'), true)).toBe('A · Private music db')
    expect(artistLine(hit('1'), true)).toBe('A · Your music')
    expect(artistLine(hit('1', 'catalog'), false)).toBe('A')
    expect(artistLine(hit('1', 'library', { artist: null }), false)).toBe('')
  })
})

describe('bold words', () => {
  it('cuts the text at the typed words, case-insensitively, as plain parts', () => {
    expect(highlightParts('Mohammad Reza Shajarian', 'shajarian reza')).toEqual([
      { text: 'Mohammad ', bold: false }, { text: 'Reza', bold: true },
      { text: ' ', bold: false }, { text: 'Shajarian', bold: true },
    ])
  })
  it('takes ( + * . and friends literally and never throws', () => {
    expect(highlightParts('C++ (live) a.b', 'c++ (live')).toEqual([
      { text: 'C++', bold: true }, { text: ' ', bold: false }, { text: '(live', bold: true }, { text: ') a.b', bold: false },
    ])
    expect(() => highlightParts('x', '*')).not.toThrow()
    expect(highlightParts('a.b axb', 'a.b')).toEqual([{ text: 'a.b', bold: true }, { text: ' axb', bold: false }])
  })
  it('returns the text whole when nothing is typed, and nothing for no text', () => {
    expect(highlightParts('Bidad', '  ')).toEqual([{ text: 'Bidad', bold: false }])
    expect(highlightParts('', 'x')).toEqual([])
  })
  it('keeps markup as text: nothing in a part is ever HTML', () => {
    expect(highlightParts('<b>x</b>', 'x').map(p => p.text).join('')).toBe('<b>x</b>')
  })
})

describe('"added" sentence and landing', () => {
  it('words ordinals', () => {
    expect([1, 2, 3, 4, 7, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '7th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th'])
  })
  it('says the place only when it is known', () => {
    expect(addedText('Bidad', 'Chill', 7)).toBe('Bidad added · 7th in Chill')
    expect(addedText('Bidad', 'Chill', null)).toBe('Bidad added to Chill')
  })
  const e = (id: string, ref: string | null, addedBy = 'me', kind = 'catalog') => ({ id, ref, addedBy, kind })
  it('finds what I added by its new entry, with its place; an old entry or someone else is not it', () => {
    const before = entryIds({ now: e('n', 'a'), queue: [e('q1', 'b')] })
    const ch = { now: e('n', 'a'), queue: [e('q1', 'b'), e('q2', 'x', 'them'), e('q3', 'b')] }
    expect(findAdded(ch, before, { ref: 'b', kind: 'catalog' }, 'me')).toMatchObject({ position: 3 })
    expect(findAdded({ now: ch.now, queue: [e('q1', 'b')] }, before, { ref: 'b', kind: 'catalog' }, 'me')).toBeNull()
  })
  it('knows an add that went straight to now, and a link by kind', () => {
    const before = new Set<string>()
    expect(findAdded({ now: e('n', 'a'), queue: [] }, before, { ref: 'a', kind: 'catalog' }, 'me')).toMatchObject({ position: null })
    expect(findAdded({ now: null, queue: [e('q', null, 'me', 'link')] }, before, { ref: null, kind: 'link' }, 'me')).toMatchObject({ position: 1 })
  })
})

describe('heart: the four branches, keyed on now.ref', () => {
  it('catalog song: save and like by its ref', () => {
    expect(heartPlan({ kind: 'catalog', ref: 'c9', addedBy: 'x' }, 'me')).toEqual({ kind: 'catalog', ref: 'c9' })
  })
  it('link: import its url', () => {
    expect(heartPlan({ kind: 'link', ref: null, url: 'https://x.test/1', addedBy: 'x' }, 'me')).toEqual({ kind: 'link', url: 'https://x.test/1' })
  })
  it('my own upload: like it; another member\'s upload: no heart', () => {
    expect(heartPlan({ kind: 'library', ref: 't1', addedBy: 'me' }, 'me')).toEqual({ kind: 'library', ref: 't1' })
    expect(heartPlan({ kind: 'library', ref: 't1', addedBy: 'them' }, 'me')).toBeNull()
  })
  it('nothing playing, or an entry with no ref to key on: no heart', () => {
    expect(heartPlan(null, 'me')).toBeNull()
    expect(heartPlan({ kind: 'catalog', ref: null, addedBy: 'me' }, 'me')).toBeNull()
    expect(heartPlan({ kind: 'library', addedBy: 'me' }, 'me')).toBeNull()
  })

  const deps = (over: Partial<HeartDeps> = {}): HeartDeps => ({
    saveCatalog: vi.fn().mockResolvedValue({ id: 'lib1' }),
    likeTrack: vi.fn().mockResolvedValue({ id: 'lib1' }),
    importTrack: vi.fn().mockResolvedValue({ id: 'imp1' }),
    importError: () => '',
    ...over,
  })
  it('catalog branch calls saveCatalog(ref, true) and nothing else', async () => {
    const d = deps()
    expect(await pressHeart({ kind: 'catalog', ref: 'c9' }, false, null, d)).toEqual({ ok: true, liked: true, trackId: 'lib1' })
    expect(d.saveCatalog).toHaveBeenCalledWith('c9', true)
    expect(d.likeTrack).not.toHaveBeenCalled()
  })
  it('link branch imports the url, then likes the new track', async () => {
    const d = deps()
    expect(await pressHeart({ kind: 'link', url: 'https://x.test/1' }, false, null, d)).toMatchObject({ ok: true, liked: true })
    expect(d.importTrack).toHaveBeenCalledWith('https://x.test/1')
    expect(d.likeTrack).toHaveBeenCalledWith('imp1', true)
  })
  it('library branch likes the track by its ref', async () => {
    const d = deps()
    expect(await pressHeart({ kind: 'library', ref: 't1' }, false, null, d)).toMatchObject({ ok: true })
    expect(d.likeTrack).toHaveBeenCalledWith('t1', true)
    expect(d.saveCatalog).not.toHaveBeenCalled()
  })
  it('a full library is a refusal with the server\'s own message', async () => {
    const d = deps({ saveCatalog: vi.fn().mockRejectedValue({ status: 413, message: 'Your library is full.' }) })
    expect(await pressHeart({ kind: 'catalog', ref: 'c9' }, false, null, d)).toEqual({ ok: false, message: 'Your library is full.' })
  })
  it('a refused import says why and likes nothing', async () => {
    const d = deps({ importTrack: vi.fn().mockResolvedValue(null), importError: () => 'That link cannot be imported.' })
    expect(await pressHeart({ kind: 'link', url: 'https://x.test/1' }, false, null, d)).toEqual({ ok: false, message: 'That link cannot be imported.' })
    expect(d.likeTrack).not.toHaveBeenCalled()
  })
  it('a refused like after an import is a refusal too', async () => {
    const d = deps({ likeTrack: vi.fn().mockRejectedValue({ message: 'No.' }) })
    expect(await pressHeart({ kind: 'link', url: 'https://x.test/1' }, false, null, d)).toEqual({ ok: false, message: 'No.' })
  })
  it('taking the heart off likes the saved track false; without a known track it refuses', async () => {
    const d = deps()
    expect(await pressHeart({ kind: 'catalog', ref: 'c9' }, true, 'lib1', d)).toEqual({ ok: true, liked: false, trackId: 'lib1' })
    expect(d.likeTrack).toHaveBeenCalledWith('lib1', false)
    expect(await pressHeart({ kind: 'catalog', ref: 'c9' }, true, null, deps())).toMatchObject({ ok: false })
    const d2 = deps()
    await pressHeart({ kind: 'library', ref: 't1' }, true, null, d2)
    expect(d2.likeTrack).toHaveBeenCalledWith('t1', false)
  })

})

describe('heart: knowing a saved song', () => {
  const track = (over: Partial<LibTrack>): LibTrack => ({
    id: 't', title: 'Bidad', artist: 'Homayoun', album: '', durationSec: 0, bytes: 0, cover: null, coverPath: null,
    source: 'catalog', scan: 'skipped', likedAt: '2026-12-01T00:00:00Z', createdAt: '', ...over,
  })
  it('reads a catalog id out of a cover path, decoded, and nothing from any other path', () => {
    expect(catalogIdFromPath('/music/cover/catalog/abc123')).toBe('abc123')
    expect(catalogIdFromPath('/music/cover/catalog/a%2Fb%20c')).toBe('a/b c')
    expect(catalogIdFromPath('/music/cover/other/abc')).toBeNull()
    expect(catalogIdFromPath(null)).toBeNull()
    expect(catalogIdFromPath('/music/cover/catalog/')).toBeNull()
  })
  it('knows a saved catalog song by its id, never by title: another recording with the same words is not it', () => {
    const tracks = [track({ id: 'lib1', coverPath: '/music/cover/catalog/c9' }), track({ id: 'lib2', coverPath: '/music/cover/catalog/c7' })]
    expect(savedTrackOf({ kind: 'catalog', ref: 'c9' }, tracks, new Map())).toMatchObject({ id: 'lib1', likedAt: '2026-12-01T00:00:00Z' })
    expect(savedTrackOf({ kind: 'catalog', ref: 'c1' }, tracks, new Map())).toBeNull()
  })
  it('knows a link song by the sourceUrl of a library song, so a second heart does not import again', () => {
    const tracks = [track({ id: 'up', source: 'link', sourceUrl: 'https://x.test/1', likedAt: null })]
    expect(savedTrackOf({ kind: 'link', url: 'https://x.test/1' }, tracks, new Map())).toMatchObject({ id: 'up', likedAt: null })
    expect(savedTrackOf({ kind: 'link', url: 'https://x.test/2' }, tracks, new Map())).toBeNull()
  })
  it('falls back to what this session saved, even when the library list does not hold it (a filtered search)', () => {
    expect(savedTrackOf({ kind: 'catalog', ref: 'c9' }, [], saves(['catalog:c9', 'lib1']))).toMatchObject({ id: 'lib1', likedAt: null, liked: true })
    expect(savedTrackOf({ kind: 'link', url: 'u' }, [], saves(['link:u', 'imp']))).toMatchObject({ id: 'imp', likedAt: null })
  })
  it('a library song is its own id', () => {
    expect(savedTrackOf({ kind: 'library', ref: 'up' }, [track({ id: 'up', likedAt: null })], new Map())).toMatchObject({ id: 'up', likedAt: null })
    expect(savedTrackOf({ kind: 'library', ref: 'up' }, [], new Map())).toMatchObject({ id: 'up', likedAt: null })
  })
  it('a link song that is already kept is liked, not imported again', async () => {
    const d = { saveCatalog: vi.fn(), likeTrack: vi.fn().mockResolvedValue({ id: 'up' }), importTrack: vi.fn(), importError: () => '' }
    expect(await pressHeart({ kind: 'link', url: 'u' }, false, 'up', d)).toMatchObject({ ok: true, liked: true })
    expect(d.importTrack).not.toHaveBeenCalled()
    expect(d.likeTrack).toHaveBeenCalledWith('up', true)
  })
  it('what a hit is waited for as: a saved private music db song is queued under its catalog id', () => {
    expect(wantOf(hit('c1', 'catalog'))).toEqual({ ref: 'c1', kind: 'catalog' })
    expect(wantOf(hit('lib1', 'library', { coverPath: '/music/cover/catalog/c9' }))).toEqual({ ref: 'c9', kind: 'catalog' })
    expect(wantOf(hit('up', 'library'))).toEqual({ ref: 'up', kind: 'library' })
  })
})

const saves = (...e: [string, string][]) => new Map(e.map(([k, id]) => [k, { id, liked: true }]))

describe('heart: one song at a time', () => {
  const gate = () => {
    const calls: { plan: unknown; liked: boolean; known: string | null; done: (r: unknown) => void }[] = []
    const send = (plan: unknown, liked: boolean, known: string | null) => new Promise<never>(res => { calls.push({ plan, liked, known, done: r => res(r as never) }) })
    return { calls, send: send as never }
  }
  const mk = () => {
    const g = gate()
    const refused: string[] = []
    const t = createHeartTracker(g.send, m => refused.push(m), { store: new Map(), memory: new Map(), gone: new Set() })
    return { g, t, refused }
  }
  const plan = { kind: 'catalog' as const, ref: 'c9' }
  const kept = (t: ReturnType<typeof createHeartTracker>) => !!savedTrackOf(plan, [], t.memory, new Set())?.liked
  const ok = (liked: boolean, trackId = 'lib1') => ({ ok: true, liked, trackId })

  it('fills at once and the answer belongs to the entry that was pressed, not the next song', async () => {
    const { g, t } = mk()
    const p = t.press('e1', plan, false, null)
    expect(t.displayed('e1', false)).toBe(true)
    expect(t.displayed('e2', false)).toBe(false)
    g.calls[0].done(ok(true)); await p
    expect(t.displayed('e2', false)).toBe(false)
    expect(t.displayed('e1', kept(t))).toBe(true)
  })
  it('a refusal puts the heart back on that entry only and says why', async () => {
    const { g, t, refused } = mk()
    const p = t.press('e1', plan, false, null)
    g.calls[0].done({ ok: false, message: 'Your library is full.' }); await p
    expect(t.displayed('e1', false)).toBe(false)
    expect(refused).toEqual(['Your library is full.'])
  })
  it('a second press while waiting is remembered and sent when the first answer is in, with the id the first returned', async () => {
    const { g, t } = mk()
    const p = t.press('e1', plan, false, null)
    void t.press('e1', plan, false, null)
    expect(t.displayed('e1', false)).toBe(false)
    expect(g.calls).toHaveLength(1)
    g.calls[0].done(ok(true, 'saved1')); await flush()
    expect(g.calls).toHaveLength(2)
    expect(g.calls[1]).toMatchObject({ liked: true, known: 'saved1' })
    g.calls[1].done(ok(false, 'saved1')); await flush(); await p
    expect(t.displayed('e1', kept(t))).toBe(false)
  })
  it('two presses that cancel out send nothing more', async () => {
    const { g, t } = mk()
    const p = t.press('e1', plan, false, null)
    void t.press('e1', plan, false, null)
    void t.press('e1', plan, false, null)
    g.calls[0].done(ok(true)); await p
    await Promise.resolve(); await Promise.resolve()
    expect(g.calls).toHaveLength(1)
    expect(t.displayed('e1', kept(t))).toBe(true)
  })
  it('un-hearing a song saved from here uses the id the save returned, not the library list', async () => {
    const { g, t } = mk()
    const p = t.press('e1', plan, false, null)
    g.calls[0].done(ok(true, 'saved1')); await p
    const q = t.press('e1', plan, kept(t), null)
    expect(g.calls[1]).toMatchObject({ liked: true, known: 'saved1' })
    g.calls[1].done(ok(false, 'saved1')); await q
  })
  it('remembers what it saved at module level for a later entry of the same song', async () => {
    const { g, t } = mk()
    const p = t.press('e1', plan, false, null)
    g.calls[0].done(ok(true, 'saved1')); await p
    expect(savedTrackOf(plan, [], t.memory)).toMatchObject({ id: 'saved1', liked: true })
  })
})

describe('Enter, one add per press', () => {
  it('ignores a held key and composition', () => {
    expect(enterAllowed({ repeat: false, isComposing: false }, false)).toBe(true)
    expect(enterAllowed({ repeat: true }, false)).toBe(false)
    expect(enterAllowed({ isComposing: true }, false)).toBe(false)
    expect(enterAllowed({}, true)).toBe(false)
  })
  it('a second submit while the first still waits adds nothing', async () => {
    const g = gated()
    const s = createSearch(g.run)
    s.setText('bidad')
    const first = s.submit()
    const second = await s.submit()
    expect(second).toBeNull()
    await flush()
    g.calls[0].done(answer([hit('1')], []))
    expect(await first).toMatchObject({ kind: 'hit' })
    expect(g.calls).toHaveLength(1)
  })
})

describe('landing: each toast names its own entry', () => {
  const e = (id: string, ref: string | null, addedBy = 'me', kind = 'catalog') => ({ id, ref, addedBy, kind })
  it('names the entry found, so Undo can remove it', () => {
    expect(findAdded({ now: null, queue: [e('q1', 'a')] }, new Set(), { ref: 'a', kind: 'catalog' }, 'me')).toEqual({ position: 1, entryId: 'q1' })
  })
  it('skips an entry another toast already claimed, so two quick adds of one song do not both say 1st', () => {
    const ch = { now: null, queue: [e('q1', 'a'), e('q2', 'a')] }
    const claimed = new Set<string>()
    const first = findAdded(ch, new Set(), { ref: 'a', kind: 'catalog' }, 'me', claimed)
    claimed.add(first!.entryId)
    const second = findAdded(ch, new Set(), { ref: 'a', kind: 'catalog' }, 'me', claimed)
    expect(first).toEqual({ position: 1, entryId: 'q1' })
    expect(second).toEqual({ position: 2, entryId: 'q2' })
  })
})

describe('a library search with no channel', () => {
  it('names a new channel as /play does: the person\'s name, at most 32 characters, never the song', () => {
    expect(newChannelName('Sam')).toBe("Sam's music")
    expect(newChannelName('A very long display name that goes on')).toHaveLength(32)
  })
  it('a link goes into the channel, starts one in a call, or is saved with no call', () => {
    expect(linkPlan({ hasChannel: true, inCall: true })).toBe('queue')
    expect(linkPlan({ hasChannel: false, inCall: true })).toBe('create')
    expect(linkPlan({ hasChannel: false, inCall: false })).toBe('import')
  })
  it('words the line over the field for each', () => {
    expect(linkNote('queue')).toBe('Press Enter to add this link')
    expect(linkNote('import')).toBe('Press Enter to save this link to your music')
    expect(linkNote('create')).toBe('Press Enter to start a channel with this link')
  })
})

describe('Escape: the innermost layer first', () => {
  const ev = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn() })
  it('with text it clears, swallows the event, and the panel stays', () => {
    const e = ev(); const clear = vi.fn()
    handleEscape(e, 'bid', clear)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(e.stopPropagation).toHaveBeenCalled()
  })
  it('a text of only spaces counts as text', () => {
    const e = ev(); const clear = vi.fn()
    handleEscape(e, '  ', clear)
    expect(clear).toHaveBeenCalled()
  })
  it('with the field empty it lets the event through untouched, so the panel closes', () => {
    const e = ev(); const clear = vi.fn()
    handleEscape(e, '', clear)
    expect(clear).not.toHaveBeenCalled()
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(e.stopPropagation).not.toHaveBeenCalled()
    expect(escapeStep('')).toBe('pass')
  })
  it('clearing through the step brings the idle view back (both steps in order)', () => {
    const s = createSearch(async () => answer([hit('1')], []))
    s.setText('a')
    handleEscape(ev(), s.text.value, () => s.setText(''))
    expect(s.view.value).toBe('idle')
    const e2 = ev()
    handleEscape(e2, s.text.value, () => s.setText(''))
    expect(e2.stopPropagation).not.toHaveBeenCalled()
  })
})

describe('heart: one rule (a wish on its way, else the loaded library, else what was saved here)', () => {
  const mk = () => {
    const calls: { liked: boolean; known: string | null; done: (r: unknown) => void }[] = []
    const send = ((_p: unknown, liked: boolean, known: string | null) => new Promise(res => { calls.push({ liked, known, done: res as never }) })) as never
    const refused: string[] = []
    const store = new Map(); const memory = new Map(); const gone = new Set<string>()
    const t = createHeartTracker(send, m => refused.push(m), { store, memory, gone })
    /** What the card draws: the library when it holds the song, else the save memory. */
    const shown = (tracks: LibTrack[] = []) => t.displayed('e1', !!savedTrackOf(plan, tracks, memory, gone)?.liked)
    const press = (tracks: LibTrack[] = []) => {
      const saved = savedTrackOf(plan, tracks, memory, gone)
      return t.press('e1', plan, !!saved?.liked, saved?.id ?? null)
    }
    return { calls, t, store, memory, gone, shown, press, refused }
  }
  const plan = { kind: 'catalog' as const, ref: 'c9' }
  const ok = (liked: boolean, trackId = 'lib1') => ({ ok: true, liked, trackId })
  const row = (likedAt: string | null, id = 'lib1') => ({ id, coverPath: '/music/cover/catalog/c9', likedAt }) as unknown as LibTrack
  const save = async (h: ReturnType<typeof mk>) => { const p = h.press(); h.calls[h.calls.length - 1].done(ok(true)); await p }

  it('the library\'s state wins when it shows the song; a filtered list leaves what was saved', async () => {
    const h = mk(); await save(h)
    expect(h.shown([row(null)])).toBe(false)
    expect(h.shown([])).toBe(true)
  })
  it('a change the library shows is what is kept once the list filters the song away', async () => {
    const h = mk(); await save(h)
    refreshSaves([row(null)], h.memory)
    expect(h.shown([])).toBe(false)
  })
  it('a song deleted in the app is forgotten: the heart empties and the next press saves fresh', async () => {
    const h = mk(); await save(h)
    forgetTrack('lib1', h.memory, h.gone)
    expect(h.shown([])).toBe(false)
    void h.press()
    expect(h.calls[1]).toMatchObject({ liked: false, known: null })
  })
  it('a "no such track" answer forgets the id, even while a stale list still holds it', async () => {
    const h = mk(); const stale = [row('2026-12-01T00:00:00Z')]
    const p = h.press(stale)
    h.calls[0].done({ ok: false, message: 'No such track.', gone: 'lib1' }); await p
    expect(h.refused).toEqual(['No such track.'])
    expect(h.shown(stale)).toBe(false)
    void h.press(stale)
    expect(h.calls[1]).toMatchObject({ liked: false, known: null })
  })
  it('an unfiltered load that lacks the song forgets it; one asked before the save does not', async () => {
    const h = mk()
    const early = snapshotSaves(h.memory)
    await save(h)
    early([])
    expect(h.shown([])).toBe(true)
    snapshotSaves(h.memory)([row(null)])
    expect(h.memory.size).toBe(1)
    snapshotSaves(h.memory)([])
    expect(h.shown([])).toBe(false)
  })
  it('another account: everything goes, and an answer to the old account\'s press is dropped', async () => {
    const h = mk()
    const p = h.press()
    forgetAll(h.store, h.memory, h.gone)
    expect(h.shown([])).toBe(false)
    h.calls[0].done(ok(true)); await p
    expect(h.memory.size).toBe(0)
    expect(h.shown([])).toBe(false)
    const q = h.press()
    forgetAll(h.store, h.memory, h.gone)
    h.calls[1].done({ ok: false, message: 'full' }); await q
    expect(h.refused).toEqual([])
  })
  it('savedTrackOf says whether the library list holds the song', () => {
    expect(savedTrackOf(plan, [row(null)], new Map())).toMatchObject({ id: 'lib1', inLibrary: true, liked: false })
    expect(savedTrackOf(plan, [], saves(['catalog:c9', 'lib1']))).toMatchObject({ id: 'lib1', inLibrary: false, liked: true })
  })
  it('a 404 on a heart names the dead id', async () => {
    const d = { saveCatalog: vi.fn(), likeTrack: vi.fn().mockRejectedValue(Object.assign(new Error('No such track.'), { status: 404 })), importTrack: vi.fn(), importError: () => '' }
    expect(await pressHeart(plan, true, 'lib1', d)).toEqual({ ok: false, message: 'No such track.', gone: 'lib1' })
  })
})

describe('whose refusal the card shows', () => {
  it('every refusal for its own channel, unless a search owns it', () => {
    expect(cardShowsRefusal('No.', 'c1', 'c1', null)).toBe(true)
    expect(cardShowsRefusal('No.', 'c1', 'c1', 'card')).toBe(true)
    expect(cardShowsRefusal('No.', 'c1', 'c1', 3)).toBe(false)
    expect(cardShowsRefusal('No.', 'c2', 'c1', 'card')).toBe(false)
  })
  it('one that names no channel is the card\'s only when the card sent', () => {
    expect(cardShowsRefusal('No.', null, 'c1', 'card')).toBe(true)
    expect(cardShowsRefusal('No.', null, 'c1', null)).toBe(false)
    expect(cardShowsRefusal('', 'c1', 'c1', null)).toBe(false)
  })
})

describe('one pending send per link', () => {
  it('an import is held until its own answer, however long that takes', () => {
    const g = createSendGuard()
    const t = g.begin('import u')
    expect(t).not.toBeNull()
    vi.advanceTimersByTime(10 * 60_000)
    expect(g.begin('import u')).toBeNull()
    g.end('import u', t!)
    expect(g.begin('import u')).not.toBeNull()
  })
  it('a corrected link goes; the same link waits', () => {
    const g = createSendGuard()
    g.begin('u1')
    expect(g.begin('u2')).not.toBeNull()
    expect(g.begin('u1')).toBeNull()
  })
  it('lets go by itself only for a send that may get no answer; an old end never frees a newer send', () => {
    const g = createSendGuard()
    const t = g.begin('u', { timeoutMs: 6000 })
    vi.advanceTimersByTime(5999)
    expect(g.begin('u')).toBeNull()
    vi.advanceTimersByTime(1)
    expect(g.begin('u')).not.toBeNull()
    g.end('u', t!)
    expect(g.begin('u')).toBeNull()
  })
  it('a refusal releases that sender\'s channel sends, never an import', () => {
    const g = createSendGuard()
    const stopped = vi.fn()
    g.begin('q u', { by: 4, timeoutMs: 6000, onRefused: stopped })
    g.begin('import u')
    g.refused(5)
    expect(g.begin('q u')).toBeNull()
    g.refused(4)
    expect(stopped).toHaveBeenCalledTimes(1)
    expect(g.begin('q u')).not.toBeNull()
    expect(g.begin('import u')).toBeNull()
  })
})

describe('a refusal belongs to the send it answers', () => {
  it('goes to the instance that sent last, if it arrives soon after', () => {
    const r = createRefusals(() => now)
    let now = 1000
    r.sent(7); now = 1500; r.arrived()
    expect(r.owner.value).toBe(7)
    expect(r.ownedBySearch()).toBe(true)
  })
  it('a refusal nobody sent (chat /play, the mini player) belongs to no one, also long after a send', () => {
    let now = 1000
    const r = createRefusals(() => now)
    r.arrived()
    expect(r.owner.value).toBeNull()
    r.sent(7); now = 1000 + 7000; r.arrived()
    expect(r.owner.value).toBeNull()
  })
  it('the card is an owner too, and is never a search', () => {
    const r = createRefusals(() => 0)
    r.sent('card'); r.arrived()
    expect(r.owner.value).toBe('card')
    expect(r.ownedBySearch()).toBe(false)
  })
  it('a new instance never inherits an old refusal, and a closed one lets go of it', () => {
    const r = createRefusals(() => 0)
    r.sent(1); r.arrived()
    expect(r.owner.value === 2).toBe(false)
    r.release(1)
    expect(r.owner.value).toBeNull()
    expect(r.ownedBySearch()).toBe(false)
  })
  it('clearing the error forgets the owner', () => {
    const r = createRefusals(() => 0)
    r.sent(1); r.arrived(); r.cleared()
    expect(r.owner.value).toBeNull()
  })
})

describe('Undo', () => {
  it('is offered only for an entry in Up next, never for one that went straight to now', () => {
    expect(undoable({ position: 3, entryId: 'q' })).toBe(true)
    expect(undoable({ position: null, entryId: 'n' })).toBe(false)
  })
})

describe('heart: one song, one heart on every surface', () => {
  const libHit = hit('lib9', 'library', { coverPath: '/music/cover/catalog/c9' })
  const catHit = hit('c9', 'catalog')
  const card = { kind: 'catalog', ref: 'c9' } as const
  const deps = () => ({
    saveCatalog: vi.fn(async () => ({ id: 'lib9' })),
    likeTrack: vi.fn(async (id: string, _on: boolean) => ({ id })),
    importTrack: vi.fn(async () => ({ id: 'imp' })),
    importError: () => '',
  })
  const tracker = (d: HeartDeps) => {
    const memory = new Map<string, { id: string; liked: boolean }>()
    const t = createHeartTracker((p, was, known) => pressHeart(p, was, known, d), () => {}, { store: new Map(), memory, gone: new Set() })
    return { t, memory }
  }
  /** The loaded list is filtered and holds neither row. */
  const read = (h: Hit, memory: Map<string, { id: string; liked: boolean }>) => hitHeart(h, [], memory, new Set())

  it('saved from a catalog row, the library-hit row of the same song reads liked', async () => {
    const d = deps()
    const { t, memory } = tracker(d)
    const h = read(catHit, memory)
    await t.press('catalog:c9', h.plan, h.liked, h.known)
    expect(read(libHit, memory)).toMatchObject({ liked: true, known: 'lib9' })
  })
  it('hearted in the card, the library-hit row reads liked, and the reverse', async () => {
    const d = deps()
    const { t, memory } = tracker(d)
    await t.press('e1', card, false, null)
    expect(read(libHit, memory).liked).toBe(true)
    const h = read(libHit, memory)
    await t.press('library:lib9', h.plan, h.liked, h.known)
    expect(savedTrackOf(card, [], memory, new Set())?.liked).toBe(false)
  })
  it('un-hearting the library-hit row with a filtered list sends one PATCH for its own id', async () => {
    const d = deps()
    const { t, memory } = tracker(d)
    await t.press('e1', card, false, null)
    const h = read(libHit, memory)
    await t.press('library:lib9', h.plan, h.liked, h.known)
    expect(d.likeTrack.mock.calls).toEqual([['lib9', false]])
    expect(d.saveCatalog).toHaveBeenCalledTimes(1)
  })
  it('a library hit is the known id of its own song, even with nothing saved here', () => {
    expect(read(libHit, new Map())).toEqual({ plan: card, liked: false, known: 'lib9' })
    expect(read(catHit, new Map())).toEqual({ plan: card, liked: false, known: null })
    expect(read(hit('up'), new Map())).toEqual({ plan: { kind: 'library', ref: 'up' }, liked: false, known: 'up' })
  })
  it('a link hearted in the card reads liked in its library-hit row', async () => {
    const d = deps()
    const { t, memory } = tracker(d)
    await t.press('e2', { kind: 'link', url: 'https://x.test/1' }, false, null)
    expect(read(hit('imp'), memory).liked).toBe(true)
  })
})

describe('the chat note never takes a refusal away from the card', () => {
  /** The two watchers in their order: the shared one first (flush 'sync'), then the composer's note. */
  const world = () => {
    let at = 1
    const r = createRefusals(() => at)
    const win = createRefusalWindow(() => at)
    let note = ''
    return {
      r, win,
      wait: (ms: number) => { at += ms },
      refuse: (why: string) => { r.arrived(); if (win.accepts()) note = why },
      note: () => note,
      card: (why: string) => cardShowsRefusal(why, 'c1', 'c1', r.owner.value),
    }
  }
  it('a refused /play shows in the note and in the card: the note can be out of sight', () => {
    const w = world()
    w.win.open(); w.win.answered(); w.wait(100)
    w.refuse('Queue is full.')
    expect(w.note()).toBe('Queue is full.')
    expect(w.card('Queue is full.')).toBe(true)
    expect(Object.keys(w.r)).not.toContain('shownInChat')
  })
  it('4 s after a /play, with the note closed, the card shows it', () => {
    const w = world()
    w.win.open(); w.win.answered(); w.wait(4000)
    w.refuse('Remove refused.')
    expect(w.note()).toBe('')
    expect(w.card('Remove refused.')).toBe(true)
  })
  it('a search or the card keeps its own refusal while the note is open', () => {
    const w = world()
    w.win.open()
    w.r.sent(7); w.refuse('Too fast.')
    expect(w.r.owner.value).toBe(7)
    w.r.sent('card'); w.refuse('Too fast again.')
    expect(w.r.owner.value).toBe('card')
    expect(w.card('Too fast again.')).toBe(true)
  })
})

describe('picking several results', () => {
  it('a hit is keyed by where it is from and its id, so the same id in two groups is two rows', async () => {
    const { hitKey } = await import('../musicSearchLogic')
    expect(hitKey(hit('7', 'library'))).toBe('library:7')
    expect(hitKey(hit('7', 'catalog'))).toBe('catalog:7')
  })

  it('the order the rows are drawn in is every group in turn, hit by hit', async () => {
    const { shownKeys } = await import('../musicSearchLogic')
    const groups = [
      { id: 'library' as const, label: 'In your music', hits: [hit('1'), hit('2')] },
      { id: 'catalog' as const, label: 'Private music db', hits: [hit('1', 'catalog')] },
    ]
    expect(shownKeys(groups)).toEqual(['library:1', 'library:2', 'catalog:1'])
    expect(shownKeys([])).toEqual([])
  })

  it('the picked hits come back in that order, not the order they were clicked in', async () => {
    const { shownKeys, pickedHits } = await import('../musicSearchLogic')
    const groups = [{ id: 'library' as const, label: 'x', hits: [hit('1'), hit('2'), hit('3')] }]
    const picked = new Set(['library:3', 'library:1'])
    expect(pickedHits(groups, picked).map(h => h.id)).toEqual(['1', '3'])
    expect(shownKeys(groups)).toHaveLength(3)
  })

  it('Escape leaves picking first, then clears the text, and only then is the surround\'s', async () => {
    const { escapeLayer } = await import('../musicSearchLogic')
    expect(escapeLayer({ selecting: true, text: 'abc' })).toBe('selection')
    expect(escapeLayer({ selecting: true, text: '' })).toBe('selection')
    expect(escapeLayer({ selecting: false, text: 'abc' })).toBe('text')
    expect(escapeLayer({ selecting: false, text: '' })).toBe('pass')
  })
})
