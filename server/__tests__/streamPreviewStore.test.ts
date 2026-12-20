/**
 * The latest preview picture of each stream, in memory. Pure: the clock comes
 * in, so every rule is checked without a server. The routes and what clears a
 * picture are in streamPreview.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { StreamPreviews, isJpeg, PREVIEW_MAX_BYTES, PREVIEW_MIN_GAP_MS } from '../utils/streamPreviews'

const jpeg = (...tail: number[]) => Buffer.from([0xff, 0xd8, 0xff, ...tail])

describe('isJpeg', () => {
  it('knows a JPEG by its first three bytes', () => {
    expect(isJpeg(jpeg(0xe0, 0x00))).toBe(true)
    expect(isJpeg(jpeg())).toBe(true)
  })
  it('refuses anything else, however it is labelled', () => {
    expect(isJpeg(Buffer.from('<svg onload="x()"/>'))).toBe(false)
    expect(isJpeg(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false) // a PNG
    expect(isJpeg(Buffer.from([0xff, 0xd8]))).toBe(false)             // too short to say
    expect(isJpeg(Buffer.alloc(0))).toBe(false)
  })
})

describe('the limits', () => {
  it('a picture is at most 48 KB, and one comes in at most every five seconds', () => {
    expect(PREVIEW_MAX_BYTES).toBe(48 * 1024)
    expect(PREVIEW_MIN_GAP_MS).toBe(5000)
  })
})

describe('allowUpload', () => {
  it('lets the first through, holds the rest for five seconds, then lets one through again', () => {
    const p = new StreamPreviews()
    expect(p.allowUpload('u1', 1_000)).toBe(true)
    expect(p.allowUpload('u1', 3_000)).toBe(false)
    expect(p.allowUpload('u1', 5_999)).toBe(false)
    expect(p.allowUpload('u1', 6_000)).toBe(true)
  })
  it('counts each person on their own', () => {
    const p = new StreamPreviews()
    expect(p.allowUpload('u1', 1_000)).toBe(true)
    expect(p.allowUpload('u2', 1_001)).toBe(true)
  })
  it('a refused attempt does not push the next one back', () => {
    const p = new StreamPreviews()
    p.allowUpload('u1', 1_000)
    p.allowUpload('u1', 5_000)
    expect(p.allowUpload('u1', 6_000)).toBe(true)
  })
})

describe('keeping the pictures', () => {
  it('gives back what was put, and when', () => {
    const p = new StreamPreviews()
    const b = jpeg(1, 2, 3)
    p.put('voice:a', 'u1', b, 42)
    expect(p.get('voice:a', 'u1')).toEqual({ bytes: b, at: 42 })
  })
  it('keeps only the latest picture of a stream', () => {
    const p = new StreamPreviews()
    p.put('voice:a', 'u1', jpeg(1), 1)
    p.put('voice:a', 'u1', jpeg(2), 2)
    expect(p.get('voice:a', 'u1')?.bytes).toEqual(jpeg(2))
  })
  it('keeps each sharer and each room apart', () => {
    const p = new StreamPreviews()
    p.put('voice:a', 'u1', jpeg(1), 1)
    p.put('voice:a', 'u2', jpeg(2), 1)
    p.put('voice:b', 'u1', jpeg(3), 1)
    expect(p.get('voice:a', 'u1')?.bytes).toEqual(jpeg(1))
    expect(p.get('voice:a', 'u2')?.bytes).toEqual(jpeg(2))
    expect(p.get('voice:b', 'u1')?.bytes).toEqual(jpeg(3))
  })
  it('has nothing for a stream it never saw', () => {
    const p = new StreamPreviews()
    expect(p.get('voice:a', 'u1')).toBeNull()
  })
  it('drops one sharer and leaves the others', () => {
    const p = new StreamPreviews()
    p.put('voice:a', 'u1', jpeg(1), 1)
    p.put('voice:a', 'u2', jpeg(2), 1)
    p.drop('voice:a', 'u1')
    expect(p.get('voice:a', 'u1')).toBeNull()
    expect(p.get('voice:a', 'u2')).not.toBeNull()
  })
  it('forgets a whole room at once', () => {
    const p = new StreamPreviews()
    p.put('voice:a', 'u1', jpeg(1), 1)
    p.put('voice:a', 'u2', jpeg(2), 1)
    p.put('voice:b', 'u1', jpeg(3), 1)
    p.forgetRoom('voice:a')
    expect(p.get('voice:a', 'u1')).toBeNull()
    expect(p.get('voice:a', 'u2')).toBeNull()
    expect(p.get('voice:b', 'u1')).not.toBeNull()
  })
  it('dropping what is not there is fine', () => {
    const p = new StreamPreviews()
    expect(() => { p.drop('voice:a', 'u1'); p.forgetRoom('voice:a') }).not.toThrow()
  })
  it('leaves nothing behind once a person is dropped, gate included', () => {
    const p = new StreamPreviews()
    p.allowUpload('u1', 1_000)
    p.put('voice:a', 'u1', jpeg(1), 1_000)
    p.drop('voice:a', 'u1')
    // A fresh share starts fresh: its first picture is not held back by the last share's gap.
    expect(p.allowUpload('u1', 1_500)).toBe(true)
  })
})
