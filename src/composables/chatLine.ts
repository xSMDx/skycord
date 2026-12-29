/**
 * What a chat row says under the name, and when. Pure: nothing here knows where
 * the row is drawn.
 */
import { stripMarkers } from '@/utils/richText'

/** "You: ", "Sam: " or nothing, then the text on one line with mentions drawn as names. */
export const chatLine = (c: {
  text: string; authorId?: string | null; authorName?: string | null
  me: string; group: boolean; system?: boolean
}): { who: string; text: string } => {
  const text = stripMarkers(c.text).replace(/\s+/g, ' ').trim()
  // A call or a rename was not said by anybody, and neither was nothing.
  if (!text || c.system) return { who: '', text }
  if (c.authorId === c.me) return { who: 'You: ', text }
  // In a chat of two, a line that is not yours can only be theirs.
  const first = c.group ? (c.authorName ?? '').trim().split(/\s+/)[0] : ''
  return { who: first ? `${first}: ` : '', text }
}

/** The day of a moment on the reader's calendar, as a number that counts in whole days. */
const dayNumber = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000

const makeFormats = () => ({
  time: new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }),
  relative: new Intl.RelativeTimeFormat([], { numeric: 'auto' }),
  weekday: new Intl.DateTimeFormat([], { weekday: 'short' }),
  day: new Intl.DateTimeFormat([], { day: 'numeric', month: 'short' }),
  dayAndYear: new Intl.DateTimeFormat([], { day: 'numeric', month: 'short', year: 'numeric' }),
})
/** Made once for each `now`, not once a row: a long list asks in one go. */
let formats: { now: number; made: ReturnType<typeof makeFormats> } | null = null
const formatsAt = (now: number) => {
  if (formats?.now !== now) formats = { now, made: makeFormats() }
  return formats.made
}

/** 14:05 today, Yesterday, Tue within six days, then 12 Dec, and 12 Dec 2025 in another year. Empty for 0. */
export const rowTime = (ts: number, now: number): string => {
  if (!ts) return ''
  const then = new Date(ts)
  const today = new Date(now)
  // By calendar day, not by hours passed: a day with a clock change is not 24 of them.
  const days = dayNumber(today) - dayNumber(then)
  const f = formatsAt(now)
  // Less than one: the server's clock may run a little ahead of this one.
  if (days <= 0) return f.time.format(then)
  if (days === 1) {
    const word = f.relative.format(-1, 'day')
    return word.charAt(0).toLocaleUpperCase() + word.slice(1)
  }
  if (days <= 6) return f.weekday.format(then)
  return (then.getFullYear() === today.getFullYear() ? f.day : f.dayAndYear).format(then)
}
