/**
 * Who is watching each stream, as the server holds it.
 *
 * A pure store: no sockets, no database. The socket layer decides which room a
 * report belongs to and who is seated there; this decides what the room's
 * picture becomes, and whether it changed (which is what makes a broadcast).
 *
 * The rules (spec, "Who is watching"):
 * - a report is the watcher's whole list, never a delta, so a dropped event
 *   heals at the next one;
 * - only people seated in the call can be watched, and nobody watches
 *   themselves;
 * - order is the order people started watching, so faces do not reshuffle
 *   when someone re-reports;
 * - a list is capped, so a client cannot make every fan-out enormous.
 */
import { describe, expect, it } from 'vitest'
import { StreamWatchers, STREAM_WATCH_CAP } from '../sockets/streamWatchers'

const ROOM = 'voice:c1'
const seated = (...ids: string[]) => new Set(ids)

describe('StreamWatchers', () => {
  it('ignores a report that is not a list', () => {
    const s = new StreamWatchers()
    expect(s.report(ROOM, 'b', 'a', seated('a', 'b'), 1)).toBe(false)
    expect(s.report(ROOM, 'b', null, seated('a', 'b'), 1)).toBe(false)
    expect(s.report(ROOM, 'b', { a: true }, seated('a', 'b'), 1)).toBe(false)
    expect(s.view(ROOM)).toEqual({})
  })

  it('keeps only seated people other than the watcher, once each', () => {
    const s = new StreamWatchers()
    const changed = s.report(ROOM, 'b', ['a', 'a', '', 7, 'b', 'ghost', 'c'], seated('a', 'b', 'c'), 1)
    expect(changed).toBe(true)
    expect(s.view(ROOM)).toEqual({ a: ['b'], c: ['b'] })
  })

  it(`caps one report at ${STREAM_WATCH_CAP} sharers`, () => {
    expect(STREAM_WATCH_CAP).toBe(25)
    const s = new StreamWatchers()
    const ids = Array.from({ length: 30 }, (_, i) => `u${i}`)
    s.report(ROOM, 'w', ids, seated('w', ...ids), 1)
    expect(Object.keys(s.view(ROOM))).toHaveLength(25)
  })

  it('orders watchers by when they started watching', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'w1', 'w2')
    s.report(ROOM, 'w2', ['a'], all, 1)
    s.report(ROOM, 'w1', ['a'], all, 2)
    expect(s.view(ROOM)).toEqual({ a: ['w2', 'w1'] })
  })

  it('says nothing changed when the same list comes again', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'b')
    s.report(ROOM, 'b', ['a'], all, 1)
    expect(s.report(ROOM, 'b', ['a'], all, 5)).toBe(false)
  })

  it('keeps when someone started watching across a longer report', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'c', 'w1', 'w2')
    s.report(ROOM, 'w1', ['a'], all, 1)
    s.report(ROOM, 'w2', ['a'], all, 2)
    // w1 adds a second stream; its place in a's list must not move to the end.
    expect(s.report(ROOM, 'w1', ['a', 'c'], all, 3)).toBe(true)
    expect(s.view(ROOM)).toEqual({ a: ['w1', 'w2'], c: ['w1'] })
  })

  it('removes a stream nobody watches any more', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'b')
    s.report(ROOM, 'b', ['a'], all, 1)
    expect(s.report(ROOM, 'b', [], all, 2)).toBe(true)
    expect(s.view(ROOM)).toEqual({})
  })

  it('treats a second device of the same person as the same watcher', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'c', 'b')
    s.report(ROOM, 'b', ['a'], all, 1)
    s.report(ROOM, 'b', ['c'], all, 2)
    expect(s.view(ROOM)).toEqual({ c: ['b'] })
  })

  it('drops a person who left, as a watcher and as a sharer', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'b', 'c')
    s.report(ROOM, 'b', ['a'], all, 1)
    s.report(ROOM, 'c', ['a', 'b'], all, 2)
    expect(s.dropPerson(ROOM, 'b')).toBe(true)
    expect(s.view(ROOM)).toEqual({ a: ['c'] })
    expect(s.dropPerson(ROOM, 'nobody')).toBe(false)
  })

  it('drops a share that ended', () => {
    const s = new StreamWatchers()
    const all = seated('a', 'b')
    s.report(ROOM, 'b', ['a'], all, 1)
    expect(s.dropSharer(ROOM, 'a')).toBe(true)
    expect(s.view(ROOM)).toEqual({})
    expect(s.dropSharer(ROOM, 'a')).toBe(false)
  })

  it('forgets a room that emptied', () => {
    const s = new StreamWatchers()
    s.report(ROOM, 'b', ['a'], seated('a', 'b'), 1)
    s.report('voice:c2', 'y', ['x'], seated('x', 'y'), 1)
    s.forgetRoom(ROOM)
    expect(s.view(ROOM)).toEqual({})
    expect(s.view('voice:c2')).toEqual({ x: ['y'] })
  })

  it('keeps rooms apart', () => {
    const s = new StreamWatchers()
    s.report(ROOM, 'b', ['a'], seated('a', 'b'), 1)
    expect(s.view('group:g1')).toEqual({})
  })
})
