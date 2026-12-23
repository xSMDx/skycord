/**
 * Whether two names are the same singer, and what is left of a title once the
 * notes in it are gone.
 *
 * Autoplay hears about singers from one place and plays them from another, and
 * the two rarely spell a name alike: other letters for the same sound, an
 * accent more or less, another script's keyboard. So names are folded to a
 * rough sound before they are compared. It is a rule for telling spellings
 * apart, not for showing anybody anything.
 */

/** Past this many letters two names must be equal: nobody is called that, and comparing costs the square of it. */
const LONGEST = 100

/** The name as a rough sound: letters and digits only, spelling habits evened out. '' when nothing is left. */
export const foldName = (s: string): string => s
  .normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
  // Arabic keyboards write these two letters with other characters than Persian ones.
  .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
  .replace(/kh/g, 'x').replace(/gh|q/g, 'g')
  .replace(/aa/g, 'a').replace(/ee|y/g, 'i').replace(/oo|ou|u/g, 'o').replace(/e/g, 'i')
  .replace(/[^\p{L}\p{N}]+/gu, '')
  .replace(/(\p{L})\1+/gu, '$1')

/** How many letters have to be changed, added or dropped to get from one to the other. */
const distance = (a: string[], b: string[]): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let corner = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]
      row[j] = Math.min(above + 1, row[j - 1] + 1, corner + (a[i - 1] === b[j - 1] ? 0 : 1))
      corner = above
    }
  }
  return row[b.length]
}

/**
 * Whether two names are one. One letter in eight may differ, so a short name
 * has to match exactly: "Drake" and "Brake" are two people. A name with no
 * letters in it matches nothing, itself included.
 */
export const sameName = (a: string, b: string): boolean => {
  const [x, y] = [foldName(a), foldName(b)]
  if (!x || !y) return false
  if (x === y) return true
  const [p, q] = [[...x], [...y]]
  const longer = Math.max(p.length, q.length)
  const allowed = Math.floor(longer / 8)
  if (longer > LONGEST || Math.abs(p.length - q.length) > allowed) return false
  return distance(p, q) <= allowed
}

/** The title without what is said about it: anything in brackets, a guest, a note after a dash. '' when that was all. */
export const cleanTitle = (s: string): string => {
  let t = s
  // Innermost first, so brackets inside brackets go too.
  for (let before = ''; before !== t;) { before = t; t = t.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' ') }
  return t
    .replace(/\s(?:feat|ft|featuring)\b.*$/iu, '')
    .replace(/\s[-–—]\s.*$/u, '')
    .replace(/\s+/g, ' ').trim()
}

const VERSION = /(?<![\p{L}\p{N}])(?:remix|live|unplugged|instrumental|karaoke|ریمیکس|زنده|بی[\s\u200c]*کلام)(?![\p{L}\p{N}])/iu

/** Whether a title says it is another take on a song: played last, and only when there is nothing else. */
export const isVersion = (title: string): boolean =>
  VERSION.test(title.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک'))

/**
 * Everybody a singer line may name: the line itself first, since a name can
 * have a comma or an "&" in it, then each of the names in it. A song by two
 * singers comes with both in one line.
 */
export const singersIn = (line: string): string[] => [...new Set([
  line.trim(),
  ...line.split(/\s*[,،&/]\s*|\s+(?:feat|ft)\.?\s+/i).map(s => s.trim()),
])].filter(s => foldName(s))

/**
 * One key for every copy of a song: its title without the notes, by the first
 * singer named. A source often has the same song under several ids. '' for a
 * title with no letters in it, which is like no other.
 */
export const songKey = (title: string, artist: string): string => {
  const name = foldName(cleanTitle(title)) || foldName(title)
  const [line = '', first = line] = singersIn(artist)
  return name && `${name}|${foldName(first)}`
}
