/**
 * How fast motion runs right now, for the JS side of the motion layer.
 *
 * CSS motion already obeys two switches through the duration tokens: the
 * app's own Motion setting (`data-motion`, owned by usePerformance) and the
 * OS "reduce motion" preference. JS springs must obey the same two, so they
 * ask here every frame.
 *
 * This module imports nothing from the app on purpose: usePerformance pulls in
 * browser globals at load, which the node test environment cannot evaluate.
 * usePerformance registers itself with setMotionSource instead.
 */
export type MotionSetting = 'full' | 'reduced' | 'off'
export type MotionMode = { timeScale: number; snap: boolean }

/** reduced runs at half time (the CSS bands halve the same way); off or OS-reduced snaps. */
export const motionModeFor = (effective: MotionSetting, osReduce: boolean): MotionMode =>
  effective === 'off' || osReduce
    ? { timeScale: 1, snap: true }
    : { timeScale: effective === 'reduced' ? 0.5 : 1, snap: false }

let source: () => MotionSetting = () => 'full'
export const setMotionSource = (get: () => MotionSetting): void => { source = get }

let osReduce = false
if (typeof matchMedia === 'function') {
  const mq = matchMedia('(prefers-reduced-motion: reduce)')
  osReduce = mq.matches
  mq.addEventListener?.('change', e => { osReduce = e.matches })
}

export const motionMode = (): MotionMode => motionModeFor(source(), osReduce)
