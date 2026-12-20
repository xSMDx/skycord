/**
 * Who is watching each stream, as this client keeps it.
 *
 * The server sends a call's whole picture (`stream:watchers`) every time it
 * changes, so the client never merges: a room is replaced wholesale, and a
 * room with nobody watching anything is dropped. Anything that is not that
 * shape is ignored rather than allowed to wipe what is there.
 */
import { describe, expect, it } from 'vitest'
import { applyStreamWatchers, watchersFor, facesOf } from '../streamWatchers'

describe('applyStreamWatchers', () => {
  it('ignores anything that is not a room and its streams', () => {
    const state = { 'voice:c1': { a: ['b'] } }
    expect(applyStreamWatchers(state, null)).toBe(state)
    expect(applyStreamWatchers(state, 'x')).toBe(state)
    expect(applyStreamWatchers(state, { streams: {} })).toBe(state)
    expect(applyStreamWatchers(state, { room: 'voice:c1' })).toBe(state)
    expect(applyStreamWatchers(state, { room: 'voice:c1', streams: [] })).toBe(state)
  })

  it('replaces a room wholesale', () => {
    const state = { 'voice:c1': { a: ['b'], c: ['b'] } }
    const next = applyStreamWatchers(state, { room: 'voice:c1', streams: { a: ['d', 'b'] } })
    expect(next).toEqual({ 'voice:c1': { a: ['d', 'b'] } })
    expect(state).toEqual({ 'voice:c1': { a: ['b'], c: ['b'] } })
  })

  it('drops a room nobody is watching anything in', () => {
    const state = { 'voice:c1': { a: ['b'] }, 'group:g': { x: ['y'] } }
    expect(applyStreamWatchers(state, { room: 'voice:c1', streams: {} })).toEqual({ 'group:g': { x: ['y'] } })
  })

  it('keeps only lists of ids', () => {
    const next = applyStreamWatchers({}, { room: 'voice:c1', streams: { a: ['b', 3, ''], c: 'b', d: [] } })
    expect(next).toEqual({ 'voice:c1': { a: ['b'] } })
  })
})

describe('watchersFor', () => {
  const state = { 'voice:c1': { a: ['b', 'c'] } }
  it('lists who watches a sharer in a room', () => {
    expect(watchersFor(state, 'voice:c1', 'a')).toEqual(['b', 'c'])
  })
  it('is empty for an unknown room, no room, or a sharer nobody watches', () => {
    expect(watchersFor(state, 'voice:c2', 'a')).toEqual([])
    expect(watchersFor(state, null, 'a')).toEqual([])
    expect(watchersFor(state, 'voice:c1', 'z')).toEqual([])
  })
})

describe('facesOf', () => {
  const tiles = [
    { id: 'a', name: 'Ann', avatar: 'a.png' },
    { id: 'b', name: 'Bo', avatar: '' },
  ]
  it('names watchers from the call tiles, in the order given', () => {
    expect(facesOf(['b', 'a'], tiles)).toEqual([
      { id: 'b', name: 'Bo', avatar: '', speaking: false, muted: false, deafened: false },
      { id: 'a', name: 'Ann', avatar: 'a.png', speaking: false, muted: false, deafened: false },
    ])
  })
  it('leaves out someone with no tile yet rather than drawing them nameless', () => {
    expect(facesOf(['ghost', 'a'], tiles).map(f => f.id)).toEqual(['a'])
  })
})
