/**
 * The words and the cap behind VoiceAvatarGroup, kept out of the component so
 * they can be tested without a DOM.
 */
export type GroupFace = { id: string; name: string; muted: boolean; deafened: boolean; sharing?: boolean }

/** Faces a voice channel row shows before the rest fold into "+N" (my pick). */
export const AVATAR_GROUP_MAX = 5

/**
 * What the tooltip and the screen reader say for one face. The rows this
 * replaced showed the audio state as an icon; the group has no room for a
 * name, so the state travels in the words too. Deafened implies muted, so
 * only the stronger of the two is said.
 */
export const faceLabel = (o: GroupFace): string =>
  [o.name, o.deafened ? 'Deafened' : o.muted ? 'Muted' : '', o.sharing ? 'Sharing their screen' : '']
    .filter(Boolean).join(' · ')

/** Everyone when they fit; otherwise max-1 faces and a count in the last slot. */
export const visibleFaces = <T>(list: T[], max: number): { shown: T[]; more: number } =>
  list.length <= max ? { shown: list, more: 0 } : { shown: list.slice(0, max - 1), more: list.length - (max - 1) }
