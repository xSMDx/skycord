import type { WireMusicSettings } from '@/composables/useApi'

/** Songs per person: the page's own range. The server may cap lower. */
export const PER_PERSON_MIN = 1
export const PER_PERSON_MAX = 50

export const clampPerPerson = (n: number): number =>
  Number.isFinite(n) ? Math.min(PER_PERSON_MAX, Math.max(PER_PERSON_MIN, Math.round(n))) : PER_PERSON_MIN

export const stepPerPerson = (current: number, dir: 1 | -1): number => clampPerPerson(current + dir)

/** The PATCH /servers/:sid body: the whole music object, with the change applied. */
export const musicPatchBody = (
  current: WireMusicSettings, change: Partial<WireMusicSettings>,
): { music: WireMusicSettings } => {
  const music = { ...current, ...change }
  return { music: { ...music, perPerson: clampPerPerson(music.perPerson) } }
}
