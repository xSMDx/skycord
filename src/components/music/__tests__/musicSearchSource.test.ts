import { describe, it, expect } from 'vitest'
import search from '../MusicSearch.vue?raw'
import logic from '../musicSearchLogic.ts?raw'
import cover from '../SongCover.vue?raw'
import rail from '../MusicCallRail.vue?raw'
import composer from '@/components/chat/MessageInput.vue?raw'

/**
 * The search panel (screens C and M). What it decides is run in
 * musicSearchLogic.test.ts; this reads the wiring from the source, because a
 * component cannot be mounted in node.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const tpl = templateOf(search)
const script = scriptOf(search)
const style = styleOf(search)

describe('search: interface', () => {
  it('takes exactly mode and channel-id, and declares close', () => {
    expect(script).toMatch(/mode:\s*'channel'\s*\|\s*'library'/)
    expect(script).toMatch(/channelId:\s*string\s*\|\s*null/)
    expect(script).toMatch(/defineEmits<\{\s*close:\s*\[\];\s*active:\s*\[boolean\]\s*\}>/)
  })
  it('shows its default slot while the field is empty', () => {
    expect(tpl).toMatch(/<slot v-if="pane === 'idle'"/)
  })
  it('focuses the field on mount only when asked to (prop autofocus, default false)', () => {
    expect(script).toMatch(/autofocus: false/)
    expect(script).toMatch(/if \(props\.autofocus\) void nextTick\(\(\) => input\.value\?\.focus\(/)
  })
})

describe('search: asking', () => {
  it('asks through searchMusic, and decides links and words in musicSearchLogic via classifyInput before any search', () => {
    expect(script).toMatch(/searchMusic\(q,/)
    expect(logic).toMatch(/classifyInput\(q\)\.kind === 'link'/)
    const setText = /const setText[\s\S]*?\n  \}/.exec(logic)?.[0] ?? ''
    expect(setText.indexOf('classifyInput')).toBeGreaterThan(-1)
    expect(setText.indexOf('classifyInput')).toBeLessThan(setText.indexOf('setTimeout'))
  })
  it('debounces 250 ms', () => {
    expect(logic).toMatch(/SEARCH_DEBOUNCE_MS = 250/)
  })
  it('has the field, a clear button and chips from musicSources', () => {
    expect(tpl).toMatch(/aria-label="Clear search"/)
    expect(script).toMatch(/sourceChips\(musicSources\.value\)/)
    expect(tpl).toMatch(/v-for="c in chips"/)
    expect(tpl).toMatch(/v-if="chips\.length"/)
    expect(script).toMatch(/loadMusicSources\(\)/)
  })
})

describe('search: copy', () => {
  it('words the groups and states exactly', () => {
    expect(logic).toContain("label: 'In your music'")
    expect(logic).toContain("label: 'Private music db'")
    expect(logic).toContain("The private music db isn't available on this server right now")
    expect(logic).toContain('Searching too fast, try again in a moment.')
    expect(logic).toContain("'Search the private music db or paste a link'")
    expect(logic).toContain("'Search your music or paste a link'")
    expect(tpl).toContain("Nothing found for '{{ s.answered.value }}'")
  })
  it('never draws text as HTML', () => {
    expect(tpl).not.toMatch(/v-html/)
    expect(tpl).toMatch(/<b v-if="p\.bold">\{\{ p\.text \}\}<\/b>/)
  })
})

describe('search: rows', () => {
  it('shows Play next and Add on the row, the rest in the row menu, which right-click opens', () => {
    expect(tpl).toMatch(/@contextmenu\.prevent="rowMenu\(\$event, h\)"/)
    expect(script).toMatch(/label: addsToChannel\.value \? 'Play now' : 'Play'/)
    expect(script).toMatch(/label: 'Play next'/)
    expect(script).toMatch(/'Remove from Liked songs' : 'Save'/)
    expect(tpl).toMatch(/aria-label="`Play \$\{titleOf\(h\)\} next`"|:aria-label="`Play \$\{titleOf\(h\)\} next`"/)
  })
  it('reads Add as Play when no channel is tuned, and shows a heart on each row in library mode only', () => {
    expect(script).toMatch(/addsToChannel\.value \? 'Add' : 'Play'/)
    expect(tpl).toMatch(/<HeartButton v-if="mode === 'library'"/)
  })
  it('sends to the channel by hitSource and queueMusic; a fresh play makes a channel in a call, else plays solo', () => {
    expect(script).toMatch(/queueMusic\(ch\.id, source, at\)/)
    expect(script).toMatch(/hitSource\(h\)/)
    expect(script).toMatch(/createMusicChannel\(/)
    expect(script).toMatch(/playFrom\(\[hitToLibTrack\(h\)\]/)
  })
  it('queues a pasted link as a link on Enter', () => {
    expect(script).toMatch(/queueTo\(ch, \{ url \}, 'end'/)
  })
  it('says "added" only after the channel shows the song, with the place when known', () => {
    expect(script).toMatch(/findAdded\(ch, before, want, me\.value, claimedEntries\)/)
    expect(script).toMatch(/addedText\(title, name, pos\)/)
  })
  it('puts titles and artists in PingPongText, on a row marked data-pingpong', () => {
    expect(tpl).toMatch(/class="ms-row"[^>]*data-pingpong/)
    expect(tpl.match(/<PingPongText/g)?.length).toBe(2)
  })
  it('loads covers only for rows on screen', () => {
    expect(tpl).toMatch(/<SongCover/)
    expect(cover).toMatch(/IntersectionObserver/)
    expect(cover).toMatch(/useAuthedImage\(\(\) => coverPathToLoad\(seen\.value/)
  })
  it('shows a length only when it is known', () => {
    expect(script).toMatch(/lengthText/)
    expect(tpl).toMatch(/lengthText\(h\.durationSec\)/)
    expect(search).not.toMatch(/clock\(/)
  })
})

describe('search: Escape closes the innermost layer', () => {
  it('is handled on the root, so it works from a row too; the field has no handler of its own', () => {
    expect(tpl).toMatch(/<div class="ms" :data-mode="mode" @keydown\.esc="onEscape">/)
    expect(tpl).not.toMatch(/<input[^>]*@keydown\.esc/)
    expect(script).toMatch(/handleEscape\(ev, s\.text\.value, clear\)/)
    expect(logic).toMatch(/ev\.preventDefault\(\)\s*\n\s*ev\.stopPropagation\(\)/)
    expect(script).toMatch(/const clear = \(\): void => \{ s\.setText\(''\); clearMusicError\(\); input\.value\?\.focus\(/)
  })
})

describe('search: Enter adds once', () => {
  it('ignores held keys, composition and a press while one waits, and uses the channel at the press', () => {
    expect(script).toMatch(/enterAllowed\(ev, s\.submitting\.value\)/)
    expect(script).toMatch(/const ch = chan\.value\s*\n\s*const r = await s\.submit\(\)/)
    expect(script).toMatch(/act\(r\.hit, 'end', ch\)/)
  })
})

describe('search: refusals, undo and claims', () => {
  it('clears the channel\'s error before each send and when the text changes', () => {
    expect(script).toMatch(/clearMusicError\(\)\s*\n\s*queueMusic\(/)
    expect(script).toMatch(/const onInput = [^\n]*clearMusicError\(\)/)
  })
  it('keeps a pasted link in the field until the channel shows it', () => {
    expect(script).not.toMatch(/addLink\(r\.url\); s\.setText\(''\)/)
    expect(script).toMatch(/onLanded: \(\) => \{ clearSent\(\); end\(\) \}/)
  })
  it('offers Undo on the added toast, removing that entry, only when the entry was found', () => {
    expect(script).toMatch(/label: 'Undo'[\s\S]*removeMusic\(channelId, found\.entryId\)/)
    expect(script).toMatch(/claimedEntries\.add\(found\.entryId\)/)
    expect(script).toMatch(/findAdded\(ch, before, want, me\.value, claimedEntries\)/)
  })
  it('waits for a saved private music db song under its catalog id', () => {
    expect(script).toMatch(/wantOf\(h\)/)
  })
})

describe('search: library mode with no channel', () => {
  it('names a new channel as /play does and decides a link by linkPlan', () => {
    expect(script).toMatch(/createMusicChannel\(newChannelName\(/)
    expect(script).not.toMatch(/createMusicChannel\(titleOf/)
    expect(script).toMatch(/linkPlan\(\{ hasChannel: !!ch, inCall: !!voice\.activeConvId \}\)/)
    expect(script).toMatch(/importTrack\(url\)/)
    expect(tpl).toMatch(/\{\{ linkLine \}\}/)
  })
})

describe('search: hearts, one state per hit', () => {
  it('uses the shared tracker keyed by the hit', () => {
    expect(script).toMatch(/createHeartTracker\(/)
    expect(tpl).not.toMatch(/<HeartButton[^>]*disabled/)
  })
})

describe('search: layout and touch', () => {
  it('gives the actions real space: the text column ends where they begin, nothing drawn over text', () => {
    const acts = /\.ms-acts\s*\{[^}]*\}/.exec(style)?.[0] ?? ''
    expect(acts).not.toMatch(/position:\s*absolute|linear-gradient/)
    expect(style).toMatch(/\.ms-row:hover \.ms-d, \.ms-row:focus-within \.ms-d \{ display: none; \}/)
  })
  it('on a coarse pointer: actions always shown, 44px targets, quiet Add, no More, 16px field text', () => {
    const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(style)?.[1] ?? ''
    expect(coarse).toMatch(/\.ms-input \{[^}]*font-size: 16px/)
    expect(coarse).toMatch(/\.ms-ib[^{]*\{[^}]*min-(width|height): 44px/)
    expect(coarse).toMatch(/\.ms-add[^{]*\{[^}]*min-height: 44px/)
    expect(coarse).toMatch(/\.ms-add \{[^}]*background: var\(--sheet-fill, var\(--bg-raised\)\)/)
    expect(coarse).toMatch(/\.ms-more \{ display: none; \}/)
    expect(coarse).toMatch(/\.ms-acts \{[^}]*max-width: none/)
  })
})

describe('search: motion', () => {
  it('swaps results on the quick-switcher recipe: the dialog tokens, 4px blur, no travel', () => {
    expect(style).toMatch(/\.ms-swap-enter-active \{ transition: opacity var\(--dur-dialog-in\) var\(--ease-dialog-in\), filter var\(--dur-dialog-in\)/)
    expect(style).toMatch(/\.ms-swap-leave-active \{ transition: opacity var\(--dur-dialog-out\) var\(--ease-dialog-out\)/)
    expect(style).toMatch(/\.ms-swap-enter-from, \.ms-swap-leave-to \{ opacity: 0; filter: blur\(var\(--blur-pop\)\); \}/)
    expect(style).not.toMatch(/\.ms-swap-[a-z-]+[^{]*\{[^}]*transform/)
    expect(tpl).toMatch(/<Transition name="ms-swap" mode="out-in">/)
  })
  it('lights rows with the one shared highlight', () => {
    expect(script).toMatch(/useSharedHighlight\(listEl, '\.ms-row'\)/)
    expect(style).not.toMatch(/\.ms-row:hover\s*\{[^}]*background/)
  })
  it('waits on the existing skeleton, with no height animation or literal durations', () => {
    expect(tpl).toMatch(/<Skeleton/)
    expect(script.replace(/\/\*[\s\S]*?\*\//g, '') + style).not.toMatch(/glideHeight|transition:\s*height|\d+ms/)
    expect(style).not.toMatch(/transition[^;]*\b\d+(\.\d+)?m?s\b/)
  })
  it('presses buttons on the press recipe', () => {
    expect(tpl.match(/v-press/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
  })
})

describe('search: its own refusal, exposed controls, link button', () => {
  it('draws music.error itself, only for a refusal that answers its own send (an id taken at the send)', () => {
    expect(script).toMatch(/const myId = nextSearchId\(\)/)
    expect(tpl).toMatch(/<p v-if="music\.error && refusals\.owner\.value === myId" class="ms-err" role="alert">\{\{ music\.error \}\}<\/p>/)
    expect(script).toMatch(/refusals\.sent\(myId\)/)
    expect(script).toMatch(/refusals\.release\(myId\)/)
    expect(style).toMatch(/\.ms-err \{[^}]*color: var\(--danger-text\)/)
  })
  it('exposes hasText and clear for the surround\'s Back and Escape', () => {
    expect(script).toMatch(/defineExpose\(\{ hasText, clear: back \}\)/)
    expect(script).toMatch(/const hasText = \(\): boolean => selecting\.value \|\| s\.text\.value\.length > 0 \|\| s\.view\.value !== 'idle'/)
  })
  it('hints the keyboard: search, or go while a link is in the field', () => {
    expect(tpl).toMatch(/:enterkeyhint="s\.view\.value === 'link' \? 'go' : 'search'"/)
  })
  it('shows a tappable button next to a pasted link\'s line', () => {
    expect(tpl).toMatch(/class="ms-linkbtn"[^>]*@click="onEnter\(\$event as unknown as KeyboardEvent\)"|class="ms-linkbtn"[^>]*@click="submitLink"/)
    expect(style).toMatch(/\.ms-linkbtn/)
    const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n\}/.exec(style)?.[1] ?? ''
    expect(coarse).toMatch(/\.ms-linkbtn[^{]*\{[^}]*min-height: 44px/)
    expect(coarse).toMatch(/\.ms-field \{ height: 44px; \}/)
  })
})

describe('search: type and says when it is active', () => {
  it('sets titles at the body weight and matched words at 700, the heaviest weight loaded', () => {
    expect(style).toMatch(/\.ms-t \{[^}]*font-weight: 400/)
    expect(style).toMatch(/\.ms-t :deep\(b\) \{ font-weight: 700; \}/)
    expect(style).not.toMatch(/font-weight: 800/)
  })
  it('sets group labels in the section label style: 12px, 700, uppercase, .4px, --text-2', () => {
    const g = /\.ms-group \{[^}]*\}/.exec(style)?.[0] ?? ''
    expect(g).toMatch(/font-size: 12px/)
    expect(g).toMatch(/font-weight: 700/)
    expect(g).toMatch(/text-transform: uppercase/)
    expect(g).toMatch(/letter-spacing: \.4px/)
    expect(g).toMatch(/color: var\(--text-2\)/)
  })
  it('tells the surround when there is text or results, so the card can give way', () => {
    expect(script).toMatch(/watch\(\(\) => hasText\(\), v => emit\('active', v\)/)
  })
})

describe('search: fix round 2', () => {
  it('one pending send covers a link, the link button and an import', () => {
    expect(script).toMatch(/import \{[^}]*linkSends[^}]*\} from '\.\/musicSearchWiring'/)
    expect(script).toMatch(/if \(token === null\) return/)
    const link = /const addLink = [\s\S]*?\n\}\n/.exec(script)?.[0] ?? ''
    expect(link).toMatch(/linkSends\.begin\(/)
    expect(link).toMatch(/linkSends\.end\(/)
  })
  it('keeps a link in the field until the new channel has it', () => {
    expect(script).toMatch(/music\.channels\.length|newChannel/)
    const create = /how === 'create'[\s\S]*?\} else \{/.exec(script)?.[0] ?? ''
    expect(create.split('watch(')[0]).not.toMatch(/s\.setText\(''\)/)
    expect(create.split('createMusicChannel(')[1] ?? '').not.toMatch(/s\.setText\(''\)\s*\n\s*(linkSends|\}$)/)
  })
  it('hearts show the library when it holds the song', () => {
    expect(script).toMatch(/hearts\.displayed\(keyOf\(h\), savedOf\(h\)\.liked\)/)
  })
  it('offers Undo only for an entry in Up next', () => {
    expect(script).toMatch(/opts\.undo && undoable\(found\)/)
  })
  it('lets the keyboard ring show: no clipping while the actions are shown', () => {
    expect(style).toMatch(/\.ms-row:hover \.ms-acts, \.ms-row:focus-within \.ms-acts \{[^}]*overflow: visible/)
    expect(style).toMatch(/@media \(pointer: coarse\) \{[\s\S]*\.ms-acts \{[^}]*overflow: visible/)
  })
  it('leaves the heart button\'s own touch size alone', () => {
    expect(style).not.toMatch(/\.hb\b|HeartButton|:deep\(\.hb/)
  })
})

describe('call rail: silent for a refusal a search owns', () => {
  it('draws its refusal line only when no search owns the refusal', () => {
    expect(rail).toMatch(/<p v-if="music\.error && !refusals\.ownedBySearch\(\)" class="cr-err" role="alert">/)
    expect(rail).toMatch(/import \{ refusals \} from '\.\/musicSearchWiring'/)
  })
})

describe('search field: one focus ring', () => {
  it('the input opts out of the global ring, the field draws its own', () => {
    expect(search).toMatch(/\.ms-input:focus-visible \{ outline: none !important; \}/)
    expect(search).toMatch(/\.ms-field:focus-within \{[^}]*var\(--accent\)/)
  })
})
describe('call rail: a long channel name shrinks', () => {
  it('the list and its cards may be narrower than their text', () => {
    expect(rail).toMatch(/\.cr-list \{ flex-direction: row; flex-wrap: wrap; min-width: 0; max-width: 100%; \}/)
    expect(rail).toMatch(/\.cr-card \{ min-width: min\(180px, 100%\); max-width: 100%; \}/)
  })
})

describe('one song, one plan', () => {
  it('a row asks hitHeart for its plan, its heart and its known id', () => {
    expect(script).toMatch(/const savedOf = \(h: Hit\) => hitHeart\(h, library\.tracks, heartMemory\)/)
    expect(script).toMatch(/hearts\.press\(keyOf\(h\), saved\.plan, saved\.liked, saved\.known\)/)
    expect(script).not.toMatch(/const planOf/)
  })
})

describe('composer: its note claims nothing', () => {
  it('shows a refusal and leaves the card its own: the note may be covered or off screen', () => {
    expect(composer).toMatch(/if \(e && refusals\.accepts\(\)\) showNote\(e\)/)
    expect(composer).not.toMatch(/musicSearchWiring|shownInChat/)
  })
})
