/**
 * The phone's channel sheet, the parts that are rules: which buttons sit under
 * the transport, what heads the sheet, how the panes stay put while that head
 * comes and goes, and where a search goes back to.
 */

/** The sheet's head row: BottomSheet's 6px + 12px padding around a 44px line. */
export const HEAD_PX = 62

/**
 * Save wants a song that can have a heart; Add, the right the inline field asked for.
 * Autoplay shows wherever the server offers it: who may not press it still sees whether it is on.
 */
export const phoneActions = (o: { hasPlan: boolean; canControl: boolean; autoplayable: boolean }): { save: boolean; autoplay: boolean; add: boolean } =>
  ({ save: o.hasPlan, autoplay: o.autoplayable, add: o.canControl })

/**
 * How many circles the card's head draws for its listeners. The phone's four
 * (screen K) leave the name 90px at 390; under 360px only two leave it the 64
 * it needs beside a whole pill. The call panel's six are what it drew for six.
 */
export const faceCap = (o: { phone: boolean; narrow: boolean }): number => (!o.phone ? 6 : o.narrow ? 2 : 4)

/** All of them when they fit; else the last circle is given to "+N". */
export const capFaces = <T>(faces: readonly T[], cap: number): { shown: T[]; more: number } =>
  faces.length <= cap ? { shown: [...faces], more: 0 } : { shown: faces.slice(0, cap - 1), more: faces.length - (cap - 1) }

/** What heads the sheet: the list's title, the search's "Add to …", or nothing (the card has its own row). */
export type SheetHead = 'title' | 'search' | 'none'

/** A pane on its way out stops counting as Back starts, so the head is already the next one. */
export const sheetHead = (o: { card: boolean; search: boolean; cardLeaving: boolean; searchLeaving: boolean }): SheetHead =>
  o.search && !o.searchLeaving ? 'search' : o.card && !o.cardLeaving ? 'none' : 'title'

/**
 * How far to draw a pane from its place so that it does not jump as the head
 * changes: `own` is the head it is shown under, `now` the one there is.
 */
export const paneShift = (own: SheetHead, now: SheetHead): number =>
  (own === 'none' ? 0 : HEAD_PX) - (now === 'none' ? 0 : HEAD_PX)

/** Which pane a search for `channelId` covers, and so goes back to. */
export const searchOver = (openId: string | null, channelId: string): 'card' | 'list' =>
  openId === channelId ? 'card' : 'list'
