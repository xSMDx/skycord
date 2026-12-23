import { describe, it, expect } from 'vitest'
import { faceCap, capFaces } from '../phoneCard'
import { lostNote, createPaneScroll } from '../searchPageLogic'
import cover from '../SongCover.vue?raw'
import card from '../MusicChannelCard.vue?raw'
import sheet from '../../voice/phone/PhoneMusicSheet.vue?raw'

const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => (/<style scoped>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '')

describe('covers on a WebView from before :where()', () => {
  const style = styleOf(cover)
  it('writes the base rules as plain element rules, which every host\'s class still beats', () => {
    expect(style).not.toContain(':where(')
    expect(style).toMatch(/(^|\n)span \{[^}]*width: var\(--sc-size, var\(--sc-base\)\)/)
    expect(style).toMatch(/\nspan\.mf-badge \{/)
    expect(style).toMatch(/\nspan\.mf-badge\.live \{/)
    expect(style).toMatch(/\nspan\.mf-badge\.art\.live \{/)
  })
  it('its root is the span those rules name', () => {
    expect(templateOf(cover)).toMatch(/^\s*<span ref="root" class="sc"/)
  })
})

describe('listener faces in a card\'s head', () => {
  const people = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
  it('the phone draws at most 4 circles, and 2 where the screen is narrower than 360px', () => {
    expect(faceCap({ phone: true, narrow: false })).toBe(4)
    expect(faceCap({ phone: true, narrow: true })).toBe(2)
  })
  it('the call panel draws 6, so up to 6 listeners look as they did', () => {
    expect(faceCap({ phone: false, narrow: false })).toBe(6)
    expect(faceCap({ phone: false, narrow: true })).toBe(6)
    expect(capFaces(people(6), 6)).toEqual({ shown: people(6), more: 0 })
  })
  it('past the cap, the last circle says how many more', () => {
    expect(capFaces(people(4), 4)).toEqual({ shown: people(4), more: 0 })
    expect(capFaces(people(5), 4)).toEqual({ shown: people(3), more: 2 })
    expect(capFaces(people(30), 6)).toEqual({ shown: people(5), more: 25 })
    expect(capFaces(people(3), 2)).toEqual({ shown: people(1), more: 2 })
  })
  it('the card draws them so, with rolling digits and words for a screen reader', () => {
    const tpl = templateOf(card)
    expect(tpl).toMatch(/v-for="f in crowd\.shown"/)
    expect(tpl).toMatch(/v-if="crowd\.more" key="more" class="mc-face mc-more" role="listitem" :aria-label="`and \$\{crowd\.more\} more`"/)
    expect(tpl).toMatch(/\+<RollingNumber :value="crowd\.more" :spring="PALETTE\.digit" \/>/)
    expect(scriptOf(card)).toMatch(/capFaces\(faces\.value, faceCap\(\{ phone: !!props\.phone, narrow: narrow\.value \}\)\)/)
  })
})

describe('a refusal and the parked list', () => {
  it('is brought into view only when its list is not parked', () => {
    expect(scriptOf(sheet)).toMatch(/const vReveal = \{ mounted: \(el: HTMLElement\) => \{ if \(!el\.closest\('\[inert\]'\)\) el\.scrollIntoView/)
    // The parked list still draws it.
    expect(templateOf(sheet)).toMatch(/v-if="listError && refusedAt === c\.id" v-reveal/)
  })
})

describe('Back from a search', () => {
  it('keeps the leaving page where it was while the scroll is restored under it', () => {
    const close = /const closeSearch = [\s\S]*?\n\}/.exec(scriptOf(sheet))?.[0] ?? ''
    expect(close).toMatch(/from = body\?\.scrollTop \?\? 0/)
    expect(close).toMatch(/nextTick\(\(\) => \{ if \(pane && body\) pane\.style\.marginTop = `\$\{body\.scrollTop - from\}px` \}\)/)
    expect(/const startSearch = [\s\S]*?\n\}/.exec(scriptOf(sheet))?.[0]).toMatch(/style\.marginTop = ''/)
  })
})

describe('Escape and Android\'s Back on an open channel', () => {
  it('go back to the list first, and close the sheet from there', () => {
    const esc = /const onEscape = [\s\S]*?\n\}/.exec(scriptOf(sheet))?.[0] ?? ''
    expect(esc).toMatch(/if \(step === 'back'\)[^\n]*\n\s*if \(openId\.value !== null && !cardLeaving\.value\) \{ backCard\(\); return true \}\s*return false/)
  })
})

describe('a channel closed while a search lies over its card', () => {
  it('lets the list keep its own scroll: the card\'s is dropped, not restored', async () => {
    const body = { scrollTop: 120 }
    const held: number[] = []
    const pane = createPaneScroll({ body: () => body, listHeight: () => 900, hold: px => held.push(px), slid: async () => {}, tick: async () => {} })
    pane.open(false)
    body.scrollTop = 200 // what the list's own restore has set
    pane.drop()
    pane.back()
    await Promise.resolve()
    expect(body.scrollTop).toBe(200)
    expect(held.at(-1)).toBe(0)
  })
  it('the sheet restores the card\'s scroll only while that channel exists', () => {
    expect(scriptOf(sheet)).toMatch(/if \(music\.channels\.some\(c => c\.id === openId\.value\)\) cardScroll\.closed\(\)\s*else cardScroll\.drop\(\)/)
  })
})

describe('the spoken note says what happened', () => {
  it('a closed channel is said to be closed', () => {
    expect(lostNote('Chill', true)).toBe('Chill was closed.')
    expect(lostNote('Chill')).toBe('You can no longer add songs to Chill.')
    expect(scriptOf(sheet)).toMatch(/lostNote\(before\?\.name \?\? 'that channel', !music\.channels\.some\(x => x\.id === id\)\)/)
  })
})

describe('the phone\'s Saved button', () => {
  it('starts its name with the word on it', () => {
    expect(templateOf(card)).toMatch(/class="mc-save" :liked="liked" :label="liked \? `Saved\. \$\{heartLabel\}` : heartLabel"/)
  })
})

describe('a phone on its side', () => {
  it('draws a smaller cover, on the phone\'s card only', () => {
    expect(styleOf(card)).toMatch(/@media \(max-height: 500px\) \{\s*\.mc\.phone \.mc-cover \{ --sc-size: 96px; \}\s*\}/)
  })
})

describe('the "+N" circle', () => {
  it('lies over the face before it, as each face does, so its digits can be read', () => {
    // An avatar is positioned, so it would else paint above a plain circle after it.
    expect(styleOf(card)).toMatch(/\.mc-more \{[^}]*position: relative;/)
  })
})
