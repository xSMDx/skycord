import { describe, it, expect } from 'vitest'
import chatApp from '../ChatApp.vue?raw'

/**
 * The server rail's hover card, read from ChatApp's source (it cannot be
 * mounted under the node test runner, like railHome.test.ts beside it).
 */
const card = chatApp.slice(chatApp.indexOf('<Transition name="rvp"'), chatApp.indexOf('<UserProfileModal'))
const rule = (sel: string) => {
  const i = chatApp.indexOf(sel + '{')
  expect(i, `rule ${sel}`).toBeGreaterThan(-1)
  return chatApp.slice(i, chatApp.indexOf('}', i) + 1)
}

describe('rail card: what it draws', () => {
  it('shows each occupied channel\'s people as faces, up to 6 then a count, with no tab stops', () => {
    expect(card).toMatch(/<VoiceAvatarGroup\s+:occupants="ch\.occupants" :max="6" :tabbable="false"/)
  })

  it('has a LIVE row of the sharers\' faces only for a channel where somebody shares', () => {
    expect(card).toMatch(/<div v-if="ch\.sharers\.length" class="rvp-live">\s*<span class="rvp-live-pill">LIVE<\/span>\s*<VoiceAvatarGroup :occupants="ch\.sharers" :max="6" :tabbable="false"/)
  })

  it('still names an unnamed channel "In a voice channel"', () => {
    expect(card).toMatch(/class="rvp-ch-name unnamed">In a voice channel/)
  })

  it('draws no row per person any more', () => {
    expect(card).not.toMatch(/rvp-occ/)
    expect(card).not.toMatch(/PREVIEW_FACES/)
  })

  it('takes its sharers from voiceStates and its line from railSummary', () => {
    expect(chatApp).toMatch(/import \{ railSummary \} from '@\/composables\/railSummary'/)
    expect(chatApp).toMatch(/const sharingIn = [\s\S]*?voiceStates\.value\[`voice:\$\{channelId\}`\][\s\S]*?states\[id\]\?\.sharing/)
    expect(chatApp).toMatch(/const railSummaryOf = [\s\S]*?railSummary\(/)
    expect(chatApp).toMatch(/sharers: occupants\.filter\(o => sharing\.has\(o\.id\)\)/)
  })

  it('the state line is unread, then "You are in voice", then the summary, in that order', () => {
    expect(chatApp).toMatch(/\? `\$\{countLabel\(serverUnread\(srv\.id, channelMuted\)\)\} unread`\s*:\s*liveVoiceChannel\.value\?\.serverId === srv\.id\s*\? 'You are in voice'\s*:\s*\(summary \|\| null\)/)
  })

  it('the rail item\'s aria-label carries the same summary', () => {
    expect(chatApp).toMatch(/:aria-label="railLabel\(srv\)"/)
    expect(chatApp).toMatch(/const railLabel = [\s\S]*?railSummaryOf\(srv\.id\)/)
  })
})

describe('rail card: the pointer', () => {
  it('opens on the tooltip delay and follows the pointer from icon to icon through createHoverCard', () => {
    expect(chatApp).toMatch(/const railCard = createHoverCard<string>\(\{\s*openDelay: TIP_OPEN_DELAY, closeGrace: RAIL_CLOSE_GRACE,/)
    expect(chatApp).toMatch(/@pointerenter="onRailHover\(\$event, srv\.id\)"\s*@pointerleave="railCard\.leaveAnchor\(\)"\s*@pointerdown="railCard\.close\(\)"/)
  })

  it('never opens for a finger: a phone sends a mouseenter after a tap, and no leave', () => {
    const hover = /const onRailHover = \(e: PointerEvent, serverId: string\) => \{([\s\S]*?)\n\}/.exec(chatApp)?.[1] ?? ''
    expect(hover).toMatch(/^\s*if \(e\.pointerType === 'touch'\) return/m)
    expect(chatApp).not.toMatch(/@mouse(enter|over)="onRailHover/)
  })

  it('is still not a menu: nothing inside takes the pointer', () => {
    expect(rule('.rvp')).toMatch(/pointer-events:none/)
    expect(card).not.toMatch(/@(click|mouseenter|pointerenter)/)
  })

  it('closes with the component', () => {
    expect(chatApp).toMatch(/onBeforeUnmount\(\(\) => \{[\s\S]*?railCard\.close\(\)/)
  })
})

describe('rail card: motion', () => {
  it('opens from the icon\'s edge: scale .9 to 1 on the menu duration and the dialog-in curve', () => {
    expect(rule('.rvp')).toMatch(/transform-origin: ?0 var\(--rvp-oy/)
    expect(rule('.rvp-enter-from')).toMatch(/scale\(\.9\)/)
    expect(rule('.rvp-enter-active')).toMatch(/var\(--dur-menu\) var\(--ease-dialog-in\)/)
  })

  it('comes into focus from a blur that the Blur switch can take away', () => {
    expect(card).toMatch(/class="rvp blurs"/)
    expect(rule('.rvp-enter-from')).toMatch(/filter: ?blur\(var\(--blur-pop\)\)/)
    expect(rule('.rvp-enter-active')).toMatch(/filter var\(--dur-menu\)/)
  })

  it('leaves in 150ms-ish into the blur, on tokens', () => {
    expect(rule('.rvp-leave-active')).toMatch(/opacity var\(--dur-exit\)/)
    expect(rule('.rvp-leave-active')).toMatch(/filter var\(--dur-exit\)/)
    expect(rule('.rvp-leave-to')).toMatch(/scale\(\.96\)/)
    expect(rule('.rvp-leave-to')).toMatch(/blur\(var\(--blur-pop\)\)/)
  })

  it('moves to another icon on the tooltip spring, swapping content through a keyed blur', () => {
    expect(chatApp).toMatch(/createSpring\(PALETTE\.tooltip, putRailTop, /)
    expect(card).toMatch(/<Transition :css="false" mode="out-in" @enter="railSwapIn" @leave="railSwapOut">\s*<div :key="railPreview\.serverId"/)
    expect(chatApp).toMatch(/const railSwapOut[\s\S]*?duration: 150/)
    expect(chatApp).toMatch(/const railSwapIn[\s\S]*?duration: 300/)
  })

  it('animates no height or width', () => {
    for (const sel of ['.rvp', '.rvp-enter-active', '.rvp-leave-active']) {
      expect(rule(sel)).not.toMatch(/transition[^;]*\b(height|width)\b/)
    }
  })

  it('reduced motion keeps the fade and drops the scale', () => {
    const media = chatApp.slice(chatApp.lastIndexOf('@media (prefers-reduced-motion: reduce){', chatApp.indexOf('.rvp-enter-from,.rvp-leave-to{transform:none;filter:none}')))
    const block = media.slice(0, media.indexOf('\n}') + 2)
    expect(block).toMatch(/\.rvp-enter-active,\.rvp-leave-active\{transition: opacity var\(--dur-1\)/)
    expect(block).toMatch(/\.rvp-enter-from,\.rvp-leave-to\{transform:none;filter:none\}/)
    expect(block).not.toMatch(/translate/)
  })
})
