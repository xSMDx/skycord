import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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
  soundMessage, soundMute, soundRingStart, soundRingStop, soundRingOnce,
  soundDeafen, soundCallJoin, soundDisconnect, soundUserJoin, soundUserLeave, soundMusicOpen,
  soundShareStart, soundStreamWatcher, soundShareStartOnce, soundStreamWatcherOnce, setOthersSilenced,
} from '../useSounds'
import { setNotificationPref, notificationPrefs } from '../notificationPrefs'

/** An AudioContext that counts the voices started on it. */
let voices = 0
const node = () => ({
  connect: () => {}, start: () => { voices++ }, stop: () => {},
  gain: { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
  frequency: { value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
  Q: { value: 0 }, type: '',
})
const fakeCtx = {
  state: 'running', currentTime: 0, destination: {},
  createGain: node, createOscillator: node, createBiquadFilter: node,
  resume: async () => {},
}

beforeEach(() => {
  voices = 0
  ;(globalThis as any).window = globalThis
  ;(globalThis as any).__skCtx = fakeCtx
  setNotificationPref('allSoundsOff', false)
  setNotificationPref('ringSound', true)
  setNotificationPref('shareSound', true)
  setNotificationPref('watchSound', true)
  setOthersSilenced(() => false)
})
afterEach(() => { soundRingStop(); setOthersSilenced(() => false) })

/** Voices one cue starts. */
const count = (cue: () => void): number => { voices = 0; cue(); return voices }

describe('Disable all notification sounds', () => {
  it('silences every cue, not only notifications', () => {
    soundMessage(); soundMute()
    expect(voices).toBeGreaterThan(0)
    voices = 0
    setNotificationPref('allSoundsOff', true)
    soundMessage(); soundMute(); soundRingOnce()
    expect(voices).toBe(0)
  })
})

describe('Incoming call sound', () => {
  it('off: the ring does not start', () => {
    setNotificationPref('ringSound', false)
    soundRingStart()
    expect(voices).toBe(0)
  })
  it('on: it rings', () => {
    soundRingStart()
    expect(voices).toBeGreaterThan(0)
  })
  it('Preview plays one ring whatever the switch says', () => {
    setNotificationPref('ringSound', false)
    soundRingOnce()
    expect(voices).toBeGreaterThan(0)
  })
})

describe('Deafened: the sounds about others go quiet', () => {
  const aboutOthers = { soundUserJoin, soundUserLeave, soundShareStart, soundStreamWatcher, soundMusicOpen }
  const aboutYou = { soundMute, soundDeafen, soundCallJoin, soundDisconnect, soundMessage, soundRingOnce }

  it('silences someone joining, leaving, sharing, watching you, and music opening', () => {
    setOthersSilenced(() => true)
    for (const [name, cue] of Object.entries(aboutOthers)) expect(count(cue), name).toBe(0)
  })
  it('keeps what you did, and messages and the ring', () => {
    setOthersSilenced(() => true)
    for (const [name, cue] of Object.entries(aboutYou)) expect(count(cue), name).toBeGreaterThan(0)
  })
  it('lets them play again once you can hear', () => {
    for (const [name, cue] of Object.entries(aboutOthers)) expect(count(cue), name).toBeGreaterThan(0)
  })
})

describe('Someone started sharing / is watching your stream', () => {
  it('off: their switch silences them', () => {
    setNotificationPref('shareSound', false)
    setNotificationPref('watchSound', false)
    expect(count(soundShareStart)).toBe(0)
    expect(count(soundStreamWatcher)).toBe(0)
  })
  it('Preview plays them whatever the switch says', () => {
    setNotificationPref('shareSound', false)
    setNotificationPref('watchSound', false)
    expect(count(soundShareStartOnce)).toBeGreaterThan(0)
    expect(count(soundStreamWatcherOnce)).toBeGreaterThan(0)
  })
  it('Disable all notification sounds silences them, previews too', () => {
    setNotificationPref('allSoundsOff', true)
    for (const cue of [soundShareStart, soundStreamWatcher, soundShareStartOnce, soundStreamWatcherOnce]) expect(count(cue)).toBe(0)
  })
})

describe('the new switches', () => {
  it('start on', async () => {
    localStorage.removeItem('skycord_notifications')
    vi.resetModules()
    const fresh = (await import('../notificationPrefs')).notificationPrefs
    expect([fresh.shareSound, fresh.watchSound, fresh.callChatSound]).toEqual([true, true, true])
  })
  it('keep what you set across a reload', async () => {
    setNotificationPref('shareSound', false)
    setNotificationPref('watchSound', false)
    setNotificationPref('callChatSound', false)
    vi.resetModules()
    const fresh = (await import('../notificationPrefs')).notificationPrefs
    expect([fresh.shareSound, fresh.watchSound, fresh.callChatSound]).toEqual([false, false, false])
    setNotificationPref('callChatSound', true)
    expect(notificationPrefs.callChatSound).toBe(true)
  })
})

describe('the call tells the palette when you are deafened', () => {
  it('useVoice registers either deafen, yours or a moderator’s, in a call, as the source', async () => {
    const src = (await import('../useVoice.ts?raw')).default
    expect(src).toMatch(/isDeafened = \(\) => voice\.localDeafened \|\| voice\.serverDeafened/)
    expect(src).toMatch(/setOthersSilenced\(\(\) => voice\.connected && isDeafened\(\)\)/)
  })
  it('the sound for a message in your call’s chat follows the same rule', async () => {
    const src = (await import('../../views/ChatApp.vue?raw')).default
    expect(src).toMatch(/deafened: isDeafened\(\),\s*sound: notificationPrefs\.callChatSound/)
  })
})
