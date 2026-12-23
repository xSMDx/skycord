import { describe, it, expect } from 'vitest'
import card from '../MusicChannelCard.vue?raw'
import api from '../../../composables/useApi.ts?raw'

/**
 * The shared music channel card (screens B and D).
 *
 * The decisions (who may control, the vote lines, the note, the History row
 * text) are musicControl's and unit-tested there. The card cannot be mounted
 * in node, so its wiring is read from the source, like the other *Source tests.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

const tpl = templateOf(card)
const script = scriptOf(card)
const style = styleOf(card)

describe('card: props, back and tabs', () => {
  it('takes a channel id and the people, and emits back', () => {
    expect(script).toMatch(/channelId:\s*string/)
    expect(script).toMatch(/people:\s*readonly CallPerson\[\]|people:\s*CallPerson\[\]/)
    expect(script).toMatch(/defineEmits<\{\s*back:\s*\[\]/)
    expect(tpl).toMatch(/@click="goBack"/)
    expect(script).toMatch(/const goBack = \(\): void => \{[^}]*emit\('back'\)/)
  })
  it('draws Up next and History through AnimatedTabs', () => {
    expect(tpl).toContain('<AnimatedTabs')
    expect(script).toMatch(/id:\s*'next'/)
    expect(script).toMatch(/id:\s*'history',\s*label:\s*'History'/)
  })
  it('offers History only in a channel call; DM and group calls have no tabs', () => {
    expect(script).toMatch(/hasHistory\s*=\s*computed\(\(\)\s*=>\s*voice\.activeKind\s*===\s*'channel'\)/)
    expect(tpl).toMatch(/v-if="hasHistory"/)
    expect(tpl).toMatch(/v-else/)
  })
  it('draws the heart through HeartButton, and the heart logic is musicHeartSource\'s to test', () => {
    expect(tpl).toMatch(/<HeartButton/)
  })
})

describe('card: History', () => {
  it('fetches through the history endpoint, only for a channel call, each time the tab opens', () => {
    expect(api).toMatch(/\/music\/history\/\$\{encodeURIComponent\(voiceChannelId\)\}/)
    expect(script).toMatch(/getMusicHistoryApi\(voice\.activeConvId\)/)
    const fn = /const loadHistory[\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(fn).toMatch(/voice\.activeKind\s*!==\s*'channel'/)
    expect(script).toMatch(/watch\([\s\S]*tab\.value[\s\S]*'history'[\s\S]*loadHistory\(\)/)
  })
  it('has a plain empty state and a plain error line', () => {
    expect(tpl).toContain('role="alert"')
    expect(tpl).toMatch(/Nothing has played here yet/)
    expect(script).toMatch(/Could not load History/)
  })
  it('words its rows through historyRow', () => {
    expect(script).toMatch(/historyRow\(/)
  })
})

describe('card: who controls', () => {
  it('reads who I am and Manage music from the one rights composable', () => {
    expect(script).toContain("const { me, manageMusic } = useMusicRights()")
    expect(script).not.toMatch(/canInServer|channelsByServer/)
  })
  it('decides control through canControlMusic', () => {
    expect(script).toMatch(/canControlMusic\(chan\.value,\s*me\.value,\s*manageMusic\.value\)/)
  })
  it('locks transport, shuffle and loop without control', () => {
    expect(tpl.match(/:disabled="locked/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
    // Skip has its own rule: the adder may skip without control.
    expect(tpl).toMatch(/:disabled="!skippable"/)
  })
  it('shows Join and tunes in or out; the label swaps through SwapText', () => {
    expect(script).toMatch(/listenToMusic\(listening\.value\s*\?\s*null\s*:\s*c\.value\.id\)/)
    expect(script).toMatch(/listening\.value\s*\?\s*'Listening'\s*:\s*'Join'/)
    expect(tpl).toMatch(/<SwapText :text="joinLabel"/)
  })
  it('passes control down to the queue list', () => {
    expect(tpl).toMatch(/<MusicQueueList[^>]*:can-control="canControl"/)
    expect(tpl).toMatch(/:me="me"/)
  })
})

describe('card: skip and the vote', () => {
  it('skips with the playing entry id, so a repeat press withdraws the vote', () => {
    expect(script).toMatch(/skipMusic\(c\.value\.id,\s*c\.value\.now\?\.id\)/)
  })
  it('shows votes over needed on the skip button, on the badge spring with rolling digits', () => {
    expect(script).toMatch(/skipCount\(/)
    expect(tpl).toMatch(/<RollingNumber :value="count\.votes" :spring="PALETTE\.digit"/)
    expect(tpl).toMatch(/<RollingNumber :value="count\.needed" :spring="PALETTE\.digit"/)
    expect(script).toMatch(/springAnimate\([^)]*PALETTE\.badge/)
  })
  it('reads as pressed once I have voted', () => {
    expect(tpl).toMatch(/:aria-pressed="voted"/)
  })
  it('shows the banner through voteText with a Skip too button, only by showVoteBanner', () => {
    expect(script).toMatch(/voteText\(chan\.value,\s*props\.people\)/)
    expect(script).toMatch(/showVoteBanner\(chan\.value,\s*me\.value,\s*canControl\.value\)/)
    expect(tpl).toMatch(/v-if="banner && !searching"/)
    expect(tpl).toContain('Skip too')
    expect(tpl).toMatch(/Skip too[\s\S]*<\/button>|@click="skip"[^>]*>Skip too/)
  })
  it('moves what is below the banner with FLIP transforms, not a height animation', () => {
    expect(script).toMatch(/flipDeltas\(/)
    expect(script).toMatch(/translateY\(\$\{d\.dy\}px\)/)
    expect(script + style).not.toMatch(/glideHeight|glideWidth/)
    expect(script).not.toMatch(/['"]height['"]|style\.height|offsetHeight|scrollHeight/)
    expect(style).not.toMatch(/transition[^;]*(height|width|padding|margin|top|left)/)
  })
  it('notes the song that plays when the skip passes, above the list, via skipPassNote', () => {
    expect(script).toMatch(/skipPassNote\(chan\.value\)/)
    expect(tpl).toMatch(/v-if="passNote"/)
  })
})

describe('card: survives its channel closing', () => {
  it('reads the channel honestly and leaves when it is gone', () => {
    expect(script).toMatch(/const chan = computed\(\(\) => music\.channels\.find\(/)
    expect(script).toMatch(/watch\(live, now => \{ if \(!now\) emit\('back'\) \}\)/)
  })
  it('no computed or watcher dereferences the asserted channel', () => {
    const lines = script.split('\n').filter(l => /\bc\.value\b/.test(l))
    // Only the click handlers may use it; they fire from a drawn control.
    for (const l of lines) expect(l, l).toMatch(/^const (toggleListen|togglePause|previous|toggleShuffle|toggleAutoplay|cycleLoop|skip) = \(\): void =>|^const c = computed/)
  })
  it('guards each computed on the channel being there', () => {
    for (const name of ['canControl', 'elapsed', 'count', 'voted', 'banner', 'bannerText', 'passNote', 'skippable']) {
      const line = new RegExp(`const ${name} = computed\\(.*`).exec(script)?.[0] ?? ''
      expect(line, name).toMatch(/chan\.value/)
    }
    expect(script).toMatch(/if \(!ch\) return ''/)
    expect(script).toMatch(/\(chan\.value\?\.listeners \?\? \[\]\)/)
  })
  it('lets the adder skip without control, through canSkipMusic', () => {
    expect(script).toMatch(/canSkipMusic\(chan\.value,\s*me\.value,\s*canControl\.value\)/)
    expect(tpl).toMatch(/class="mc-btn mc-skip"[^>]*:disabled="!skippable"/)
  })
})

describe('card: transport, shuffle and loop', () => {
  it('sends shuffle and the next loop mode', () => {
    expect(script).toMatch(/setMusicShuffle\(c\.value\.id,\s*!c\.value\.shuffle\)/)
    expect(script).toMatch(/setMusicLoop\(c\.value\.id,\s*nextLoop\(c\.value\.loop\)\)/)
  })
  it('shows loop as off, song or queue with the Lucide repeat icons', () => {
    expect(script).toMatch(/Repeat1/)
    expect(script).toMatch(/loop === 'song'\s*\?\s*Repeat1/)
    expect(tpl).toMatch(/:aria-pressed="c\.loop !== 'off'"/)
  })
  it('swaps mode and play icons through blur, out 150ms and in 300ms', () => {
    expect(script).toMatch(/PAGE_OUT\.duration/)
    expect(script).toMatch(/PAGE_IN\.duration/)
    expect(tpl).toMatch(/<Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">/)
  })
  it('sends pause and previous through the music composable', () => {
    expect(script).toMatch(/togglePauseMusic\(c\.value\)/)
    expect(script).toMatch(/previousMusic\(c\.value\.id\)/)
  })
  it('presses every transport button on the press recipe, not a new one', () => {
    expect(tpl.match(/v-press/g)?.length ?? 0).toBeGreaterThanOrEqual(5)
    expect(style).not.toMatch(/\.mc-btn:active/)
  })
  it('lights the buttons with one shared surface, not per-button tints', () => {
    expect(script).toMatch(/useSharedHighlight\(/)
    expect(style).not.toMatch(/\.mc-btn:hover\s*\{[^}]*background/)
  })
})

describe('card: under the tab', () => {
  it('hides the list own Up next title, since the tab says it', () => {
    expect(tpl.match(/<MusicQueueList[^>]*hide-title/g)?.length).toBe(2)
  })
  it('wraps the lists in search for someone who may control, and plain otherwise', () => {
    expect(script).toMatch(/canControl\.value && !props\.phone \? MusicSearch : Bare/)
    expect(script).toMatch(/mode: 'channel' as const, channelId: props\.channelId/)
    expect(tpl).toMatch(/<component :is="searchHost" v-bind="searchProps">/)
  })
  it('counts the waiting songs in the Up next tab (owner\'s pick tabcount=A)', () => {
    expect(script).toMatch(/label:\s*'Up next', count: queued\.value/)
    expect(script).toMatch(/const queued = computed\(\(\) => chan\.value\?\.queue\.length \?\? 0\)/)
  })
})

describe('card: now playing', () => {
  it('changes the cover through a blur crossfade', () => {
    expect(tpl).toMatch(/<Transition :css="false" mode="out-in" @enter="blurIn" @leave="blurOut">\s*<SongCover\s*:key="c\.now\?\.id[^>]*class="mc-cover"/)
  })
  it('swaps the title and artist letter by letter, inside PingPongText so a long one moves on hover', () => {
    expect(tpl).toMatch(/<PingPongText :text="titleText" class="mc-title"><SwapText :text="titleText" \/><\/PingPongText>/)
    expect(tpl).toMatch(/<PingPongText v-if="artistText" :text="artistText" class="mc-artist"><SwapText :text="artistText" \/><\/PingPongText>/)
    expect(tpl).toMatch(/class="mc-now" data-pingpong/)
  })
  it('shows a private music db song\'s cover through useAuthedImage, with today\'s art as the fallback', () => {
    expect(script).toMatch(/useAuthedImage\(\(\) => \(chan\.value\?\.now\?\.kind === 'catalog'/)
    expect(tpl).toMatch(/<Music :size="28"/)
  })
  it('draws the progress with a transform, never a width', () => {
    expect(tpl).toMatch(/scaleX\(/)
  })
})

describe('card: listener faces', () => {
  it('joins a new face on slide and lifts on hover with the lift spring', () => {
    expect(script).toMatch(/springAnimate\([^)]*PALETTE\.slide/)
    expect(script).toMatch(/createSpring\(PALETTE\.lift/)
  })
  it('names the person through the one gliding tooltip', () => {
    expect(script).toMatch(/showTip\(/)
    expect(script).toMatch(/hideTip\(\)/)
    expect(script).not.toMatch(/PALETTE\.tooltip/)
  })
  it('closes the gap when a face leaves, by FLIP on the close-up spring', () => {
    expect(tpl).toMatch(/@leave="faceOut"/)
    expect(script).toMatch(/const faceOut[\s\S]*closeUpSpring\(lastLeaveAt[\s\S]*flipDeltas\(/)
  })
  it('does not animate on the first render', () => {
    expect(tpl).toMatch(/<TransitionGroup[^>]*:css="false"/)
    expect(tpl).not.toMatch(/<TransitionGroup[^>]*\bappear\b/)
  })
})

describe('card: reduced motion', () => {
  it('runs every JS motion through the shared helpers, so Motion and Blur apply', () => {
    expect(script).toMatch(/tweenAnimate\(/)
    expect(script).not.toMatch(/\.animate\(/)
    expect(script).not.toMatch(/setTimeout|requestAnimationFrame/)
  })
})

describe('card: a refused action says why', () => {
  it('draws music.error itself, as an alert under the transport', () => {
    expect(tpl).toMatch(/<p v-if="cardError" class="mc-err" role="alert">\{\{ music\.error \}\}<\/p>/)
    expect(tpl.indexOf('class="mc-err"')).toBeGreaterThan(tpl.indexOf('class="mc-transport"'))
    expect(style).toMatch(/\.mc-err \{[^}]*color: var\(--danger-text\)/)
  })
  it('clears it when the card opens and before each of its own actions', () => {
    expect(script).toMatch(/onMounted\(\(\) => \{\s*clearMusicError\(\)/)
    for (const name of ['toggleListen', 'togglePause', 'previous', 'toggleShuffle', 'cycleLoop', 'skip']) {
      expect(script, name).toMatch(new RegExp(`const ${name} = \\(\\): void => \\{ clearMusicError\\(\\)`))
    }
  })
  it('does not autofocus the search', () => {
    expect(tpl + script).not.toMatch(/autofocus/)
  })
})

describe('card: one refusal is shown once', () => {
  it('draws it only when the search did not already show it', () => {
    expect(tpl).toMatch(/<p v-if="cardError" class="mc-err"/)
    expect(script).toMatch(/refusals\.sent\('card'\)/)
  })
})

describe('card: search fills the card', () => {
  it('hides the cover, titles, heart, bar, transport and lock line while the search has text, on the existing swap', () => {
    expect(script).toMatch(/onActive: \(v: boolean\) => \{ searching\.value = v \}/)
    expect(tpl).toMatch(/<Transition :css="false" @enter="bannerIn" @leave="bannerOut">\s*<div v-if="!searching" class="mc-top">/)
    const top = /<div v-if="!searching" class="mc-top">([\s\S]*?)<\/div>\s*<\/Transition>/.exec(tpl)?.[1] ?? ''
    for (const part of ['mc-now', 'mc-bar', 'mc-transport', 'mc-lock', 'HeartButton']) expect(top, part).toContain(part)
    expect(tpl).toMatch(/v-if="banner && !searching"/)
  })
  it('keeps the header and the search', () => {
    const before = tpl.slice(0, tpl.indexOf('class="mc-top"'))
    expect(before).toContain('class="mc-head"')
  })
})

describe('channel card: the alert is not inside the block that gives way', () => {
  it('sits outside .mc-top, so a refused Join shows while searching', () => {
    const tpl = card.slice(card.indexOf('<template>'))
    const top = tpl.slice(tpl.indexOf('<div v-if="!searching" class="mc-top">'), tpl.indexOf('<div class="mc-main">'))
    expect(top).toMatch(/<\/div>\s*<\/Transition>\s*<p v-if="cardError"/)
    expect(card).toMatch(/cardShowsRefusal\(music\.error, music\.errorChannelId, props\.channelId, refusals\.owner\.value\)/)
  })
})
