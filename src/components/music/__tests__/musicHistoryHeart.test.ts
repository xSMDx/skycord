import { describe, it, expect } from 'vitest'
import { historyHeart, heartName } from '../historyReplay'
import { createHeartTracker, planKey, savedTrackOf, type HeartPlan, type SaveMemory } from '../musicSearchLogic'
import card from '../MusicChannelCard.vue?raw'

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => /<style scoped>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? ''
const tpl = templateOf(card)
const style = styleOf(card)

describe('which History rows can have a heart', () => {
  const me = 'u1'
  it('a private music db song, whoever added it', () => {
    expect(historyHeart({ kind: 'catalog', ref: 'h-1', addedBy: 'u2' }, me)).toEqual({ kind: 'catalog', ref: 'h-1' })
  })
  it('my own upload, not somebody else\'s', () => {
    expect(historyHeart({ kind: 'library', ref: 't1', addedBy: me }, me)).toEqual({ kind: 'library', ref: 't1' })
    expect(historyHeart({ kind: 'library', ref: 't1', addedBy: 'u2' }, me)).toBeNull()
  })
  it('not a link, whose address is never kept, nor an entry without an id', () => {
    expect(historyHeart({ kind: 'link', ref: null, addedBy: me }, me)).toBeNull()
    expect(historyHeart({ kind: 'catalog', ref: null, addedBy: me }, me)).toBeNull()
  })
})

describe('the heart\'s name', () => {
  it('says what a press does', () => {
    expect(heartName('Nights', false)).toBe('Save Nights to Liked songs')
    expect(heartName('Nights', true)).toBe('Remove Nights from Liked songs')
  })
})

describe('one song, one heart', () => {
  it('a press in one place shows at once in another, and stays after the answer', async () => {
    const memory: SaveMemory = new Map()
    const store = new Map()
    let answer: (v: { ok: true; liked: boolean; trackId: string }) => void = () => {}
    const send = (): Promise<{ ok: true; liked: boolean; trackId: string }> => new Promise(r => { answer = r })
    const row = createHeartTracker(send, () => {}, { store, memory, gone: new Set() })
    const onCard = createHeartTracker(send, () => {}, { store, memory, gone: new Set() })
    const plan: HeartPlan = { kind: 'catalog', ref: 'h-1' }
    const done = row.press(planKey(plan), plan, false, null)
    expect(onCard.displayed(planKey(plan), false)).toBe(true)
    answer({ ok: true, liked: true, trackId: 't1' })
    await done
    expect(onCard.displayed(planKey(plan), savedTrackOf(plan, [], memory, new Set())?.liked ?? false)).toBe(true)
  })
  it('the card and History key their hearts by the song', () => {
    expect(card).toMatch(/hearts\.press\(planKey\(p\), p, /)
    expect(card).toMatch(/hearts\.displayed\(planKey\(/)
    expect(card).not.toMatch(/hearts\.(press|displayed)\(entryId/)
  })
})

describe('History: the heart on a row', () => {
  it('is drawn through HeartButton with the card\'s rules, for a song that can have one, never on the phone', () => {
    expect(card).toMatch(/historyHeart\(e, me\.value\)/)
    expect(card).toMatch(/savedTrackOf\(p, library\.tracks, heartMemory\)/)
    expect(tpl).toMatch(/<HeartButton\s+v-if="r\.plan && !phone" class="mc-hheart" :liked="rowLiked\(r\.plan\)"/)
    expect(tpl).toMatch(/:label="heartName\(r\.title, rowLiked\(r\.plan\)\)"/)
    expect(tpl).toMatch(/@toggle="toggleRowHeart\(r\.plan\)"/)
  })
  it('does not need control of the channel', () => {
    expect(tpl).toContain('class="mc-hheart"')
    expect(tpl.indexOf('class="mc-hheart"')).toBeLessThan(tpl.indexOf('<template v-if="canControl">'))
  })
  it('shares the time\'s cell, so nothing in the row shifts', () => {
    expect(tpl).toMatch(/<span class="mc-hend"[^>]*>\s*<span class="mc-hwhen">/)
    expect(style).toMatch(/\.mc-hend \{[^}]*display: grid; justify-items: end/)
    expect(style).toMatch(/\.mc-hend > \* \{ grid-area: 1 \/ 1; \}/)
  })
  it('is for mouse and keyboard only, and takes the time\'s place on hover or focus', () => {
    expect(style).toMatch(/\.mc-hend \.mc-hheart \{ display: none; \}/)
    const fine = /@media \(hover: hover\) and \(pointer: fine\) \{([\s\S]*?)\n\}/.exec(style)?.[1] ?? ''
    expect(fine).toMatch(/\.mc-hend \.mc-hheart \{ display: grid; position: relative; opacity: 0; \}/)
    expect(fine).toMatch(/\.mc-hrow:hover \.mc-hheart, \.mc-hrow:focus-within \.mc-hheart \{ opacity: 1; \}/)
    expect(fine).toMatch(/\.mc-hrow:hover \.hearted \.mc-hwhen, \.mc-hrow:focus-within \.hearted \.mc-hwhen \{ opacity: 0; \}/)
  })
  it('lies over the faded time, which would else take its click', () => {
    // An element under full opacity paints above a plain one that shares its cell.
    expect(style).toMatch(/\.mc-hend \.mc-hheart \{ display: grid; position: relative; opacity: 0; \}/)
  })
  it('appears as Up next\'s row controls do: at once', () => {
    expect(style).not.toMatch(/\.mc-h(heart|when|end)[^{}]*\{[^}]*transition/)
  })
})
