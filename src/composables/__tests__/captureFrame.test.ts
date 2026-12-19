import { describe, it, expect } from 'vitest'
import { frameSize, FRAME_MAX_W, FRAME_MAX_H } from '../captureFrame'

/**
 * Only the size rule is checked here: the capture itself needs a real screen
 * track and a canvas. The picture is at most 320 wide and 240 tall, in the
 * frame's own shape, and never enlarged.
 */
describe('frameSize', () => {
  it('limits are 320 by 240', () => {
    expect([FRAME_MAX_W, FRAME_MAX_H]).toEqual([320, 240])
  })
  it('shrinks a wide screen to 320 wide, keeping its shape', () => {
    expect(frameSize(1920, 1080)).toEqual({ w: 320, h: 180 })
    expect(frameSize(2560, 1440)).toEqual({ w: 320, h: 180 })
  })
  it('caps a tall frame at 240 high, narrowing it to keep the shape', () => {
    expect(frameSize(1000, 1000)).toEqual({ w: 240, h: 240 })
    expect(frameSize(100, 1000)).toEqual({ w: 24, h: 240 })
  })
  it('a 4:3 screen fits both limits exactly', () => {
    expect(frameSize(1600, 1200)).toEqual({ w: 320, h: 240 })
  })
  it('never enlarges a small frame', () => {
    expect(frameSize(200, 100)).toEqual({ w: 200, h: 100 })
    expect(frameSize(320, 240)).toEqual({ w: 320, h: 240 })
  })
  it('never answers zero', () => {
    expect(frameSize(10000, 1)).toEqual({ w: 320, h: 1 })
  })
})
