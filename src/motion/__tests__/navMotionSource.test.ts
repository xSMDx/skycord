/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

// Wave 1 of the approved motion (navigation). The node environment cannot
// mount ChatApp, so these read its source and pin the owner's card decisions
// (review passes 1–3, 2026-12; see DESIGN.md "Motion").
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf8')
const chat = () => read('views/ChatApp.vue')
/** The declaration block of the first rule whose selector is exactly `sel`. */
const rule = (css: string, sel: string): string => {
  const i = css.indexOf(`\n${sel}{`)
  if (i < 0) return ''
  return css.slice(i + sel.length + 2, css.indexOf('}', i))
}

describe('N-02 / N-03 server icon hover and press', () => {
  it('hover changes the corners only, quicker, with no growth', () => {
    const c = chat()
    expect(rule(c, '.ri:hover .ri-icon')).not.toMatch(/scale\(/)
    expect(rule(c, '.ri-icon')).toMatch(/border-radius var\(--dur-2\)/)
    expect(rule(c, '.ri-icon')).toMatch(/box-shadow var\(--dur-3\)/)
  })

  it('press comes after hover in the file, so it wins with a mouse, and lands at once', () => {
    const c = chat()
    expect(c.indexOf('\n.ri:active .ri-icon{')).toBeGreaterThan(c.indexOf('\n.ri:hover .ri-icon{'))
    const press = rule(c, '.ri:active .ri-icon')
    expect(press).toMatch(/scale\(\.94\)/)
    expect(press).toMatch(/transform 0s/)
  })

  it('release springs back on the rail-press spring', () => {
    expect(rule(chat(), '.ri-icon')).toMatch(/transform var\(--spring-rail-press-dur\) var\(--spring-rail-press\)/)
  })
})

describe('N-04 unread badge', () => {
  const badge = () => read('components/ui/UnreadBadge.vue')

  it('is one component on the rail, channel rows and DM rows', () => {
    const c = chat()
    expect(c).toMatch(/import UnreadBadge from '@\/components\/ui\/UnreadBadge\.vue'/)
    expect(c).not.toMatch(/class="ri-badge"/)
    expect(c).not.toMatch(/class="ch-unread"/)
    expect(c).not.toMatch(/class="dm-unread"/)
    expect((c.match(/<UnreadBadge\b/g) || []).length).toBeGreaterThanOrEqual(4)
  })

  it('is a round translucent red with hairline-edged white digits that roll', () => {
    const b = badge()
    expect(b).toMatch(/background:\s*var\(--badge-bg\)/)
    expect(b).toMatch(/border-radius:\s*var\(--edge-pill\)/)
    expect(b).toMatch(/-webkit-text-stroke:\s*\.35px var\(--badge-edge\)/)
    expect(b).toMatch(/backdrop-filter:/)
    expect(b).toMatch(/class="[^"]*\bblurs\b/)
    expect(b).toMatch(/<RollingNumber\b/)
    expect(read('styles/tokens.css')).toMatch(/--badge-bg:\s*rgba\(var\(--danger-rgb\),\s*\.82\)/)
  })

  it('pops in flat and fast, and shrinks away quicker', () => {
    const b = badge()
    expect(b).toMatch(/PALETTE\.badge/)
    expect(b).toMatch(/scale\(\.5\)/)
    expect(b).toMatch(/duration: 140/)
  })
})

describe('N-05 selected rows without an outline', () => {
  it('channel, DM and sidebar-nav rows show selection by fill and text, not a line', () => {
    const c = chat()
    for (const sel of ['.ch-item.active', '.dm-item.active', '.sb-nav-item.active']) {
      const r = rule(c, sel)
      expect(r, sel).not.toMatch(/outline/)
      expect(r, sel).toMatch(/background:\s*var\(--hover\)/)
    }
  })
})

describe('N-06 category fold glides', () => {
  it('folds each row with a height glide and a soft blur, through the allow-listed helper', () => {
    const c = chat()
    expect(c).toMatch(/import \{[^}]*\bglideHeight\b[^}]*\} from '@\/motion'/)
    expect((c.match(/v-fold="rowFolded\(group, ch\)"/g) || []).length).toBe(3)
    expect(c).toMatch(/const vFold\b/)
    expect(c).toMatch(/glideHeight\(el, [\s\S]{0,80}\{ duration: 350, easing: EASE_CONTENT \}\)/)
    expect(c).toMatch(/blur\(2px\)/)
  })

  it('no longer snaps the height in CSS', () => {
    const c = chat()
    expect(rule(c, '.ch-fold')).not.toMatch(/height 0s/)
    expect(rule(c, '.ch-fold.folded')).not.toMatch(/transition/)
  })
})

describe('N-07 member list drawer', () => {
  const tokens = () => read('styles/tokens.css')
  /** The declarations of the first block whose opening line matches `head`. */
  const block = (css: string, head: RegExp): string => {
    const m = head.exec(css)
    if (!m) return ''
    return css.slice(m.index, css.indexOf('}', m.index))
  }

  it('names the drawer timings as tokens that Reduced halves and Off removes', () => {
    const t = tokens()
    const root = block(t, /\n:root \{\n  --dur-1:/)
    expect(root).toMatch(/--dur-drawer:\s*400ms/)
    expect(root).toMatch(/--dur-drawer-exit:\s*160ms/)
    expect(root).toMatch(/--ease-drawer:\s*cubic-bezier\(\.34,\s*1\.2,\s*\.64,\s*1\)/)
    expect(root).toMatch(/--ease-drawer-exit:\s*cubic-bezier\(\.4,\s*0,\s*1,\s*1\)/)
    const reduced = block(t, /\n:root\[data-motion="reduced"\] \{/)
    expect(reduced).toMatch(/--dur-drawer:\s*200ms/)
    expect(reduced).toMatch(/--dur-drawer-exit:\s*80ms/)
    expect(block(t, /\n:root\[data-motion="off"\] \{/)).toMatch(/--dur-drawer:\s*1ms;\s*--dur-drawer-exit:\s*1ms/)
    expect(block(t, /@media \(prefers-reduced-motion: reduce\) \{\n  :root \{/)).toMatch(/--dur-drawer:\s*1ms;\s*--dur-drawer-exit:\s*1ms/)
  })

  it('slides the panel in from the right with its shadow growing, and out quicker', () => {
    const c = chat()
    const open = rule(c, '.members-panel')
    expect(open).toMatch(/box-shadow:\s*var\(--shadow-drawer\)/)
    expect(open).toMatch(/transform var\(--dur-drawer\) var\(--ease-drawer\)/)
    expect(open).toMatch(/box-shadow var\(--dur-drawer\) var\(--ease-drawer\)/)
    const shut = rule(c, '.members-panel.closed')
    expect(shut).toMatch(/transform:\s*translateX\(100%\)/)
    expect(shut).toMatch(/box-shadow:\s*none/)
    expect(shut).toMatch(/transform var\(--dur-drawer-exit\) var\(--ease-drawer-exit\)/)
  })

  it('no longer snaps the width; the chat column glides with it on the same curves', () => {
    const c = chat()
    expect(rule(c, '.members-panel')).not.toMatch(/width 0s/)
    expect(rule(c, '.members-panel.closed')).not.toMatch(/width 0s/)
    expect(c).toMatch(/import \{[^}]*\bglideWidth\b[^}]*\} from '@\/motion'/)
    expect(c).toMatch(/\/\/ layout glide: member list \(owner-approved N-07\)/)
    expect(c).toMatch(/duration: 400, easing: 'cubic-bezier\(\.34, 1\.2, \.64, 1\)'/)
    expect(c).toMatch(/duration: 160, easing: 'cubic-bezier\(\.4, 0, 1, 1\)'/)
    expect((c.match(/<aside\b[^>]*class="members-panel"[^>]*v-drawer-glide="membersOpen"/g) || []).length).toBe(2)
  })

  it('leaves the phone sheet sliding as before, without its shadow showing at the bottom once shut', () => {
    // .closed no longer fades to 0, so the off-screen sheet's upward shadow
    // would sit along the bottom edge unless it goes too.
    const shut = rule(chat(), '.shell.mobile .members-panel.closed')
    expect(shut).toMatch(/transform:\s*translate3d\(0,\s*100%,\s*0\)/)
    expect(shut).toMatch(/box-shadow:\s*none/)
  })
})

describe('N-08 voice occupants as an avatar group', () => {
  const group = () => read('components/voice/VoiceAvatarGroup.vue')

  it('shows the faces on the row of a folded voice channel, keeping profile and menu', () => {
    const c = chat()
    expect(c).toMatch(/import VoiceAvatarGroup from '@\/components\/voice\/VoiceAvatarGroup\.vue'/)
    const loop = c.slice(c.indexOf('<template v-for="ch in group.voice"'))
    const use = /<VoiceAvatarGroup\b[\s\S]*?\/>/.exec(loop)?.[0] ?? ''
    expect(use).toMatch(/:occupants="voiceOccupants\(ch\.id\)"/)
    expect(use).toMatch(/@open-profile="[^"]*openProfilePopout\(/)
    expect(use).toMatch(/@context="[^"]*openVoiceOccupantMenu\([^"]*ch\.id/)
  })

  it('slides newcomers in, lifts a hovered face, and glides one tooltip between faces', () => {
    const g = group()
    expect(g).toMatch(/PALETTE\.slide/)
    expect(g).toMatch(/translateX\(-14px\)/)
    expect(g).toMatch(/PALETTE\.lift/)
    expect(g).toMatch(/-30/)
    expect(g).toMatch(/PALETTE\.tooltip/)
    // The 25px gap moved into avatarGroup.ts, beside tipPoint, which places the label.
    expect(read('components/voice/avatarGroup.ts')).toMatch(/TIP_GAP = 25/)
    expect(g).toMatch(/tipPoint\(/)
    expect(g).toMatch(/duration: 140/)
    expect(g).toMatch(/pointerType [!=]== 'mouse'/)
    expect(g).toMatch(/margin: 0 0 0 -8px/)
  })
})

describe('voice list is back, and each channel folds to faces (owner, 2026-12-07)', () => {
  // "the people in vc like the old times but each voice can be collapsed to
  // this version": rows by default, a chevron on the row (owner's pick), the
  // fold remembered per channel (useServers.test.ts).
  const list = () => read('components/voice/VoiceOccupantList.vue')
  const loop = () => {
    const c = chat()
    const from = c.indexOf('<template v-for="ch in group.voice"')
    return c.slice(from, c.indexOf('<!-- A dragged category held below the last one', from))
  }

  it('shows each person as a row again: face with the speaking ring, name, their audio icons, LIVE', () => {
    const l = list()
    expect(l).toMatch(/class="vc-occ"/)
    expect(l).toMatch(/:ring="o\.speaking \? 'var\(--green-text\)' : null"/)
    expect(l).toMatch(/<span class="vc-occ-name">\{\{ o\.name \}\}<\/span>/)
    // Which icons, and which are red, is voiceMarks' rule (avatarGroup.test.ts).
    expect(l).toMatch(/v-for="m in voiceMarks\(o\)"[^>]*class="vc-occ-ic"/)
    expect(l).toMatch(/:is="m\.kind === 'mic' \? MicOff : HeadphoneOff"/)
    expect(l).toMatch(/<span v-if="o\.sharing" class="vc-live"/)
  })

  it('keeps the profile on click and the moderation menu on right-click, out of the tab order while hidden', () => {
    const l = list()
    expect(l).toMatch(/@click\.stop="emit\('open-profile', \$event, o\)"/)
    expect(l).toMatch(/@contextmenu\.prevent\.stop="emit\('context', \$event, o\)"/)
    expect(l).toMatch(/:tabindex="props\.tabbable \? 0 : -1"/)
    expect(chat()).toMatch(/import VoiceOccupantList from '@\/components\/voice\/VoiceOccupantList\.vue'/)
    const use = /<VoiceOccupantList\b[\s\S]*?\/>/.exec(loop())?.[0] ?? ''
    expect(use).toMatch(/:occupants="voiceOccupants\(ch\.id\)"/)
    expect(use).toMatch(/:tabbable="!rowFolded\(group, ch\) && !voiceFolded\(ch\.id\)"/)
    expect(use).toMatch(/@open-profile="[^"]*openProfilePopout\(/)
    expect(use).toMatch(/@context="[^"]*openVoiceOccupantMenu\([^"]*ch\.id/)
  })

  it('slides a person in on the slide spring and fades one out in 140ms, as a face does', () => {
    const l = list()
    expect(l).toMatch(/<TransitionGroup[^>]*:css="false"[^>]*@enter="onEnter"[^>]*@leave="onLeave"/)
    expect(l).toMatch(/PALETTE\.slide/)
    expect(l).toMatch(/translateX\(-14px\)/)
    expect(l).toMatch(/duration: 140/)
  })

  it('folds the list on the category fold, and shows faces and LIVE on the row only while folded', () => {
    const l = loop()
    expect(l).toMatch(/<div class="ch-fold vc-fold" :class="\{ folded: voiceFolded\(ch\.id\) \}" v-fold="voiceFolded\(ch\.id\)">/)
    expect(l).toMatch(/<Transition :css="false" @enter="facesIn" @leave="facesOut">\s*<span v-if="voiceFolded\(ch\.id\) && voiceOccupants\(ch\.id\)\.length" class="vc-faces">/)
    const at = l.indexOf('class="vc-faces"')
    const faces = l.slice(at, l.indexOf('</Transition>', at))
    expect(faces).toMatch(/class="vc-live"/)
    expect(faces).toMatch(/<VoiceAvatarGroup\b/)
    // LIVE is not on an open channel's row: each person carries it there.
    expect(l.slice(0, at)).not.toMatch(/class="vc-live"/)
    const c = chat()
    const fin = c.slice(c.indexOf('const facesIn'), c.indexOf('const facesIn') + 400)
    expect(fin).toMatch(/PALETTE\.slide/)
    expect(fin).toMatch(/translateX\(-14px\)/)
    const fout = c.slice(c.indexOf('const facesOut'), c.indexOf('const facesOut') + 400)
    expect(fout).toMatch(/duration: 140/)
    expect(c).toMatch(/const voiceFolded = \(cid: string\)/)
  })

  it('lets go of a finished arrival, as the attachment tray does, instead of holding its last frame', () => {
    // springAnimate fills 'both', so a settled row or face group would keep a
    // finished animation attached for as long as it is on screen.
    const l = list()
    const enter = l.slice(l.indexOf('const onEnter'), l.indexOf('const onLeave'))
    expect(enter).toMatch(/\.finished\.then\(\(\) => \{ a\.cancel\(\); done\(\) \}, done\)/)
    const c = chat()
    const fin = c.slice(c.indexOf('const facesIn'), c.indexOf('const facesOut'))
    expect(fin).toMatch(/\.finished\.then\(\(\) => \{ a\.cancel\(\); done\(\) \}, done\)/)
  })

  it('puts a chevron on the row only when someone is in, before "…", saying which way it goes', () => {
    const l = loop()
    const btn = /<button v-if="voiceOccupants\(ch\.id\)\.length"[^>]*class="vc-fold-btn"[\s\S]*?<\/button>/.exec(l)?.[0] ?? ''
    expect(btn).toMatch(/:aria-expanded="!voiceFolded\(ch\.id\)"/)
    expect(btn).toMatch(/:aria-label=/)
    expect(btn).toMatch(/@click\.stop="toggleVoiceCollapsed\(ch\.id\)"/)
    expect(btn).toMatch(/v-press="0\.94"/)
    expect(btn).toMatch(/<ChevronRight class="vc-fold-chev" :class="\{ open: !voiceFolded\(ch\.id\) \}"/)
    const at = l.indexOf('class="vc-fold-btn"')
    expect(l.indexOf('class="ch-more"', at)).toBeGreaterThan(at)
  })

  it('shows the chevron with the row like "…", always on a phone, and turns it like the category chevron', () => {
    const c = chat()
    expect(rule(c, '.vc-fold-btn')).toMatch(/opacity:\s*0/)
    expect(c).toMatch(/\n\.ch-item:hover \.vc-fold-btn,\s*\.ch-item:focus-within \.vc-fold-btn\{opacity:1\}/)
    expect(c).toMatch(/\n\.shell\.mobile \.vc-fold-btn\{[^}]*opacity:1/)
    // DESIGN.md: anything tappable is at least 40px on a phone. The glyph keeps
    // its size and the hit area grows instead, so an occupied row is no taller
    // than an empty one (an 18px button + 11px each side = 40px).
    expect(c).not.toMatch(/\n\.shell\.mobile \.vc-fold-btn\{[^}]*width:40px/)
    expect(c).toMatch(/\n\.shell\.mobile \.vc-fold-btn::before\{content:'';position:absolute;inset:-11px/)
    expect(rule(c, '.vc-fold-chev')).toMatch(/transition:\s*transform var\(--dur-2\) var\(--ease-out\)/)
    expect(rule(c, '.vc-fold-chev.open')).toMatch(/rotate\(90deg\)/)
  })

  it('draws the people already in a channel without sliding them in, on load or a server switch', () => {
    // As VoiceAvatarGroup does: the group mounts with whoever is there, so
    // only later arrivals slide.
    expect(list()).toMatch(/<TransitionGroup v-if="props\.occupants\.length"/)
  })

  it('gives each row a finger-sized height on a phone', () => {
    // `:global(.a) .b` in a scoped block compiles to `.a` alone: the rule
    // landed on the app shell and the rows stayed 32px.
    const l = list()
    expect(l).not.toMatch(/:global\(\.shell\.mobile\) \.vc-occ/)
    expect(l).toMatch(/:global\(\.shell\.mobile \.vc-occ\) \{ min-height: 44px; \}/)
  })
})

describe('N-09 settings navigation and pages', () => {
  const user = () => read('components/modals/SettingsModal.vue')
  const server = () => read('components/modals/ServerSettingsModal.vue')

  it('shares one selection surface in each settings nav, moved on click', () => {
    expect(user()).toMatch(/useSharedHighlight\(navEl, '\.sm-nav-item', \{ hover: false \}\)/)
    expect(server()).toMatch(/useSharedHighlight\(navEl, '\.sv-navitem', \{ hover: false \}\)/)
  })

  it('swaps pages with the old one fading out of the flow, not out-in', () => {
    for (const src of [user(), server()]) {
      expect(src).not.toMatch(/mode="out-in"/)
      expect(src).toMatch(/import \{[^}]*\bpageOut\b[^}]*\bpageIn\b[^}]*\} from '@\/motion'|import \{[^}]*\bpageIn\b[^}]*\bpageOut\b[^}]*\} from '@\/motion'/)
      expect(src).toMatch(/<Transition :css="false" @enter="onPageEnter" @leave="onPageLeave">/)
    }
    expect(server()).not.toMatch(/\.sv-page-(enter|leave)/)
  })
})

describe('N-10 phone drill-in push', () => {
  const user = () => read('components/modals/SettingsModal.vue')
  const server = () => read('components/modals/ServerSettingsModal.vue')

  it('pushes the list fully out on the page spring, and comes back in 240ms', () => {
    for (const [src, list, page] of [
      [user(), '\\.sm-modal\\.mobile\\.m-detail \\.sm-nav', '\\.sm-modal\\.mobile\\.m-detail \\.sm-content'],
      [server(), '\\.sv\\.m-detail \\.sv-nav', '\\.sv\\.m-detail \\.sv-main'],
    ] as const) {
      expect(src).not.toMatch(/translate3d\(-28%/)
      expect(src).toMatch(new RegExp(`${list}\\s*\\{[^}]*translate3d\\(-100%, 0, 0\\)`))
      expect(src).toMatch(new RegExp(`${list},\\s*${page}\\s*\\{[^}]*transition: transform var\\(--spring-page-dur\\) var\\(--spring-page\\)`))
      expect(src).toMatch(/transition: transform var\(--dur-3\) var\(--ease-out\)/)
    }
  })

  it('keeps the shared nav surface off the phone list in both stacks', () => {
    expect(user()).toMatch(/\.sm-modal\.mobile \.sm-nav :deep\(\.shared-hl\) \{ display: none; \}/)
    expect(server()).toMatch(/\.sv-nav-inner :deep\(\.shared-hl\) \{ display: none; \}/)
  })
})

describe('N-08 review fix: everyone in a voice channel stays reachable', () => {
  // Found in the final review: past five people the rest were a plain "+N",
  // so their profile and moderation menu could not be reached from the sidebar.
  it('makes "+N" a button that shows every face, with a way back', () => {
    const g = read('components/voice/VoiceAvatarGroup.vue')
    // Unfolds in place unless the host takes the count (moreMode 'emit', the stream tile).
    expect(g).toMatch(/v-if="faces\.more" type="button" class="vag-more"[^>]*@click\.stop="onMoreClick"/)
    expect(g).toMatch(/if \(props\.moreMode === 'emit'\)[^\n]*\n\s*else expanded\.value = true/)
    expect(g).toMatch(/expanded\.value \? \{ shown: props\.occupants, more: 0 \}/)
    expect(g).toMatch(/class="vag-more"[^>]*@click\.stop="expanded = false"/)
  })
})

describe('review fixes: fold retarget, zoom bubble, counts read as text', () => {
  it('N-06: a fold toggled mid-glide carries on from the height it has, not from the start', () => {
    const c = chat()
    const fold = c.slice(c.indexOf('const vFold'), c.indexOf('const vFold') + 1400)
    expect(fold).toMatch(/const now = el\.getBoundingClientRect\(\)\.height/)
    expect(fold.indexOf('getBoundingClientRect().height')).toBeLessThan(fold.indexOf('getAnimations().forEach(a => a.cancel())'))
    expect(fold).toMatch(/running \? now :/)
  })
  it('K-03: the image zoom slider shows the zoom, not a percentage of the track', () => {
    expect(read('components/modals/EditImageModal.vue')).toMatch(/<SpringSlider[^>]*:format="zoomLabel"/)
  })
  it('a rolling number reads as its value, not as an image', () => {
    const r = read('components/ui/RollingNumber.vue')
    expect(r).not.toMatch(/role="img"/)
    expect(r).toMatch(/<span class="sr-only">\{\{ label \}\}<\/span>/)
    expect(r).toMatch(/<span class="rn-wheels" aria-hidden="true">/)
  })
})

describe('RollingDigit first render', () => {
  // Found in the live re-check: a badge mounting with "1" showed "0". A wheel
  // that sits still on first render built its spring at the digit but never
  // drew it, so every count rendered on load (badges, reaction counts in
  // history) showed 0 until it changed.
  it('draws its starting digit at once', () => {
    const d = read('components/ui/RollingDigit.vue')
    expect(d).toMatch(/if \(props\.still\) sp\.jump\(props\.digit\)\s*\n\s*else void sp\.to\(props\.digit\)/)
  })
})
