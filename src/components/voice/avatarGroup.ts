/**
 * The words and the cap behind VoiceAvatarGroup, kept out of the component so
 * they can be tested without a DOM.
 */
export type GroupFace = VoiceSilence & { id: string; name: string; sharing?: boolean }

/** Who has been silenced: by their own buttons (as their app reports them), and by the server. */
export type VoiceSilence = { muted: boolean; deafened: boolean; serverMuted?: boolean; serverDeafened?: boolean }
export type VoiceMark = { kind: 'mic' | 'headphones'; byServer: boolean; label: string }

/**
 * The mute and deafen icons a person wears: red when the server put it there,
 * grey when they did. The two come from different places. The server's part is
 * its own list of restrictions, never the app's report: a server-muted app
 * reports itself muted like anyone else, and a server-deafened one does not
 * report it at all.
 *
 * Deafening yourself mutes you, so your own headphones icon says both. A server
 * deafen takes the microphone too (canPublishUnder), so under one their app
 * reports "muted" whatever they chose, and no grey mic is claimed for it.
 */
export const voiceMarks = (o: VoiceSilence): VoiceMark[] => {
  const marks: VoiceMark[] = []
  if (o.serverMuted) marks.push({ kind: 'mic', byServer: true, label: 'Muted by the server' })
  else if (o.muted && !o.deafened && !o.serverDeafened) marks.push({ kind: 'mic', byServer: false, label: 'Muted' })
  if (o.serverDeafened) marks.push({ kind: 'headphones', byServer: true, label: 'Deafened by the server' })
  else if (o.deafened) marks.push({ kind: 'headphones', byServer: false, label: 'Deafened' })
  return marks
}

/** The one icon a face has room for: what the server imposed first, and headphones over the mic. */
export const strongestMark = (o: VoiceSilence): VoiceMark | undefined => {
  const marks = voiceMarks(o).reverse()
  return marks.find(m => m.byServer) ?? marks[0]
}

/** Faces a voice channel row shows before the rest fold into "+N" (my pick). */
export const AVATAR_GROUP_MAX = 5

/**
 * What the tooltip and the screen reader say for one face. The rows this
 * replaced showed the audio state as an icon; the group has no room for a
 * name, so the state travels in the words too, as voiceMarks has it.
 */
export const faceLabel = (o: GroupFace): string =>
  [o.name, ...voiceMarks(o).map(m => m.label), o.sharing ? 'Sharing their screen' : '']
    .filter(Boolean).join(' · ')

/** Everyone when they fit; otherwise max-1 faces and a count in the last slot. */
export const visibleFaces = <T>(list: T[], max: number): { shown: T[]; more: number } =>
  list.length <= max ? { shown: list, more: 0 } : { shown: list.slice(0, max - 1), more: list.length - (max - 1) }

/** The approved distance between the faces and their name label (plus the 6px the preview measured from). */
export const TIP_GAP = 25

export type RectLike = { left: number; top: number; width: number; bottom: number }

/**
 * Where the name label goes: [centre x, top y], for a label translated to
 * that point and centred on x.
 *
 * Above is the sidebar's placement, unchanged: the label's top at the group's
 * top minus the gap. Below (the stream tile's) mirrors it: the label's top
 * edge sits as far under the group as its bottom edge sits over it above,
 * which takes the label's own height. Height from the group, not the face,
 * because the face may be mid-lift.
 *
 * `origin` is the box the label is drawn in when that is not the page (a
 * tile, so the label survives fullscreen): its corner is subtracted.
 */
export const tipPoint = (
  face: RectLike, group: RectLike, placement: 'above' | 'below', tipHeight: number,
  origin: { left: number; top: number } = { left: 0, top: 0 },
): [number, number] => {
  const x = face.left + face.width / 2 - origin.left
  const y = placement === 'below'
    ? group.bottom + (TIP_GAP + 6 - tipHeight)
    : group.top - TIP_GAP - 6
  return [x, y - origin.top]
}
