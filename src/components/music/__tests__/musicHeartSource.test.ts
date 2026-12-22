import { describe, it, expect } from 'vitest'
import card from '../MusicChannelCard.vue?raw'
import logic from '../musicSearchLogic.ts?raw'
import types from '../../../composables/useMusic.ts?raw'
import control from '../../../composables/musicControl.ts?raw'

/** The heart on the playing song. The four branches themselves run in musicSearchLogic.test.ts. */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const tpl = templateOf(card)
const script = scriptOf(card)

describe('heart: the four branches, keyed on now.ref', () => {
  it('plans catalog, link, my own library song, and no heart for another member\'s upload', () => {
    expect(logic).toMatch(/now\.kind === 'catalog'\) return now\.ref \? \{ kind: 'catalog', ref: now\.ref \}/)
    expect(logic).toMatch(/now\.kind === 'link'\) return now\.url \? \{ kind: 'link', url: now\.url \}/)
    expect(logic).toMatch(/now\.kind === 'library'\) return now\.ref && now\.addedBy === me/)
  })
  it('saves a catalog song with saveCatalog(ref, true), imports a link then likes it, likes a library song', () => {
    expect(logic).toMatch(/deps\.saveCatalog\(plan\.ref, true\)/)
    expect(logic).toMatch(/deps\.importTrack\(plan\.url\)/)
    expect(logic).toMatch(/await like\(imported\.id, true\)/)
    expect(logic).toMatch(/await like\(plan\.ref, true\)/)
  })
  it('uses the library composable\'s functions, not useApi\'s', () => {
    expect(script).toMatch(/saveCatalog, likeTrack, importTrack/)
    expect(script).toMatch(/from '@\/composables\/useMusicLibrary'/)
    expect(script).not.toMatch(/useApi\(\)\.(saveCatalog|likeTrack)/)
  })
})

describe('heart: on the card', () => {
  it('draws a HeartButton only when there is a plan, from the playing song', () => {
    expect(script).toMatch(/heartPlan\(chan\.value\?\.now \?\? null, me\.value\)/)
    expect(tpl).toMatch(/<HeartButton v-if="plan && !phone" :liked="liked"/)
  })
  it('knows a saved song by id through savedTrackOf (no title match), and reads liked from it', () => {
    expect(script).toMatch(/savedTrackOf\(plan\.value, library\.tracks, heartMemory\)/)
    expect(script).toMatch(/saved\.value\?\.liked/)
    expect(script).toMatch(/loadLibrary\(\)/)
    expect(logic).not.toMatch(/toLowerCase\(\)\s*===|same\(/)
  })
  it('keeps one heart state per song, so an answer cannot land on the next one', () => {
    expect(script).toMatch(/createHeartTracker\(/)
    // Keyed by the song, so History's heart for it shares the state.
    expect(script).toMatch(/hearts\.press\(planKey\(p\), p, fromLibrary\.value, saved\.value\?\.id \?\? null\)/)
    expect(script).toMatch(/hearts\.displayed\(planKey\(plan\.value\), fromLibrary\.value\)/)
    expect(script).not.toMatch(/wanted = ref|heartBusy/)
  })
  it('is never disabled or dimmed while waiting', () => {
    const heart = /<HeartButton[^>]*>/.exec(tpl)?.[0] ?? ''
    expect(heart).not.toMatch(/disabled/)
  })
  it('on a refusal toasts the server\'s message', () => {
    expect(script).toMatch(/pushToast\(message, \{ tone: 'warn' \}\)/)
  })
})

describe('types: the server already sends these', () => {
  it('MusicEntryView gains catalog, ref and coverPath; HistoryEntry gains catalog', () => {
    expect(types).toMatch(/kind: 'link' \| 'library' \| 'catalog'/)
    expect(types).toMatch(/coverPath\?: string \| null/)
    expect(types).toMatch(/ref\?: string \| null/)
    expect(control).toMatch(/kind: 'library' \| 'catalog' \| 'link'/)
  })
})
