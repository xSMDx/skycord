/// <reference types="node" />
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import {
  PER_PERSON_MIN, PER_PERSON_MAX, clampPerPerson, stepPerPerson, musicPatchBody, createDeferredSave,
} from '../server/musicSettingsForm'

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8')
const page = read('../server/MusicPage.vue')
const modal = read('../../modals/ServerSettingsModal.vue')
const nav = read('../../modals/serverSettingsNav.ts')

const base = { autoplay: true, takeTurns: true, perPerson: 10, control: 'listeners' as const, voteSkip: true }

describe('songs per person', () => {
  it('clamps to 1 to 50 and rounds', () => {
    expect([PER_PERSON_MIN, PER_PERSON_MAX]).toEqual([1, 50])
    expect(clampPerPerson(0)).toBe(1)
    expect(clampPerPerson(-4)).toBe(1)
    expect(clampPerPerson(51)).toBe(50)
    expect(clampPerPerson(7.6)).toBe(8)
    expect(clampPerPerson(Number.NaN)).toBe(1)
  })
  it('never steps past either end', () => {
    expect(stepPerPerson(1, -1)).toBe(1)
    expect(stepPerPerson(50, 1)).toBe(50)
    expect(stepPerPerson(10, 1)).toBe(11)
    expect(stepPerPerson(10, -1)).toBe(9)
  })
})

describe('deferred save', () => {
  it('sends after the delay, once, with the newest schedule', () => {
    vi.useFakeTimers()
    const run = vi.fn(); const d = createDeferredSave(run)
    d.schedule(400); d.schedule(400)
    vi.advanceTimersByTime(399); expect(run).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(run).toHaveBeenCalledTimes(1)
    expect(d.pending).toBe(false)
    vi.useRealTimers()
  })
  it('flush sends a pending change at once and the timer does not send it again', () => {
    vi.useFakeTimers()
    const run = vi.fn(); const d = createDeferredSave(run)
    d.schedule(400); d.flush()
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000); expect(run).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
  it('flush with nothing pending sends nothing', () => {
    const run = vi.fn(); createDeferredSave(run).flush()
    expect(run).not.toHaveBeenCalled()
  })
})

describe('save body', () => {
  it('is the full music object under a music key and nothing else', () => {
    const body = musicPatchBody(base, { control: 'call' })
    expect(body).toEqual({ music: { ...base, control: 'call' } })
    expect(Object.keys(body)).toEqual(['music'])
  })
  it('clamps the stepper value on the way out', () => {
    expect(musicPatchBody(base, { perPerson: 99 }).music.perPerson).toBe(50)
  })
})

describe('Music page source', () => {
  it('has the rows, radios and the sources note, verbatim', () => {
    for (const t of ['Autoplay', 'Take turns', 'Songs per person', 'Who can change a channel',
      'People listening to it', 'Everyone in the call', 'Vote to skip']) {
      expect(page).toContain(t)
    }
      })
  it('uses the existing switch, radio roles and rolling number', () => {
    expect(page).toMatch(/<ToggleSwitch/)
    expect(page).toMatch(/role="radiogroup"/)
    expect(page).toMatch(/role="radio"/)
    expect(page).toMatch(/<RollingNumber/)
  })
  it('saves through updateServerApi with the music body and keeps the server message on 400', () => {
    expect(page).toMatch(/updateServerApi\(props\.serverId, musicPatchBody\(/)
    expect(page).toMatch(/e\?\.message/)
    expect(page).toMatch(/upsertServer\(/)
    expect(page).toMatch(/role="alert"/)
  })
  it('flushes a pending save on unmount', () => {
    expect(page).toContain('onBeforeUnmount(() => deferred.flush())')
    expect(page).not.toMatch(/clearTimeout/)
  })
  it('uses the shared highlight and the press directive, not hand-rolled hover and press', () => {
    expect(page).toContain("useSharedHighlight(radiosEl, '.mp-radio')")
    expect(page.split('v-press="0.94"').length - 1).toBe(2)
    expect(page).not.toContain('.mp-radio:hover')
    expect(page).not.toContain(':active')
  })
  it('names its radio dot apart from the member panel StatusDot class', () => {
    // statusShape.test.ts reads every `.mp-dot` rule in the repo as a status
    // dot, so a radio dot that reused the name was flagged as a broken one.
    expect(page).toContain('mp-radio-dot')
    expect(page).not.toMatch(/\.mp-dot\b|class="mp-dot"/)
  })
  it('steps by buttons and by keyboard', () => {
    expect(page).toMatch(/stepPerPerson/)
    expect(page).toMatch(/ArrowUp/)
    expect(page).toMatch(/ArrowDown/)
  })
})

describe('Music page in the modal', () => {
  it('is listed after Soundboard, ready', () => {
    expect(nav).toMatch(/\{ id: 'soundboard'[^\n]*\n\s*\{ id: 'music',\s+label: 'Music',\s+ready: true, perm: 'ManageServer' \}/)
  })
  it('shows only with Manage Server and mounts the page', () => {
    expect(modal).toMatch(/can: perm => canInServer\(props\.serverId, perm\)/)
    expect(modal).toMatch(/<MusicPage[^>]*v-else-if="page === 'music' && server && listed\('music'\)"/)
  })
})

describe('the sources note', () => {
  it('asks for the sources when the page opens', () => {
    expect(page).toMatch(/loadMusicSources/)
    expect(page).toMatch(/onMounted\(\(\) => \{ void loadMusicSources\(\) \}\)/)
  })
  it('says one sentence for each of ready, unavailable and none, and none when unknown', () => {
    expect(page).toContain("Songs come from what people upload, links they paste and this server's private music db.")
    expect(page).toContain("The private music db isn't available on this server right now.")
    expect(page).toContain('Songs come from what people upload and links they paste.')
    expect(page).toMatch(/musicSources\.value\?\.catalog/)
    expect(page).toContain("'ready'")
    expect(page).toContain("'unavailable'")
  })
  it('draws a warning icon for unavailable only and keeps the second sentence after it', () => {
    expect(page).toMatch(/TriangleAlert|AlertTriangle/)
    expect(page).toContain("The person who runs this Skycord chooses the sources; they can't be changed here.")
  })
})
