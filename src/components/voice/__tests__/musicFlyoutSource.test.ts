import { describe, it, expect } from 'vitest'
import flyout from '../MusicFlyout.vue?raw'
import callFlyout from '../CallFlyout.vue?raw'
import push from '@/composables/useChannelPush.ts?raw'
import rights from '@/composables/useMusicRights.ts?raw'

/**
 * The desktop flyout opens a channel's card by pushing it in beside the list.
 * Markup and motion wiring sit in components that cannot be mounted here
 * (vitest runs in node), so they are read from the source.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const tpl = templateOf(flyout)

/** The opening tag that holds `marker`, quotes respected. */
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

describe('flyout: the card for an opened channel', () => {
  it('renders MusicChannelCard for the opened channel, with the call people, and goes back on its back', () => {
    expect(flyout).toMatch(/import MusicChannelCard from '@\/components\/music\/MusicChannelCard\.vue'/)
    const card = tagWith(tpl, '<MusicChannelCard')
    expect(tagWith(tpl, 'ref="cardEl"')).toContain('v-if="openId"')
    expect(card).toContain(':channel-id="openId"')
    expect(card).toContain(':people="voice.participants"')
    expect(card).toContain('@back="goBack"')
  })

  it('opens from the row button, handing over the element so focus can come back to it', () => {
    expect(tagWith(tpl, '@click="openCard(c.id, $event.currentTarget as HTMLElement)"')).toContain('class="mf-open"')
  })

  it('keeps the list in the DOM, inert and hidden from assistive tech while the card is open', () => {
    const list = tagWith(tpl, 'ref="listEl"')
    expect(list).toContain(`:inert="inertList || undefined"`)
    expect(list).toContain(`:aria-hidden="inertList ? 'true' : undefined"`)
    expect(tpl).not.toMatch(/<ul[^>]*v-if="openId/)
  })

  it('keeps the row buttons the card does not have: add a link, and close', () => {
    expect(tpl).toContain('@click="toggleQueue(c.id)"')
    expect(tpl).toContain('@click="closeMusicChannel(c.id)"')
    expect(tpl).toContain('v-if="queueFor === c.id && canControlMusic(c, me, manageMusic)"')
  })

  it('leaves tuning in to its own pill on the row', () => {
    const pill = tagWith(tpl, '@click="toggleListen(c.id)"')
    expect(pill).toContain('class="mf-join"')
    expect(pill).toContain(':aria-pressed="music.listeningTo === c.id"')
  })
})

describe('flyout: row actions follow the control rule', () => {
  it('takes who may do what from the one rights composable, not a second copy', () => {
    expect(flyout).toMatch(/from '@\/composables\/useMusicRights'/)
    expect(flyout).toContain('useMusicRights(')
    expect(flyout).not.toMatch(/canInServer|channelsByServer/)
  })

  it('skips the playing entry, only where canSkipMusic allows', () => {
    const skip = tagWith(tpl, '@click="skipMusic(c.id, c.now?.id)"')
    expect(skip).toContain(':disabled="!canSkipMusic(c, me, canControlMusic(c, me, manageMusic))"')
    expect(skip).toContain('`Skip the track in ${c.name}`')
  })

  it('disables Pause without control and keeps its label', () => {
    const pause = tagWith(tpl, '@click="togglePause(c.id)"')
    expect(pause).toContain(':disabled="!canControlMusic(c, me, manageMusic)"')
    expect(pause).toContain('Pause for everyone in ${c.name}')
  })

  it('disables Close the way the server refuses it: not yours and not controlling', () => {
    const close = tagWith(tpl, '@click="closeMusicChannel(c.id)"')
    expect(close).toContain(':disabled="!canCloseMusic(c, me, canControlMusic(c, me, manageMusic))"')
    expect(close).toContain('`Close ${c.name} for everyone`')
  })
})

describe('the push', () => {
  it('moves the list 0 to -100% and the card 100% to 0 on the page spring, as translateX', () => {
    expect(push).toMatch(/springAnimate\(/)
    expect(push).toContain('PALETTE.page')
    expect(push).toContain('translateX(-100%)')
    expect(push).toContain('translateX(100%)')
  })

  it('does not use the page switch, which is the 12px blur', () => {
    expect(push).not.toMatch(/\bpageIn\b|\bpageOut\b/)
    expect(flyout).not.toMatch(/\bpageIn\b|\bpageOut\b/)
  })

  it('goes back as a tween read from --dur-3, ease-out, not a literal time', () => {
    expect(push).toContain("'--dur-3'")
    expect(push).toMatch(/ease-out/)
    expect(push).not.toMatch(/duration:\s*\d+\b/)
  })

  it('crossfades under reduced motion', () => {
    expect(push).toMatch(/motionMode\(\)\.snap/)
    expect(push).toMatch(/opacity/)
  })

  it('animates no height or width', () => {
    expect(push).not.toMatch(/glideHeight|glideWidth|height:|width:/)
  })

  it('parks the list beside the card, so a taller card moves the flyout without a glide', () => {
    expect(flyout).toMatch(/\.mf-stage\.pushed \.mf-pane\s*\{[^}]*position:\s*absolute/)
    expect(flyout).toMatch(/\.mf-stage\s*\{[^}]*overflow:\s*hidden/)
  })

  it('cancels the running animations and finishes from where they are, so a second tap leaves one pane', () => {
    expect(push).toMatch(/const cancel = /)
    expect(push).toMatch(/getComputedStyle\(/)
    expect(push).toMatch(/open = [\s\S]{0,400}cancel\(\)/)
    expect(push).toMatch(/back = [\s\S]{0,400}cancel\(\)/)
  })

  it('lifts inert only when the back has finished, and unmounts the card then', () => {
    expect(push).toMatch(/inertList\.value = false/)
    expect(push).toMatch(/openId\.value = null/)
    expect(push).toMatch(/finished/)
  })

  it('moves focus into the card on open and back to the opening row on back', () => {
    expect(push).toMatch(/preventScroll: true/)
    expect(push).toMatch(/\.mc-back/)
    expect(push).toMatch(/opener[\s\S]{0,200}\.focus\(/)
  })
})

describe('focus under reduced motion', () => {
  it('moves focus into the card before the snap branch, so both paths reach it', () => {
    const open = push.slice(push.indexOf('const open = async'), push.indexOf('const finishBack'))
    expect(open.indexOf('focusCard()')).toBeGreaterThan(-1)
    expect(open.indexOf('focusCard()')).toBeLessThan(open.indexOf('motionMode().snap'))
    expect(open.match(/focusCard\(\)/g)).toHaveLength(1)
  })
  it('returns focus to the opener when a back ends, in the snap branch too', () => {
    const back = push.slice(push.indexOf('const back = '), push.indexOf('/** Back to the list with nothing'))
    expect(back.match(/\], finishBack\)/g)).toHaveLength(2)
    expect(push).toMatch(/const finishBack[\s\S]{0,300}focusOpener/)
  })
})

describe('one source of who may control', () => {
  it('works out the call server and Manage music once', () => {
    expect(rights).toMatch(/canInServer\(serverId\.value,\s*'ManageMusic'\)/)
    expect(rights).toMatch(/voice\.activeKind\s*!==\s*'channel'/)
    expect(rights).toMatch(/channelsByServer/)
  })
})

describe('the flyout stays open under the overlays it spawns', () => {
  // The row menu (role="menu", mounted once at the app root) and the Clear
  // confirm (a ModalBase, teleported to <body>) are both outside the panel, so
  // a pointerdown on one of their items used to count as a click-away and
  // started closing the flyout under the click.
  const handler = callFlyout.slice(callFlyout.indexOf('const onDocPointerDown'), callFlyout.indexOf('onMounted('))

  it('returns early for a pointerdown inside a menu or a dialog, before it can close', () => {
    expect(handler.length, 'onDocPointerDown is found').toBeGreaterThan(40)
    // pressInLayer asks closest(LAYER_SELECTOR) and, here, for a dialog's backdrop (callFlyoutEscape.ts).
    expect(handler).toMatch(/pressInLayer\(e\.target, props\.layeredEscape\)\)\s*return/)
    expect(handler.indexOf('pressInLayer(')).toBeLessThan(handler.indexOf('requestClose()'))
  })

  it('still closes for a click outside the panel, the anchor and those overlays', () => {
    expect(handler).toMatch(/panel\.value\?\.contains\(t\)\)\s*return/)
    expect(handler).toMatch(/parentElement\?\.contains\(t\)\)\s*return/)
    expect(handler).toMatch(/requestClose\(\)\s*\}\s*$/)
  })
})

describe('Add follows the control rule on the flyout', () => {
  it('disables the add button without control, like Pause beside it', () => {
    const add = tagWith(tpl, '@click="toggleQueue(c.id)"')
    expect(add).toContain('`Add a track to ${c.name}`')
    expect(add).toContain(':disabled="!canControlMusic(c, me, manageMusic)"')
  })

  it('cannot open the add row for a channel you may not control', () => {
    expect(tpl).toMatch(/v-if="queueFor === c\.id && canControlMusic\(c, me, manageMusic\)"/)
  })
})
