/**
 * Incoming messages type themselves out (owner-approved M-01, animate-ui's
 * Typing Text): one character every 100ms behind a thin cursor that blinks
 * once the line is done. Only for messages from someone else that arrive
 * while you are looking at the conversation, and only at full motion.
 */
import { motionMode, type MotionMode } from './mode'

/** The approved speed. */
export const TYPE_MS_PER_CHAR = 100
/** (my pick) The longest a message may take: the card's own 60-character example. Longer messages type faster to finish in this. */
export const TYPE_MAX_MS = 6000
/** A message older than this when it reaches the list is history (a page loaded above or below), not an arrival. */
export const TYPE_RECENT_MS = 30_000

// Intl.Segmenter is in every engine this app runs on, but not in the TS lib this
// project targets, so it is reached through a narrow local type.
type GraphemeSegmenter = { segment(s: string): Iterable<{ segment: string }> }
const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => GraphemeSegmenter }).Segmenter
const segmenter: GraphemeSegmenter | null = Seg ? new Seg(undefined, { granularity: 'grapheme' }) : null

/** User-perceived characters, so an emoji sequence appears whole. */
export const graphemes = (text: string): string[] =>
  segmenter ? Array.from(segmenter.segment(text), s => s.segment) : Array.from(text)

/** When each of n characters appears, in ms from the start. */
export const typeDelays = (n: number, msPerChar = TYPE_MS_PER_CHAR, maxMs = TYPE_MAX_MS): number[] => {
  const step = n * msPerChar > maxMs ? maxMs / n : msPerChar
  return Array.from({ length: n }, (_, i) => Math.round((i + 1) * step))
}

/** When each character of a text appears, in ms from the start. */
export const typeSchedule = (text: string, msPerChar = TYPE_MS_PER_CHAR, maxMs = TYPE_MAX_MS): number[] =>
  typeDelays(graphemes(text).length, msPerChar, maxMs)

/**
 * The frames of typing a rendered message: its text nodes fill in order, a
 * character at a time. Each step is [node index, that node's text so far].
 */
export const revealSteps = (texts: string[]): [number, string][] =>
  texts.flatMap((t, i) => {
    let so = ''
    return graphemes(t).map(g => [i, (so += g)] as [number, string])
  })

export function shouldType(
  msg: { id: number; authorId: string; timestamp: number; kind?: string },
  o: { settledIds: Set<number>; myId: string; channelVisible: boolean; now?: number; mode?: MotionMode },
): boolean {
  const mode = o.mode ?? motionMode()
  if (mode.snap || mode.timeScale !== 1) return false
  if (msg.kind === 'system' || msg.authorId === o.myId) return false
  if (o.settledIds.has(msg.id) || !o.channelVisible) return false
  return (o.now ?? Date.now()) - msg.timestamp <= TYPE_RECENT_MS
}
