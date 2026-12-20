/**
 * Who is watching, on a phone (spec, "UI: phones").
 *
 * When a share holds the stage's slot — its picture, or the Join stream tile —
 * the same faces sit at the top left under the call screen's top bar, and
 * hide and show with the call controls. There is no hover on touch, so a tap
 * anywhere on them opens a sheet titled "Watching" with everyone, and a row
 * opens that person's sheet as elsewhere on the phone stage.
 */
import { describe, it, expect } from 'vitest'
import stage from '../phone/PhoneStage.vue?raw'
import screen from '../phone/PhoneCallScreen.vue?raw'
import bar from '../CallBar.vue?raw'
import sheet from '../phone/PhoneWatchersSheet.vue?raw'

const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')

describe('PhoneStage', () => {
  const block = /<div\b[^>]*class="ps-watchers"[\s\S]*?<\/div>/.exec(stage)?.[0] ?? ''

  it('shows the faces only while a share holds the slot and somebody watches it', () => {
    expect(block).toMatch(/v-if="share && shareOwner && watchers\.length"/)
  })

  it('names them from this call, for the sharer in the slot', () => {
    expect(stage).toMatch(/facesOf\(watchersFor\(streamWatchers\.value, currentCallRoom\.value, shareOwner\.value\), props\.tiles\)/)
  })

  it('hides them with the controls', () => {
    expect(block).toMatch(/:class="\{ 'is-hidden': hidden/)
    expect(styleOf(stage)).toMatch(/\.ps-watchers\.is-hidden/)
  })

  it('opens the list on a tap anywhere on them, before a face can take it', () => {
    expect(block).toMatch(/@click\.capture\.stop="emit\('watchers', shareOwner\)"/)
    expect(block).toMatch(/role="button"/)
    expect(block).toMatch(/:tabbable="false"/)
  })

  // Found by the headless run (390x844): the stage's main slot is absolutely
  // positioned over the whole stage, and this stage uses no z-index, so what
  // is earlier in the markup is underneath. The chip sat before it and a tap
  // landed on the slot, never on the chip.
  it('comes after the main slot in the markup, so a tap reaches it (this stage has no z-index)', () => {
    expect(stage.indexOf('class="ps-main"')).toBeGreaterThan(-1)
    expect(stage.indexOf('class="ps-watchers"')).toBeGreaterThan(stage.indexOf('class="ps-main"'))
    expect(styleOf(stage)).not.toMatch(/\.ps-watchers\s*\{[^}]*z-index/)
  })
})

describe('the sheet', () => {
  it('is passed up by the call screen', () => {
    expect(screen).toMatch(/@watchers="emit\('watchers', \$event\)"/)
  })

  it('is mounted by the call bar with the call screen, its rows opening a person', () => {
    const tag = /<PhoneWatchersSheet\b[\s\S]*?\/>/.exec(bar)?.[0] ?? ''
    expect(tag).toMatch(/@person="openPerson"/)
    expect(bar).toMatch(/@watchers="openWatchers"/)
  })

  it('is a bottom sheet titled Watching, one row per person', () => {
    expect(sheet).toMatch(/<BottomSheet\b[^>]*title="Watching"/)
    expect(sheet).toMatch(/v-for="w in watchers"/)
    expect(sheet).toMatch(/emit\('person', w\.id\)/)
  })
})
