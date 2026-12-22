import { describe, it, expect } from 'vitest'
import flyout from '../MusicFlyout.vue?raw'
import cover from '../../music/SongCover.vue?raw'

/** The file without comments, so a word in a comment cannot satisfy a check. */
const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '')
const f = code(flyout)
const tpl = /<template>([\s\S]*)<\/template>/.exec(f)?.[1] ?? ''
const css = /<style scoped>([\s\S]*?)<\/style>/.exec(f)?.[1] ?? ''
const c = code(cover)

/** The opening tag that holds `marker`. */
const tagWith = (src: string, marker: string): string => {
  const at = src.indexOf(marker)
  expect(at, `"${marker}" is in the source`).toBeGreaterThan(-1)
  const from = src.slice(src.lastIndexOf('<', at))
  return from.slice(0, from.indexOf('>') + 1)
}

describe('music panel: one width', () => {
  it('asks the flyout for 372 px and drops the content-sized min-width', () => {
    expect(tagWith(tpl, '<CallFlyout')).toContain(':width="372"')
    expect(css).not.toMatch(/min-width:\s*312px/)
    expect(css).not.toMatch(/\.mf-empty[^}]*width:\s*264px/)
  })
})

describe('music panel: the parked list', () => {
  it('the list pane takes the parked class from the parked flag, and parked means hidden', () => {
    expect(tagWith(tpl, 'ref="listEl"')).toContain(':class="{ parked: parked }"')
    expect(css).toMatch(/\.mf-pane\.parked\s*\{[^}]*visibility:\s*hidden/)
  })
  it('opens and goes back through the park helper, which is handed the real open and back', () => {
    expect(f).toMatch(/createPushPark\(\{\s*open,\s*back,/)
    expect(f).toMatch(/setParked: v => \{ parked\.value = v \}/)
    expect(f).toMatch(/getAnimations\(\)/)
    expect(tagWith(tpl, '<MusicChannelCard')).toContain('@back="goBack"')
    expect(tagWith(tpl, '@click="openCard(')).toContain('@click="openCard(c.id, $event.currentTarget as HTMLElement)"')
  })
})

describe('music panel: rows', () => {
  it('shows a cover from the entry (inline cover, else coverPath)', () => {
    const tag = tagWith(tpl, '<SongCover')
    expect(tpl).toMatch(/<SongCover[\s\S]*?<\/SongCover>/)
    expect(tpl).toContain(':cover="c.now?.cover ?? null"')
    expect(tpl).toContain(':path="c.now?.coverPath ?? null"')
    expect(tag).toBeTruthy()
  })
  it('the cover goes through useAuthedImage and the shared rules, with the glyph as fallback', () => {
    expect(c).toMatch(/useAuthedImage\(\(\) => coverPathToLoad\(seen\.value, props\.cover, props\.path\)\)/)
    expect(c).toMatch(/coverToShow\(props\.cover, src\.value, state\.value\)/)
    expect(tpl).toMatch(/<SongCover[\s\S]{0,200}<Music2 /)
    expect(c).toMatch(/new IntersectionObserver/)
  })
  it('the second line is the tested rule, fed the entry and whether it is paused', () => {
    expect(f).toMatch(/nowLine\(c\.now, isPaused\(c\)\)/)
  })
  it('channel name and second line are PingPongText, with data-pingpong on the row', () => {
    expect(f).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    expect(tagWith(tpl, '<li v-for="c in music.channels"')).toContain('data-pingpong')
    expect(tpl).toMatch(/<PingPongText class="mf-name" :text="c\.name" \/>/)
    expect(tpl).toMatch(/<PingPongText class="mf-now" :text="rowLine\(c\)" \/>/)
  })
})

describe('music panel: actions live in a row menu (mouse); touch keeps its icons', () => {
  const row = (): string => /<li v-for="c in music\.channels"[\s\S]*?<\/li>/.exec(tpl)?.[0] ?? ''
  it('the row opens the menu on right-click and from a ⋯ button, built from the tested items', () => {
    expect(tagWith(tpl, '<li v-for="c in music.channels"')).toContain('@contextmenu="rowContext($event, c)"')
    expect(tagWith(tpl, 'class="mf-more"')).toContain('@click="rowMenu($event, c)"')
    expect(tagWith(tpl, 'class="mf-more"')).toMatch(/aria-label="`More actions for \$\{c\.name\}`"|:aria-label="`More actions for \$\{c\.name\}`"/)
    expect(f).toMatch(/channelMenuItems\(/)
    expect(f).toMatch(/openMenu\(menuAnchorFor\(ev\), items\)/)
    expect(f).toMatch(/canPauseOrResume\(c\)/)
    expect(f).toMatch(/canCloseMusic\(c, me\.value/)
  })
  it('a right-click goes through the tested rule, with the pointer kind and the form', () => {
    expect(f).toMatch(/opensRowMenu\(matchMedia\('\(pointer: coarse\)'\)\.matches, !!\(ev\.target as Element\)\.closest\('\.mf-inline'\)\)/)
  })
  it('each right comes from the same rule the icons use', () => {
    expect(f).toContain('const ctl = canControlMusic(c, me.value, manageMusic.value)')
    expect(f).toContain('canControl: ctl, canSkip: canSkipMusic(c, me.value, ctl), canClose: canCloseMusic(c, me.value, ctl)')
  })
  it('Close asks first: the menu only opens the confirm, which closes the channel', () => {
    expect(tpl).toMatch(/<ConfirmModal[^>]*v-if="closeAsk"/)
    expect(tpl).toMatch(/:z="9000"/)
    expect(tpl).toMatch(/@confirm="doClose"/)
    expect(f).toMatch(/const doClose = \(\): void => \{[^}]*closeMusicChannel\(/)
    expect(f).toMatch(/close: \(\) => \{ closeAsk\.value = c \}/)
  })
  it('the ⋯ is only seen with hover or keyboard focus, in the chevron place, and only for a mouse', () => {
    expect(css).toMatch(/\.mf-more\s*\{[^}]*opacity:\s*0/)
    expect(css).toMatch(/\.mf-row:hover \.mf-more,[^{}]*\{\s*opacity:\s*1/)
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\)\s*\{[^@]*\.mf-acts\s*\{\s*display:\s*none/)
    expect(css).toMatch(/\.mf-more\s*\{[^}]*display:\s*none/)
  })
  it('the chevron is decoration: it never takes a click meant for the ⋯ under it', () => {
    expect(css).toMatch(/\.mf-chev\s*\{[^}]*pointer-events:\s*none/)
  })
  it('nothing is laid over the pill any more', () => {
    expect(css).not.toMatch(/\.mf-acts\s*\{[^}]*position:\s*absolute/)
    expect(css).not.toMatch(/\.mf-row\s*\{\s*position:\s*relative/)
  })
  it('touch keeps its line of 44 px icons, with all four actions', () => {
    expect(css).toMatch(/@media \(pointer: coarse\)\s*\{[^}]*\.mf-icon\s*\{\s*width:\s*44px;\s*height:\s*44px/)
    expect(css).toMatch(/\.mf-acts\s*\{\s*margin-left:\s*auto/)
    for (const l of ['Skip the track in', 'Add a track to', 'for everyone in', 'for everyone`']) expect(row()).toContain(l.replace('`', ''))
  })
})

describe('music panel: the chevron and the ⋯ at rest', () => {
  /** The selectors of every rule that sets `decl`, one per comma part. */
  const selectorsSetting = (decl: RegExp): string[] =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(m => decl.test(m[2]!)).flatMap(m => m[1]!.split(',').map(s => s.trim()))

  it('the chevron fades only in a row that has a ⋯ to take its place', () => {
    const fading = selectorsSetting(/opacity:\s*0;/).filter(s => s.includes('.mf-chev'))
    expect(fading.length).toBeGreaterThan(0)
    for (const s of fading) expect(s).toMatch(/:has\([^)]*\.mf-more[^)]*\)|\.menu-open/)
  })
  it('a mouse click leaves nothing behind: keyboard focus only, never :focus-within', () => {
    const rules = selectorsSetting(/opacity:\s*[01];/).filter(s => /\.mf-(more|chev)/.test(s))
    for (const s of rules) expect(s).not.toContain(':focus-within')
    // Scoped to the row's top line: a text field always counts as :focus-visible, so the link form must not light the ⋯.
    for (const cls of ['.mf-more', '.mf-chev']) {
      expect(rules.some(s => s.includes('.mf-tune:has(:focus-visible)') && s.includes(cls)), cls).toBe(true)
    }
  })
  it('and both stay swapped while this row\'s own menu is open', () => {
    expect(tagWith(tpl, '<li v-for="c in music.channels"')).toContain("'menu-open': rowMenuShows(ownMenu, menu, c.id)")
    expect(css).toMatch(/\.mf-row\.menu-open \.mf-more[^{}]*\{\s*opacity:\s*1/)
    expect(css).toMatch(/\.mf-row\.menu-open \.mf-chev[^{}]*\{\s*opacity:\s*0/)
    expect(f).toMatch(/openMenu\(menuAnchorFor\(ev\), items\)\s*ownMenu\.value = \{ id: c\.id, items: menu\.items \}/)
  })
  it('a row with nothing to offer draws no ⋯', () => {
    expect(tagWith(tpl, 'class="mf-more"')).toContain('v-if="channelMenu(c).length"')
  })
})

describe('music panel: what the menu\'s items are wired to', () => {
  it('Pause and Resume call their own request, never the toggle', () => {
    expect(f).toMatch(/pause: \(\) => \{[^}]*clearMusicError\(\); pauseMusic\(c\.id\) \}/)
    expect(f).toMatch(/resume: \(\) => \{[^}]*clearMusicError\(\); resumeMusic\(c\.id\) \}/)
    expect(/const channelMenu = [\s\S]*?\n\}/.exec(f)?.[0]).not.toContain('togglePause')
  })
  it('Add a link… opens the form and puts the caret in it', () => {
    expect(f).toMatch(/add: \(\) => \{ void openLinkForm\(linkForm, c\.id\) \}/)
    expect(f).toMatch(/openFor: \(\) => queueFor\.value,\s*open: id => \{ queueUrl\.value = ''; queueFor\.value = id \}/)
    expect(f).toMatch(/tick: \(\) => nextTick\(\)/)
    expect(f).toMatch(/focus: \(\) => \{ listEl\.value\?\.querySelector<HTMLInputElement>\('\.mf-inline \.mf-input'\)\?\.focus\(\) \}/)
  })
})

describe('music panel: the park wrapper', () => {
  it('waits for the list animations to end, watches them, and checks the open channel', () => {
    expect(f).toMatch(/settled: async \(\) => \{ await Promise\.allSettled\(\(listEl\.value\?\.getAnimations\(\) \?\? \[\]\)\.map\(a => a\.finished\)\) \}/)
    expect(f).toMatch(/openId: \(\) => openId\.value/)
  })
})
