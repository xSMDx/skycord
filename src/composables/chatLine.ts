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

/** 14:05 today, Yesterday, Tue within six days, then 12 Dec, and 12 Dec 2025 in another year. Empty for 0. */
export const rowTime = (ts: number, now: number): string => {
  if (!ts) return ''
  const then = new Date(ts)
  const today = new Date(now)
  // By calendar day, not by hours passed: a day with a clock change is not 24 of them.
  const days = dayNumber(today) - dayNumber(then)
  // Less than one: the server's clock may run a little ahead of this one.
  if (days <= 0) return then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (days === 1) {
    const word = new Intl.RelativeTimeFormat([], { numeric: 'auto' }).format(-1, 'day')
    return word.charAt(0).toLocaleUpperCase() + word.slice(1)
  }
  if (days <= 6) return then.toLocaleDateString([], { weekday: 'short' })
  return then.toLocaleDateString([], {
    day: 'numeric', month: 'short',
    ...(then.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }),
  })
}
