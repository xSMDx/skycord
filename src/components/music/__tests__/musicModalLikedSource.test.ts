import { describe, it, expect } from 'vitest'
import modal from '../MusicModal.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(modal)?.[1] ?? ''
const tpl = /<\/script>\s*<template>([\s\S]*?)<\/template>\s*<style/.exec(modal)?.[1] ?? ''

describe('Your music: unknown lengths', () => {
  it('never draws clock() of a song length, only lengthText', () => {
    expect(modal).not.toMatch(/clock\(\s*(t|row\.track|queue\.current)\.durationSec/)
    expect(tpl).not.toMatch(/clock\(playing\?\.durationSec/)
    expect(tpl).not.toMatch(/clock\(live\.now\.durationSec/)
    expect(tpl).toMatch(/lengthText\(row\.track\.durationSec\)/)
    expect(tpl).toMatch(/lengthText\(t\.durationSec\)/)
    expect(tpl).toMatch(/lengthText\(playing\?\.durationSec\)/)
    expect(tpl).toMatch(/lengthText\(live\.now\?\.durationSec\)/)
  })
  it('counts only the known songs in a total, and says nothing of a total of none', () => {
    expect(script).toMatch(/const known = list\.filter\(t => !!lengthText\(t\.durationSec\)\)/)
    expect(script).toMatch(/known\.length \? ` · \$\{totalTime\(known\)\}` : ''/)
  })
})

describe('Your music: Liked songs', () => {
  it('has a nav item under All tracks with a Lucide Heart and its own empty sentence', () => {
    expect(modal).toMatch(/import \{[^}]*\bHeart\b[^}]*\} from 'lucide-vue-next'/)
    expect(tpl).toContain('Liked songs')
    expect(tpl.indexOf('All tracks')).toBeLessThan(tpl.indexOf('Liked songs'))
    expect(modal).toContain('Songs you like show up here.')
  })
  it('lists likedTracks and is a filter, not a playlist', () => {
    expect(modal).toMatch(/likedTracks[^\n]*from '@\/composables\/useMusicLibrary'|likedTracks,/)
    expect(script).toMatch(/const shown = computed[\s\S]*?likedTracks\.value[\s\S]*?shownTracks\.value/)
    // the table, the play buttons and the selection read the same list
    expect(tpl).not.toMatch(/shownTracks/)
    expect(script.match(/shownTracks\.value/g)?.length).toBe(1)
  })
  it('asks for the whole library when opened, so a search before it cannot leave a partial page', () => {
    const open = /const showLiked = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(open).toContain("search.value = ''")
    expect(open).toContain("loadFor('')")
    expect(open).toContain('openPlaylist(null)')
    expect(script).toMatch(/likedReady/)
    expect(tpl).toMatch(/v-if="shown\.length"/)
  })
  it('does not search the library while it is open, and leaves it for All tracks or a playlist', () => {
    expect(script).toMatch(/watch\(search, \(q\) => \{\s*if \(library\.open \|\| liked\.value\) return/)
    expect(tpl).toMatch(/:disabled="!!library\.open \|\| liked"/)
    expect(tpl).toMatch(/@click="showAll"/)
    expect(script).toMatch(/watch\(\(\) => library\.open, o => \{ if \(o\) liked\.value = false \}\)/)
  })
  it('names the list for the queue and the header', () => {
    expect(script).toMatch(/key: 'liked', label: 'Liked songs'/)
    expect(script).toMatch(/liked\.value \? 'Liked songs'/)
  })
})

describe('Your music: the heart on a row', () => {
  it('uses HeartButton through likeTrack and puts a refusal in a toast', () => {
    expect(modal).toMatch(/import HeartButton from '\.\/HeartButton\.vue'/)
    expect(script).toMatch(/await likeTrack\(id, want\)/)
    expect(script).toMatch(/wanted\.delete\(id\)/)
    expect(script).toMatch(/pushToast\(/)
    const tag = /<HeartButton[\s\S]*?\/>/.exec(tpl)?.[0] ?? ''
    expect(tag).toContain(':liked="likedNow(t)"')
    expect(tag).toMatch(/@toggle="toggleHeart\(t\)"/)
    expect(tag).toMatch(/:label="/)
  })
  it('shows on hover and focus, and always when liked', () => {
    expect(modal).toMatch(/\.mm-acts > \* \{ opacity: 0; \}/)
    expect(modal).toMatch(/\.mm-row:hover \.mm-acts > \*[^{]*\{ opacity: 1; \}/)
    expect(modal).toMatch(/\.mm-heart\.liked/)
  })
})

describe('Your music: covers and long names', () => {
  it('loads a saved song cover only for a row on screen, through useAuthedImage, with the fallback art', () => {
    expect(modal).toMatch(/import \{ useAuthedImage \} from '@\/composables\/useAuthedImage'/)
    expect(script).toMatch(/const TrackThumb = defineComponent/)
    expect(script).toMatch(/new IntersectionObserver/)
    expect(script).toMatch(/useAuthedImage\(\(\) => \(onScreen\.value \? props\.track\.coverPath : null\)\)/)
    expect(script).toMatch(/h\(Music2/)
    expect(tpl).toMatch(/<TrackThumb :track="t"/)
  })
  it('long titles and artists marquee through PingPongText on a data-pingpong row', () => {
    expect(modal).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    const row = /class="mm-tr mm-row"[\s\S]*?>/.exec(tpl)?.[0] ?? ''
    expect(row).toContain('data-pingpong')
    expect(tpl).toMatch(/<PingPongText class="mm-name" :text="t\.title"/)
    expect(tpl).toMatch(/<PingPongText v-else class="mm-artist" :text="t\.artist \|\| 'Unknown artist'"/)
  })
})

describe('fix round 1: the phone strip (C1)', () => {
  it('puts the view chips and the playlists in one scrolling strip, chips first, with the edge fade', () => {
    const strip = /<div ref="listsEl" class="mm-strip"[\s\S]*?<\/ul>\s*<\/div>/.exec(tpl)?.[0] ?? ''
    expect(strip).toContain('class="mm-views"')
    expect(strip).toContain('class="mm-lists"')
    expect(strip.indexOf('mm-views')).toBeLessThan(strip.indexOf('mm-lists'))
    expect(strip).toMatch(/'fade-l': edge\.l, 'fade-r': edge\.r/)
    expect(modal).toMatch(/\.mm-strip \{ display: contents; \}/)
    expect(modal).toMatch(/\.mm-strip \{[^}]*overflow-x: auto[^}]*\}/)
    expect(modal).not.toMatch(/\.mm-views \{ grid-column: 1; grid-row: 2/)
  })
})

describe('fix round 1: Liked songs loading (I1, I3)', () => {
  it('uses the result of loadLibrary and shows an error state with a retry, not the empty sentence', () => {
    expect(script).toMatch(/const fresh = await scope\.load\(q\)/)
    expect(script).toMatch(/if \(library\.error\) \{ if \(!likedReady\.value\) likedFailed\.value = true; return \}/)
    expect(tpl).toMatch(/v-else-if="liked && likedFailed"[^>]*role="alert"/)
    expect(tpl).toMatch(/@click="showLiked"/)
    expect(tpl.indexOf('likedFailed')).toBeLessThan(tpl.indexOf('Songs you like show up here.'))
  })
  it('does not blank and refetch when the whole library is already loaded', () => {
    expect(script).toMatch(/if \(libraryWhole\.value\) \{ likedReady\.value = true; return \}/)
  })
  it('ends a selection when the view changes, and a bulk run knows which view it started in', () => {
    expect(script).toMatch(/watch\(viewKey, \(\) => \{ if \(!bulk\.total\) leaveSelection\(\) \}\)/)
    expect(script).toMatch(/const startedIn = viewKey\.value/)
    expect(script).toMatch(/if \(viewKey\.value !== startedIn\) \{ leaveSelection\(\); return \}/)
    expect(script).toMatch(/searching\.value \? 'search' : liked\.value \? 'liked'/)
  })
  it('keys rows by rowKey and moves keyboard focus to the next row when one leaves', () => {
    expect(tpl).toMatch(/v-for="\(t, i\) in shown" :key="rowKey\(t, i\)"/)
    expect(script).toMatch(/watch\(\(\) => shown\.value\.map\(rowKey\), \(now, before\)/)
  })
  it('keeps the playing highlight by song outside playlists', () => {
    expect(script).toMatch(/if \(!library\.open\) return true/)
  })
})

describe('fix round 1: the heart (I7) and a second quick click', () => {
  it('sits with the row actions, not in the title cell', () => {
    const acts = /<span class="mm-acts" role="cell">[\s\S]*?<\/span>\s*<\/div>/.exec(tpl)?.[0] ?? ''
    expect(acts).toContain('<HeartButton')
    const cell = /<span class="mm-cell" role="cell">[\s\S]*?<\/span>\s*\n\s*\n/.exec(tpl)?.[0] ?? ''
    expect(cell).not.toContain('<HeartButton')
  })
  it('hides the other actions until hover or focus but leaves a liked heart showing, and on phones only a liked one, 44 px', () => {
    expect(modal).toMatch(/\.mm-acts > \* \{ opacity: 0; \}/)
    expect(modal).toMatch(/\.mm-acts > \.mm-heart\.liked \{ opacity: 1; \}/)
    expect(modal).toMatch(/\.mm-acts > \.mm-heart:not\(\.liked\) \{ display: none; \}/)
    expect(modal).toMatch(/\.mm-acts > \.mm-heart \{ width: 44px; height: 44px; \}/)
  })
  it('remembers the last wish of a second click and sends it when the first answer is in', () => {
    expect(script).toMatch(/const asking = wanted\.has\(id\)/)
    expect(script).toMatch(/want !== last/)
    expect(script).toMatch(/last = want/)
  })
})

describe('fix round 1: covers and long names in the bar, drawer and header (I4)', () => {
  it('draws saved-song covers through TrackThumb in the drawer, the bar and the header', () => {
    expect(script).toMatch(/bare: \{ type: Boolean/)
    expect(tpl).not.toMatch(/<img v-if="(queue\.current|playing|row\.track|t)\.cover"/)
    expect(tpl).toMatch(/<TrackThumb cls="mm-nowart" :size="20" :track="playing"/)
    expect(tpl).toContain('<TrackThumb v-for="t in artTracks.length === 4 ? artTracks : artTracks.slice(0, 1)"')
  })
  it('uses PingPongText for the bar and drawer names, on a data-pingpong container', () => {
    expect(tpl).toMatch(/<div class="mm-now" data-pingpong>/)
    expect(tpl).toMatch(/<PingPongText class="mm-nowtitle" :text="playing\.title"/)
    expect(tpl).toMatch(/<PingPongText class="mm-name" :text="queue\.current\.title"/)
  })
})

describe('fix round 2', () => {
  const css = /<style[^>]*>([\s\S]*)<\/style>/.exec(modal)?.[1] ?? ''
  it('1: the focus watch comes after the values it reads exist', () => {
    const at = script.indexOf('watch(() => shown.value.map(rowKey)')
    expect(at).toBeGreaterThan(-1)
    expect(at).toBeGreaterThan(script.indexOf('const shown = computed'))
    expect(at).toBeGreaterThan(script.indexOf('const rowKey = '))
  })
  it('2: a click or menu Pause on the playing row toggles the player', () => {
    const play = /const playRow = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(play).toMatch(/isPlayingRow\(t, i\)[\s\S]*?toggle\(\)/)
  })
  it('3 and 4: on any touch screen the menu button shows, targets are 44 px and the actions column fits what it shows', () => {
    const touch = /@media \(hover: none\), \(max-width: 680px\) \{[\s\S]*?\n\}/.exec(css)?.[0] ?? ''
    expect(touch).toMatch(/\.mm-acts > \.mm-icon, \.mm-acts > \.mm-add \{ display: none; \}/)
    expect(touch).toMatch(/\.mm-more \{[^}]*display: grid[^}]*width: 44px[^}]*height: 44px/)
    expect(touch).toMatch(/\.mm-acts > \.mm-heart \{ width: 44px; height: 44px; \}/)
    expect(css).toMatch(/@media \(hover: none\) \{[^@]*\.mm-tr \{ grid-template-columns: 44px minmax\(0, 1fr\) 48px auto; \}/)
    expect(css).not.toMatch(/40px 88px/)
  })
  it('5: only a load that failed with an error is a failure, a superseded one waits for the newer', () => {
    expect(script).toMatch(/library\.error/)
    expect(script).toMatch(/likedFailed\.value = false/)
    const w = /watch\(\(\) => library\.loading,[\s\S]*?\n\}\)/.exec(script)?.[0] ?? ''
    expect(w).toMatch(/if \(library\.error\)/)
  })
  it('6: one alert, DOM order that is the visual order, a quiet disabled delete, a 38 px placeholder, an aligned room note', () => {
    expect(tpl).toMatch(/v-if="library\.error && !\(liked && likedFailed\)"/)
    expect(css).not.toMatch(/\.mm-(views|railhead|newlist|lists|railempty|space) \{[^}]*order:/)
    const strip = /<div ref="listsEl" class="mm-strip"[\s\S]*?<\/ul>\s*<\/div>/.exec(tpl)?.[0] ?? ''
    expect(strip.indexOf('mm-views')).toBeLessThan(strip.indexOf('mm-railhead'))
    expect(strip.indexOf('mm-railhead')).toBeLessThan(strip.indexOf('mm-newlist'))
    expect(strip.indexOf('mm-newlist')).toBeLessThan(strip.indexOf('mm-lists'))
    expect(css).not.toMatch(/^\.mm-acts \.mm-icon:disabled \{ opacity/m)
    expect(tpl).toMatch(/<TrackThumb v-for="t in artTracks[^>]*:size="38"/)
    expect(css).toMatch(/\.mm-roomnote \{[^}]*padding: 0 0 12px/)
  })
})

describe('the not-scanned mark', () => {
  it('shows only for a song that was uploaded or imported, never one saved from the private music db', () => {
    const tag = /<ShieldAlert[\s\S]*?\/>/.exec(tpl)?.[0] ?? ''
    expect(tpl).toMatch(/v-else-if="t\.scan === 'skipped' && t\.source !== 'catalog'"/)
    expect(tag).toContain('not scanned')
  })
})

describe('fix round 3', () => {
  const css = /<style[^>]*>([\s\S]*)<\/style>/.exec(modal)?.[1] ?? ''
  const phone = /@media \(max-width: 680px\) \{\s*\.mm-shell([\s\S]*)$/.exec(css)?.[1] ?? ''
  const afterStrip = tpl.slice(tpl.indexOf('<ul class="mm-lists">'))

  it('1: on a phone New playlist is outside the scrolling chips, pinned at the strip\'s right end', () => {
    expect(script).toMatch(/matchMedia\('\(max-width: 680px\)'\)/)
    expect(afterStrip).toMatch(/<\/ul>\s*<\/div>[\s\S]*?<button\s+v-if="narrow" type="button" class="mm-mini mm-newpin" aria-label="New playlist"/)
    expect(tpl).toMatch(/<div v-if="!narrow" class="mm-railhead">/)
    expect(phone).toMatch(/\.mm-strip \{[^}]*grid-column: 1 \/ 3; grid-row: 2;/)
    expect(phone).toMatch(/\.mm-mini\.mm-newpin \{[^}]*grid-column: 3; grid-row: 2;[^}]*width: 44px; height: 44px;/)
  })
  it('2: how a Liked load ended is read from the load itself, whoever started it, with no polling', () => {
    expect(script).not.toMatch(/setTimeout\(r, 40\)|while \(library\.loading/)
    const w = /watch\(\(\) => library\.loading,[\s\S]*?\n\}\)/.exec(script)?.[0] ?? ''
    expect(w).toMatch(/if \(loading \|\| !liked\.value\) return/)
    expect(w).toMatch(/likedFailed\.value = false/)
    expect(w).toMatch(/likedReady\.value = true/)
  })
  it('2: All tracks loads the whole library when the field is empty and the list is not it', () => {
    const all = /const showAll = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(all).toMatch(/if \(!libraryWhole\.value && !library\.loading && !search\.value\.trim\(\)\) void loadFor\(''\)/)
  })
  it('3: a mosaic cell without its cover centres the placeholder', () => {
    expect(css).toMatch(/\.mm-art\.mosaic > :deep\(svg\) \{ place-self: center; \}/)
  })
  it('4: the naming form takes its own line under the strip, which keeps scrolling, and + focuses the field', () => {
    expect(afterStrip).toMatch(/<\/ul>\s*<\/div>[\s\S]*?<form v-if="namingList && narrow" class="mm-newlist"/)
    expect(tpl).toMatch(/<form v-if="namingList && !narrow" class="mm-newlist"/)
    expect(css).not.toMatch(/\.mm-strip:has\(/)
    expect(phone).toMatch(/\.mm-newlist \{[^}]*grid-column: 1 \/ -1; grid-row: 3;/)
    const start = /const startNaming = [\s\S]*?\n\}/.exec(script)?.[0] ?? ''
    expect(start).toMatch(/await nextTick\(\)\s*nameEl\.value\?\.focus\(\)/)
    expect(tpl.match(/@click="startNaming"/g)?.length).toBe(2)
  })
})
