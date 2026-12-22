import { describe, it, expect } from 'vitest'
import rail from '../MusicCallRail.vue?raw'

/** The Your music rail follows the same control rule as the card and the flyout. */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const tpl = templateOf(rail)
const tagWith = (src: string, marker: string): string => {
  const at = src.indexOf(marker)
  expect(at, `"${marker}" is in the source`).toBeGreaterThan(-1)
  const from = src.slice(src.lastIndexOf('<', at))
  let quote = ''
  for (let i = 0; i < from.length; i++) {
    const c = from[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '>') return from.slice(0, i + 1)
  }
  return from
}
const CTL = 'canControlMusic(c, me, manageMusic)'

describe('the Your music rail: locked rows', () => {
  it('takes who may do what from the one rights composable', () => {
    expect(rail).toMatch(/from '@\/composables\/useMusicRights'/)
    expect(rail).toContain('useMusicRights(')
    expect(rail).not.toMatch(/canInServer|channelsByServer/)
  })

  it('skips the playing entry, where canSkipMusic allows', () => {
    const skip = tagWith(tpl, '@click="skipMusic(c.id, c.now?.id)"')
    expect(skip).toContain(`:disabled="!canSkipMusic(c, me, ${CTL})"`)
    expect(skip).toContain('`Skip for everyone in ${c.name}`')
  })

  it('disables Pause, Play now and Close without the right, and keeps their labels', () => {
    expect(tagWith(tpl, '@click="togglePauseMusic(c)"')).toContain(`:disabled="!${CTL}"`)
    const playNow = tagWith(tpl, '@click="playNowMusic(c.id, e.id)"')
    expect(playNow).toContain(`:disabled="!${CTL}"`)
    expect(playNow).toContain('Play ${titleOf(e)} now')
    const close = tagWith(tpl, '@click="closeMusicChannel(c.id)"')
    expect(close).toContain(`:disabled="!canCloseMusic(c, me, ${CTL})"`)
    expect(close).toContain('`Close ${c.name} for everyone`')
  })

  it('keeps the listen and Join control', () => {
    expect(tagWith(tpl, '@click="listenToMusic(music.listeningTo === c.id ? null : c.id)"')).toContain('class="cr-tune"')
  })
})

describe('the Your music rail: a search hit can be the current song', () => {
  const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(rail)?.[1] ?? ''

  it('sends a hit as its private music db source and a library song as its trackId', () => {
    expect(script).toMatch(/const sourceOf = \(t: LibTrack\): MusicSource =>\s*t\.hit \? \{ source: \{ kind: 'catalog', id: t\.id \} \} : \{ trackId: t\.id \}/)
    expect(script).toMatch(/queueMusic\(channelId, sourceOf\(props\.selected\)\)/)
    expect(script).toMatch(/createMusicChannel\(n, sourceOf\(props\.selected\)\)/)
  })
  it('never sends the id of a hit as a library trackId', () => {
    expect(script).not.toMatch(/trackId: props\.selected\.id/)
    expect(script).not.toMatch(/shareToChannel\(channelId, props\.selected\.id\)/)
  })
  it('still moves your ear to the channel first, as sharing does', () => {
    expect(script).toMatch(/if \(music\.listeningTo !== channelId\) listenToMusic\(channelId\)/)
  })
  it('long titles and artists use PingPongText, and the card is the row that plays it', () => {
    expect(rail).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    expect(tagWith(tpl, '@click="listenToMusic(music.listeningTo === c.id ? null : c.id)"')).toContain('data-pingpong')
    expect(tpl).toMatch(/<PingPongText[^>]*:text="songLine\(c\.now\)"/)
    expect(tagWith(tpl, 'class="cr-nextrow"')).toContain('data-pingpong')
    expect(tpl).toMatch(/<PingPongText class="cr-nexttitle" :text="titleOf\(e\)"/)
  })
})

describe('the Your music rail: a slot under the channel rows', () => {
  it('has a default slot after the channel list, for the line the modal puts there', () => {
    expect(tpl).toMatch(/<slot \/>/)
    expect(tpl.indexOf('<slot />')).toBeGreaterThan(tpl.indexOf('class="cr-list"'))
    expect(tpl.indexOf('<slot />')).toBeLessThan(tpl.indexOf('class="cr-new"'))
  })
})

describe('the Your music rail: the playing song\'s cover', () => {
  it('draws it through SongCover, so a private music db song has one too', () => {
    expect(rail).toMatch(/import SongCover from '\.\/SongCover\.vue'/)
    const art = tagWith(tpl, 'class="cr-art"')
    expect(art).toMatch(/^<SongCover/)
    expect(art).toContain(':cover="c.now?.cover ?? null"')
    expect(art).toContain(':path="c.now?.coverPath ?? null"')
    expect(art).toContain(':size="40"')
    expect(tpl).not.toMatch(/<img v-if="c\.now\?\.cover"/)
  })
  it('keeps the rail\'s own look, the empty state included', () => {
    expect(rail).toMatch(/\.cr-art \{[^}]*width: 40px; height: 40px; border-radius: var\(--edge-sm\)/)
    expect(rail).toMatch(/\.cr-card\.on \.cr-art:not\(\.art\) \{ color: var\(--accent-text\); \}/)
  })
})
