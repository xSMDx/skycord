import { describe, it, expect } from 'vitest'
import card from '../MusicChannelCard.vue?raw'
import rail from '../MusicCallRail.vue?raw'
import list from '../MusicQueueList.vue?raw'
import tag from '../AutoplayTag.vue?raw'
import settings from '../../settings/server/MusicPage.vue?raw'

/**
 * Where Autoplay shows (screens B, D, I and K): the row and its switch on the
 * card, the phone's button, and its name where the adder's would be. These
 * components cannot be mounted here (vitest runs in node), so the wiring is
 * read from the source; the words are musicControl's and tested there.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const tpl = templateOf(card)
const between = (src: string, a: string, b: string): string => {
  const from = src.indexOf(a), to = src.indexOf(b, from)
  expect(from, a).toBeGreaterThan(-1)
  expect(to, b).toBeGreaterThan(from)
  return src.slice(from, to)
}

describe('the desktop row', () => {
  const row = between(tpl, 'class="mc-auto"', 'ref="below"')
  it('sits after the vote and before the search', () => {
    expect(tpl.indexOf('class="mc-vote"')).toBeLessThan(tpl.indexOf('class="mc-auto"'))
  })
  it('shows only where the server offers it, not on the phone and not while searching', () => {
    expect(tpl).toContain('<div v-if="c.autoplayable && !phone && !searching" class="mc-auto" data-pingpong>')
  })
  it('is the shared switch, locked like the rest, with the line under it as its description', () => {
    expect(row).toMatch(/<ToggleSwitch[^>]*:model-value="!!c\.autoplay"[^>]*label="Autoplay"/)
    expect(row).toMatch(/<ToggleSwitch[^>]*:disabled="locked"/)
    expect(row).toMatch(/<ToggleSwitch[^>]*:aria-describedby="autoplayId"/)
    expect(row).toMatch(/:id="autoplayId"[^>]*>[\s\S]*<SwapText :text="autoplayLine"/)
    expect(card).toMatch(/autoplayLine = computed\(\(\) => \(chan\.value \? autoplayText\(chan\.value\) : ''\)\)/)
  })
  it('asks the server and shows what it says', () => {
    expect(card).toMatch(/setMusicAutoplay\(c\.value\.id, !c\.value\.autoplay\)/)
    expect(row).toContain('@update:model-value="toggleAutoplay"')
  })
})

describe('the phone button', () => {
  const actions = between(tpl, 'class="mc-actions"', 'phone && locked')
  it('stands between Save and Add, and keeps the row there when it is alone', () => {
    expect(tpl).toContain('v-if="phone && (actions.save || actions.autoplay || actions.add)"')
    expect(actions.indexOf('actions.save"')).toBeLessThan(actions.indexOf('actions.autoplay"'))
    expect(actions.indexOf('actions.autoplay"')).toBeLessThan(actions.indexOf('actions.add"'))
  })
  it('says whether it is on, and is disabled without control', () => {
    const b = between(actions, 'v-if="actions.autoplay"', '</button>')
    expect(b).toContain(':aria-pressed="!!c.autoplay"')
    expect(b).toContain(':disabled="locked"')
    expect(b).toContain('v-press="0.97"')
  })
  it('is as tall as its neighbours and takes the accent tint when on', () => {
    const css = styleOf(card)
    expect(css).toMatch(/\.mc\.phone \.mc-save, \.mc\.phone \.mc-autob, \.mc\.phone \.mc-add \{[^}]*height: 44px/)
    expect(css).toMatch(/\.mc\.phone \.mc-autob\[aria-pressed="true"\] \{[^}]*rgba\(var\(--accent-rgb\), \.16\)[^}]*var\(--accent-text\)/)
  })
})

describe('its name where the adder would be', () => {
  it('is the mark and the word', () => {
    expect(tag).toMatch(/import \{ Infinity as \w+ \} from 'lucide-vue-next'/)
    expect(templateOf(tag)).toContain('Autoplay')
    expect(templateOf(tag)).toContain('aria-hidden="true"')
  })
  it('on the card, only for a song nobody added', () => {
    expect(tpl).toContain('<AutoplayTag v-if="c.now?.addedBy === null" class="mc-by" />')
  })
  it('in History', () => {
    expect(tpl).toMatch(/<template v-else-if="r\.autoplay">[\s\S]{0,160}<AutoplayTag/)
  })
  it('on the call rail, instead of "Added by"', () => {
    const t = templateOf(rail)
    expect(t).toMatch(/<AutoplayTag v-if="c\.now\.addedBy === null"[^>]*\/>\s*<span v-else class="cr-by">Added by/)
    expect(t).toMatch(/<AutoplayTag v-if="e\.addedBy === null"/)
  })
  it('in Up next', () => {
    expect(templateOf(list)).toMatch(/<AutoplayTag v-if="e\.addedBy === null" class="mq-who" \/>/)
  })
})

describe('the server setting', () => {
  it('shows only where there is a source for it, and is no longer called a later phase', () => {
    expect(templateOf(settings)).toMatch(/<div v-if="sourcesState !== 'none'" class="st-row">\s*<div class="st-row-text">\s*<span class="st-row-title">Autoplay/)
    expect(settings).not.toMatch(/later phase/)
  })
})
