/// <reference types="node" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MusicRooms, EMPTY_GRACE_MS, MAX_SEEK_SEC, HISTORY, RESTART_AFTER_MS } from '../sockets/musicState'
import { DEFAULT_CAPS } from '../utils/musicLimits'
import { DEFAULT_MUSIC_SETTINGS } from '../sockets/musicRules'
import type { MusicSettings } from '../sockets/musicRules'

const caps = { ...DEFAULT_CAPS, channelsPerCall: 3, channelsPerInstance: 4, queuePerChannel: 2 }
const ROOM = 'voice:abc'
const OTHER = 'voice:xyz'

let closed: string[]
const make = () => {
  closed = []
  return new MusicRooms(caps, (room, id) => closed.push(`${room}/${id}`), Date.now, () => false, {
    settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false }),
  })
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const idOf = (r: { ok: boolean; id?: string }) => {
  expect(r.ok).toBe(true)
  return r.id as string
}

describe('creating channels', () => {
  it('creates one and plays the first track immediately', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    const v = m.view(ROOM).channels
    expect(v).toHaveLength(1)
    expect(v[0].name).toBe('Chill')
    expect(v[0].now?.url).toBe('https://x/a.mp3')
    expect(m.get(ROOM, id)?.createdBy).toBe('ana')
  })

  it('does NOT make the creator a listener', () => {
    // Starting a channel and tuning into it are two decisions. If creating
    // auto-subscribed, the grace period below could never fire for a channel
    // nobody actually chose to hear.
    const m = make()
    m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(m.view(ROOM).channels[0].listeners).toEqual([])
  })

  it('refuses past the per-call cap', () => {
    const m = make()
    for (let i = 0; i < 3; i++) m.create(ROOM, `c${i}`, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    const r = m.create(ROOM, 'one too many', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(r.ok).toBe(false)
  })

  it('refuses past the instance cap even when this room has space', () => {
    const m = make()
    for (let i = 0; i < 3; i++) m.create(ROOM, `c${i}`, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(m.create(OTHER, 'first here', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ben').ok).toBe(true)   // 4th overall
    const r = m.create(OTHER, 'fifth', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ben')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('server')
  })

  it('counts channels across rooms, not just the one asked about', () => {
    const m = make()
    m.create(ROOM, 'a', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    m.create(OTHER, 'b', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ben')
    expect(m.channelsHere(ROOM)).toBe(1)
    expect(m.channelsEverywhere()).toBe(2)
  })
})

describe('queueing and skipping', () => {
  it('queues behind what is playing', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/1.mp3' }, 'ana'))
    expect(m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/2.mp3' }, 'ben').ok).toBe(true)
    const v = m.view(ROOM).channels[0]
    expect(v.now?.url).toBe('https://x/1.mp3')
    expect(v.queued).toBe(1)
  })

  it('refuses a full queue', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/1.mp3' }, 'ana'))
    expect(m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/2.mp3' }, 'ben').ok).toBe(true)
    expect(m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/3.mp3' }, 'ben').ok).toBe(true)
    expect(m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/4.mp3' }, 'ben').ok).toBe(false)
  })

  it('skip advances to the next track', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/1.mp3' }, 'ana'))
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/2.mp3' }, 'ben')
    const r = m.skip(ROOM, id)
    expect(r.ok).toBe(true)
    expect(r.now?.url).toBe('https://x/2.mp3')
    expect(m.view(ROOM).channels[0].queued).toBe(0)
  })

  it('skipping the last track leaves the channel open and silent', () => {
    // Not closed: a listener can see "nothing playing" and queue something.
    // Closing it under them would take the channel away mid-conversation
    // about what to play next.
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/1.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id)
    expect(m.skip(ROOM, id).now).toBeNull()
    expect(m.view(ROOM).channels).toHaveLength(1)
    expect(m.view(ROOM).channels[0].now).toBeNull()
  })

  it('refuses to queue or skip a channel that is gone', () => {
    const m = make()
    expect(m.queue(ROOM, 'nope', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana').ok).toBe(false)
    expect(m.skip(ROOM, 'nope').ok).toBe(false)
  })
})

describe('listening', () => {
  it('tunes a member in', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    expect(m.listen(ROOM, 'ana', id).ok).toBe(true)
    expect(m.view(ROOM).channels[0].listeners).toEqual(['ana'])
  })

  it('moves a member between channels rather than adding them to both', () => {
    const m = make()
    const a = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    const b = idOf(m.create(ROOM, 'Metal', { kind: 'link' as const, url: 'https://x/b.mp3' }, 'ben'))
    m.listen(ROOM, 'ana', a)
    m.listen(ROOM, 'ana', b)
    const v = m.view(ROOM).channels
    expect(v.find(c => c.id === a)!.listeners).toEqual([])
    expect(v.find(c => c.id === b)!.listeners).toEqual(['ana'])
  })

  it('null tunes out of everything', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id)
    expect(m.listen(ROOM, 'ana', null).ok).toBe(true)
    expect(m.view(ROOM).channels[0].listeners).toEqual([])
  })

  it('refuses a channel that is gone', () => {
    const m = make()
    expect(m.listen(ROOM, 'ana', 'nope').ok).toBe(false)
  })

  it('several members can share a channel', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id); m.listen(ROOM, 'ben', id)
    expect(m.view(ROOM).channels[0].listeners.sort()).toEqual(['ana', 'ben'])
  })
})

describe('the empty-channel grace period', () => {
  it('a channel nobody ever joined is torn down after the grace period', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    expect(m.closePending(ROOM, id)).toBe(true)
    vi.advanceTimersByTime(EMPTY_GRACE_MS + 10)
    expect(m.view(ROOM).channels).toHaveLength(0)
    expect(closed).toEqual([`${ROOM}/${id}`])
  })

  it('is cancelled the moment somebody listens', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id)
    expect(m.closePending(ROOM, id)).toBe(false)
    vi.advanceTimersByTime(EMPTY_GRACE_MS * 3)
    expect(m.view(ROOM).channels).toHaveLength(1)
  })

  it('does not tear down a channel somebody came back to inside the window', () => {
    // Switching channels, or riding out a blip, momentarily empties one.
    // Destroying it on the instant is the bug the call-end grace period
    // exists to prevent, one layer up.
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id)
    m.listen(ROOM, 'ana', null)
    expect(m.closePending(ROOM, id)).toBe(true)
    vi.advanceTimersByTime(EMPTY_GRACE_MS / 2)
    m.listen(ROOM, 'ana', id)
    vi.advanceTimersByTime(EMPTY_GRACE_MS * 2)
    expect(m.view(ROOM).channels).toHaveLength(1)
    expect(closed).toEqual([])
  })

  it('tears down after the window if nobody came back', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.listen(ROOM, 'ana', id)
    m.listen(ROOM, 'ana', null)
    vi.advanceTimersByTime(EMPTY_GRACE_MS + 10)
    expect(m.view(ROOM).channels).toHaveLength(0)
    expect(closed).toEqual([`${ROOM}/${id}`])
  })

  it('arms only once, so a flapping listener does not stack timers', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    for (let i = 0; i < 5; i++) { m.listen(ROOM, 'ana', id); m.listen(ROOM, 'ana', null) }
    vi.advanceTimersByTime(EMPTY_GRACE_MS + 10)
    expect(closed).toEqual([`${ROOM}/${id}`])   // exactly one teardown, not five
  })
})

describe('members leaving', () => {
  it('forget drops a member from every channel and names the rooms that changed', () => {
    const m = make()
    const a = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    const b = idOf(m.create(OTHER, 'Metal', { kind: 'link' as const, url: 'https://x/b.mp3' }, 'ben'))
    m.listen(ROOM, 'ana', a)
    m.listen(OTHER, 'ana', b)
    const touched = m.forget('ana')
    expect(touched.sort()).toEqual([ROOM, OTHER].sort())
    expect(m.view(ROOM).channels[0].listeners).toEqual([])
  })

  it('forget names no room when the member was listening to nothing', () => {
    const m = make()
    m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(m.forget('nobody')).toEqual([])
  })

  it('closeRoom tears everything down at once', () => {
    const m = make()
    const a = idOf(m.create(ROOM, 'a', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    const b = idOf(m.create(ROOM, 'b', { kind: 'link' as const, url: 'https://x/b.mp3' }, 'ana'))
    m.closeRoom(ROOM)
    expect(m.view(ROOM).channels).toHaveLength(0)
    expect(closed.sort()).toEqual([`${ROOM}/${a}`, `${ROOM}/${b}`].sort())
  })

  it('frees the room slot so a new channel can be made after teardown', () => {
    const m = make()
    for (let i = 0; i < 3; i++) m.create(ROOM, `c${i}`, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(m.create(ROOM, 'full', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana').ok).toBe(false)
    vi.advanceTimersByTime(EMPTY_GRACE_MS + 10)       // all three were empty
    expect(m.channelsEverywhere()).toBe(0)
    expect(m.create(ROOM, 'room again', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana').ok).toBe(true)
  })
})

describe('shutdown', () => {
  it('cancelAllCloses concludes nothing', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    m.cancelAllCloses()
    vi.advanceTimersByTime(EMPTY_GRACE_MS * 3)
    // The process is going away; a channel it stops tracking is not a channel
    // that ended. Same reasoning as cancelAllCallEnds.
    expect(closed).toEqual([])
    expect(m.view(ROOM).channels).toHaveLength(1)
    expect(m.get(ROOM, id)).toBeDefined()
  })
})

describe('what a listener is told', () => {
  // A listener used to be told a title, at best. These are the fields that
  // let the mini player and the call rail say what you are actually hearing.
  const lib = (title: string, extra: Partial<{ artist: string; durationSec: number; cover: string | null }> = {}) => ({
    kind: 'library' as const, trackId: 'a'.repeat(24), title,
    artist: extra.artist ?? 'Probe Band', durationSec: extra.durationSec ?? 200,
    cover: extra.cover ?? null,
  })
  let clock = 1_000_000
  const timed = () => new MusicRooms(caps, () => {}, () => clock)

  it('carries a library track\'s title, artist, length and cover', () => {
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', lib('Blue Monday', { cover: 'data:image/webp;base64,AAAA' }), 'ana'))
    const now = m.view(ROOM).channels.find(c => c.id === id)!.now!
    expect(now).toMatchObject({
      kind: 'library', title: 'Blue Monday', artist: 'Probe Band', durationSec: 200,
      cover: 'data:image/webp;base64,AAAA', url: null, addedBy: 'ana',
    })
  })

  it('says how far in as elapsed time, not as a timestamp', () => {
    // Elapsed is clock-skew-free: a client a minute fast still draws the bar
    // in the right place, because it only adds its own elapsed time to this.
    clock = 1_000_000
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', lib('One'), 'ana'))
    clock += 42_000
    expect(m.view(ROOM).channels.find(c => c.id === id)!.now!.elapsedMs).toBe(42_000)
  })

  it('starts the clock again when the next song begins', () => {
    clock = 1_000_000
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', lib('One'), 'ana'))
    m.queue(ROOM, id, lib('Two'), 'ben')
    clock += 90_000
    m.skip(ROOM, id)
    clock += 5_000
    const now = m.view(ROOM).channels.find(c => c.id === id)!.now!
    expect(now.title).toBe('Two')
    expect(now.elapsedMs).toBe(5_000)
  })

  it('lists the shared queue in order, with who added each song', () => {
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', lib('One'), 'ana'))
    m.queue(ROOM, id, lib('Two'), 'ben')
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/three.mp3' }, 'cy')
    const view = m.view(ROOM).channels.find(c => c.id === id)!
    expect(view.queue.map(q => [q.title, q.addedBy])).toEqual([['Two', 'ben'], [null, 'cy']])
    expect(view.queued).toBe(2)
  })

  it('never sends a cover for anything but the playing song', () => {
    // Covers are the heavy part of this broadcast, and it goes to everyone in
    // the call on every change. Only one per channel travels.
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', lib('One'), 'ana'))
    m.queue(ROOM, id, lib('Two', { cover: 'data:image/webp;base64,BBBB' }), 'ben')
    const queued = m.view(ROOM).channels.find(c => c.id === id)!.queue[0] as Record<string, unknown>
    expect(queued).not.toHaveProperty('cover')
  })

  it('a pasted link has no title and no length to show', () => {
    const m = timed()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana'))
    const now = m.view(ROOM).channels.find(c => c.id === id)!.now!
    expect(now).toMatchObject({ kind: 'link', title: null, durationSec: null, url: 'https://x/a.mp3' })
  })
})

describe('moving through a shared song', () => {
  // Anyone in a channel can move the song or play a queued one now. These
  // are the state halves; the socket tests cover who may ask.
  const lib = (title: string, durationSec = 200) => ({
    kind: 'library' as const, trackId: 'a'.repeat(24), title, artist: 'X', durationSec, cover: null,
  })
  const clockRooms = () => {
    let t = 1_000_000
    // Default caps: this file's own caps hold a queue of two, and play-now
    // needs a queue long enough to have a middle.
    const m = new MusicRooms({ ...DEFAULT_CAPS }, () => {}, () => t)
    return { m, tick: (ms: number) => { t += ms } }
  }

  it('gives every queued entry a stable id', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1'); m.queue(ROOM, id, lib('Three'), 'u2')
    const q = m.view(ROOM).channels[0].queue
    expect(q).toHaveLength(2)
    expect(new Set(q.map(e => e.id)).size).toBe(2)
    expect(q.every(e => typeof e.id === 'string' && e.id.length > 0)).toBe(true)
    // Stable: the same entry keeps its id from one view to the next.
    expect(m.view(ROOM).channels[0].queue[0].id).toBe(q[0].id)
  })

  it('seek moves the clock for everyone', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(10_000)
    const r = m.seek(ROOM, id, 120)
    expect(r.ok).toBe(true)
    expect(r.sec).toBe(120)
    expect(m.view(ROOM).channels[0].now?.elapsedMs).toBe(120_000)
  })

  it('seek clamps to the last second of a known length', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One', 200), 'u1'))
    expect(m.seek(ROOM, id, 999).sec).toBe(199)
  })

  it('seek floors to whole seconds', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    expect(m.seek(ROOM, id, 42.9).sec).toBe(42)
  })

  it('seek refuses nonsense, an idle channel and a missing one', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    for (const bad of [-1, Number.NaN, Infinity, '30', null, undefined, MAX_SEEK_SEC + 1]) {
      expect(m.seek(ROOM, id, bad).ok).toBe(false)
    }
    m.skip(ROOM, id)                         // queue empty: nothing playing now
    expect(m.seek(ROOM, id, 10).ok).toBe(false)
    expect(m.seek(ROOM, 'nope', 10).ok).toBe(false)
  })

  it('seek on a link has no end to clamp to', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'u1'))
    expect(m.seek(ROOM, id, 4000).sec).toBe(4000)
  })

  it('play now takes that entry out and keeps the rest in order', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    for (const t of ['Two', 'Three', 'Four']) m.queue(ROOM, id, lib(t), 'u1')
    const three = m.view(ROOM).channels[0].queue[1].id
    tick(50_000)
    const r = m.playNow(ROOM, id, three)
    expect(r.ok).toBe(true)
    const v = m.view(ROOM).channels[0]
    expect(v.now?.title).toBe('Three')
    expect(v.now?.elapsedMs).toBe(0)
    expect(v.queue.map(e => e.title)).toEqual(['Two', 'Four'])
  })

  it('play now refuses an entry that is gone', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    expect(m.playNow(ROOM, id, 'not-an-entry').ok).toBe(false)
    expect(m.playNow(ROOM, 'nope', 'x').ok).toBe(false)
  })
})

describe('whose state this is', () => {
  it('names its room, because it is sent to everyone in the server', () => {
    // A server's voice channels share one audience, so a listener in one
    // call receives every other call's music state too. The room is how a
    // client tells which one is its own.
    const m = make()
    m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/a.mp3' }, 'ana')
    expect(m.view(ROOM).room).toBe(ROOM)
    expect(m.view('voice:elsewhere')).toEqual({ room: 'voice:elsewhere', channels: [] })
  })
})

describe('a song that could not be played', () => {
  const lib = (title: string) => ({
    kind: 'library' as const, trackId: 'a'.repeat(24), title, artist: 'X', durationSec: 200, cover: null,
  })

  it("names the song in lastChange.failed, and says 'that link' when it has no title", () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'C', lib('Blue Monday'), 'u1'))
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'u1')
    m.queue(ROOM, id, lib(''), 'u1')
    m.ended(ROOM, id, { failed: true })
    expect(m.get(ROOM, id)!.lastChange).toEqual({ why: 'failed', votes: 0, listeners: 0, failed: "Couldn't play Blue Monday." })
    m.ended(ROOM, id, { failed: true })
    expect(m.get(ROOM, id)!.lastChange?.failed).toBe("Couldn't play that link.")
    m.ended(ROOM, id, { failed: true })
    expect(m.get(ROOM, id)!.lastChange?.failed).toBe("Couldn't play that link.")
  })

  it('every other change carries failed: null', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    m.ended(ROOM, id)
    expect(m.get(ROOM, id)!.lastChange).toEqual({ why: 'end', votes: 0, listeners: 0, failed: null })
  })
})

describe('going back in a shared channel', () => {
  // The same rule as your own player: "previous" past three seconds in
  // restarts the song; before that it goes to the one before.
  const lib = (title: string) => ({
    kind: 'library' as const, trackId: 'a'.repeat(24), title, artist: 'X', durationSec: 200, cover: null,
  })
  const clockRooms = () => {
    let t = 1_000_000
    const m = new MusicRooms({ ...DEFAULT_CAPS }, () => {}, () => t)
    return { m, tick: (ms: number) => { t += ms } }
  }
  const nowTitle = (m: MusicRooms) => m.view(ROOM).channels[0].now?.title
  const queueTitles = (m: MusicRooms) => m.view(ROOM).channels[0].queue.map(e => e.title)

  it('goes back to the song before, and puts this one first in the queue', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1'); m.queue(ROOM, id, lib('Three'), 'u1')
    m.skip(ROOM, id)                                   // now Two
    tick(1_000)
    const r = m.previous(ROOM, id)
    expect(r.ok).toBe(true)
    expect(r.restart).toBeFalsy()
    expect(nowTitle(m)).toBe('One')
    expect(queueTitles(m)).toEqual(['Two', 'Three'])
    expect(m.view(ROOM).channels[0].now?.elapsedMs).toBe(0)
  })

  it('past three seconds in, restarts the song instead', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    m.skip(ROOM, id)
    tick(RESTART_AFTER_MS + 1)
    const r = m.previous(ROOM, id)
    expect(r.restart).toBe(true)
    expect(nowTitle(m)).toBe('Two')
    expect(m.view(ROOM).channels[0].now?.elapsedMs).toBe(0)
    // History untouched: a second "previous" now goes back to One.
    expect(m.previous(ROOM, id).restart).toBeFalsy()
    expect(nowTitle(m)).toBe('One')
  })

  it('previousRestarts is true only past three seconds in, and respects a pause', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    expect(m.previousRestarts(ROOM, id)).toBe(false)
    tick(RESTART_AFTER_MS)
    expect(m.previousRestarts(ROOM, id)).toBe(false)   // exactly three seconds still steps back
    tick(1)
    expect(m.previousRestarts(ROOM, id)).toBe(true)
    expect(m.previousRestarts(ROOM, 'gone')).toBe(false)
    // Paused a second in and left for a minute: still at its start.
    const b = clockRooms()
    const id2 = idOf(b.m.create(ROOM, 'C', lib('One'), 'u1'))
    b.tick(1_000); b.m.pause(ROOM, id2); b.tick(60_000)
    expect(b.m.previousRestarts(ROOM, id2)).toBe(false)
  })

  it('queue answers with the entry it made', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    const r = m.queue(ROOM, id, lib('Two'), 'u1')
    expect(r.ok).toBe(true)
    expect(r.entryId).toBe(m.get(ROOM, id)!.queue[0].entryId)
    expect(m.queue(ROOM, 'gone', lib('Two'), 'u1').entryId).toBeUndefined()
  })

  it('refuses with nothing before and nothing to restart', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    const r = m.previous(ROOM, id)
    expect(r.ok).toBe(false)
    expect(m.previous(ROOM, 'nope').ok).toBe(false)
  })

  it('restarts a lone song past three seconds', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(10_000)
    expect(m.previous(ROOM, id).restart).toBe(true)
  })

  it('play now remembers what it replaced', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    m.playNow(ROOM, id, m.view(ROOM).channels[0].queue[0].id)
    m.previous(ROOM, id)
    expect(nowTitle(m)).toBe('One')
  })

  it('remembers at most HISTORY songs', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('S0'), 'u1'))
    for (let i = 1; i <= HISTORY + 5; i++) { m.queue(ROOM, id, lib(`S${i}`), 'u1'); m.skip(ROOM, id) }
    // The clock never moves, so every "previous" goes back rather than
    // restarting, until history runs out and it refuses.
    let back = 0
    while (back <= HISTORY + 10 && m.previous(ROOM, id).ok) back++
    expect(back).toBe(HISTORY)
  })

  it('says whether there is anything to go back to', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    expect(m.view(ROOM).channels[0].previous).toBe(false)
    m.queue(ROOM, id, lib('Two'), 'u1'); m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].previous).toBe(true)
  })
})

describe('pausing a shared song', () => {
  // One position per channel, so a pause is the room's, not one listener's.
  // These are the bookkeeping halves; the socket tests cover asking the
  // music service first and who may ask.
  const lib = (title: string, durationSec = 200) => ({
    kind: 'library' as const, trackId: 'a'.repeat(24), title, artist: 'X', durationSec, cover: null,
  })
  const clockRooms = (canPause = true) => {
    let t = 1_000_000
    const m = new MusicRooms({ ...DEFAULT_CAPS }, () => {}, () => t, () => canPause)
    return { m, tick: (ms: number) => { t += ms } }
  }
  const ch = (m: MusicRooms) => m.view(ROOM).channels[0]

  it('pause freezes elapsed', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(30_000)
    expect(m.pause(ROOM, id).ok).toBe(true)
    expect(ch(m).paused).toBe(true)
    expect(ch(m).now?.elapsedMs).toBe(30_000)
    tick(60_000)
    // A listener who looks a minute later still sees the point it stopped at.
    expect(ch(m).now?.elapsedMs).toBe(30_000)
  })

  it('resume continues from the frozen point', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(30_000)
    m.pause(ROOM, id)
    tick(60_000)
    expect(m.resume(ROOM, id).ok).toBe(true)
    expect(ch(m).paused).toBe(false)
    expect(ch(m).now?.elapsedMs).toBe(30_000)
    tick(5_000)
    expect(ch(m).now?.elapsedMs).toBe(35_000)
  })

  it('skip while paused plays the next song unpaused', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    tick(10_000)
    m.pause(ROOM, id)
    tick(10_000)
    m.skip(ROOM, id)
    expect(ch(m).now?.title).toBe('Two')
    expect(ch(m).paused).toBe(false)
    tick(2_000)
    expect(ch(m).now?.elapsedMs).toBe(2_000)
  })

  it('previous and play now start their song playing too', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1'); m.queue(ROOM, id, lib('Three'), 'u1')
    m.skip(ROOM, id)                                   // now Two
    m.pause(ROOM, id)
    m.previous(ROOM, id)                               // back to One
    expect(ch(m).now?.title).toBe('One')
    expect(ch(m).paused).toBe(false)

    m.pause(ROOM, id)
    const three = ch(m).queue.find(e => e.title === 'Three')!.id
    m.playNow(ROOM, id, three)
    expect(ch(m).now?.title).toBe('Three')
    expect(ch(m).paused).toBe(false)
    tick(1_000)
    expect(ch(m).now?.elapsedMs).toBe(1_000)
  })

  it('previous reads the frozen position, not the wall clock', () => {
    // Paused one second in and left for a minute: that is still the start
    // of the song, so "previous" goes back rather than restarting.
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    m.skip(ROOM, id)
    tick(1_000)
    m.pause(ROOM, id)
    tick(60_000)
    expect(m.previous(ROOM, id).restart).toBeFalsy()
    expect(ch(m).now?.title).toBe('One')
  })

  it('seek while paused stays paused at the new point', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(30_000)
    m.pause(ROOM, id)
    const r = m.seek(ROOM, id, 120)
    expect(r.ok).toBe(true)
    expect(r.paused).toBe(true)
    expect(ch(m).paused).toBe(true)
    expect(ch(m).now?.elapsedMs).toBe(120_000)
    tick(30_000)
    expect(ch(m).now?.elapsedMs).toBe(120_000)
    // The service still holds the old point, so resuming has to start the
    // song again where the room now is rather than releasing the hold.
    const ask = m.resumeCheck(ROOM, id)
    expect(ask).toMatchObject({ ok: true, restart: true, sec: 120 })
    m.resume(ROOM, id)
    expect(ch(m).now?.elapsedMs).toBe(120_000)
    expect(m.seek(ROOM, id, 10).paused).toBe(false)
  })

  it('a plain pause resumes from the service, without starting the song again', () => {
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    tick(42_500)
    m.pause(ROOM, id)
    expect(m.resumeCheck(ROOM, id)).toMatchObject({ ok: true, restart: false, sec: 42 })
  })

  it('refuses a second pause, a resume of a playing song, and a pause of nothing', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    expect(m.resume(ROOM, id).ok).toBe(false)
    expect(m.resumeCheck(ROOM, id).ok).toBe(false)
    expect(m.pause(ROOM, id).ok).toBe(true)
    const again = m.pause(ROOM, id)
    expect(again.ok).toBe(false)
    expect(m.pauseCheck(ROOM, id).ok).toBe(false)
    m.skip(ROOM, id)                                   // the queue is empty: nothing plays
    expect(ch(m).paused).toBe(false)
    expect(m.pause(ROOM, id).ok).toBe(false)
    expect(m.pause(ROOM, 'nope').ok).toBe(false)
    expect(m.resume(ROOM, 'nope').ok).toBe(false)
  })

  it('refuses to commit a pause when the song moved while the service was asked', () => {
    // The service is asked between the check and the commit. A skip, seek or
    // restart in that gap means the pause was for a song that is no longer
    // the one playing, and committing it would freeze the wrong thing.
    const { m, tick } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.queue(ROOM, id, lib('Two'), 'u1')
    const ask = m.pauseCheck(ROOM, id)
    expect(ask.ok).toBe(true)
    m.skip(ROOM, id)
    expect(m.pause(ROOM, id, ask.ticket).ok).toBe(false)
    expect(ch(m).paused).toBe(false)

    const seekAsk = m.pauseCheck(ROOM, id)
    tick(1_000)
    m.seek(ROOM, id, 50)
    expect(m.pause(ROOM, id, seekAsk.ticket).ok).toBe(false)

    const fine = m.pauseCheck(ROOM, id)
    expect(m.pause(ROOM, id, fine.ticket).ok).toBe(true)
    const res = m.resumeCheck(ROOM, id)
    m.seek(ROOM, id, 20)                               // moved while paused
    expect(m.resume(ROOM, id, res.ticket).ok).toBe(false)
    expect(ch(m).paused).toBe(true)
  })

  it('an older service (no capability) → no pausable in the view', () => {
    const old = clockRooms(false)
    old.m.create(ROOM, 'C', lib('One'), 'u1')
    expect(ch(old.m)).not.toHaveProperty('pausable')
    expect(ch(old.m).paused).toBe(false)

    const now = clockRooms(true)
    now.m.create(ROOM, 'C', lib('One'), 'u1')
    expect(ch(now.m).pausable).toBe(true)
  })

  it('a paused channel is torn down like any other when its listeners go', () => {
    const { m } = clockRooms()
    const id = idOf(m.create(ROOM, 'C', lib('One'), 'u1'))
    m.listen(ROOM, 'u1', id)
    m.pause(ROOM, id)
    m.forget('u1')
    vi.advanceTimersByTime(EMPTY_GRACE_MS + 1)
    expect(m.get(ROOM, id)).toBeUndefined()
  })

  it('lists the rooms that have music, for re-telling them all at once', () => {
    const { m } = clockRooms()
    m.create(ROOM, 'C', lib('One'), 'u1')
    m.create(OTHER, 'D', lib('Two'), 'u2')
    expect(m.roomsWithMusic().sort()).toEqual([ROOM, OTHER].sort())
  })
})

// ── shared queue: pins, turns, shuffle, loop ──────────────────────────────

describe('queue editing, turns and playback modes', () => {
  const big = { ...DEFAULT_CAPS, channelsPerCall: 3, channelsPerInstance: 4, queuePerChannel: 20 }
  const song = (title: string) => ({
    kind: 'library' as const, trackId: title, title, artist: '', durationSec: 200, cover: null,
  })
  const build = (
    settings: Partial<MusicSettings> = {},
    extra: { random?: () => number; onStarted?: (room: string, channelId: string, t: unknown) => void } = {},
    clock?: () => number,
  ) =>
    new MusicRooms(big, () => {}, clock ?? Date.now, () => false, {
      settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, ...settings }),
      ...extra,
    })
  const titles = (m: MusicRooms) => m.view(ROOM).channels[0].queue.map(e => e.title)
  const open = (m: MusicRooms, by = 'sam', first = 'now') => idOf(m.create(ROOM, 'Chill', song(first), by))
  const idByTitle = (m: MusicRooms, title: string) => m.view(ROOM).channels[0].queue.find(e => e.title === title)!.id

  it('play next stacks at the front, pinned, in the order made', () => {
    const m = build({ takeTurns: false })
    const id = open(m)
    m.queue(ROOM, id, song('late'), 'sam')
    m.queue(ROOM, id, song('x'), 'sam', 'next')
    m.queue(ROOM, id, song('y'), 'nima', 'next')
    const q = m.view(ROOM).channels[0].queue
    expect(q.map(e => e.title)).toEqual(['x', 'y', 'late'])
    expect(q.map(e => e.pinned)).toEqual([true, true, false])
  })

  it('takes turns as songs are added', () => {
    const m = build()
    const id = open(m, 'sam')
    m.queue(ROOM, id, song('s1'), 'sam')
    m.queue(ROOM, id, song('s2'), 'sam')
    m.queue(ROOM, id, song('n1'), 'nima')
    expect(titles(m)).toEqual(['n1', 's1', 's2'])

    const plain = build({ takeTurns: false })
    const id2 = open(plain, 'sam')
    plain.queue(ROOM, id2, song('s1'), 'sam')
    plain.queue(ROOM, id2, song('s2'), 'sam')
    plain.queue(ROOM, id2, song('n1'), 'nima')
    expect(titles(plain)).toEqual(['s1', 's2', 'n1'])
  })

  it('move pins the entry at the exact slot and clamps past the end', () => {
    const m = build({ takeTurns: false })
    const id = open(m)
    for (const t of ['a', 'b', 'c']) m.queue(ROOM, id, song(t), 'sam')
    expect(m.move(ROOM, id, idByTitle(m, 'a'), 99).ok).toBe(true)
    let q = m.view(ROOM).channels[0].queue
    expect(q.map(e => e.title)).toEqual(['b', 'c', 'a'])
    expect(q[2].pinned).toBe(true)
    expect(m.move(ROOM, id, idByTitle(m, 'c'), 0).ok).toBe(true)
    q = m.view(ROOM).channels[0].queue
    expect(q.map(e => e.title)).toEqual(['c', 'b', 'a'])
    expect(q[0].pinned).toBe(true)
  })

  it('move and remove refuse an entry that is gone', () => {
    const m = build()
    const id = open(m)
    const gone = 'That song is not in the queue any more.'
    expect(m.move(ROOM, id, 'nope', 0)).toEqual({ ok: false, reason: gone })
    expect(m.remove(ROOM, id, 'nope')).toEqual({ ok: false, reason: gone })
  })

  it('remove says who added the entry', () => {
    const m = build()
    const id = open(m)
    m.queue(ROOM, id, song('a'), 'nima')
    expect(m.remove(ROOM, id, idByTitle(m, 'a'))).toEqual({ ok: true, addedBy: 'nima' })
    expect(titles(m)).toEqual([])
  })

  it('clear empties up next but not the playing song', () => {
    const m = build()
    const id = open(m)
    m.queue(ROOM, id, song('a'), 'sam')
    m.queue(ROOM, id, song('b'), 'nima')
    expect(m.clear(ROOM, id).ok).toBe(true)
    const v = m.view(ROOM).channels[0]
    expect(v.queue).toEqual([])
    expect(v.now?.title).toBe('now')
  })

  it('refuses past songs per person', () => {
    const m = build({ perPerson: 2 })
    const id = open(m)
    m.queue(ROOM, id, song('a'), 'ana')
    m.queue(ROOM, id, song('b'), 'ana')
    expect(m.queue(ROOM, id, song('c'), 'ana')).toEqual({ ok: false, reason: 'You have 2 songs waiting in Chill.' })
    expect(m.queue(ROOM, id, song('d'), 'ben').ok).toBe(true)
  })

  it('a full queue keeps its own text ahead of the per-person one', () => {
    const tiny = new MusicRooms({ ...big, queuePerChannel: 1 }, () => {}, Date.now, () => false, {
      settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, perPerson: 1 }),
    })
    const id = open(tiny)
    tiny.queue(ROOM, id, song('a'), 'ana')
    const r = tiny.queue(ROOM, id, song('b'), 'ana')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('full')
  })

  it('a lower limit keeps queued songs and refuses new ones', () => {
    let limit = 5
    const m = new MusicRooms(big, () => {}, Date.now, () => false, {
      settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false, perPerson: limit }),
    })
    const id = open(m)
    for (const t of ['a', 'b', 'c']) expect(m.queue(ROOM, id, song(t), 'ana').ok).toBe(true)
    limit = 2
    expect(m.view(ROOM).channels[0].queue).toHaveLength(3)
    expect(m.queue(ROOM, id, song('d'), 'ana').ok).toBe(false)
    expect(m.view(ROOM).channels[0].queue).toHaveLength(3)
  })

  it('loop song replays on a natural end but skip moves on', () => {
    let t = 1_000
    const m = build({ takeTurns: false }, {}, () => t)
    const id = open(m)
    m.queue(ROOM, id, song('next'), 'sam')
    expect(m.setLoop(ROOM, id, 'song').ok).toBe(true)
    const entryId = m.view(ROOM).channels[0].now!.id
    t += 90_000
    expect(m.view(ROOM).channels[0].now!.elapsedMs).toBe(90_000)
    const r = m.ended(ROOM, id)
    expect(r.ok && r.now?.entryId).toBe(entryId)
    const v = m.view(ROOM).channels[0]
    expect(v.now!.id).toBe(entryId)
    expect(v.now!.elapsedMs).toBe(0)
    expect(v.queued).toBe(1)
    m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].now!.title).toBe('next')
  })

  it("loop queue returns a finished song to its adder's turn", () => {
    const m = build()
    const id = open(m, 'sam')
    m.queue(ROOM, id, song('n1'), 'nima')
    m.setLoop(ROOM, id, 'queue')
    const first = m.view(ROOM).channels[0].now!.id
    m.ended(ROOM, id)
    const v = m.view(ROOM).channels[0]
    expect(v.now!.title).toBe('n1')
    expect(v.queue.map(e => e.title)).toEqual(['now'])
    expect(v.queue[0].id).not.toBe(first)
    expect(v.queue[0].addedBy).toBe('sam')
  })

  it('loop queue at the channel cap keeps every song', () => {
    const m = make()
    const id = idOf(m.create(ROOM, 'Chill', { kind: 'link' as const, url: 'https://x/0.mp3' }, 'ana'))
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/1.mp3' }, 'ben')
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/2.mp3' }, 'cat')
    m.setLoop(ROOM, id, 'queue')
    const all = () => {
      const c = m.get(ROOM, id)!
      return [c.now, ...c.queue].map(t => (t as { url: string }).url).sort()
    }
    const before = all()
    expect(before).toHaveLength(3)
    for (let i = 0; i < 5; i++) {
      m.ended(ROOM, id)
      expect(all()).toEqual(before)
      expect(m.view(ROOM).channels[0].queued).toBe(2)
    }
  })

  it('loop queue with one song replays it', () => {
    const m = build()
    const id = open(m, 'sam', 'solo')
    m.setLoop(ROOM, id, 'queue')
    m.ended(ROOM, id)
    const v = m.view(ROOM).channels[0]
    expect(v.now?.title).toBe('solo')
    expect(v.queue).toEqual([])
  })

  it('shuffle plays a random unpinned song but pins still go first', () => {
    const m = build({ takeTurns: false }, { random: () => 0.99 })
    const id = open(m)
    for (const t of ['a', 'b', 'c']) m.queue(ROOM, id, song(t), 'sam')
    m.queue(ROOM, id, song('p'), 'sam', 'next')
    m.setShuffle(ROOM, id, true)
    m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].now?.title).toBe('p')
    m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].now?.title).toBe('c')
  })

  it('shuffle plays a pin dragged behind unpinned songs before any of them', () => {
    const m = build({ takeTurns: false }, { random: () => 0 })
    const id = open(m)
    for (const t of ['a', 'b', 'x']) m.queue(ROOM, id, song(t), 'sam')
    m.setShuffle(ROOM, id, true)
    m.move(ROOM, id, idByTitle(m, 'x'), 2)
    expect(titles(m)).toEqual(['a', 'b', 'x'])
    m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].now?.title).toBe('x')
    m.skip(ROOM, id)
    expect(m.view(ROOM).channels[0].now?.title).toBe('a')
  })

  it('remove re-deals the turns of what is left', () => {
    let t = 0
    const m = build({}, {}, () => ++t)
    const id = open(m, 'nima')
    for (const [title, by] of [['s1', 'sam'], ['n1', 'nima'], ['s2', 'sam'], ['n2', 'nima']] as const) {
      m.queue(ROOM, id, song(title), by)
    }
    expect(titles(m)).toEqual(['s1', 'n1', 's2', 'n2'])
    m.remove(ROOM, id, idByTitle(m, 's1'))
    // Nima's song is the one playing, so sam is next in turn.
    expect(titles(m)).toEqual(['s2', 'n1', 'n2'])
  })

  it('shuffle suspends turns and they resume when it is off', () => {
    const m = build()
    const id = open(m, 'sam')
    m.setShuffle(ROOM, id, true)
    m.queue(ROOM, id, song('s1'), 'sam')
    m.queue(ROOM, id, song('n1'), 'nima')
    expect(titles(m)).toEqual(['s1', 'n1'])
    expect(m.view(ROOM).channels[0].fairOrder).toBe(true)
    m.setShuffle(ROOM, id, false)
    expect(titles(m)).toEqual(['n1', 's1'])
  })

  it('a failed end never replays or requeues', () => {
    const m = build({ takeTurns: false })
    const id = open(m)
    m.queue(ROOM, id, song('next'), 'sam')
    m.setLoop(ROOM, id, 'song')
    m.ended(ROOM, id, { failed: true })
    let v = m.view(ROOM).channels[0]
    expect(v.now?.title).toBe('next')
    expect(v.lastChange?.why).toBe('failed')

    m.setLoop(ROOM, id, 'queue')
    m.ended(ROOM, id, { failed: true })
    v = m.view(ROOM).channels[0]
    expect(v.now).toBeNull()
    expect(v.queue).toEqual([])
  })

  it("every song change resets votes and records the adder's turn", () => {
    const started: string[] = []
    const m = build({ takeTurns: false }, { onStarted: (_r, _c, t) => started.push((t as { title: string }).title) })
    const id = open(m)
    m.queue(ROOM, id, song('two'), 'nima')
    m.queue(ROOM, id, song('three'), 'sam')
    m.get(ROOM, id)!.votes.add('ana')
    expect(m.view(ROOM).channels[0].vote).toEqual({ voters: ['ana'], needed: 0 })
    m.skip(ROOM, id)
    let v = m.view(ROOM).channels[0]
    expect(v.vote).toBeNull()
    expect(v.lastChange).toEqual({ why: 'skip', votes: 0, listeners: 0, failed: null })
    expect(m.get(ROOM, id)!.lastPlayed.has('nima')).toBe(true)
    m.ended(ROOM, id)
    v = m.view(ROOM).channels[0]
    expect(v.lastChange?.why).toBe('end')
    expect(started).toEqual(['now', 'two', 'three'])
  })

  it('setLoop refuses an unknown mode', () => {
    const m = build()
    const id = open(m)
    expect(m.setLoop(ROOM, id, 'forever')).toEqual({ ok: false, reason: 'That is not a loop setting.' })
    expect(m.view(ROOM).channels[0].loop).toBe('off')
  })

  it('reports the opener, the control setting and fairOrder in the view', () => {
    const m = build({ control: 'call', takeTurns: false })
    open(m, 'sam')
    const v = m.view(ROOM).channels[0]
    expect(v.createdBy).toBe('sam')
    expect(v.control).toBe('call')
    expect(v.fairOrder).toBe(false)
    expect(v.lastChange).toEqual({ why: 'start', votes: 0, listeners: 0, failed: null })
  })
})

// ── skip votes ────────────────────────────────────────────────────────────

describe('skip votes and pins under a vote', () => {
  const big = { ...DEFAULT_CAPS, channelsPerCall: 3, channelsPerInstance: 4, queuePerChannel: 20 }
  const song = (title: string) => ({
    kind: 'library' as const, trackId: title, title, artist: '', durationSec: 200, cover: null,
  })
  const build = () =>
    new MusicRooms(big, () => {}, Date.now, () => false, {
      settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false }),
    })
  const open = (m: MusicRooms, listeners: string[]) => {
    const id = idOf(m.create(ROOM, 'Chill', song('now'), 'sam'))
    for (const u of listeners) m.listen(ROOM, u, id)
    return id
  }
  const view = (m: MusicRooms) => m.view(ROOM).channels[0]
  const nowId = (m: MusicRooms) => view(m).now!.id

  it('a vote with four listening waits for a second vote', () => {
    const m = build()
    const id = open(m, ['ana', 'ben', 'cat', 'dan'])
    m.queue(ROOM, id, song('next'), 'sam')
    expect(m.vote(ROOM, id, 'ana')).toEqual({ ok: true, voted: true, passed: false })
    expect(view(m).vote).toEqual({ voters: ['ana'], needed: 2 })
    expect(view(m).now?.title).toBe('now')
    const r = m.vote(ROOM, id, 'ben')
    expect(r.ok && r.passed).toBe(true)
    expect(r.now?.kind === 'library' && r.now.title).toBe('next')
    expect(view(m).now?.title).toBe('next')
    expect(view(m).vote).toBeNull()
    expect(view(m).lastChange).toEqual({ why: 'vote', votes: 2, listeners: 4, failed: null })
  })

  it('voting again withdraws the vote', () => {
    const m = build()
    const id = open(m, ['ana', 'ben', 'cat', 'dan'])
    m.vote(ROOM, id, 'ana')
    expect(m.vote(ROOM, id, 'ana')).toEqual({ ok: true, voted: false, passed: false })
    expect(view(m).vote).toBeNull()
  })

  it('with two or fewer listening one vote passes at once', () => {
    const m = build()
    const id = open(m, ['ana', 'ben'])
    m.queue(ROOM, id, song('next'), 'sam')
    const r = m.vote(ROOM, id, 'ana')
    expect(r.ok && r.passed).toBe(true)
    expect(view(m).lastChange).toEqual({ why: 'vote', votes: 1, listeners: 2, failed: null })
  })

  it('ignores a vote for a song that already changed', () => {
    const m = build()
    const id = open(m, ['ana', 'ben', 'cat', 'dan'])
    m.queue(ROOM, id, song('next'), 'sam')
    const stale = nowId(m)
    m.skip(ROOM, id)
    expect(m.vote(ROOM, id, 'ana', stale)).toEqual({ ok: true, voted: false })
    expect(view(m).vote).toBeNull()
    expect(m.get(ROOM, id)!.votes.size).toBe(0)
    // The current song's id still counts.
    expect(m.vote(ROOM, id, 'ana', nowId(m))).toEqual({ ok: true, voted: true, passed: false })
  })

  it('a vote that passes does not hold a song on loop', () => {
    const m = build()
    const id = open(m, ['ana'])
    m.queue(ROOM, id, song('next'), 'sam')
    m.setLoop(ROOM, id, 'song')
    m.vote(ROOM, id, 'ana')
    expect(view(m).now?.title).toBe('next')
    expect(m.get(ROOM, id)!.history.map(t => (t as { title: string }).title)).toEqual(['now'])
  })

  it('refuses a vote in a channel that is gone', () => {
    const m = build()
    expect(m.vote(ROOM, 'nope', 'ana')).toEqual({ ok: false, reason: 'That music channel is gone.' })
  })

  it('a voter who loses control loses their vote and the rest can pass', () => {
    const m = build()
    const id = open(m, ['ana', 'ben', 'cat', 'dan', 'eve'])
    m.queue(ROOM, id, song('next'), 'sam')
    const eligible = (cid: string, uid: string) => m.get(ROOM, cid)!.listeners.has(uid)
    m.vote(ROOM, id, 'ana')
    m.vote(ROOM, id, 'ben')
    expect(view(m).vote).toEqual({ voters: ['ana', 'ben'], needed: 3 })

    m.listen(ROOM, 'ben', null)
    expect(m.settleVotes(ROOM, eligible)).toEqual([])
    expect(view(m).vote).toEqual({ voters: ['ana'], needed: 2 })
    expect(view(m).now?.title).toBe('now')

    m.listen(ROOM, 'cat', null)
    m.listen(ROOM, 'dan', null)
    const passed = m.settleVotes(ROOM, eligible)
    expect(passed).toHaveLength(1)
    expect(passed[0].channelId).toBe(id)
    expect((passed[0].now as { title: string }).title).toBe('next')
    expect(view(m).lastChange).toEqual({ why: 'vote', votes: 1, listeners: 2, failed: null })
    expect(view(m).vote).toBeNull()
  })

  it('settling with nobody who lost control changes nothing', () => {
    const m = build()
    const id = open(m, ['ana', 'ben', 'cat', 'dan'])
    m.vote(ROOM, id, 'ana')
    expect(m.settleVotes(ROOM, () => true)).toEqual([])
    expect(view(m).vote).toEqual({ voters: ['ana'], needed: 2 })
  })

  it('pinNext and pinPrevious put the song first, pinned, without cutting the playing song', () => {
    const m = build()
    const id = open(m, ['ana'])
    for (const t of ['a', 'b', 'c']) m.queue(ROOM, id, song(t), 'sam')
    const idOfTitle = (t: string) => view(m).queue.find(e => e.title === t)!.id

    expect(m.pinNext(ROOM, id, idOfTitle('c')).ok).toBe(true)
    expect(view(m).queue.map(e => e.title)).toEqual(['c', 'a', 'b'])
    expect(view(m).queue.map(e => e.pinned)).toEqual([true, false, false])
    // A second one lands behind the first, as play next does.
    expect(m.pinNext(ROOM, id, idOfTitle('b')).ok).toBe(true)
    expect(view(m).queue.map(e => e.title)).toEqual(['c', 'b', 'a'])
    expect(view(m).now?.title).toBe('now')

    m.skip(ROOM, id)
    expect(view(m).now?.title).toBe('c')
    const before = nowId(m)
    expect(m.pinPrevious(ROOM, id).ok).toBe(true)
    const q = view(m).queue
    // Behind b, which is still pinned from above, as play next does.
    expect(q.map(e => e.title)).toEqual(['b', 'now', 'a'])
    expect(q[1].pinned).toBe(true)
    expect(q[1].addedBy).toBe('sam')
    expect(nowId(m)).toBe(before)
    expect(view(m).previous).toBe(false)
  })

  it('pinNext refuses a song that is gone and pinPrevious one with no history', () => {
    const m = build()
    const id = open(m, ['ana'])
    expect(m.pinNext(ROOM, id, 'nope')).toEqual({ ok: false, reason: 'That song is not in the queue any more.' })
    expect(m.pinPrevious(ROOM, id)).toEqual({ ok: false, reason: 'There is no song to go back to.' })
    expect(m.pinNext(ROOM, 'gone', 'x')).toEqual({ ok: false, reason: 'That music channel is gone.' })
    expect(m.pinPrevious(ROOM, 'gone')).toEqual({ ok: false, reason: 'That music channel is gone.' })
  })
})

describe('recording plays (onStarted)', () => {
  const song = (title: string) => ({
    kind: 'library' as const, trackId: title, title, artist: '', durationSec: 200, cover: null,
  })

  it('a loop-song repeat is not a new play, but a skip after it is', () => {
    const started: string[] = []
    const m = new MusicRooms(
      { ...DEFAULT_CAPS, channelsPerCall: 3, channelsPerInstance: 4, queuePerChannel: 20 },
      () => {}, Date.now, () => false,
      {
        settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false }),
        onStarted: (_r, _c, t) => started.push((t as { title: string }).title),
      },
    )
    const id = idOf(m.create(ROOM, 'Chill', song('one'), 'sam'))
    m.queue(ROOM, id, song('two'), 'sam')
    expect(m.setLoop(ROOM, id, 'song').ok).toBe(true)
    expect(started).toEqual(['one'])
    m.ended(ROOM, id)
    m.ended(ROOM, id)
    expect(started).toEqual(['one'])
    m.skip(ROOM, id)
    expect(started).toEqual(['one', 'two'])
  })
})

describe('private music db songs in the shared queue', () => {
  // A song from the private music db is queued by id and described by the
  // server. Its opaque `data` rides along in memory so the song can be opened
  // again (a skip back, a seek, a loop), and goes nowhere else: a view is sent
  // to everyone in the call.
  const TOKEN = 'opaque-token-m1'
  const cat = (id: string, over: Partial<{ title: string; artist: string; durationSec: number | null; hasCover: boolean; data: string | null }> = {}) => ({
    kind: 'catalog' as const, id,
    title: over.title ?? `Song ${id}`, artist: over.artist ?? 'Ebi',
    durationSec: over.durationSec === undefined ? 200 : over.durationSec,
    hasCover: over.hasCover ?? true,
    data: over.data === undefined ? `https://cdn.example.test/raw?k=${TOKEN}-${id}` : over.data,
  })
  const lib = (title: string, trackId = 'a'.repeat(24)) => ({
    kind: 'library' as const, trackId, title, artist: 'X', durationSec: 200, cover: null,
  })
  const roomy = () => new MusicRooms(
    { ...DEFAULT_CAPS, channelsPerCall: 3, channelsPerInstance: 4, queuePerChannel: 20 },
    () => {}, Date.now, () => false,
    { settings: () => ({ ...DEFAULT_MUSIC_SETTINGS, takeTurns: false }) },
  )

  it('shows a catalog song with its title, artist, length and cover path', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', cat('m1', { title: 'Chera Rafti', artist: 'Ebi' }), 'ana'))
    const now = m.view(ROOM).channels.find(c => c.id === id)!.now!
    expect(now).toMatchObject({
      kind: 'catalog', title: 'Chera Rafti', artist: 'Ebi', durationSec: 200, addedBy: 'ana',
      coverPath: '/music/cover/catalog/m1', ref: 'm1',
      // Not a link, and not a library track: nothing inline to show.
      url: null, cover: null,
    })
  })

  it('shows queued catalog songs the same way, cover path included', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', lib('One'), 'ana'))
    m.queue(ROOM, id, cat('m2', { title: 'Two' }), 'ben')
    const q = m.view(ROOM).channels[0].queue[0]
    expect(q).toMatchObject({ kind: 'catalog', title: 'Two', artist: 'Ebi', durationSec: 200, coverPath: '/music/cover/catalog/m2', ref: 'm2' })
    expect(q).not.toHaveProperty('cover')
  })

  it('has no cover path for a song without a cover, and an unknown length stays null', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', cat('m1', { hasCover: false, durationSec: null }), 'ana'))
    const now = m.view(ROOM).channels.find(c => c.id === id)!.now!
    expect(now.coverPath).toBeNull()
    expect(now.durationSec).toBeNull()
  })

  it('an empty artist reads as no artist, as it does for a library track', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', cat('m1', { artist: '' }), 'ana'))
    expect(m.view(ROOM).channels.find(c => c.id === id)!.now!.artist).toBeNull()
  })

  it('entries carry their ref: the catalog id, the library track id, or null for a link', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', lib('Mine', 'b'.repeat(24)), 'ana'))
    m.queue(ROOM, id, cat('m7'), 'ben')
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'cy')
    const v = m.view(ROOM).channels[0]
    expect(v.now!.ref).toBe('b'.repeat(24))
    expect(v.queue.map(e => [e.kind, e.ref])).toEqual([['catalog', 'm7'], ['link', null]])
  })

  it('library and link entries show what they showed before: no cover path', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', { ...lib('Mine'), cover: 'data:image/webp;base64,AAAA' }, 'ana'))
    m.queue(ROOM, id, { kind: 'link' as const, url: 'https://x/a.mp3' }, 'cy')
    const v = m.view(ROOM).channels[0]
    expect(v.now).toMatchObject({ kind: 'library', cover: 'data:image/webp;base64,AAAA', coverPath: null })
    expect(v.queue[0]).toMatchObject({ kind: 'link', coverPath: null, ref: null })
  })

  it('the view never carries opaque data or an address', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'Chill', cat('m1'), 'ana'))
    m.queue(ROOM, id, cat('m2'), 'ben')
    m.queue(ROOM, id, cat('m3', { data: null }), 'cy')
    m.skip(ROOM, id)                                  // the first goes to history, the second is playing
    m.queue(ROOM, id, cat('m4'), 'ana', 'next')
    const text = JSON.stringify(m.view(ROOM))
    // The key, as a key: a library cover is a `data:` URI and must not trip this.
    expect(text).not.toMatch(/"data"/)
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('http')
    expect(text).not.toContain('cdn.example.test')
    // The songs are in it, so the checks above had something to find.
    expect(text).toContain('Song m2')
    expect(text).toContain('/music/cover/catalog/m4')
  })

  it('a failed catalog song is named in lastChange.failed, like a library one', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'C', cat('m1', { title: 'Chera Rafti' }), 'u1'))
    m.queue(ROOM, id, cat('m2', { title: 'Two' }), 'u1')
    m.ended(ROOM, id, { failed: true })
    expect(m.get(ROOM, id)!.lastChange).toEqual({ why: 'failed', votes: 0, listeners: 0, failed: "Couldn't play Chera Rafti." })
    expect(m.view(ROOM).channels[0].now!.title).toBe('Two')
  })

  it('a seek past the end of a catalog song stops short of it, and an unknown length is not clamped', () => {
    const m = roomy()
    const a = idOf(m.create(ROOM, 'A', cat('m1', { durationSec: 200 }), 'ana'))
    expect(m.seek(ROOM, a, 5_000)).toMatchObject({ ok: true, sec: 199 })
    const b = idOf(m.create(ROOM, 'B', cat('m2', { durationSec: null }), 'ana'))
    expect(m.seek(ROOM, b, 5_000)).toMatchObject({ ok: true, sec: 5_000 })
  })

  it('keeps what is needed to open the song again: through previous and through a loop of the queue', () => {
    const m = roomy()
    const id = idOf(m.create(ROOM, 'C', cat('m1'), 'ana'))
    m.queue(ROOM, id, cat('m2'), 'ben')
    m.skip(ROOM, id)
    // Previous hands back the very song, `data` and all, for the caller to open.
    const back = m.previous(ROOM, id)
    expect(back).toMatchObject({ ok: true, now: { kind: 'catalog', id: 'm1', data: expect.stringContaining(TOKEN) } })

    m.setLoop(ROOM, id, 'queue')
    m.ended(ROOM, id)                                  // m1 played out; m2 (put back by previous) plays next
    const lasts = m.get(ROOM, id)!.queue
    expect(lasts).toHaveLength(1)
    expect(lasts[0]).toMatchObject({ kind: 'catalog', id: 'm1', data: expect.stringContaining(TOKEN) })
  })
})
