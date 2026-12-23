import { describe, it, expect } from 'vitest'
import { musicNotices } from '../musicNotices'
import type { MusicChannelView, MusicEntryView } from '../useMusic'

const song = (id: string, over: Partial<MusicEntryView & { cover: string | null }> = {}) => ({
  id, kind: 'library' as const, title: 'Chera Rafti', artist: 'Homayoun Shajarian',
  durationSec: 200, addedBy: 'b', pinned: false, url: null, cover: null as string | null,
  elapsedMs: 0, ...over,
})

const chan = (over: Partial<MusicChannelView> = {}): MusicChannelView => ({
  id: 'c1', name: 'Chill', createdBy: 'u1', now: null, queue: [], queued: 0,
  listeners: ['me'], previous: false, shuffle: false, loop: 'off', fairOrder: true,
  control: 'listeners', vote: null, lastChange: null, ...over,
})

const people = [{ id: 'b', name: 'Bea' }, { id: 'me', name: 'Me' }]

describe('musicNotices', () => {
  it('announces the song that starts in your channel', () => {
    const prev = [chan({ now: song('e1', { title: 'Old' }) })]
    const next = [chan({ now: song('e2') })]
    expect(musicNotices(prev, next, 'c1', people)).toEqual([
      { text: 'Now playing in Chill · Chera Rafti · Homayoun Shajarian · added by Bea', image: null },
    ])
  })

  it('uses the cover as the image when there is one', () => {
    const prev = [chan()]
    const next = [chan({ now: song('e2', { cover: '/c.jpg' }) })]
    expect(musicNotices(prev, next, 'c1', people)[0].image).toBe('/c.jpg')
  })

  it('says "a link" for a song with no title, and drops empty segments', () => {
    const prev = [chan()]
    const next = [chan({ now: song('e2', { kind: 'link', title: null, artist: null }) })]
    expect(musicNotices(prev, next, 'c1', people)[0].text)
      .toBe('Now playing in Chill · a link · added by Bea')
    const stranger = [chan({ now: song('e3', { title: 'Solo', artist: null, addedBy: 'gone' }) })]
    expect(musicNotices(prev, stranger, 'c1', people)[0].text).toBe('Now playing in Chill · Solo')
  })

  it('says nothing on the first snapshot', () => {
    expect(musicNotices([], [chan({ now: song('e1') })], 'c1', people)).toEqual([])
  })

  it('says nothing for a channel you are not listening to', () => {
    const prev = [chan()]
    const next = [chan({ now: song('e1') })]
    expect(musicNotices(prev, next, 'other', people)).toEqual([])
    expect(musicNotices(prev, next, null, people)).toEqual([])
  })

  it('says nothing when a loop-song repeat keeps the same entry', () => {
    const prev = [chan({ now: song('e1'), loop: 'song' })]
    const next = [chan({ now: song('e1'), loop: 'song' })]
    expect(musicNotices(prev, next, 'c1', people)).toEqual([])
  })

  it('says "Skipped by vote" with the count, after the new song so it is the toast in front', () => {
    const prev = [chan({ now: song('e1'), vote: { voters: ['me'], needed: 2 } })]
    const next = [chan({
      now: song('e2'),
      lastChange: { why: 'vote', votes: 2, listeners: 4, failed: null },
    })]
    const out = musicNotices(prev, next, 'c1', people)
    expect(out.map(n => n.text)).toEqual([
      'Now playing in Chill · Chera Rafti · Homayoun Shajarian · added by Bea',
      'Skipped by vote · 2 of 4',
    ])
  })

  it('does not say "Skipped by vote" when the song ended during a vote', () => {
    const prev = [chan({ now: song('e1'), vote: { voters: ['me'], needed: 2 } })]
    const next = [chan({
      now: song('e2'),
      lastChange: { why: 'end', votes: 0, listeners: 4, failed: null },
    })]
    expect(musicNotices(prev, next, 'c1', people).map(n => n.text)).toEqual([
      'Now playing in Chill · Chera Rafti · Homayoun Shajarian · added by Bea',
    ])
  })

  it('does not say "Skipped by vote" when the adder skipped', () => {
    const prev = [chan({ now: song('e1') })]
    const next = [chan({
      now: song('e2'),
      lastChange: { why: 'skip', votes: 0, listeners: 4, failed: null },
    })]
    expect(musicNotices(prev, next, 'c1', people).map(n => n.text)).not.toContain('Skipped by vote · 0 of 4')
    expect(musicNotices(prev, next, 'c1', people)).toHaveLength(1)
  })

  it('shows the song that replaced it first, then the failure text last, with no image', () => {
    const prev = [chan({ now: song('e1') })]
    const next = [chan({
      now: song('e2'),
      lastChange: { why: 'failed', votes: 0, listeners: 1, failed: 'Could not play Old.' },
    })]
    const out = musicNotices(prev, next, 'c1', people)
    expect(out[0].text).toMatch(/^Now playing in Chill/)
    expect(out[1]).toEqual({ text: 'Could not play Old.', image: null })
  })

  it('does not repeat a failure toast for an unchanged state', () => {
    const lastChange = { why: 'failed' as const, votes: 0, listeners: 1, failed: 'Could not play Old.' }
    const v = [chan({ now: song('e2'), lastChange })]
    expect(musicNotices(v, v, 'c1', people)).toEqual([])
  })

  it('says nothing for a channel that is new in this snapshot', () => {
    const prev = [chan({ id: 'zz' })]
    const next = [chan({ id: 'zz' }), chan({ now: song('e1') })]
    expect(musicNotices(prev, next, 'c1', people)).toEqual([])
  })
})

describe('Autoplay', () => {
  const own = (id: string) => song(id, { kind: 'catalog', addedBy: null })
  const texts = (a: Partial<MusicChannelView>, b: Partial<MusicChannelView>, on: string | null = 'c1') =>
    musicNotices([chan(a)], [chan(b)], on, people).map(n => n.text)

  it('takes the person\'s place, and says what it goes on from after a person\'s song', () => {
    const autoplaySeed = 'Homayoun Shajarian'
    expect(texts({ now: song('e1') }, { now: own('p1'), autoplaySeed }))
      .toEqual(['Now playing in Chill · Chera Rafti · Homayoun Shajarian · Autoplay, songs like Homayoun Shajarian'])
    expect(texts({ now: own('p1'), autoplaySeed }, { now: own('p2'), autoplaySeed }))
      .toEqual(['Now playing in Chill · Chera Rafti · Homayoun Shajarian · Autoplay'])
    expect(texts({ now: song('e1') }, { now: own('p1') })[0]).toMatch(/ · Autoplay$/)
  })

  it('says once why it stopped, to people tuned in', () => {
    const quiet = { now: null, autoplayNote: 'ran-out' as const }
    expect(texts({ now: null }, quiet)).toEqual(['Autoplay ran out of songs'])
    expect(texts({ now: null }, { now: null, autoplayNote: 'no-answer' })).toEqual(['Autoplay stopped: no answer from the private music db'])
    expect(texts(quiet, quiet)).toEqual([])
    expect(texts({ now: null }, quiet, null)).toEqual([])
    expect(texts({ now: own('p1') }, { now: null, autoplayNote: 'idle' })).toEqual(['Autoplay stopped: nobody touched the music for 3 hours'])
    expect(texts(quiet, { now: null, autoplayNote: null })).toEqual([])
  })

  it('comes after a song that could not play, so it is the toast in front', () => {
    expect(texts({ now: own('p1') }, {
      now: null, autoplayNote: 'ran-out', lastChange: { why: 'failed', votes: 0, listeners: 0, failed: "Couldn't play X." },
    })).toEqual(["Couldn't play X.", 'Autoplay ran out of songs'])
  })
})
