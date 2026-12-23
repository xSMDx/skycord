import { describe, it, expect } from 'vitest'
import { HEAD_PX, phoneActions, sheetHead, paneShift, searchOver } from '../phoneCard'
import { heartPlan } from '../musicSearchLogic'
import { canControlMusic } from '../../../composables/musicControl'
import type { MusicChannelView } from '../../../composables/useMusic'
import card from '../MusicChannelCard.vue?raw'
import sheet from '../../voice/phone/PhoneMusicSheet.vue?raw'
import flyout from '../../voice/MusicFlyout.vue?raw'
import search from '../MusicSearch.vue?raw'

/** The phone's channel sheet as on the approved screen: the rules, then the wiring. */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const tpl = templateOf(card)
const css = styleOf(card)
const sheetTpl = templateOf(sheet)

const chan = (control: 'call' | 'listeners', listeners: string[]) => ({ control, listeners }) as unknown as MusicChannelView
const song = { kind: 'catalog', ref: 'r', url: null, addedBy: 'other' } as unknown as Parameters<typeof heartPlan>[0]
const theirs = { kind: 'library', ref: 'r', url: null, addedBy: 'other' } as unknown as Parameters<typeof heartPlan>[0]
const buttons = (c: MusicChannelView, now: Parameters<typeof heartPlan>[0]) =>
  phoneActions({ hasPlan: !!heartPlan(now, 'me'), canControl: canControlMusic(c, 'me', false), autoplayable: false })

describe('which of Save and Add show', () => {
  it('both for someone who controls the channel', () => {
    expect(buttons(chan('listeners', ['me']), song)).toEqual({ save: true, autoplay: false, add: true })
  })
  it('Save alone for a listener-only channel you have not joined', () => {
    expect(buttons(chan('listeners', ['x']), song)).toEqual({ save: true, autoplay: false, add: false })
  })
  it('both when not listening to a channel the whole call may control', () => {
    expect(buttons(chan('call', ['x']), song)).toEqual({ save: true, autoplay: false, add: true })
  })
  it('Add alone for a song that can have no heart, and none when there is neither', () => {
    expect(buttons(chan('call', []), theirs)).toEqual({ save: false, autoplay: false, add: true })
    expect(buttons(chan('listeners', []), theirs)).toEqual({ save: false, autoplay: false, add: false })
    expect(buttons(chan('call', []), null)).toEqual({ save: false, autoplay: false, add: true })
  })
})

describe('Autoplay between Save and Add', () => {
  it('shows where the server offers it, for people without control too', () => {
    expect(phoneActions({ hasPlan: true, canControl: true, autoplayable: true })).toEqual({ save: true, autoplay: true, add: true })
    expect(phoneActions({ hasPlan: false, canControl: false, autoplayable: true })).toEqual({ save: false, autoplay: true, add: false })
  })
})

describe('the head of the sheet', () => {
  const at = { card: false, search: false, cardLeaving: false, searchLeaving: false }
  it('titles the list, has none over a channel, and names the search', () => {
    expect(sheetHead(at)).toBe('title')
    expect(sheetHead({ ...at, card: true })).toBe('none')
    expect(sheetHead({ ...at, search: true })).toBe('search')
    expect(sheetHead({ ...at, card: true, search: true })).toBe('search')
  })
  it('is the next one as soon as Back starts', () => {
    expect(sheetHead({ ...at, card: true, cardLeaving: true })).toBe('title')
    expect(sheetHead({ ...at, card: true, search: true, searchLeaving: true })).toBe('none')
    expect(sheetHead({ ...at, search: true, searchLeaving: true })).toBe('title')
  })
  it('keeps every pane where it was drawn for while the head comes and goes', () => {
    expect(paneShift('title', 'title')).toBe(0)
    expect(paneShift('title', 'search')).toBe(0)
    expect(paneShift('title', 'none')).toBe(HEAD_PX)
    expect(paneShift('none', 'title')).toBe(-HEAD_PX)
    expect(paneShift('none', 'search')).toBe(-HEAD_PX)
    expect(paneShift('none', 'none')).toBe(0)
    expect(paneShift('search', 'none')).toBe(HEAD_PX)
  })
})

describe('where a search goes back to', () => {
  it('the card when it was opened on the card, else the list', () => {
    expect(searchOver('a', 'a')).toBe('card')
    expect(searchOver(null, 'a')).toBe('list')
    expect(searchOver('b', 'a')).toBe('list')
  })
})

describe('wiring: the sheet', () => {
  it('asks for the phone card, and Add opens the search of that channel over it', () => {
    expect(sheetTpl).toMatch(/<MusicChannelCard[^>]*\sphone[\s>]/)
    expect(sheetTpl).toMatch(/<MusicChannelCard[^>]*@add="addFromCard"/)
    expect(sheet).toMatch(/const addFromCard = [\s\S]*?x\.id === openId\.value[\s\S]*?startSearch\(c, from\)/)
    expect(sheet).toMatch(/searchPush\.listEl\.value = overCard \? cardEl\.value : listEl\.value/)
  })
  it('keeps the card\'s own scroll, parks it under the search, and takes the wash off', () => {
    expect(sheet.match(/createPaneScroll\(/g)).toHaveLength(2)
    expect(sheet).toMatch(/cardScroll\.back\(\)/)
    expect(sheetTpl).toMatch(/parked: searchId !== null/)
    expect(sheetTpl).toMatch(/:image="head === 'none' \? wash\.image : null"/)
  })
  it('hides the sheet title over a channel and keeps the dialog\'s name', () => {
    expect(sheetTpl).toMatch(/title="Music in this call"[^>]*:headless="head === 'none'"/)
  })
})

describe('wiring: the card', () => {
  it('draws Save through the one heart, and Add, under the block the wash ends below', () => {
    expect(tpl).toMatch(/<HeartButton v-if="plan && !phone"/)
    expect(tpl).toMatch(/<HeartButton\s+v-if="actions\.save"[^>]*class="mc-save"/)
    expect(tpl).toMatch(/v-if="actions\.add"[\s\S]{0,200}emit\('add'/)
    expect(tpl.indexOf('class="mc-actions"')).toBeGreaterThan(tpl.indexOf('mc-err'))
    expect(tpl).toMatch(/liked \? 'Saved' : 'Save'/)
  })
  it('has no inline search field on the phone', () => {
    expect(card).toMatch(/canControl\.value && !props\.phone \? MusicSearch : Bare/)
  })
  it('centres a 168px cover over 48px buttons and a 56px play', () => {
    expect(tpl).toMatch(/:size="phone \? 168 : 72"/)
    expect(css).toMatch(/\.mc\.phone \.mc-now \{[^}]*flex-direction: column/)
    expect(css).toMatch(/\.mc\.phone \.mc-btn \{ width: 48px; height: 48px/)
    expect(css).toMatch(/\.mc\.phone \.mc-play \{ width: 56px; height: 56px/)
    expect(css).toMatch(/\.mc\.phone \.mc-title \{[^}]*font-size: 19px/)
  })
  it('gives the call panel none of this', () => {
    expect(templateOf(flyout)).not.toMatch(/\sphone[\s>=]/)
    expect(css).not.toMatch(/(^|\n)\s*\.mc-(actions|save|add) /)
  })
})

describe('the phone search\'s Add button', () => {
  it('has the sheet\'s fill, so it has a box', () => {
    expect(styleOf(search)).toMatch(/\.ms-add \{ min-height: 44px;[^}]*background: var\(--sheet-fill, var\(--bg-raised\)\)/)
  })
})

describe('what a tap or the taller tabs leave behind', () => {
  it('takes down the tooltip a tapped row raised, so it does not cover the card\'s head', () => {
    expect(sheet).toMatch(/const openCard = async[^\n]*\{\s*hideTip\(\)/)
  })
  it('keeps Clear level with the line beside it at its 44px', () => {
    expect(css).toMatch(/\.mc\.phone :deep\(\.mq-head\) \{ align-items: center; \}/)
  })
})
