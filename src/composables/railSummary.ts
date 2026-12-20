/**
 * The line under a server's name on the rail card, and in the rail item's
 * accessible name: "4 in voice · 1 streaming" (spec, Part 3B).
 *
 * People are counted once and only where the channel lists them. A sharer the
 * channel does not list (a voice state that outlived its seat for a moment)
 * is not counted: the line must agree with the faces the card draws.
 */
export type RailChannel = { userIds: string[]; sharing: string[] }

export const railSummary = (channels: readonly RailChannel[]): string => {
  const inVoice = new Set<string>()
  const streaming = new Set<string>()
  for (const c of channels) {
    const here = new Set(c.userIds)
    for (const id of here) inVoice.add(id)
    for (const id of c.sharing) if (here.has(id)) streaming.add(id)
  }
  if (!inVoice.size) return ''
  const people = `${inVoice.size} in voice`
  return streaming.size ? `${people} · ${streaming.size} streaming` : people
}
