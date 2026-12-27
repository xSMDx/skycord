/**
 * The first lines of an uploaded text file, shown under its name in chat. Read
 * once at upload and kept with the file, so reading a channel asks for nothing
 * and the box has its height from the start. The bytes are the uploader's, so
 * what could make code read differently from what it does is taken out.
 */

const ENDINGS = new Set((
  'txt md log csv tsv json js ts jsx tsx vue css scss html xml svg yml yaml toml ini cfg conf env '
  + 'py go rs java kt c cpp h hpp cs sh bat ps1 sql lua srt vtt diff patch'
).split(' '))

const READ = 8 * 1024
const MAX_LINES = 12
const MAX_LINE = 200
const MAX_ALL = 1000

/** Controls except tab and newline, and every mark that hides itself or turns text around.
 *  Not the two joiners (200C, 200D): Persian spelling and joined emoji need them. */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu

const decode = (buf: Buffer): string | null => {
  try {
    // `stream` holds back a character the 8 KB edge cut in two; the mark at the start is dropped.
    return new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, READ), { stream: buf.length > READ })
  } catch {
    return null
  }
}

export const textSnippet = (buf: Buffer, name: string): string | null => {
  const dot = name.lastIndexOf('.')
  if (dot < 0 || !ENDINGS.has(name.slice(dot + 1).toLowerCase())) return null
  const text = decode(buf)
  if (text === null || text.includes('\0')) return null

  const lines: string[] = []
  let room = MAX_ALL
  for (const line of text.replace(/\r\n/g, '\n').replace(UNSEEN, '').split('\n', MAX_LINES)) {
    // The newline before it counts too.
    if (lines.length) room--
    if (room < 0) break
    // Counted in code points, so no character is cut in half.
    const kept = Array.from(line).slice(0, Math.min(MAX_LINE, room))
    room -= kept.length
    lines.push(kept.join(''))
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.length ? lines.join('\n') : null
}
