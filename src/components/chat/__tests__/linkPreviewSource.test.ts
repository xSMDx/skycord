/**
 * The link cards under a message. The rules are pure and tested in
 * src/utils/__tests__/linkPreviews.test.ts; vitest runs in node, so what the
 * components do with them is read from their source.
 */
import { describe, it, expect } from 'vitest'
import item from '../MessageItem.vue?raw'
import list from '../MessageList.vue?raw'
import group from '../LinkPreviews.vue?raw'
import card from '../LinkCard.vue?raw'
import gif from '../GifImage.vue?raw'

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

/** Every opening tag of a name, attributes and all (a quoted > does not end it). */
const tags = (template: string, name: string): string[] =>
  template.match(new RegExp(`<${name}(?=[\\s/>])(?:"[^"]*"|[^">])*>`, 'g')) ?? []

const t = templateOf(card)
const s = scriptOf(card)
const css = styleOf(card)

describe('text from another site', () => {
  it('is never drawn as HTML', () => {
    expect(card + group).not.toMatch(/v-html/)
  })

  it('reaches an href only through safeLink, and opens apart from the app', () => {
    expect(s).toMatch(/const href = computed\(\(\) => safeLink\(props\.p\.url\)\)/)
    for (const a of tags(t, 'a')) {
      expect(a).toMatch(/:href="(href|outLink)"/)
      expect(a).toMatch(/target="_blank"/)
      expect(a).toMatch(/rel="noopener noreferrer"/)
    }
    expect(tags(t, 'a').length).toBeGreaterThanOrEqual(3)
  })

  it('reaches a src only as a web address or a path on this server', () => {
    expect(s).toMatch(/safeLink\(u\)/)
    for (const img of tags(t, 'img')) expect(img).toMatch(/:src="picture"/)
    expect(tags(t, 'GifImage')[0]).toMatch(/:src="picture"/)
  })
})

describe('adult pictures', () => {
  it('have no src anywhere until asked for', () => {
    expect(s).toMatch(/const covered = computed\(\(\) => props\.p\.adult && !asked\.value/)
    // Every element that loads the picture, or opens it, stands behind the cover.
    for (const img of tags(t, 'img')) expect(img).toMatch(/!covered/)
    expect(tags(t, 'GifImage')[0]).toMatch(/!covered/)
    expect(tags(t, 'MediaViewer')[0]).toMatch(/!covered/)
    expect(t).toContain('Adult content')
    expect(t).toContain('Show picture')
    expect(t).toMatch(/aria-label="Adult content\. Show picture"/)
  })
})

describe('the player', () => {
  const frame = tags(t, 'iframe')[0]

  it('sends a referrer, or YouTube refuses to play', () => {
    expect(frame).toMatch(/referrerpolicy="strict-origin-when-cross-origin"/)
    expect(frame).toMatch(/allow="autoplay; encrypted-media; fullscreen; picture-in-picture"/)
    expect(frame).toMatch(/:title=/)
  })

  it('exists only after a press, and keeps the address it was made with', () => {
    expect(frame).toMatch(/v-if="playing && p\.kind === 'youtube'"/)
    expect(frame).toMatch(/:src="playing"/)
    expect(s).toMatch(/const playing = ref<string \| null>\(null\)/)
    expect(tags(t, 'video')[0]).toMatch(/v-else-if="playing"/)
  })

  it('keeps the picture until the frame has loaded', () => {
    expect(frame).toMatch(/@load="loaded = true"/)
    expect(t).toMatch(/!\(playing && loaded\)/)
  })

  it('links out when there is no player, and beside one that is playing', () => {
    expect(t).toMatch(/<a v-else-if="outLink"[^>]*aria-label="Watch on YouTube"/)
    expect(t).toMatch(/>Watch on YouTube<\/a>/)
  })

  it('plays a linked file here only when the page may load it', () => {
    expect(s).toMatch(/'https:'/)
    expect(s).toMatch(/location\?\.protocol === 'http:'/)
  })

  it('takes the full shape while playing, whatever arrives beside it', () => {
    expect(s).toMatch(/if \(playing\.value\) return/)
  })
})

describe('the card', () => {
  it('is one link, through its title, with buttons beside it', () => {
    expect(css).toMatch(/\.ti::after \{[^}]*position: absolute; inset: 0/)
    expect(t).toMatch(/:aria-label="name"/)
    expect(t).not.toMatch(/<a\b(?:(?!<\/a>)[\s\S])*<(a|button)\b/)
    expect(t).not.toMatch(/<button\b(?:(?!<\/button>)[\s\S])*<(a|button)\b/)
  })

  it('keeps its buttons out of the message\'s own gestures', () => {
    for (const b of tags(t, 'button')) {
      expect(b).toMatch(/@click\.stop/)
      expect(b).toMatch(/@dblclick\.stop/)
      expect(b).toMatch(/data-no-longpress/)
      // The photo is a picture to open, pressed like an attached one.
      if (!b.includes('pic-open')) expect(b).toMatch(/v-press/)
    }
    expect(tags(t, 'button').length).toBeGreaterThanOrEqual(5)
  })

  it('offers removal by name, and not on a touch screen', () => {
    expect(t).toMatch(/aria-label="Remove preview"/)
    expect(css).toMatch(/@media \(hover: none\) \{[\s\S]*?\.x \{ display: none/)
    expect(css).toMatch(/\.x::before \{[^}]*inset: -6px/)
  })

  it('fits what holds it, and breaks long words', () => {
    expect(css).toMatch(/\.pv \{[^}]*width: 100%; max-width: 400px/)
    expect(css).toMatch(/overflow-wrap: anywhere/)
  })

  it('draws an uploaded-file row for a file, open in a new tab', () => {
    expect(tags(t, 'FileRow')[0]).toMatch(/:download="false"/)
  })

  it('uses no colour of its own', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).not.toMatch(/rgba?\(\d/)
  })
})

describe('LinkPreviews', () => {
  const g = templateOf(group)

  it('keys cards by id and leaves those present at mount still', () => {
    expect(g).toMatch(/<TransitionGroup[^>]*:css="false"/)
    expect(g).not.toMatch(/\bappear\b/)
    expect(g).toMatch(/:key="p\.id"/)
  })

  it('closes the gap of a removed card on the close-up spring', () => {
    expect(scriptOf(group)).toMatch(/PALETTE\.closeUp/)
    expect(scriptOf(group)).toMatch(/layout glide:/)
  })
})

describe('a message with previews', () => {
  const m = templateOf(item)
  const script = scriptOf(item)

  it('puts the cards after the files and before the invite cards, edit or not', () => {
    const at = m.indexOf('<LinkPreviews')
    expect(at).toBeGreaterThan(m.indexOf('<AttachmentList'))
    expect(at).toBeGreaterThan(m.indexOf('class="edit-wrap"'))
    expect(at).toBeLessThan(m.indexOf('<GroupInviteCard'))
    expect(tags(m, 'LinkPreviews')[0]).toMatch(/v-if="appearance\.linkPreviews"/)
    expect(tags(m, 'LinkPreviews')[0]).toMatch(/:can-remove="isOwn \|\| canModerate"/)
  })

  it('shows the text again when the GIF standing in for it is gone', () => {
    expect(script).toMatch(/const shownPreviews = computed\([\s\S]{0,120}gone\.value/)
    expect(script).toMatch(/appearance\.linkPreviews && hidesText\([^)]*shownPreviews\.value\)/)
    expect(tags(m, 'LinkPreviews')[0]).toMatch(/:previews="shownPreviews"/)
    expect(tags(m, 'LinkPreviews')[0]).toMatch(/@gone=/)
    expect(script).toMatch(/failedGif\.value !== /)
    expect(m).toMatch(/<GifImage v-if="directGif"[^>]*@error=/)
    expect(tags(templateOf(gif), 'img')[0]).toMatch(/@error="emit\('error'\)"/)
  })

  it('asks who may moderate by the channel\'s own id, never outside a server', () => {
    expect(scriptOf(list)).toMatch(/!!props\.serverId && canInChannel\(props\.serverId, [\s\S]{0,80}?\^channel:[\s\S]{0,60}?'ManageMessages'\)/)
    expect(tags(templateOf(list), 'MessageItem')[0]).toMatch(/:can-moderate="canModerate"/)
  })

  // Checked for real in a browser; this keeps it from being taken out again. The
  // phone layout does not hold the place by itself.
  it('keeps what you read in place when a card above it comes or goes', () => {
    const l = scriptOf(list)
    expect(l).toMatch(/if \(scrolled\) \{ hold\(reading\(\)\)/)
    expect(l).toMatch(/else if \(held && n\.scrollTop === seenTop\)/)
  })

  // Only a guard: nothing is laid out here. scripts/chat-scroll.e2e.mjs has the
  // real checks (D9, D9c, N2).
  it('knows that the loading line moves the rows, and notes the place an older page left you at', () => {
    const l = scriptOf(list)
    expect(l).toMatch(/const hold = [^\n]*held = spot; heldLine = lineHeight\(\)/)
    expect(l).toMatch(/row\.offsetTop - held\.offset - \(lineHeight\(\) - heldLine\)/)
    expect(l).toMatch(/goTo\(row\.offsetTop - spot\.offset\); hold\(spot\)/)
    expect(l).not.toMatch(/held = (?!null|spot; heldLine)/)
    expect(templateOf(list)).toMatch(/<div v-if="loadingOlder" ref="olderLine"/)
  })

  it('leaves a player its own corner', () => {
    expect(css).toMatch(/\.playing \.x \{ top: auto; bottom: 6px; \}/)
  })
})
