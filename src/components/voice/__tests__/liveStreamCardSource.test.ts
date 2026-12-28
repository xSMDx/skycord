import { describe, it, expect } from 'vitest'
import source from '../LiveStreamCard.vue?raw'
import list from '../VoiceOccupantList.vue?raw'
import group from '../VoiceAvatarGroup.vue?raw'

/**
 * The LIVE card, read from its source like the other components that cannot be
 * mounted under the test runner: what it says, how it is drawn while it loads
 * and when there is nothing to show, and the motion rules it keeps.
 */
const template = source.slice(source.indexOf('<template>'), source.indexOf('</template>\n\n<style'))
const style = source.slice(source.indexOf('<style'))

describe('LiveStreamCard: what it says', () => {
  it('names the person, with a LIVE pill and "Streaming now"', () => {
    expect(template).toMatch(/<span class="lsc-live">LIVE<\/span>/)
    expect(template).toContain('Streaming now')
    expect(template).toMatch(/<Avatar :src="shown\.avatar" :alt="shown\.name" :size="32" \/>/)
  })

  it('shows the skeleton sheen while the picture loads', () => {
    expect(source).toMatch(/import Skeleton from '@\/components\/ui\/Skeleton\.vue'/)
    // Not for someone who has their preview off: nothing is loading there.
    expect(template).toMatch(/<Skeleton v-if="shown\.loading && !shown\.previewOff"/)
  })

  it('says "No preview yet" over their colour when there is no picture', () => {
    expect(template).toMatch(/v-else-if="!shown\.image"[\s\S]*?No preview yet/)
    expect(template).toMatch(/--lsc-color': shown\.color/)
    expect(template).toContain('<Monitor')
  })

  it('has one button: "Watch stream", or "Go to stream" once you are watching', () => {
    expect(template).toContain("shown.watching ? 'Go to stream' : 'Watch stream'")
    expect(template.match(/<button/g)).toHaveLength(1)
    expect(template).toMatch(/@click="emit\('watch'\)"/)
  })

  it('lists who is watching only when somebody is, as small faces', () => {
    expect(template).toMatch(/v-if="shown\.watchers\.length"[\s\S]*?<VoiceAvatarGroup :occupants="shown\.watchers" :max="4"/)
    expect(template).toMatch(/:tabbable="false"/)
  })

  it('tells ChatApp when the pointer or focus is in the card, so it stays open', () => {
    expect(template).toMatch(/@pointerenter="emit\('enter'\)" @pointerleave="emit\('leave'\)"/)
    expect(template).toMatch(/@focusin="emit\('enter'\)" @focusout="emit\('leave'\)"/)
  })
})

describe('LiveStreamCard: motion', () => {
  it('presses with v-press', () => {
    expect(template).toMatch(/v-press="0\.97"/)
  })

  it('every blur goes through tweenAnimate, which asks blurOn (Light level and the Blur switch)', () => {
    expect(source).toMatch(/import \{[^}]*tweenAnimate[^}]*\} from '@\/motion'/)
    expect(source).not.toMatch(/\.animate\(/)
    // Blur is only ever a keyframe handed to tweenAnimate, never a rule in the CSS.
    expect(source.match(/filter: 'blur\(/g)?.length).toBeGreaterThanOrEqual(8)
    expect(style).not.toMatch(/blur\(/)
    expect(style).not.toMatch(/backdrop-filter/)
  })

  it('grows from the row\'s edge: origin on the left, scale .9 to 1 over 220ms in, .96 over 150ms out', () => {
    expect(source).toMatch(/transformOrigin = '0 50%'/)
    expect(style).toMatch(/transform-origin: 0 50%/)
    expect(source).toMatch(/scale: '\.9'[\s\S]*?scale: '1'[\s\S]*?duration: 220/)
    expect(source).toMatch(/scale: '\.96'[\s\S]*?duration: 150/)
  })

  it('glides to another row on the tooltip spring, positioned by translate so the scale composes', () => {
    expect(source).toMatch(/createSpring\(PALETTE\.tooltip, put, at\)/)
    expect(source).toMatch(/style\.translate = /)
    expect(source).not.toMatch(/style\.transform = /)
  })

  it('swaps content through a keyed Transition: 150ms out, 300ms in', () => {
    expect(template).toMatch(/<Transition :css="false" mode="out-in" @enter="swapIn" @leave="swapOut">\s*<div :key="shown\.personId"/)
    expect(source).toMatch(/swapOut[\s\S]*?duration: 150/)
    expect(source).toMatch(/swapIn[\s\S]*?duration: 300/)
  })

  it('animates no height or width', () => {
    expect(style).not.toMatch(/transition[^;]*\b(height|width|max-height|max-width)\b/)
    expect(source).not.toMatch(/glideHeight|glideWidth/)
  })

  it('writes no literal duration in its CSS', () => {
    expect(style).not.toMatch(/transition:[^;]*\d+m?s\b/)
    expect(style).not.toMatch(/animation:/)
  })
})

describe('the lists tell ChatApp about a sharer under the pointer', () => {
  it('a sharing row in the open list emits live-hover and live-leave, for the mouse and for keyboard focus', () => {
    expect(list).toMatch(/'live-hover': \[anchor: HTMLElement, o: GroupOccupant\]/)
    expect(list).toMatch(/'live-leave': \[\]/)
    expect(list).toMatch(/@pointerenter="onEnterRow\(\$event, o\)"/)
    expect(list).toMatch(/@focus="onFocusRow\(\$event, o\)"/)
    expect(list).toMatch(/@blur="emit\('live-leave'\)"/)
  })

  it('only a mouse opens it from a pointer, and only a sharer', () => {
    expect(list).toMatch(/const onEnterRow[\s\S]*?pointerType !== 'mouse'[\s\S]*?!o\.sharing/)
    expect(list).toMatch(/const onFocusRow[\s\S]*?:focus-visible[\s\S]*?!o\.sharing/)
  })

  it('a face of a sharer in a folded channel emits it too, and shows no name tooltip for it', () => {
    expect(group).toMatch(/'live-hover': \[anchor: HTMLElement, o: GroupOccupant\]/)
    expect(group).toMatch(/'live-leave': \[\]/)
    expect(group).toMatch(/if \(props\.liveCard && o\.sharing\) \{ hideTip\(\); emit\('live-hover', el, o\); return \}/)
    // Only where the host opts in: a watcher who also shares keeps their name label on a stream tile.
    expect(group).toMatch(/liveCard\?: boolean/)
    expect(group).toMatch(/liveCard: false/)
  })
})

describe('ChatApp holds the one card', () => {
  const chat = async () => (await import('@/views/ChatApp.vue?raw')).default

  it('draws a single LiveStreamCard and binds both lists to it', async () => {
    const app = await chat()
    expect(app.match(/<LiveStreamCard/g)).toHaveLength(1)
    expect(app).toMatch(/<VoiceOccupantList[\s\S]*?@live-hover="\(anchor, o\) => onLiveHover\(ch\.id, anchor, o\)"[\s\S]*?@live-leave="liveCard\.leaveAnchor\(\)"/)
    expect(app).toMatch(/<VoiceAvatarGroup[\s\S]*?live-card[\s\S]*?@live-hover="\(anchor, o\) => onLiveHover\(ch\.id, anchor, o\)"/)
  })

  it('opens after the tooltip delay and closes 200ms after the pointer has left both', async () => {
    const app = await chat()
    expect(app).toMatch(/createHoverCard<string>\(\{\s*openDelay: TIP_OPEN_DELAY, closeGrace: 200,/)
  })

  it('never opens on your own row', async () => {
    const app = await chat()
    expect(app).toMatch(/const onLiveHover[\s\S]*?if \(o\.id === authUser\.value\?\.id\) return/)
  })

  it('asks the server for a picture only for a card that opened, and aborts it when it closes', async () => {
    const app = await chat()
    // Two places ask: the card opening, and the sharer turning their preview back
    // on while the card is open (which returns early unless a card is open).
    expect(app.match(/previewFetcher\.open\(/g)).toHaveLength(2)
    expect(app).toMatch(/if \(t\) \{[\s\S]*?previewFetcher\.open\([\s\S]*?\} else \{[\s\S]*?previewFetcher\.close\(\)/)
    expect(app).toMatch(/watch\(livePreviewOff, off => \{\s*\n\s*const t = liveTarget\.value\s*\n\s*if \(!t \|\| !liveOpen\.value\) return/)
  })

  it('closes on the sidebar scrolling, the fold chevron, Esc, a press elsewhere, a server change and a share that ended', async () => {
    const app = await chat()
    expect(app).toMatch(/<div class="sb-body" @scroll\.passive="closeLiveCard"/)
    expect(app).toMatch(/watch\(collapsedVoice, closeLiveCard, \{ deep: true \}\)/)
    expect(app).toMatch(/e\.key === 'Escape' && liveOpen\.value\) liveCard\.close\(\)/)
    expect(app).toMatch(/closest\?\.\('\.lsc'\) \|\| liveTarget\.value\?\.anchor\.contains\(n\)\) return\s*\n\s*liveCard\.close\(\)/)
    expect(app).toMatch(/watch\(activeServerId, closeLiveCard\)/)
    expect(app).toMatch(/liveCard\.anchorGone\(liveKeyOf\(t\.channelId, t\.o\.id\)\)/)
  })

  it('shows who is watching only from the call you are in, in the order the server gave', async () => {
    const app = await chat()
    expect(app).toMatch(/watchersFor\(streamWatchers\.value, `voice:\$\{t\.channelId\}`, t\.o\.id\)/)
  })

  // Final review: leaving a call does not clear its room's entry, and the server
  // sends nothing to a page with no seat, so a card opened from outside showed
  // the faces of whoever was watching when you left. The guard is what makes the
  // "absent outside the call" rule true on this path.
  it('reads nothing for a call you are not in, whatever an old entry says', async () => {
    const app = await chat()
    const body = /const liveWatchers = computed[\s\S]*?\n\}\)/.exec(app)?.[0] ?? ''
    expect(body).toMatch(/voice\.connected && voice\.activeConvId === t\.channelId/)
    expect(body.indexOf('voice.activeConvId === t.channelId')).toBeLessThan(body.indexOf('watchersFor('))
  })

  it('Watch: in their call it brings the stage up and joins the stream; elsewhere it joins the channel and waits for the share', async () => {
    const app = await chat()
    expect(app).toMatch(/if \(voice\.connected && voice\.activeConvId === t\.channelId\) \{ joins\.drop\(\); void goToStream\(t\.channelId, t\.o\.id\); return \}/)
    expect(app).toMatch(/pendingWatch\.want\(t\.o\.id\)\s*\n\s*joinVoiceChannel\(ch\)/)
    expect(app).toMatch(/pendingWatch\.check\(media\.streamsAvailable\)/)
    expect(app).toMatch(/const goToStream[\s\S]*?viewVoiceChannel\(channelId\)[\s\S]*?joinStream\(id\)/)
  })

  it('the api names the picture\'s route', async () => {
    const api = (await import('@/composables/useApi.ts?raw')).default
    expect(api).toMatch(/`\/voice\/stream-preview\/\$\{encodeURIComponent\(channelId\)\}\/\$\{encodeURIComponent\(userId\)\}`/)
    expect(api).toMatch(/moveVoiceCall, putStreamPreview, streamPreviewUrl,/)
  })
})
