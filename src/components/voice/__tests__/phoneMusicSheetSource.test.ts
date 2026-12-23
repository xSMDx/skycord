import { describe, it, expect } from 'vitest'
import sheet from '../phone/PhoneMusicSheet.vue?raw'
import flyout from '../MusicFlyout.vue?raw'
import logic from '../musicPanelLogic.ts?raw'
import push from '@/composables/useChannelPush.ts?raw'

/**
 * The call's music channels as a phone sheet, and the desktop flyout that
 * shares its logic.
 *
 * What the two share (the listeners line, the create, queue and listen
 * handlers and their form state) is callMusic.ts and tested in
 * callMusic.test.ts. What is left is markup and CSS inside components that
 * cannot be mounted here (vitest runs in node), so it is read from the source,
 * as phoneSheetSource.test.ts does.
 */
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''

/**
 * The element whose opening tag holds the text at `at`, from that tag to its
 * matching close. Counts only tags of the same name, so the element must not
 * contain a self-closing tag of its own name.
 */
const elementAt = (src: string, at: number): string => {
  const open = src.lastIndexOf('<', at)
  const tag = /^<([\w-]+)/.exec(src.slice(open))?.[1]
  expect(tag, `position ${at} sits in an opening tag`).toBeTruthy()
  const re = new RegExp(`<${tag}(?=[\\s>])|</${tag}>`, 'g')
  re.lastIndex = open
  let depth = 0
  for (let m = re.exec(src); m; m = re.exec(src)) {
    depth += m[0].startsWith('</') ? -1 : 1
    if (depth === 0) return src.slice(open, m.index + m[0].length)
  }
  throw new Error(`<${tag}> at ${open} is never closed`)
}

/** The first element whose opening tag holds `marker`. */
const elementWith = (src: string, marker: string): string => {
  const at = src.indexOf(marker)
  expect(at, `"${marker}" is in the source`).toBeGreaterThan(-1)
  return elementAt(src, at)
}

/** The opening tag alone: from `<` to the `>` that ends it. */
const openingTag = (element: string): string => {
  let quote = ''
  for (let i = 0; i < element.length; i++) {
    const c = element[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '>') return element.slice(0, i + 1)
  }
  return element
}

/** The opening tag that holds `marker`: for a self-closing tag such as an <input />. */
const tagWith = (src: string, marker: string): string => {
  const at = src.indexOf(marker)
  expect(at, `"${marker}" is in the source`).toBeGreaterThan(-1)
  return openingTag(src.slice(src.lastIndexOf('<', at)))
}

/** The declarations of the rule whose selector is exactly `selector`. */
const ruleOf = (css: string, selector: string): string => {
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map(s => s.trim()).includes(selector)) return m[2]
  }
  throw new Error(`no rule for ${selector}`)
}

/** A length in px a declaration sets, e.g. px(rule, 'min-height'). */
const px = (rule: string, property: string): number => {
  const m = new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*(\\d+)px`).exec(rule)
  expect(m, `${property} is set in px`).toBeTruthy()
  return Number(m![1])
}

describe('the phone music sheet', () => {
  const tpl = templateOf(sheet)
  const css = styleOf(sheet)

  it('is a bottom sheet, not a flyout', () => {
    expect(sheet).toMatch(/import BottomSheet from '@\/components\/ui\/BottomSheet\.vue'/)
    expect(sheet).not.toContain('CallFlyout')
    const root = openingTag(elementWith(tpl, '<BottomSheet'))
    expect(root).toContain(':open="open"')
    expect(root).toContain('title="Music in this call"')
    expect(root).toMatch(/:height="0\.\d+"/)
    expect(root).toContain("@close=\"emit('close')\"")
  })

  it('takes open, and says when it wants to close and when it wants the library', () => {
    expect(sheet).toMatch(/defineProps<\{ open: boolean \}>\(\)/)
    expect(sheet).toMatch(/defineEmits<\{ close: \[\]; openLibrary: \[\] \}>\(\)/)
  })

  it('lets callMusic hold the form state and the create, queue and listen logic', () => {
    expect(sheet).toMatch(/from '@\/composables\/callMusic'/)
    expect(sheet).toContain('useCallMusic(')
    // Imported only by callMusic.ts: a second copy here is the duplication this avoids.
    expect(sheet).not.toMatch(/\b(createMusicChannel|queueMusic|listenToMusic|clearMusicError|skipMusic|closeMusicChannel)\b/)
    expect(sheet).not.toMatch(/const (listeners|nameOf|submitNew|submitQueue|canAdd) =/)
  })

  it('acts on a channel: listen or stop, skip, add a track, close', () => {
    expect(openingTag(elementWith(tpl, '@click="toggleListen(c.id)"'))).toContain(':aria-pressed="music.listeningTo === c.id"')
    expect(tpl).toContain('@click="skipTrack(c.id)"')
    expect(tpl).toContain('@click="startSearch(c, $event.currentTarget as HTMLElement)"')
    expect(tpl).toContain('@click="closeChannel(c.id)"')
    expect(tpl).toContain('@submit.prevent="submitNew"')
  })

  it('names who is listening on every row, with what is queued', () => {
    expect(tpl).toContain('listeners(c.listeners)')
    expect(tpl).toMatch(/c\.queued[\s\S]{0,60}queued/)
    expect(tpl).toContain('c.now?.cover')
  })

  it('wears the selection as a ring on the channel you are on', () => {
    expect(tpl).toMatch(/class="pms-ch" :class="\{ on: music\.listeningTo === c\.id \}"/)
    expect(ruleOf(css, '.pms-ch.on')).toMatch(/box-shadow:\s*inset 0 0 0 1px var\(--active-ring\)/)
  })

  it('shows the volume only on the channel you can hear, inside its card', () => {
    const vol = elementWith(tpl, 'v-if="music.listeningTo === c.id"')
    // The shared slider (owner-approved K-03); it wraps the native range input.
    expect(vol).toContain('v-model="music.volume"')
    expect(vol).toContain('<SpringSlider')
    expect(vol).toContain('Music volume')
    expect(elementWith(tpl, 'class="pms-ch"')).toContain(vol)
  })

  it('keeps a slider drag from dragging the sheet down with it', () => {
    // BottomSheet follows every vertical pointer move one for one; a thumb
    // that wanders a few px while setting the volume would carry it along.
    // SpringSlider passes the listener to the native input it wraps.
    expect(tagWith(tpl, '<SpringSlider')).toContain('@pointermove.stop')
  })

  it('puts the cursor in a form as it opens, so it scrolls into view and the keyboard comes up', () => {
    expect(sheet).toContain('const vFocus = { mounted: (el: HTMLElement) => el.focus() }')
    expect(tagWith(tpl, 'v-model="name"')).toContain('v-focus')
  })

  it('shows an empty call as an invitation', () => {
    expect(tpl).toContain('Nothing playing. Start a channel and anyone in the call can tune in.')
  })

  it('shows a refusal inside the card whose action it answered, so it is where the finger was', () => {
    // A channel's action: the card keyed by the channel the action came from.
    const card = elementWith(tpl, 'class="pms-ch"')
    const inCard = tagWith(card, 'refusedAt === c.id')
    expect(inCard).toContain('v-if="listError && refusedAt === c.id"')
    expect(inCard).toContain('role="alert"')
    expect(card).toContain('{{ music.error }}')
    // A create: the new-channel card.
    const group = elementWith(tpl, 'class="pms-card"')
    const inGroup = tagWith(group, "refusedAt === 'new'")
    expect(inGroup).toContain('v-if="listError && refusedAt === \'new\'"')
    expect(inGroup).toContain('role="alert"')
    expect(group).toContain('{{ music.error }}')
    // Both read callMusic's record of where the last action started.
    expect(sheet).toMatch(/\{[^}]*\brefusedAt\b[^}]*\} = useCallMusic\(/)
  })

  it('draws the hairline between "New music channel" and "Your library", after the row reset that would take it off', () => {
    // Scoped, `.pms-card > * + *` and `.pms-link` weigh the same, so the later
    // one wins: declared first, the link's `border: none` removed the line.
    expect(css.indexOf('.pms-card > * + *')).toBeGreaterThan(css.indexOf('.pms-link {'))
  })

  it('still shows a refusal that has no card to sit in, rather than swallowing it', () => {
    expect(sheet).toMatch(/const orphaned = computed\(/)
    expect(tagWith(tpl, 'v-if="orphaned"')).toContain('role="alert"')
    // Three places, one shown at a time: the channel's card, the new-channel card, and here.
    expect(tpl.match(/role="alert"/g)).toHaveLength(3)
  })

  it('scrolls a refusal into view as it appears', () => {
    expect(sheet).toMatch(/const vReveal = \{[\s\S]{0,200}scrollIntoView\(\{ block: 'nearest' \}\)/)
    for (const marker of ['refusedAt === c.id', "refusedAt === 'new'", 'v-if="orphaned"']) {
      expect(tagWith(tpl, marker), marker).toContain('v-reveal')
    }
  })

  it('takes two taps to close a channel: the first arms it and says so, the second closes', () => {
    const close = elementWith(tpl, '@click="closeChannel(c.id)"')
    const tag = openingTag(close)
    expect(tag).toContain(':class="{ armed: closing === c.id }"')
    expect(tag).toContain('class="pms-act danger"')
    // The channel is named either way, and "Close" is still in the unarmed label.
    expect(tag).toContain('`Tap again to close ${c.name} for everyone`')
    expect(tag).toContain('`Close ${c.name} for everyone`')
    expect(close).toContain("closing === c.id ? 'Tap again to close' : 'Close'")
    expect(close).toContain('<X ')
  })

  it('keeps the armed button red, on the danger role, and as tall as the others', () => {
    expect(ruleOf(css, '.pms-act.danger')).toMatch(/color:\s*var\(--danger-text\)/)
    const armed = ruleOf(css, '.pms-act.armed')
    expect(armed).toMatch(/background:\s*var\(--danger\)/)
    expect(armed).toMatch(/color:\s*var\(--text-on-danger\)/)
    // Wider, not taller: "Tap again to close" does not fit in a third of the row.
    expect(armed).toMatch(/flex:\s*3 1 0/)
    expect(px(ruleOf(css, '.pms-act'), 'min-height')).toBeGreaterThanOrEqual(44)
  })

  it('drops the arm when the sheet closes, and when the way to the library is taken', () => {
    expect(sheet).toMatch(/watch\(\(\) => props\.open, o => \{ if \(!o\) \{[^}]*\bdisarm\(\)/)
    expect(elementAt(tpl, tpl.lastIndexOf('<button'))).toContain('disarm()')
  })

  it('ends with the library row, which hands the opening to its host', () => {
    const last = elementAt(tpl, tpl.lastIndexOf('<button'))
    expect(last).toContain("emit('openLibrary')")
    expect(last).toContain('Your library')
    expect(sheet).not.toContain('Your music')
  })

  it('makes every target at least 44px', () => {
    for (const sel of ['.pms-tune', '.pms-act', '.pms-input', '.pms-go', '.pms-cancel', '.pms-link', '.pms-vol']) {
      expect(px(ruleOf(css, sel), 'min-height'), sel).toBeGreaterThanOrEqual(44)
    }
    expect(px(ruleOf(css, '.pms-act'), 'min-width')).toBeGreaterThanOrEqual(44)
    expect(px(ruleOf(css, '.pms-go'), 'min-width')).toBeGreaterThanOrEqual(44)
    expect(px(ruleOf(css, '.pms-cancel'), 'min-width')).toBeGreaterThanOrEqual(44)
  })

  it('lays the rows out at the full width of the sheet', () => {
    for (const sel of ['.pms-open', '.pms-link']) expect(ruleOf(css, sel), sel).toMatch(/width:\s*100%|flex:\s*1/)
    expect(ruleOf(css, '.pms-acts')).toMatch(/display:\s*flex/)
  })

  it('writes no colour as a hex literal', () => {
    expect(sheet).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('draws on existing tokens only, and sets radii from the scale', () => {
    expect(css).toMatch(/var\(--hover\)/)
    expect(css).not.toMatch(/border-radius:\s*\d+px/)
  })

  it('keeps its own motion still under reduced motion', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    expect(reduced).toMatch(/transition:\s*none/)
  })

  it('says what the desktop flyout says for the same actions', () => {
    // The phone adds no second vocabulary: every name a screen reader hears,
    // placeholder and empty line is the flyout's own.
    for (const copy of [
      '`Stop listening to ${c.name}`',
      '`Listen to ${c.name}`',
      '`Skip the track in ${c.name}`',
      '`Add a track to ${c.name}`',
      '`Close ${c.name} for everyone`',
      "'Listening'",
      "'Join'",
      'New music channel',
      'Link to an audio file',
      'Music volume',
      'https://…/track.mp3',
      'placeholder="Chill"',
      'maxlength="32"',
    ]) {
      expect(flyout, `flyout: ${copy}`).toContain(copy)
      expect(sheet, `sheet: ${copy}`).toContain(copy)
    }
    // The line under the name: the flyout's words now live in its logic file.
    for (const copy of ["'A linked track'", "'Nothing playing'"]) {
      expect(logic, `logic: ${copy}`).toContain(copy)
      expect(sheet, `sheet: ${copy}`).toContain(copy)
    }
  })
})

describe('the desktop flyout', () => {
  const tpl = templateOf(flyout)

  it('still sits in a CallFlyout, with the same rows and the same library line', () => {
    expect(tpl).toMatch(/<CallFlyout :dir="dir" :width="372" layered-escape @close="emit\('close'\)"[^>]*>/)
    expect(flyout).toMatch(/defineEmits<\{ close: \[\]; openLibrary: \[\] \}>\(\)/)
    expect(tpl).toContain('Music in this call')
    expect(tpl).toContain('Your music')
    expect(tpl).toContain("emit('openLibrary'); emit('close')")
    for (const cls of ['mf-list', 'mf-row', 'mf-tune', 'mf-acts', 'mf-icon', 'mf-inline', 'mf-new', 'mf-add', 'mf-lib', 'mf-vol']) {
      expect(tpl, cls).toContain(cls)
    }
  })

  it('keeps closing and skipping as they were: one tap, straight to useMusic, one refusal line', () => {
    expect(tpl).toContain('@click="skipMusic(c.id, c.now?.id)"')
    expect(tpl).toContain('@click="closeMusicChannel(c.id)"')
    expect(flyout).not.toMatch(/\b(closeChannel|skipTrack|refusedAt|closing|origin|disarm)\b/)
    expect(tpl.match(/role="alert"/g)).toHaveLength(1)
  })

  it('takes its listeners line, form state and handlers from callMusic, not a second copy', () => {
    expect(flyout).toMatch(/from '@\/composables\/callMusic'/)
    expect(flyout).toContain('useCallMusic(')
    expect(flyout).not.toMatch(/const (listeners|nameOf|submitNew|submitQueue|canAdd|toggle) =/)
    expect(flyout).not.toMatch(/\b(createMusicChannel|queueMusic|listenToMusic)\b/)
  })
})

describe('the phone sheet: Add follows the control rule', () => {
  const tpl = templateOf(sheet)

  it('disables the add button without control, like Pause beside it', () => {
    const add = tagWith(tpl, '@click="startSearch(c, $event.currentTarget as HTMLElement)"')
    expect(add).toContain('`Add a track to ${c.name}`')
    expect(add).toContain(':disabled="!canControlMusic(c, me, manageMusic)"')
  })

  it('cannot show the search pane for a channel you may not control', () => {
    expect(sheet).toMatch(/return c && canControlMusic\(c, me\.value, manageMusic\.value\) \? c : null/)
    expect(tagWith(tpl, ':ref="setSearchPane"')).toContain('v-if="searchId && searchChannel"')
  })
})

describe('the phone sheet: the channel card', () => {
  const tpl = templateOf(sheet)

  it('renders the same MusicChannelCard inside the sheet and goes back to the list', () => {
    expect(sheet).toMatch(/import MusicChannelCard from '@\/components\/music\/MusicChannelCard\.vue'/)
    const card = tagWith(tpl, '<MusicChannelCard')
    expect(tagWith(tpl, 'ref="cardEl"')).toContain('v-if="openId"')
    expect(card).toContain(':channel-id="openId"')
    expect(card).toContain(':people="voice.participants"')
    expect(card).toContain('@back="backCard"')
  })

  it("pushes it with the flyout's own motion, not a second copy", () => {
    expect(sheet).toMatch(/from '@\/composables\/useChannelPush'/)
    expect(sheet).toContain('useChannelPush(')
    expect(sheet).not.toMatch(/springAnimate|tweenAnimate|pageIn|pageOut/)
    expect(push).toContain('PALETTE.page')
  })

  it('opens from a row button, keeps the list inert while the card is up, and keeps its own sheet motion', () => {
    expect(tagWith(tpl, '@click="openCard(c.id, $event.currentTarget as HTMLElement)"')).toContain('class="pms-open"')
    expect(tagWith(tpl, ':ref="setListEl"')).toContain('inertList || searchPush.inertList.value || undefined')
    expect(openingTag(elementWith(tpl, '<BottomSheet'))).toContain(':height=')
  })

  it('drops an open card when the sheet closes', () => {
    expect(sheet).toMatch(/watch\(\(\) => props\.open, o => \{ if \(!o\) \{[^}]*\breset\(\)/)
  })

  it('tunes in from its own pill', () => {
    const pill = tagWith(tpl, '@click="toggleListen(c.id)"')
    expect(pill).toContain('class="pms-tune"')
    expect(pill).toContain(':aria-pressed="music.listeningTo === c.id"')
  })

  it('takes who may do what from the one rights composable', () => {
    expect(sheet).toMatch(/from '@\/composables\/useMusicRights'/)
    expect(sheet).not.toMatch(/canInServer|channelsByServer/)
    expect(tagWith(tpl, '@click="skipTrack(c.id)"')).toContain(':disabled="!canSkipMusic(c, me, canControlMusic(c, me, manageMusic))"')
    expect(tagWith(tpl, '@click="togglePause(c.id)"')).toContain(':disabled="!canControlMusic(c, me, manageMusic)"')
    expect(tagWith(tpl, '@click="closeChannel(c.id)"')).toContain(':disabled="!canCloseMusic(c, me, canControlMusic(c, me, manageMusic))"')
  })
})
