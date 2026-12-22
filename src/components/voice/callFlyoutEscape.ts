/**
 * Which Escape closes a call flyout.
 *
 * Without `layered` (the mic, camera and More flyouts) every Escape closes it,
 * as it always did. With it (the music panel) Escape closes the innermost small
 * layer first (a row menu, a confirm box, a search box) and the panel only when
 * none is open. The layers handle the key on their own listeners, so the panel
 * cannot rely on who runs first:
 *   - one that calls preventDefault leaves `defaultPrevented` set;
 *   - one that does not (a dialog) may be gone from the page by the time the
 *     panel's listener runs.
 * So a capture listener, which runs before any of them, notes whether a layer
 * was showing when the key arrived, and the panel closes only if none was then
 * or is now, and nobody handled the key. A held key (`repeat`) never closes it:
 * the press that closed the menu must not carry on into the panel.
 */
export interface EscapeKey { key: string; defaultPrevented: boolean; repeat?: boolean }

export const LAYER_SELECTOR = '[role="menu"], [role="dialog"]'

/** A page, or anything that can be asked for elements. */
export interface LayerRoot { querySelectorAll(selector: string): ArrayLike<unknown> }
export interface Panel { contains(el: unknown): boolean }

/** True when a menu or dialog is showing that is not part of the panel itself. */
export const layerShowing = (root: LayerRoot, panel: Panel | null | undefined): boolean =>
  Array.from(root.querySelectorAll(LAYER_SELECTOR)).some(el => !panel?.contains(el))

/** An element, by what the click-away rule asks of it. */
export interface PressTarget {
  closest(selector: string): unknown
  matches(selector: string): boolean
  querySelector(selector: string): unknown
}

/**
 * A press on a menu or a dialog is not a click-away. A backdrop is one too
 * where the panel opens such layers (`backdrops`): a menu's scrim
 * (`.cm-scrim`, which closes the menu by itself), and ModalBase's `.overlay`,
 * which is the dialog's parent, so asking upwards never finds it. Only the pressed element
 * is asked, so a page element that merely holds a dialog is still the page.
 */
export const pressInLayer = (target: PressTarget, backdrops: boolean): boolean =>
  !!target.closest(LAYER_SELECTOR) ||
  (backdrops && (target.matches('.cm-scrim') ||
    (target.matches('.overlay') && !!target.querySelector(':scope > [role="dialog"]'))))

export const createEscapeGate = (layerOpen: () => boolean, layered: () => boolean = () => false) => {
  let seen: { event: EscapeKey; open: boolean } | null = null
  return {
    /** Add on window in the capture phase. */
    capture: (e: EscapeKey): void => {
      seen = layered() && e.key === 'Escape' ? { event: e, open: layerOpen() } : null
    },
    /** Ask from the bubble-phase listener. */
    shouldClose: (e: EscapeKey): boolean => {
      if (e.key !== 'Escape') return false
      if (!layered()) return true
      if (e.defaultPrevented || e.repeat) return false
      if (seen?.event === e && seen.open) return false
      return !layerOpen()
    },
  }
}
