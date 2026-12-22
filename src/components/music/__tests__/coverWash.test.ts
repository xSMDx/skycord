import { describe, it, expect } from 'vitest'
import { washBox } from '../coverWash'
import wash from '../CoverWash.vue?raw'
import card from '../MusicChannelCard.vue?raw'
import flyout from '../../voice/MusicFlyout.vue?raw'
import callFlyout from '../../voice/CallFlyout.vue?raw'
import sheet from '../../voice/phone/PhoneMusicSheet.vue?raw'
import bottom from '../../ui/BottomSheet.vue?raw'
import search from '../MusicSearch.vue?raw'
import cover from '../SongCover.vue?raw'

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => /<style scoped>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? ''

describe('how far the wash reaches in its host', () => {
  it('from the host\'s top to 28px past what it ends under', () => {
    expect(washBox(300, 100, 0)).toEqual({ height: 228, shift: 0 })
  })
  it('in a host whose body scrolls, it keeps its size and moves with the content', () => {
    // Scrolled by 120: the end is drawn 120 higher, the wash's own origin is not.
    expect(washBox(180, 100, 120)).toEqual({ height: 228, shift: -120 })
  })
})

describe('one component draws the wash, with the crossfade it had', () => {
  it('crosses on the cover swap\'s values, opacity only', () => {
    expect(wash).toMatch(/const washIn[\s\S]*?PAGE_IN\.duration/)
    expect(wash).toMatch(/const washOut[\s\S]*?PAGE_OUT\.duration/)
    expect(wash).toMatch(/mode="out-in" @enter="washIn" @leave="washOut"/)
  })
  it('takes no pointer and no screen reader, and uses no property Chromium 86 lacks', () => {
    expect(templateOf(wash)).toMatch(/aria-hidden="true"/)
    expect(styleOf(wash)).toMatch(/pointer-events: none/)
    expect(styleOf(wash)).not.toMatch(/\binset\s*:|overflow:\s*clip|:has\(/)
  })
})

describe('the hosts draw it behind their own content', () => {
  it('the card hands it over when a host says it draws it, and draws it itself otherwise', () => {
    expect(card).toMatch(/washHosted\?: boolean/)
    expect(card).toMatch(/emit\('wash',/)
    expect(templateOf(card)).toMatch(/<CoverWash v-if="!washHosted"/)
  })
  it('it goes with the search, and as Back starts', () => {
    expect(card).toMatch(/const shownWash = computed\(\(\) => \(searching\.value \|\| leaving\.value \? null : wash\.value\)\)/)
    expect(templateOf(card)).toMatch(/class="mc-back"[^>]*@click="goBack"/)
  })
  it('CallFlyout and BottomSheet have an empty backdrop slot first, drawn only when filled', () => {
    expect(templateOf(callFlyout)).toMatch(/@click\.stop\s*>\s*(<!--[\s\S]*?-->\s*)?<div v-if="\$slots\.backdrop" class="fly-backdrop"><slot name="backdrop" \/><\/div>\s*<slot \/>/)
    expect(templateOf(bottom)).toMatch(/@pointercancel="onUp"\s*>\s*(<!--[\s\S]*?-->\s*)?<div v-if="\$slots\.backdrop" class="bs-backdrop"><slot name="backdrop" \/><\/div>\s*<div class="bs-grab">/)
  })
  it('the sheet\'s is clipped to its corners, behind its content, and only then isolated', () => {
    const css = styleOf(bottom)
    const rule = /\.bs-backdrop \{[^}]*\}/.exec(css)?.[0] ?? ''
    expect(rule).toMatch(/position: absolute; top: 0; right: 0; bottom: 0; left: 0/)
    expect(rule).toMatch(/overflow: hidden/)
    expect(rule).toMatch(/border-radius: inherit/)
    expect(rule).toMatch(/pointer-events: none/)
    expect(rule).toMatch(/z-index: -1/)
    expect(templateOf(bottom)).toMatch(/washed: !!\$slots\.backdrop/)
    expect(css).toMatch(/\.bs\.washed \{ isolation: isolate; \}/)
  })
  it('both music hosts fill the slot while a card is open', () => {
    for (const src of [flyout, sheet]) {
      expect(templateOf(src)).toMatch(/<template #backdrop>\s*<CoverWash hosted :image="(openId|head === 'none') \? wash\.image : null" :end="wash\.end" \/>/)
      expect(templateOf(src)).toMatch(/<MusicChannelCard [^>]*wash-hosted[^>]*@wash="/)
    }
  })
})

describe('fields and tiles on the phone sheet', () => {
  it('the sheet sets the fill its own cards use, through one property', () => {
    expect(styleOf(sheet)).toMatch(/\.pms-stage \{[^}]*--sheet-fill: var\(--hover\)/)
    expect(styleOf(sheet)).toMatch(/\.pms-card \{[^}]*background: var\(--hover\)/)
  })
  it('the search field, the chips and the glyph tile take it, and are unchanged elsewhere', () => {
    expect(styleOf(search)).toMatch(/\.ms-field \{[^}]*background: var\(--sheet-fill, var\(--bg-raised\)\)/)
    expect(styleOf(search)).toMatch(/\.ms-chip \{[^}]*background: var\(--sheet-fill, var\(--bg-raised\)\)/)
    expect(styleOf(cover)).toMatch(/(^|\n)span \{[^}]*background: var\(--sheet-fill, var\(--bg-raised\)\)/)
    expect(flyout).not.toMatch(/--sheet-fill/)
  })
})
