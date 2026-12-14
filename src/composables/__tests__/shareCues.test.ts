/**
 * When "someone started sharing" and "someone is watching you" play (spec,
 * "Sounds").
 *
 * Share started: a screen share that appears while you are in the call, by
 * someone else. Shares already running when you join or reconnect are not
 * news, so the room's shares at Connected/Reconnected are the baseline.
 *
 * Watching you: heard by the sharer, once per change however many arrive
 * together, and not again for someone who chimed in the last ten seconds (a
 * flaky connection would otherwise chime on every reconnect).
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { createShareStartCue, createWatcherCue, WATCH_CHIME_GUARD_MS } from '../shareCues'
import { MUSIC_IDENTITY } from '../musicIdentity'

describe('createShareStartCue', () => {
  let plays = 0
  let cue: ReturnType<typeof createShareStartCue>
  const ready = { selfId: 'me', ready: true }
  beforeEach(() => { plays = 0; cue = createShareStartCue(() => { plays++ }) })

  it('says nothing about shares already running when you arrived', () => {
    cue.baseline(['s1', 's2'])
    cue.published('s1', 'b', ready)
    cue.published('s2', 'c', ready)
    expect(plays).toBe(0)
  })
  it('plays once for a share that starts while you are here', () => {
    cue.published('s3', 'b', ready)
    cue.published('s3', 'b', ready)
    expect(plays).toBe(1)
  })
  it('never for your own share, or the music', () => {
    cue.published('s4', 'me', ready)
    cue.published('s5', MUSIC_IDENTITY, ready)
    expect(plays).toBe(0)
  })
  it('notes a share silently before the room has connected', () => {
    cue.published('s6', 'b', { selfId: 'me', ready: false })
    cue.published('s6', 'b', ready)
    expect(plays).toBe(0)
  })
  it('forgets everything on reset, for the next call', () => {
    cue.baseline(['s1'])
    cue.reset()
    cue.published('s1', 'b', ready)
    expect(plays).toBe(1)
  })
})

describe('createWatcherCue', () => {
  let plays = 0
  let t = 0
  let cue: ReturnType<typeof createWatcherCue>
  beforeEach(() => { plays = 0; t = 0; cue = createWatcherCue(() => { plays++ }, () => t) })

  it('plays when someone starts watching', () => {
    cue.next([], true)
    cue.next(['b'], true)
    expect(plays).toBe(1)
  })
  it('stays quiet when nothing changed', () => {
    cue.next(['b'], true)
    plays = 0
    cue.next(['b'], true)
    expect(plays).toBe(0)
  })
  it('plays once however many arrive together', () => {
    cue.next(['b'], true)
    plays = 0
    cue.next(['b', 'c'], true)
    expect(plays).toBe(1)
    cue.next(['b'], true)
    plays = 0
    cue.next(['b', 'c', 'd'], true)
    expect(plays).toBe(1)
  })
  it('does not chime again for someone back within ten seconds', () => {
    cue.next(['b'], true)
    t = 2_000; cue.next([], true)
    t = 5_000; cue.next(['b'], true)
    expect(plays).toBe(1)
    t = 6_000; cue.next([], true)
    t = WATCH_CHIME_GUARD_MS; cue.next(['b'], true)
    expect(plays).toBe(2)
  })
  it('starts a new share from nobody watching', () => {
    cue.next(['b'], true)
    cue.next(['b'], false)
    t = 1_000; cue.next(['b'], true)
    expect(plays).toBe(2)
  })
  it('forgets everything on reset', () => {
    cue.next(['b'], true)
    cue.reset()
    t = 1_000; cue.next(['b'], true)
    expect(plays).toBe(2)
  })
})
