/**
 * One frame of a screen share as a small JPEG, for the preview picture.
 *
 * DOM-bound and thin, so it is not unit-tested; the schedule around it is
 * (streamSnapshot.ts). Any failure answers null: a missing preview is a card
 * without a picture, never an error.
 */

/** The picture is at most this big, aspect kept: a card shows it at a fraction of this. */
export const FRAME_MAX_W = 320
export const FRAME_MAX_H = 240
/** The server takes up to 48 KB. First try at .6; if a busy screen comes out larger, once more lower. */
const QUALITY = [0.6, 0.35] as const
const SERVER_MAX = 48 * 1024

/** The size to draw a w×h frame at: no wider than 320, no taller than 240, never enlarged. */
export const frameSize = (w: number, h: number): { w: number; h: number } => {
  const k = Math.min(1, FRAME_MAX_W / w, FRAME_MAX_H / h)
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>(resolve => canvas.toBlob(b => resolve(b), 'image/jpeg', quality))

/** A frame from the track through ImageCapture, where the browser has it. */
const grab = async (track: MediaStreamTrack): Promise<{ source: CanvasImageSource; w: number; h: number; done: () => void } | null> => {
  const IC = (globalThis as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> } }).ImageCapture
  if (!IC) return null
  const bmp = await new IC(track).grabFrame()
  return { source: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close?.() }
}

/** A frame from a throwaway <video> fed by the track, for browsers without ImageCapture. */
const viaVideo = async (track: MediaStreamTrack): Promise<{ source: CanvasImageSource; w: number; h: number; done: () => void } | null> => {
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.srcObject = new MediaStream([track])
  const done = () => { v.pause(); v.srcObject = null }
  try {
    await Promise.race([
      v.play(),
      new Promise((_, no) => setTimeout(() => no(new Error('no frame')), 1500)),
    ])
    if (v.readyState < 2) await new Promise<void>(res => { v.onloadeddata = () => res(); setTimeout(res, 500) })
    if (!v.videoWidth || !v.videoHeight) { done(); return null }
    return { source: v, w: v.videoWidth, h: v.videoHeight, done }
  } catch {
    done()
    return null
  }
}

export const captureFrame = async (track: MediaStreamTrack): Promise<Blob | null> => {
  let frame: Awaited<ReturnType<typeof grab>> = null
  try {
    if (track.readyState !== 'live') return null
    frame = (await grab(track).catch(() => null)) ?? await viaVideo(track)
    if (!frame || !frame.w || !frame.h) return null
    const { w, h } = frameSize(frame.w, frame.h)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(frame.source, 0, 0, w, h)
    for (const q of QUALITY) {
      const blob = await toJpeg(canvas, q)
      if (blob && blob.size <= SERVER_MAX) return blob
    }
    return null
  } catch {
    return null
  } finally {
    frame?.done()
  }
}
