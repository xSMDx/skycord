/**
 * Whether soft blur is allowed right now (menus coming into focus, the dimmed
 * room behind a dialog). It is costly on old hardware, so the Light
 * performance level turns it off. Same registration pattern as mode.ts:
 * usePerformance registers the source, because it cannot be imported here.
 */
let source: () => boolean = () => true
export const setBlurSource = (get: () => boolean): void => { source = get }
export const blurOn = (): boolean => source()
