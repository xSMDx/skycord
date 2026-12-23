import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.hoisted(() => {
  const m = new Map<string, string>()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, String(v)) },
    removeItem: (k: string) => { m.delete(k) },
    clear: () => m.clear(),
  }
})

import {
  soundMessage, soundNotification, soundMute, soundUnmute, soundDeafen, soundUndeafen,
  soundCallJoin, soundCallLeave, soundUserJoin, soundRemoved, soundBanLifted, MASTER_GAIN,
} from '../useSounds'
import { setNotificationPref } from '../notificationPrefs'

/**
 * An AudioContext that records, for every envelope gain a cue builds, how loud
 * it gets and when it is sounding. The envelope is the node that ramps to its
 * level (voice() in useSounds.ts); the plain level nodes are skipped.
 */
interface Env { peak: number; from: number; to: number }
let envs: Env[] = []

const gainNode = () => {
  const mine: Env = { peak: 0, from: Infinity, to: 0 }
  return {
    connect: () => {},
    gain: {
      value: 0,
      setValueAtTime: (_v: number, t: number) => { mine.from = Math.min(mine.from, t) },
      exponentialRampToValueAtTime: (v: number, t: number) => {
        if (v > 0.001) { mine.peak = Math.max(mine.peak, v); if (!envs.includes(mine)) envs.push(mine) }
        mine.to = Math.max(mine.to, t)
      },
    },
  }
}
const otherNode = () => ({
  connect: () => {}, start: () => {}, stop: () => {},
  frequency: { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
  Q: { value: 0 }, type: '',
})
const fakeCtx = {
  state: 'running', currentTime: 0, destination: {},
  createGain: gainNode, createOscillator: otherNode, createBiquadFilter: otherNode,
  resume: async () => {},
}

beforeEach(() => {
  ;(globalThis as any).window = globalThis
  ;(globalThis as any).__skCtx = fakeCtx
  setNotificationPref('allSoundsOff', false)
  envs = []
})

const record = (cue: () => void): Env[] => { envs = []; cue(); return envs.slice() }
const peak = (cue: () => void) => Math.max(...record(cue).map(e => e.peak))

/** The most the cue's voices can add up to at one instant, before the master gain. */
const stacked = (cue: () => void): number => {
  const all = record(cue)
  // The most any one instant holds is reached the moment some voice starts.
  return Math.max(...all.map(a => all.filter(b => b.from <= a.from && a.from <= b.to).reduce((s, b) => s + b.peak, 0)))
}

describe('the message sound is clearly louder than the quiet cues', () => {
  it('peaks at more than twice the level of a mute click (about +6 dB or more)', () => {
    expect(peak(soundMessage)).toBeGreaterThanOrEqual(2 * peak(soundMute))
    expect(peak(soundMessage)).toBeGreaterThanOrEqual(2 * peak(soundUnmute))
  })

  it('stays above every voice action cue and the call cues, by the same margin', () => {
    for (const cue of [soundMute, soundUnmute, soundDeafen, soundUndeafen, soundCallJoin, soundCallLeave, soundUserJoin]) {
      expect(peak(soundMessage), cue.name).toBeGreaterThanOrEqual(1.8 * peak(cue))
    }
  })

  it('keeps the brighter chime for @mentions at least as loud as a plain message', () => {
    expect(peak(soundNotification)).toBeGreaterThanOrEqual(peak(soundMessage))
  })

  it('does not clip: overlapping voices times the master gain stay under full scale', () => {
    // A voice is a triangle at 1 plus a sub-octave sine at .22 (useSounds.ts).
    const VOICE_BODY = 1.22
    for (const cue of [soundMessage, soundNotification, soundRemoved, soundBanLifted]) {
      expect(stacked(cue) * VOICE_BODY * MASTER_GAIN, cue.name).toBeLessThan(0.85)
    }
  })

  it('hears a kick, a ban and a lifted ban as news: well above the call cues, no louder than a mention', () => {
    for (const cue of [soundRemoved, soundBanLifted]) {
      expect(peak(cue), cue.name).toBeGreaterThanOrEqual(1.8 * peak(soundCallLeave))
      expect(peak(cue), cue.name).toBeLessThanOrEqual(peak(soundNotification))
    }
  })

  it('still plays nothing when all sounds are switched off', () => {
    setNotificationPref('allSoundsOff', true)
    expect(record(soundRemoved)).toHaveLength(0)
    expect(record(soundBanLifted)).toHaveLength(0)
    expect(record(soundMessage)).toHaveLength(0)
    expect(record(soundNotification)).toHaveLength(0)
  })
})
