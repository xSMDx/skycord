import { describe, it, expect } from 'vitest'
import source from '../BottomSheet.vue?raw'

/*
 * Read from the source: there is no DOM here to watch a sheet go. Vue times a
 * leave by the element the transition is on, and what a drag writes inline
 * outranks the classes.
 */
const style = source.slice(source.indexOf('<style')).replace(/\r/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const media = (query: string) => {
  const from = style.indexOf(`@media (${query}) {`)
  expect(from, query).toBeGreaterThan(-1)
  return style.slice(from, style.indexOf('\n}', from))
}
const still = () => media('prefers-reduced-motion: no-preference')
const reduced = () => media('prefers-reduced-motion: reduce')

describe('a sheet on its way out', () => {
  it('has a time of its own on the root, so Vue waits for it', () => {
    expect(style).toContain('.sheet-leave-active { transition: visibility var(--dur-exit) }')
    expect(style).toContain('.sheet-leave-to { visibility: hidden }')
  })

  it('goes down from where a drag left it, and its scrim fades', () => {
    expect(style).toContain('.sheet-leave-active .bs { transition: transform var(--dur-exit) var(--ease-in) !important }')
    expect(still()).toContain('.sheet-leave-to .bs { transform: translate3d(0, 100%, 0) !important }')
    expect(style).toContain('.sheet-leave-active .bs-scrim { transition: opacity var(--dur-exit) var(--ease-in) !important }')
    expect(style).toContain('.sheet-leave-to .bs-scrim { opacity: 0 !important }')
  })

  it('fades where it is with motion reduced, and the root waits for the fade', () => {
    expect(reduced()).toContain('.sheet-leave-active { transition: visibility var(--dur-3) }')
    expect(reduced()).toContain('.sheet-leave-active .bs { transition: opacity var(--dur-3) var(--ease-out) !important }')
    expect(reduced()).not.toContain('transform: none !important')
  })
})
