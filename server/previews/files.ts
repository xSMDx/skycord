/**
 * Whether a link goes straight to a common file, and what to call it. The
 * ending of the name decides, not the type the other server claims, and it is
 * judged on the cleaned name, which is the one the reader will see.
 */

import { cleanFileName } from '../utils/attachmentSniff'

const words = (list: string): string[] => list.split(' ')

const AUDIO = new Set(words('mp3 wav flac ogg oga opus m4a aac'))
const COMMON = new Set([
  ...AUDIO,
  ...words('pdf doc docx odt rtf txt md epub pages'),
  ...words('xls xlsx csv ods tsv numbers ppt pptx odp key'),
  ...words('zip 7z rar tar gz tgz bz2 xz jar iso dmg'),
  ...words('js ts json css py go rs java c cpp h sh bat ps1 yml yaml xml toml ini log sql lua diff patch'),
  ...words('exe msi apk deb rpm appimage'),
])

const named = (url: URL): { name: string; ending: string } | null => {
  const part = url.pathname.slice(url.pathname.lastIndexOf('/') + 1)
  let raw = part
  try { raw = decodeURIComponent(part) } catch { /* shown as written */ }
  const name = cleanFileName(raw)
  const dot = name.lastIndexOf('.')
  const ending = name.slice(dot + 1).toLowerCase()
  return dot >= 0 && COMMON.has(ending) ? { name, ending } : null
}

/**
 * The link as written comes first: where a release link lands often has no name
 * at all. Unless it lands on another kind of file, which is then what a click
 * gets: a link may not say PDF and lead to a program.
 */
export const linkedFile = (asked: URL, final: URL, type: string): { name: string; audio: boolean } | null => {
  const written = named(asked)
  const landed = named(final)
  const file = written && landed && landed.ending !== written.ending ? landed : written ?? landed
  return file && { name: file.name, audio: AUDIO.has(file.ending) || type.startsWith('audio/') }
}
