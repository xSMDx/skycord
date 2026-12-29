import { describe, it, expect, afterEach, vi } from 'vitest'
import { chatLine, rowTime } from '../chatLine'

// richText draws emoji as the chosen pack, which reads the browser's storage.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))

const line = (over: Partial<Parameters<typeof chatLine>[0]> = {}) =>
  chatLine({ text: 'hi', authorId: 'u2', authorName: 'Sam Vale', me: 'u1', group: true, ...over })

describe('chatLine: who wrote last, and what', () => {
  it('yours starts with You', () => {
    expect(line({ authorId: 'u1', group: false })).toEqual({ who: 'You: ', text: 'hi' })
    expect(line({ authorId: 'u1', group: true })).toEqual({ who: 'You: ', text: 'hi' })
  })

  it('one person needs no name', () => {
    expect(line({ group: false }).who).toBe('')
  })

  it('a group names the speaker by first name', () => {
    expect(line().who).toBe('Sam: ')
    expect(line({ authorName: '  Sam   Vale ' }).who).toBe('Sam: ')
  })

  it('a group speaker nobody can name gets none', () => {
    expect(line({ authorName: null }).who).toBe('')
    expect(line({ authorName: '  ' }).who).toBe('')
  })

  it('a call or a rename has no speaker', () => {
    expect(line({ system: true }).who).toBe('')
    expect(line({ system: true, authorId: 'u1' }).who).toBe('')
  })

  it('a line with no text has no speaker either', () => {
    expect(line({ text: '', authorId: 'u1' })).toEqual({ who: '', text: '' })
    expect(line({ text: ' \n ' })).toEqual({ who: '', text: '' })
  })

  it('mentions are names', () => {
    expect(line({ text: 'hi <@sam>' }).text).toBe('hi @sam')
    expect(line({ text: '<@&mods> **look** at `this`' }).text).toBe('@mods look at this')
  })

  it('a time token is drawn as a time', () => {
    const text = line({ text: 'at <t:1700000000:t>' }).text
    expect(text).toBe(`at ${new Date(1700000000 * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)
  })

  it('line breaks and runs of spaces become one space', () => {
    expect(line({ text: 'one\n\ntwo   three\t four\r\n' }).text).toBe('one two three four')
  })
})

// Local dates throughout, so these hold in any time zone. The words are the
// reader's own language, so they are built the same way here; what is under
// test is which of them is chosen.
const at = (y: number, m: number, d: number, h = 12, min = 0): number => new Date(y, m - 1, d, h, min).getTime()
const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const weekday = (ts: number) => new Date(ts).toLocaleDateString([], { weekday: 'short' })
const day = (ts: number) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' })
const dayAndYear = (ts: number) => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
const yesterday = () => {
  const word = new Intl.RelativeTimeFormat([], { numeric: 'auto' }).format(-1, 'day')
  return word.charAt(0).toLocaleUpperCase() + word.slice(1)
}

describe('rowTime: when the last line was said', () => {
  const now = at(2026, 12, 27, 15, 0)
  afterEach(() => { vi.unstubAllEnvs() })

  it('gives the time today', () => {
    expect(rowTime(at(2026, 12, 27, 14, 5), now)).toBe(clock(at(2026, 12, 27, 14, 5)))
    expect(rowTime(at(2026, 12, 27, 0, 0), now)).toBe(clock(at(2026, 12, 27, 0, 0)))
  })

  it('says yesterday across midnight, however few hours ago', () => {
    expect(rowTime(at(2026, 12, 26, 23, 59), at(2026, 12, 27, 0, 1))).toBe(yesterday())
    expect(rowTime(at(2026, 12, 26, 0, 0), now)).toBe(yesterday())
  })

  it('names the weekday up to six days back', () => {
    for (const d of [25, 22, 21]) expect(rowTime(at(2026, 12, d), now)).toBe(weekday(at(2026, 12, d)))
  })

  it('gives day and month from seven days back', () => {
    expect(rowTime(at(2026, 12, 20, 23, 59), now)).toBe(day(at(2026, 12, 20)))
    expect(rowTime(at(2026, 1, 2), now)).toBe(day(at(2026, 1, 2)))
  })

  it('adds the year for another year', () => {
    expect(rowTime(at(2025, 12, 12), now)).toBe(dayAndYear(at(2025, 12, 12)))
  })

  it('still names the weekday across new year', () => {
    expect(rowTime(at(2026, 12, 30), at(2027, 1, 2))).toBe(weekday(at(2026, 12, 30)))
  })

  it('counts a clock a little ahead of ours as today', () => {
    const ahead = at(2026, 12, 28, 0, 1)
    expect(rowTime(ahead, at(2026, 12, 27, 23, 59))).toBe(clock(ahead))
  })

  it('counts calendar days over a clock change, not spans of 24 hours', () => {
    vi.stubEnv('TZ', 'Europe/London')
    const hours = (from: number, to: number) => (to - from) / 3_600_000
    // The zone took effect, or this would prove nothing.
    expect(hours(at(2026, 3, 29, 0, 0), at(2026, 3, 30, 0, 0))).toBe(23)
    expect(hours(at(2026, 10, 25, 0, 0), at(2026, 10, 26, 0, 0))).toBe(25)
    // 23 hours apart, and a day ago.
    expect(rowTime(at(2026, 3, 29, 0, 30), at(2026, 3, 30, 0, 30))).toBe(yesterday())
    // 24 hours apart, and the same day.
    const early = at(2026, 10, 25, 0, 30)
    expect(rowTime(early, early + 24 * 3_600_000)).toBe(clock(early))
    // Six days and 23 hours is seven days.
    expect(rowTime(at(2026, 3, 25, 0, 30), at(2026, 4, 1, 0, 30))).toBe(day(at(2026, 3, 25)))
  })

  it('is empty for no time', () => {
    expect(rowTime(0, now)).toBe('')
    expect(rowTime(Number.NaN, now)).toBe('')
  })

  // A list of two hundred chats asks two hundred times in a row.
  it('makes its formatters once for each "now", not for each row', () => {
    const intl = Intl as any
    const Real = { time: Intl.DateTimeFormat, rel: Intl.RelativeTimeFormat }
    let made = 0
    intl.DateTimeFormat = class extends Real.time { constructor(...a: []) { super(...a); made++ } } as typeof Intl.DateTimeFormat
    intl.RelativeTimeFormat = class extends Real.rel { constructor(...a: []) { super(...a); made++ } } as typeof Intl.RelativeTimeFormat
    try {
      const moments = [at(2026, 12, 27, 9, 0), at(2026, 12, 26), at(2026, 12, 23), at(2026, 12, 1), at(2025, 1, 1)]
      const later = now + 1234
      for (let i = 0; i < 40; i++) for (const ts of moments) rowTime(ts, later)
      expect(made).toBeGreaterThan(0)
      expect(made).toBeLessThanOrEqual(5)
      const first = made
      rowTime(moments[0], later + 60_000)
      // A minute on they are made again: the phone may have changed its zone.
      expect(made).toBeGreaterThan(first)
    } finally {
      intl.DateTimeFormat = Real.time
      intl.RelativeTimeFormat = Real.rel
    }
  })
})
