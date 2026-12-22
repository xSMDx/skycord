/**
 * The colour wash at the top of a channel card (owner's pick tint=A): about
 * 18% of the cover's main colour, fading into the card surface. Pixels in, a
 * colour or null out, and the cap that keeps the card's text readable. The
 * canvas and the DOM are useCoverTint's.
 */
export type Rgb = [number, number, number]

/** How strong the wash is at its top (the picks page's value). */
export const TINT_ALPHA = 0.18
/** Below this relative luminance (about #303030) a cover has no colour worth showing. */
const NEAR_BLACK = 0.03
const MIN_CONTRAST = 4.5

const luminance = (c: Rgb): number => {
  const [r, g, b] = c.map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const contrast = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** The cover's most common colour (RGBA in), or null for nothing visible or near-black. */
export const coverTint = (data: Uint8ClampedArray): Rgb | null => {
  const buckets = new Map<number, { n: number; sum: Rgb }>()
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5)
    let b = buckets.get(key)
    if (!b) buckets.set(key, b = { n: 0, sum: [0, 0, 0] })
    b.n++
    for (let k = 0; k < 3; k++) b.sum[k] += data[i + k]
  }
  let top: { n: number; sum: Rgb } | null = null
  for (const b of buckets.values()) if (!top || b.n > top.n) top = b
  if (!top) return null
  const main = top.sum.map(v => Math.round(v / top!.n)) as Rgb
  return luminance(main) < NEAR_BLACK ? null : main
}

/** Text on its own translucent fill, lying over the wash (the Listening button). */
export interface Filled { ink: Rgb; fill: Rgb; alpha: number }

const mix = (top: Rgb, under: Rgb, alpha: number): Rgb => top.map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb

/**
 * The colour, moved toward the surface only as far as it takes for `ink`, and
 * a filled button's own text, to read at 4.5:1 on the strongest part of the
 * wash. Null when the surface itself does not reach that for `ink`: then no
 * wash is the honest answer. A button already below 4.5:1 without the wash is
 * left out, since removing the wash would not mend it.
 */
export const capTint = (tint: Rgb, surface: Rgb, ink: Rgb, filled?: Filled): Rgb | null => {
  if (contrast(ink, surface) < MIN_CONTRAST) return null
  const reads = (f: Filled, under: Rgb): boolean => contrast(f.ink, mix(f.fill, under, f.alpha)) >= MIN_CONTRAST
  const button = filled && reads(filled, surface) ? filled : null
  for (let step = 0; step <= 50; step++) {
    const t = step / 50
    const c = tint.map((v, i) => Math.round(v + (surface[i] - v) * t)) as Rgb
    const under = mix(c, surface, TINT_ALPHA)
    if (contrast(ink, under) >= MIN_CONTRAST && (!button || reads(button, under))) return c
  }
  return null
}

/** `#rrggbb` or an opaque `rgb()`, as the tokens and computed styles write them. */
export const parseColor = (text: string): Rgb | null => {
  const s = text.trim()
  const hex = /^#([0-9a-f]{6})$/i.exec(s)
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb
  const m = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(s)
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** .18 at the top, .07 at 61% (120 of the picks page's 196px), nothing at the bottom. */
export const tintImage = ([r, g, b]: Rgb): string => {
  const at = (a: number): string => `rgba(${r}, ${g}, ${b}, ${a})`
  return `linear-gradient(180deg, ${at(TINT_ALPHA)} 0, ${at(0.07)} 61%, ${at(0)} 100%)`
}
