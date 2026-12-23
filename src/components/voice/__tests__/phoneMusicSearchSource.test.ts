import { describe, it, expect } from 'vitest'
import sheet from '../phone/PhoneMusicSheet.vue?raw'
import search from '@/components/music/MusicSearch.vue?raw'

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>\s*<style/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => /<style[^>]*>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? ''
const tpl = templateOf(sheet)
const css = styleOf(sheet)

describe('phone: search over the whole sheet (screen L)', () => {
  it('Add opens search for that channel instead of the link form', () => {
    expect(tpl).toContain('@click="startSearch(c, $event.currentTarget as HTMLElement)"')
    expect(tpl).not.toContain('submitQueue')
    expect(tpl).not.toContain('v-model="queueUrl"')
    expect(tpl).not.toContain('Link to add to')
  })

  it('uses a second useChannelPush for the search pane, sharing the list element', () => {
    expect((sheet.match(/useChannelPush\(\)/g) ?? []).length).toBe(2)
    expect(sheet).toMatch(/open: openSearch/)
    expect(sheet).toMatch(/searchPush\.listEl\.value = overCard \? cardEl\.value : listEl\.value/)
  })

  it('shows back, "Add to <name>" and MusicSearch for the channel, the field focused', () => {
    expect(sheet).toMatch(/import MusicSearch from '@\/components\/music\/MusicSearch\.vue'/)
    expect(tpl).toContain('Add to {{ searchChannel.name }}')
    expect(tpl).toMatch(/<MusicSearch\s+ref="searchEl"\s+mode="channel"\s+:channel-id="searchId"\s+autofocus/)
    expect(tpl).toMatch(/class="pms-back"[^>]*'Back to channels'"[^>]*@click="closeSearch"/)
  })

  it('closes the pane if control is lost or the channel closes', () => {
    expect(sheet).toMatch(/watch\(searchChannel,[\s\S]{0,300}searchPush\.reset\(\)/)
    expect(sheet).toMatch(/canControlMusic\(c, me\.value, manageMusic\.value\)/)
  })

  it('keeps the list unreachable and the stage pushed while search is open', () => {
    expect(tpl).toMatch(/pushed: openId !== null \|\| searchId !== null/)
    expect(tpl).toContain('inertList || searchPush.inertList.value')
  })

  it('every target is at least 44px', () => {
    const back = /\.pms-back\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(back).toMatch(/min-width:\s*44px/)
    expect(back).toMatch(/min-height:\s*44px/)
  })
})

describe('phone rows', () => {
  it('draw the song cover through SongCover with its coverPath', () => {
    expect(sheet).toMatch(/import SongCover from '@\/components\/music\/SongCover\.vue'/)
    expect(tpl).toMatch(/<SongCover[\s\S]{0,120}:cover="c\.now\?\.cover \?\? null" :path="c\.now\?\.coverPath \?\? null"/)
  })
  it('write names with PingPongText and carry data-pingpong on the row', () => {
    expect(sheet).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    expect(tpl).toMatch(/class="pms-ch"[^>]*data-pingpong/)
    expect(tpl).toContain('<PingPongText class="pms-name" :text="c.name" />')
    expect(tpl).toContain('<PingPongText class="pms-now" :text="nowLine(c)" />')
  })
})

describe('phone search, fix round 1', () => {
  const sheetSrc = sheet
  const bottom = (globalThis as unknown as { __bs?: string }).__bs
  void bottom

  it('clears the old refusal as the pane opens and draws no list refusal while the list is parked', () => {
    expect(sheetSrc).toMatch(/music\.error = ''/)
    expect(sheetSrc).toMatch(/const listError = computed\(\(\) => \(searchId\.value === null \? music\.error : ''\)\)/)
    expect(tpl).not.toMatch(/v-if="music\.error &&/)
    expect(tpl).toMatch(/v-if="listError && refusedAt === c\.id"/)
  })

  it('answers Escape in order: text, then the pane, then the sheet', () => {
    expect(tpl).toMatch(/<BottomSheet[^>]*:escape-guard="onEscape"/)
    expect(sheetSrc).toMatch(/escapeStep\(\{ paneOpen: searchId\.value !== null, hasText: [^}]*\}\)/)
    expect(tpl).toMatch(/<MusicSearch\s+ref="searchEl"/)
  })

  it('gives the list\'s scroll and height to createPaneScroll, with Back ending the open\'s own release', () => {
    expect(sheetSrc).toMatch(/createPaneScroll\(\{/)
    expect(sheetSrc).toMatch(/getAnimations\(\)[\s\S]{0,200}finished/)
    expect(sheetSrc).toMatch(/const release = remember\(\)\s*await openCardPush\(id, from\)\s*void release\(\)/)
    expect(sheetSrc).toMatch(/const release = overCard \? cardScroll\.open\(searchId\.value !== null\) : remember\(\)\s*void openSearchPush\(c\.id, from\)\.then\(release\)/)
  })

  it('puts the scroll back as Back starts, and holds the stage with that height', () => {
    expect(sheetSrc).toMatch(/\.bs-body/)
    // Back: scroll restored before back() runs, not in a watcher after it ends.
    expect(sheetSrc).toMatch(/const closeSearch = \(\): void => \{\s*searchLeaving\.value = true\s*if \(openId\.value !== null\) cardScroll\.back\(\)\s*else restore\(\)\s*searchPush\.back\(\)/)
    expect(sheetSrc).toMatch(/const backCard = \(\): void => \{\s*cardLeaving\.value = true\s*restore\(\)\s*back\(\)/)
    expect(tpl).toContain('@back="backCard"')
    expect(tpl).toMatch(/:style="stageHeight \? \{ minHeight: stageHeight \+ 'px' \} : undefined"/)
  })

  it('will not open a pane for a channel it cannot control', () => {
    expect(sheetSrc).toMatch(/const startSearch = [\s\S]{0,160}canControlMusic\(c, me\.value, manageMusic\.value\)/)
    expect(tpl).toContain('@click="startSearch(c, $event.currentTarget as HTMLElement)"')
  })

  it('replaces the sheet title with back and "Add to <name>" in the head slot, 44px and pressable', () => {
    expect(tpl).toMatch(/<template #head>/)
    expect(tpl).toMatch(/class="pms-back"[^>]*v-press="0\.94"[^>]*'Back to channels'"/)
    expect(tpl).not.toContain('<header class="pms-search-head">')
  })

  it('every control the pane draws is at least 44px on touch: the head\'s and MusicSearch\'s own', () => {
    const head = /<template #head>([\s\S]*?)<\/template>\s*<div class="pms-stage/.exec(tpl)?.[1] ?? ''
    const own = [...head.matchAll(/<button[^>]*class="([^"]+)"/g)].map(m => m[1].split(/\s+/))
    expect(own.length).toBeGreaterThan(0)
    for (const classes of own) {
      const rule = classes.map(c => new RegExp(`\\.${c}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '').join(' ')
      expect(rule, classes.join(' ')).toMatch(/min-width:\s*(4[4-9]|[5-9]\d)px/)
      expect(rule, classes.join(' ')).toMatch(/min-height:\s*(4[4-9]|[5-9]\d)px/)
    }
    // MusicSearch's controls, as sized for a finger.
    const msTpl = /<template>([\s\S]*)<\/template>\s*<style/.exec(search)?.[1] ?? ''
    const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(search)?.[1] ?? ''
    const buttons = [...msTpl.matchAll(/<button[^>]*?class="([^"]+)"/g)].map(m => m[1].split(/\s+/))
    expect(buttons.length).toBeGreaterThan(3)
    for (const classes of buttons) {
      const sized = classes.filter(c => new RegExp(`\\.${c}\\b[^{]*\\{[^}]*(min-height|height):\\s*(4[4-9]|[5-9]\\d)px`).test(coarse))
      const hidden = classes.some(c => new RegExp(`\\.${c}\\s*\\{[^}]*display:\\s*none`).test(coarse))
      expect(sized.length > 0 || hidden, `touch size of .${classes.join('.')}`).toBe(true)
    }
    expect(coarse).toMatch(/\.ms-field \{ height: 44px; \}/)
  })

  it('keeps one head height whichever state the sheet is in', () => {
    expect(tpl).toMatch(/<div v-if="head === 'search' && searchChannel" class="pms-headline pms-search-head">/)
    expect(tpl).toMatch(/<div v-else class="pms-headline">Music in this call<\/div>/)
    expect(css).toMatch(/\.pms-headline \{[^}]*min-height: 44px/)
  })

  it('keeps no stopgap override of the search pane sizes', () => {
    expect(css).not.toMatch(/:deep\(\.ms-/)
  })

  it('says so, and moves focus to the channel row, when control is lost', () => {
    expect(sheetSrc).toMatch(/lostNote\(/)
    expect(tpl).toMatch(/role="status" aria-live="polite"/)
    expect(tpl).toContain(':data-ch="c.id"')
  })

  it('draws the cover glyph at 20px', () => {
    expect(css).toMatch(/\.pms-badge :deep\(\.mf-badge svg\)\s*\{[^}]*width:\s*20px/)
  })
})
