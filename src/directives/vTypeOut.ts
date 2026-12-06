/**
 * v-type-out="on": a message's rendered text types itself out (owner-approved
 * M-01). Runs once, when the element mounts with `on` true.
 *
 * It reveals, it does not refill: the whole message is laid out from the first
 * frame, every character (and every emoji image or other childless element)
 * starts invisible, and they appear in order (src/motion/typing.ts timing).
 * So the row has its final height at once (nothing grows below the fold) and
 * a mention or code pill appears with its first character, not before it.
 * A 1px cursor is drawn over the text after the last revealed character,
 * blinks three times once the line is done and goes (my pick: the card blinks
 * forever, which on a list would leave a cursor on every recent message).
 *
 * Screen readers get the whole text at once: the typing copy is aria-hidden
 * and a visually hidden copy carries the words until the typing ends.
 *
 * Timed on animation frames, so a hidden tab pauses it rather than racing on.
 * If the message is edited mid-way (v-html replaces the contents), it stops.
 */
import type { Directive } from 'vue'
import { graphemes, typeDelays } from '@/motion/typing'

type State = { stop: () => void }
interface TypeEl extends HTMLElement { __typeOut?: State }

const BLINKS_MS = 3000

function start(el: TypeEl) {
  const vis = document.createElement('span')
  vis.setAttribute('aria-hidden', 'true')
  while (el.firstChild) vis.appendChild(el.firstChild)
  const sr = document.createElement('span')
  sr.className = 'sr-only'
  sr.textContent = vis.textContent ?? ''

  // Units in reading order; each text node split into one span per character.
  const units: HTMLElement[] = []
  const hidden: [HTMLElement, string][] = []
  const splits: [Text, HTMLElement[]][] = []
  const hide = (n: HTMLElement) => { hidden.push([n, n.style.visibility]); n.style.visibility = 'hidden' }
  const visit = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child as Text
        if (!text.data) continue
        const spans = graphemes(text.data).map(g => {
          const s = document.createElement('span')
          s.textContent = g
          s.style.visibility = 'hidden'
          return s
        })
        text.replaceWith(...spans)
        splits.push([text, spans])
        units.push(...spans)
      } else if (child instanceof HTMLElement) {
        hide(child)
        if (child.childNodes.length) visit(child)
        else units.push(child)
      }
    }
  }
  visit(vis)
  if (!units.length) { restore(); el.append(...Array.from(vis.childNodes)); return }
  const delays = typeDelays(units.length)

  const cursor = document.createElement('span')
  cursor.className = 'type-cursor'
  cursor.style.position = 'absolute'
  const prevPosition = el.style.position
  el.style.position = 'relative'
  el.append(sr, vis, cursor)

  function restore() {
    for (const [text, spans] of splits) { spans[0]?.before(text); spans.forEach(s => s.remove()) }
    for (const [n, v] of hidden) n.style.visibility = v
  }
  const reveal = (u: HTMLElement) => {
    u.style.visibility = 'visible'
    // Its boxes (a mention pill, a code span) appear with their first unit.
    for (let a = u.parentElement; a && a !== vis; a = a.parentElement) {
      const rec = hidden.find(([n]) => n === a)
      if (rec && a.style.visibility === 'hidden') a.style.visibility = rec[1]
    }
  }
  const placeCursor = (u: HTMLElement) => {
    const r = u.getBoundingClientRect(), p = el.getBoundingClientRect()
    cursor.style.left = `${r.right - p.left}px`
    cursor.style.top = `${r.top - p.top}px`
    cursor.style.height = `${r.height}px`
  }
  placeCursor(units[0])
  cursor.style.left = `${units[0].getBoundingClientRect().left - el.getBoundingClientRect().left}px`

  let raf = 0
  let blink: ReturnType<typeof setTimeout> | undefined
  let i = 0
  const t0 = performance.now()
  const finish = () => {
    restore()
    // Hand the words back to the paragraph; the cursor stays to blink.
    el.replaceChildren(...Array.from(vis.childNodes), cursor)
    cursor.classList.add('done')
    blink = setTimeout(() => { cursor.remove(); el.style.position = prevPosition }, BLINKS_MS)
  }
  const frame = (now: number) => {
    if (!el.contains(vis)) { el.style.position = prevPosition; return } // replaced by an edit
    let last: HTMLElement | null = null
    while (i < units.length && delays[i] <= now - t0) { last = units[i++]; reveal(last) }
    if (last) placeCursor(last)
    if (i < units.length) raf = requestAnimationFrame(frame)
    else finish()
  }
  raf = requestAnimationFrame(frame)
  el.__typeOut = {
    stop: () => {
      cancelAnimationFrame(raf)
      clearTimeout(blink)
      if (el.contains(vis)) {
        restore()
        el.replaceChildren(...Array.from(vis.childNodes))
      }
      cursor.remove()
      el.style.position = prevPosition
    },
  }
}

export const vTypeOut: Directive<TypeEl, boolean | undefined> = {
  mounted(el, b) { if (b.value) start(el) },
  beforeUnmount(el) { el.__typeOut?.stop() },
}
