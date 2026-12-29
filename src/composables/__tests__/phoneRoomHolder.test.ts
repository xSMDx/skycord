import { describe, it, expect, vi } from 'vitest'
import { roomHolder, voiceRooms, type VoiceRoomRow } from '../phoneTabs'

// phoneTabs → phoneRows → richText → useAppearance, which needs a browser.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))

const row = (id: string, n: number): VoiceRoomRow => ({
  id, name: id, serverId: 's', serverName: 'S', locked: false,
  people: Array.from({ length: n }, (_, i) => ({ id: id + i, name: id + i, avatar: '' })),
})
const ids = (rows: VoiceRoomRow[]) => rows.map(r => r.id)

/** A holder fed one update after another, saying what it draws each time. */
const holding = () => {
  const hold = roomHolder()
  return (rooms: VoiceRoomRow[], loading = false) => ids(hold(rooms, loading))
}

describe('rooms hold their place under a finger', () => {
  it('draws the first ones as given', () => {
    expect(holding()([row('a', 2), row('b', 1), row('c', 0)])).toEqual(['a', 'b', 'c'])
  })

  it('keeps busy rooms where they were over two and three updates', () => {
    const draw = holding()
    draw([row('a', 2), row('b', 1)])
    expect(draw([row('b', 5), row('a', 1)])).toEqual(['a', 'b'])
    expect(draw([row('b', 9), row('a', 8)])).toEqual(['a', 'b'])
  })

  it('puts a room that filled up at the end of the cards, and leaves it there', () => {
    const draw = holding()
    draw([row('a', 1), row('p', 0), row('q', 0)])
    expect(draw([row('q', 9), row('a', 1), row('p', 0)])).toEqual(['a', 'q', 'p'])
    expect(draw([row('q', 9), row('p', 3), row('a', 1)])).toEqual(['a', 'q', 'p'])
  })

  // Servers load one by one, and one earlier in the rail may arrive last.
  it('adds a quiet room of an earlier server below the ones already drawn', () => {
    const draw = holding()
    draw([row('later1', 0), row('later2', 0)])
    expect(draw([row('early', 0), row('later1', 0), row('later2', 0)])).toEqual(['later1', 'later2', 'early'])
    expect(draw([row('early', 0), row('later1', 0), row('later2', 0)])).toEqual(['later1', 'later2', 'early'])
  })

  it('sends a room that emptied to the end of the quiet ones, and back to the end of the cards', () => {
    const draw = holding()
    draw([row('a', 2), row('b', 1), row('p', 0)])
    expect(draw([row('b', 1), row('a', 0), row('p', 0)])).toEqual(['b', 'p', 'a'])
    expect(draw([row('a', 7), row('b', 1), row('p', 0)])).toEqual(['b', 'a', 'p'])
  })

  it('counts a room that left and came back as new', () => {
    const draw = holding()
    draw([row('p', 0), row('q', 0)])
    expect(draw([row('q', 0)])).toEqual(['q'])
    expect(draw([row('p', 0), row('q', 0)])).toEqual(['q', 'p'])
  })

  it('draws nothing while loading, then all at once, most people first', () => {
    const draw = holding()
    const rooms = (loaded: Record<string, { id: string; name: string; type: string }[]>) => voiceRooms({
      servers: [{ id: 's1', name: 'one' }, { id: 's2', name: 'two' }],
      channelsByServer: loaded,
      peopleIn: id => row(id, id === 'first' ? 3 : id === 'late' ? 1 : 0).people,
      locked: () => false,
    })
    const v = (id: string) => ({ id, name: id, type: 'voice' })
    expect(draw(rooms({ s2: [v('late')] }), true)).toEqual([])
    expect(draw(rooms({ s1: [v('quiet'), v('first')], s2: [v('late')] }), false)).toEqual(['first', 'late', 'quiet'])
  })

  it('keeps the drawn rooms when loading starts again', () => {
    const draw = holding()
    draw([row('a', 1), row('p', 0)])
    expect(draw([row('n', 9), row('a', 1), row('p', 0)], true)).toEqual(['a', 'n', 'p'])
  })
})
