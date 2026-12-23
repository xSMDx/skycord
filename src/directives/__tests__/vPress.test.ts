import { describe, it, expect } from 'vitest'
import { pressOptions } from '../vPress'
import { PALETTE } from '@/motion/springs'

// v-press takes a depth, or a depth and the spring the release rides on
// (V-01: mute and deafen release on the expressive spring).
describe('pressOptions', () => {
  it('defaults to .97 on the press spring', () => {
    expect(pressOptions(undefined)).toEqual({ depth: 0.97, spring: PALETTE.press })
  })
  it('takes a bare depth', () => {
    expect(pressOptions(0.94)).toEqual({ depth: 0.94, spring: PALETTE.press })
  })
  it('takes a depth and a release spring', () => {
    expect(pressOptions({ depth: 0.94, spring: PALETTE.expressive })).toEqual({ depth: 0.94, spring: PALETTE.expressive })
  })
})
