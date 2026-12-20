/**
 * Who is watching, on the stream tile itself (spec, "Who is watching").
 *
 * The faces sit at the top left of every screen-share tile, whether its
 * picture is loaded here or it is still a Join stream tile; Leave stream
 * moves to the bottom right to make room. A thumbnail has no room for them.
 * Their names show under the faces, and the count opens a list of the rest
 * under the pill. Everything is drawn inside the tile, so it still shows when
 * the tile is fullscreen. Markup cannot be mounted here (vitest runs in node),
 * so this reads the source, as callStageStreamSource.test.ts does.
 */
import { describe, it, expect } from 'vitest'
import stage from '../CallStage.vue?raw'
import bar from '../CallBar.vue?raw'
import sw from '../StreamWatchers.vue?raw'

const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
const scriptOf = (src: string): string =>
  [...src.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n')
/** The CSS block for exactly this selector. */
const rule = (css: string, sel: string): string => {
  const at = css.split('\n').findIndex(l => l.trim().startsWith(sel + ' {') || l.trim() === sel + ' {')
  expect(at, `a rule for ${sel}`).toBeGreaterThan(-1)
  const rest = css.split('\n').slice(at).join('\n')
  return rest.slice(0, rest.indexOf('}') + 1)
}

describe('the stage', () => {
  const video = stage.slice(stage.indexOf(`<template v-if="c.kind === 'video'">`), stage.indexOf(`<template v-else-if="c.kind === 'stream'">`))
  // Up to the avatar cell (the branch has an inner v-else of its own, for an avatar with no picture).
  const waiting = stage.slice(stage.indexOf(`<template v-else-if="c.kind === 'stream'">`), stage.indexOf('<div class="g-avwrap"'))

  it('shows the faces on a share whose picture is here', () => {
    expect(video).toMatch(/<StreamWatchers\s[^>]*v-if="c\.source === 'screen'/)
  })

  it('shows them on a share still waiting to be joined', () => {
    expect(waiting).toMatch(/<StreamWatchers\s/)
  })

  it('names the watchers of the sharer whose tile it is, in this call', () => {
    expect(scriptOf(stage)).toMatch(/watchersFor\(streamWatchers\.value, currentCallRoom\.value,/)
  })

  it('hands a face click up as a profile to open', () => {
    expect(stage).toMatch(/@profile="emit\('profile', \$event\)"/)
    expect(bar).toMatch(/<CallStage\b[^>]*@profile="emit\('profile', \$event\)"/)
  })

  it('moves Leave stream to the bottom right, where the name pill does not reach', () => {
    const leave = rule(styleOf(stage), '.g-leave')
    expect(leave).toMatch(/right: 8px; bottom: 8px/)
    expect(leave).not.toMatch(/top: 8px/)
  })

  it('leaves the faces off a thumbnail', () => {
    expect(styleOf(stage)).toMatch(/\.is-thumb \.g-watchers \{ display: none; \}/)
  })
})

describe('StreamWatchers', () => {
  it('is the voice faces at four, named underneath, drawn in the tile, with the count handed over', () => {
    const g = /<VoiceAvatarGroup\b[\s\S]*?\/>/.exec(sw)?.[0] ?? ''
    expect(g).toMatch(/:max="4"/)
    expect(g).toMatch(/tip-placement="below"/)
    expect(g).toMatch(/more-mode="emit"/)
    expect(g).toMatch(/:tip-to="host"/)
  })

  it('keeps every click to itself, so none focuses or unfocuses the tile', () => {
    expect(sw).toMatch(/class="g-watchers"[^>]*@click\.stop/)
  })

  it('sits on the media veil, with faces ringed in it', () => {
    const css = styleOf(sw)
    expect(css).toMatch(/background: var\(--media-veil-strong\)/)
    expect(css).toMatch(/--vag-ring: var\(--media-veil-strong\)/)
    expect(css).toMatch(/--vag-size: 24px/)
  })

  it('opens and closes its list with the hover-card rules: at once, 200ms grace', () => {
    const js = scriptOf(sw)
    expect(js).toMatch(/createHoverCard/)
    expect(js).toMatch(/openDelay: 0/)
    expect(js).toMatch(/closeGrace: 200/)
    expect(sw).toMatch(/Escape/)
  })

  it('grows the list from the count and lets it go into blur (spec motion table)', () => {
    const js = scriptOf(sw)
    expect(js).toMatch(/scale: '\.9'/)
    expect(js).toMatch(/duration: 220, easing: EASE_CONTENT/)
    expect(js).toMatch(/staggerIn\(/)
    expect(js).toMatch(/scale: '\.96'/)
    expect(js).toMatch(/duration: 150, easing: 'cubic-bezier\(0,0,\.58,1\)'/)
  })

  it('scrolls past eight rows', () => {
    expect(styleOf(sw)).toMatch(/overflow-y: auto/)
    expect(scriptOf(sw)).toMatch(/LIST_ROWS = 8/)
  })
})
