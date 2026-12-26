import { describe, it, expect } from 'vitest'
import { faceLabel, voiceMarks, strongestMark, visibleFaces, tipPoint, AVATAR_GROUP_MAX, TIP_GAP } from '../avatarGroup'
import src from '../VoiceAvatarGroup.vue?raw'

const o = (name: string, s: Partial<{ muted: boolean; deafened: boolean; sharing: boolean; serverMuted: boolean; serverDeafened: boolean }> = {}) =>
  ({ id: name, name, muted: false, deafened: false, sharing: false, ...s })

describe('faceLabel', () => {
  it('is the name alone for someone just listening', () => {
    expect(faceLabel(o('mira'))).toBe('mira')
  })
  it('says deafened rather than muted, since deafened implies muted', () => {
    expect(faceLabel(o('tobi', { muted: true, deafened: true }))).toBe('tobi · Deafened')
    expect(faceLabel(o('tobi', { muted: true }))).toBe('tobi · Muted')
  })
  it('says when the server did it', () => {
    expect(faceLabel(o('tobi', { muted: true, serverMuted: true }))).toBe('tobi · Muted by the server')
    expect(faceLabel(o('tobi', { serverDeafened: true }))).toBe('tobi · Deafened by the server')
    expect(faceLabel(o('tobi', { muted: true, deafened: true, serverMuted: true }))).toBe('tobi · Muted by the server · Deafened')
  })
  it('adds screen sharing after the audio state', () => {
    expect(faceLabel(o('ash', { muted: true, sharing: true }))).toBe('ash · Muted · Sharing their screen')
  })
})

describe('voiceMarks: which mute and deafen icons a person wears, and who put them there', () => {
  const marks = (s: Parameters<typeof o>[1]) => voiceMarks(o('mira', s)).map(m => `${m.kind}:${m.byServer ? 'server' : 'self'}`)

  it('wears nothing when nothing silences them', () => {
    expect(marks({})).toEqual([])
  })
  it('keeps their own choice as their own, with one icon for a self deafen', () => {
    expect(marks({ muted: true })).toEqual(['mic:self'])
    expect(marks({ muted: true, deafened: true })).toEqual(['headphones:self'])
  })
  it('marks a server mute, although the muted app reports itself muted', () => {
    expect(marks({ muted: true, serverMuted: true })).toEqual(['mic:server'])
  })
  it('marks a server deafen, which the app never reports', () => {
    expect(marks({ serverDeafened: true })).toEqual(['headphones:server'])
  })
  it('never calls a mute their own under a server deafen, which takes the microphone too', () => {
    // canPublishUnder (server/utils/voiceModeration.ts): the app of a
    // server-deafened person reports itself muted, whatever they chose.
    expect(marks({ muted: true, serverDeafened: true })).toEqual(['headphones:server'])
  })
  it('shows both when each says something the other does not', () => {
    expect(marks({ muted: true, deafened: true, serverMuted: true })).toEqual(['mic:server', 'headphones:self'])
    expect(marks({ serverMuted: true, serverDeafened: true })).toEqual(['mic:server', 'headphones:server'])
  })
  it('does not repeat the headphones for someone deafened by both', () => {
    expect(marks({ muted: true, deafened: true, serverDeafened: true })).toEqual(['headphones:server'])
  })
})

describe('strongestMark: the one icon a face has room for', () => {
  const one = (s: Parameters<typeof o>[1]) => {
    const m = strongestMark(o('mira', s))
    return m ? `${m.kind}:${m.byServer ? 'server' : 'self'}` : null
  }
  it('puts what the server imposed first', () => {
    expect(one({ muted: true, deafened: true, serverMuted: true })).toBe('mic:server')
    expect(one({ deafened: true, serverDeafened: true })).toBe('headphones:server')
  })
  it('then the stronger of two from the server', () => {
    expect(one({ serverMuted: true, serverDeafened: true })).toBe('headphones:server')
  })
  it('is their own icon otherwise, or none', () => {
    expect(one({ muted: true, deafened: true })).toBe('headphones:self')
    expect(one({})).toBeNull()
  })
})

describe('visibleFaces', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(n => o(n))
  it('shows everyone up to the cap', () => {
    expect(visibleFaces(list.slice(0, AVATAR_GROUP_MAX), AVATAR_GROUP_MAX)).toEqual({ shown: list.slice(0, AVATAR_GROUP_MAX), more: 0 })
  })
  it('folds the rest into a count, keeping one slot for it', () => {
    const r = visibleFaces(list, 5)
    expect(r.shown.map(x => x.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(r.more).toBe(3)
  })
})

/**
 * The faces on a stream tile (spec, "Who is watching"): at most four, so six
 * watchers read a, b, c, +3; names under the faces instead of over them; the
 * label drawn inside the tile, so it still shows when the tile is fullscreen.
 */
describe('on a stream tile', () => {
  it('shows three faces and a count past four', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => o(n))
    const r = visibleFaces(six, 4)
    expect(r.shown.map(x => x.name)).toEqual(['a', 'b', 'c'])
    expect(r.more).toBe(3)
    expect(visibleFaces(six.slice(0, 4), 4)).toEqual({ shown: six.slice(0, 4), more: 0 })
  })

  const face = { left: 100, top: 50, width: 24, height: 24, bottom: 74 }
  const group = { left: 90, top: 48, width: 80, height: 28, bottom: 76 }

  it('puts the label above the group exactly as the sidebar always has', () => {
    expect(tipPoint(face, group, 'above', 22)).toEqual([112, 48 - TIP_GAP - 6])
  })

  it('puts the label below at the same distance, mirrored', () => {
    // Above, the label's bottom edge sits (TIP_GAP + 6 - height) over the group.
    // Below, its top edge sits that far under it.
    expect(tipPoint(face, group, 'below', 22)).toEqual([112, 76 + (TIP_GAP + 6 - 22)])
  })

  it('measures from the element the label is drawn in', () => {
    expect(tipPoint(face, group, 'below', 22, { left: 80, top: 30 })).toEqual([32, 76 + (TIP_GAP + 6 - 22) - 30])
  })
})

describe('VoiceAvatarGroup source', () => {
  const style = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')

  it('takes its ring colour and face size from the surface it sits on', () => {
    expect(style).toMatch(/box-shadow:\s*0 0 0 2px var\(--vag-ring, var\(--bg-raised\)\)/)
    expect(style).not.toMatch(/box-shadow:\s*0 0 0 2px var\(--bg-raised\)/)
    expect(style).toMatch(/width:\s*var\(--vag-size, 22px\)/)
  })

  it('draws its label where it is told to, and places it with tipPoint', () => {
    expect(src).toMatch(/<Teleport :to="tipTo \|\| 'body'"/)
    expect(src).toContain('tipPoint(')
  })

  it('can hand its count to the host instead of unfolding in place', () => {
    expect(src).toMatch(/moreMode === 'emit'/)
    expect(src).toMatch(/emit\('more',/)
  })
})
