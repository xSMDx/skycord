/** Where the running call stands on a phone: the bar (PhoneCallBar) or the header's chip. */

/**
 * How far above the bottom edge the bar rests: on the tabs at m = 0, on the
 * composer at m = 1, and in between while the pane is dragged.
 */
export const callBarBottom = (m: number, tabs: number, composer: number): number =>
  tabs + (composer - tabs) * Math.min(1, Math.max(0, m))

/**
 * Which of the two stands in for the call. The keyboard puts the bar away: in a
 * conversation the chip takes over, over a list (a search) nothing does.
 */
export const callPlace = (s: { shown: boolean; keyboard: boolean; onConversation: boolean }): 'bar' | 'chip' | 'none' =>
  !s.shown ? 'none'
  : !s.keyboard ? 'bar'
  : s.onConversation ? 'chip' : 'none'

/**
 * Whether a press on the bar counts: only where it rests. While it slides it
 * passes over the composer, and Leave is where Send is.
 */
export const barTakesPress = (s: { shown: boolean; keyboard: boolean; moving: boolean; left: boolean }): boolean =>
  s.shown && !s.keyboard && !s.moving && !s.left
