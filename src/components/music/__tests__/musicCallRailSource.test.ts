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
