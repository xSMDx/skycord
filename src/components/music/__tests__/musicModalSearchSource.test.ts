import { describe, it, expect } from 'vitest'
import modal from '../MusicModal.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(modal)?.[1] ?? ''
const tpl = /<\/script>\s*<template>([\s\S]*?)<\/template>\s*<style/.exec(modal)?.[1] ?? ''

describe('Your music: the Search page (screen F)', () => {
  it('adds a Search item at the top of the rail, above All tracks, with a Lucide Search', () => {
    expect(modal).toMatch(/import \{[^}]*\bSearch\b[^}]*\} from 'lucide-vue-next'/)
    const views = tpl.slice(tpl.indexOf('class="mm-views"'))
    const search = views.indexOf('@click="openSearch"')
    expect(search).toBeGreaterThan(-1)
    expect(search).toBeLessThan(views.indexOf('All tracks'))
    expect(views.slice(search, views.indexOf('All tracks'))).toContain('<span>Search</span>')
    expect(tpl).toMatch(/class="mm-nav" :class="\{ on: searching \}" :aria-current="searching \? 'true' : undefined" @click="openSearch"/)
  })

  it('shows MusicSearch in library mode in the middle, autofocused, for the channel you may control', () => {
    expect(modal).toMatch(/import MusicSearch from '\.\/MusicSearch\.vue'/)
    expect(tpl).toMatch(/<MusicSearch\s+ref="searchEl"\s+mode="library"\s+:channel-id="searchChannelId"\s+autofocus/)
    expect(script).toMatch(/const searchChannelId = computed<string \| null>\(\(\) =>\s*live\.value && canControlMusic\(live\.value, me\.value, manageMusic\.value\) \? live\.value\.id : null\)/)
    expect(script).toContain('useMusicRights()')
  })

  it('leaves the rail, This call and the player bar standing', () => {
    expect(tpl).toContain('<MusicCallRail')
    expect(tpl).toContain('<footer class="mm-foot">')
    // The page is a section of its own; the library is the other branch.
    expect(tpl).toMatch(/v-if="searching" key="search" class="mm-main mm-searchpage"/)
    expect(tpl).toMatch(/v-else key="library" ref="mainEl" class="mm-main"/)
  })

  it('says where Add goes, under This call, only while search is open and a channel may be added to', () => {
    expect(tpl).toContain(', the channel you are listening to.')
    expect(tpl).toContain('Add sends songs to')
    expect(tpl).toMatch(/v-if="searching && searchChannel"/)
    expect(script).toMatch(/const searchChannel = computed\(\(\) => \(searchChannelId\.value \? live\.value : null\)\)/)
  })

  it('every other rail item leaves search', () => {
    expect(script).toMatch(/const showAll = \(\): void => \{\s*searching\.value = false/)
    expect(script).toMatch(/const showLiked = async \(\): Promise<void> => \{\s*searching\.value = false/)
    expect(tpl).toContain('@click="openList(p.id)"')
    expect(script).toMatch(/const openList = [\s\S]{0,120}searching\.value = false/)
    expect(tpl).toMatch(/class="mm-nav" :class="\{ on: !library\.open && !liked && !searching \}"/)
  })

  it('keeps the library filter field where it is, off while searching, and builds no chips or import', () => {
    expect(tpl).toContain('placeholder="Search your music"')
    expect(tpl).toMatch(/:disabled="!!library\.open \|\| liked"/)
    expect(tpl).not.toContain('Import from Spotify')
    expect(tpl).not.toMatch(/>\s*Artists\s*</)
  })

  it('switches pages with the room page switch, not a new motion', () => {
    expect(modal).toMatch(/import \{[^}]*\bpageIn\b[^}]*\} from '@\/motion'/)
    expect(modal).toMatch(/import \{[^}]*\bpageOut\b[^}]*\} from '@\/motion'/)
    expect(tpl).toMatch(/<Transition :css="false" @enter="pageEnter" @leave="pageLeave">/)
    expect(script).toMatch(/pageOut\(page\)/)
    expect(script).toMatch(/pageIn\(el as HTMLElement, dir\)/)
  })

  it('lets MusicSearch take the first Escape, and the room the next', () => {
    // escapeSelection only answers for picking; search clears itself and stops the event.
    expect(script).toMatch(/const escapeSelection = \(\): boolean => \{[\s\S]{0,1100}if \(!selecting\.value/)
    expect(script).not.toMatch(/searching\.value[\s\S]{0,40}Escape/)
  })

  it('closes the queue drawer and picking when search opens', () => {
    expect(script).toMatch(/const openSearch = \(\): void => \{[\s\S]{0,600}showQueue\.value = false/)
    expect(script).toMatch(/const openSearch = \(\): void => \{[\s\S]{0,600}leaveSelection\(\)/)
  })
})

describe('Your music: the search page, fix round 3', () => {
  it('Queue from Search opens the drawer at the top and keeps the library place for when it closes', () => {
    expect(script).toMatch(/libraryReturn\(libraryAt\.take\(\), showQueue\.value\)/)
    expect(script).toMatch(/libraryScroll = back\.drawerKeeps/)
  })
  it('saves the library place from behind an open drawer', () => {
    expect(script).toMatch(/libraryAt\.save\(showQueue\.value \? libraryScroll : mainEl\.value\?\.scrollTop \?\? 0\)/)
  })
  it('focuses the run\'s Cancel when Escape goes back to the library', () => {
    expect(script).toMatch(/step === 'back'\) \{ searching\.value = false; void nextTick\(\(\) => selBar\.value\?\.focusCancel\(\)\); return true \}/)
  })
})

describe('Your music: the search page, fix round 1', () => {
  it('asks the page first when Escape reaches the room: text clears, else the room does what it did', () => {
    expect(script).toMatch(/roomEscapeStep\(\{ searching: searching\.value, hasText: [^}]*hasText[^}]*\}\)/)
    expect(script).toMatch(/searchEl\.value[\s\S]{0,40}\.clear\?\.\(\)/)
    expect(tpl).toMatch(/<MusicSearch\s+ref="searchEl"/)
  })

  it('draws the room slot directly under the rail, with no wrapper taking its grid cell', () => {
    expect(tpl).not.toContain('class="mm-room"')
    expect(modal).not.toMatch(/\.mm-room\b/)
    expect(tpl).toMatch(/<MusicCallRail :selected="playing"[^>]*>\s*<!--[\s\S]*?-->\s*<p v-if="searching && searchChannel" class="mm-roomnote"/)
  })

  it('keeps the leaving page to its own box, and goes the right way, and not on a phone', () => {
    expect(script).toMatch(/pinStyle\(/)
    expect(script).toMatch(/scrollTop = /)
    expect(script).toMatch(/pageSwitchPlan\(\{ phone: isMobile\.value, toSearch: searching\.value \}\)/)
    expect(script).not.toMatch(/searching\.value \? 1 : -1/)
    expect(script).toMatch(/useViewport\(\)/)
  })

  it('Queue leaves Search and opens the drawer', () => {
    expect(tpl).toContain('@click="toggleQueue"')
    expect(script).toMatch(/queueClick\(\{ searching: searching\.value, showQueue: showQueue\.value \}\)/)
  })

  it('openSearch leaves a selection alone while a bulk run is going', () => {
    expect(script).toMatch(/const openSearch = \(\): void => \{[\s\S]{0,400}if \(!bulk\.total\) leaveSelection\(\)/)
  })

  it('hides the library filter on the Search page and keeps its row', () => {
    expect(tpl).toMatch(/<div class="mm-search" :class="\{ off: searching \}">/)
    // Hidden in its place on every width: with its row gone the list moved up, and All tracks came under the pointer that had just pressed Search.
    expect(modal.match(/\.mm-search\.off \{[^}]*\}/g)).toEqual(['.mm-search.off { visibility: hidden; }'])
  })

  it('Escape on the empty Search page while a bulk run is going goes back to the library, not on to the room', () => {
    expect(script).toMatch(/roomEscapeStep\(\{ searching: searching\.value, hasText: [^}]*running: !!bulk\.total \}\)/)
    expect(script).toMatch(/=== 'back'\) \{ searching\.value = false;/)
  })

  it('notes whether Escape is a held key before the dialog hears it, and swallows it during a run', () => {
    expect(script).toMatch(/const noteEscape = \(e: KeyboardEvent\): void => \{ if \(e\.key === 'Escape'\) escapeRepeat = e\.repeat \}/)
    expect(script).toMatch(/window\.addEventListener\('keydown', noteEscape, true\)/)
    expect(script).toMatch(/window\.removeEventListener\('keydown', noteEscape, true\)/)
    expect(script).toMatch(/const repeat = escapeRepeat\s*escapeRepeat = false/)
    expect(script).toMatch(/if \(step === 'hold'\) return true/)
  })

  it('keeps the library\'s scroll across a visit to Search', () => {
    expect(script).toMatch(/watch\(searching,[\s\S]{0,600}libraryAt\.take\(\)/)
  })

  it('keeps the room note from widening the rail, and keeps the Close off the search field at 681-900', () => {
    expect(tpl).toMatch(/<span class="mm-notename">\{\{ searchChannel\.name \}\}<\/span>/)
    expect(modal).toMatch(/\.mm-notename \{[^}]*text-overflow: ellipsis/)
    expect(modal).toMatch(/\.mm-roomnote \{[^}]*min-width: 0/)
    expect(modal).toMatch(/@media \(max-width: 900px\) and \(min-width: 681px\) \{[^}]*\.mm-searchpage \{ padding-right: 56px; \}/)
  })
})
