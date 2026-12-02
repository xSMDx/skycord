/**
 * v-type-out="on": a message's rendered text types itself out (owner-approved
 * M-01). Runs once, when the element mounts with `on` true. The formatting is
 * kept: the text nodes of the rendered HTML fill in order, one character at a
 * time (src/motion/typing.ts), behind a 1px cursor that blinks three times
 * once the line is done and then goes (my pick: the card blinks forever, which
 * on a list would leave a cursor on every recent message).
 *
 * Screen readers get the whole text at once: the typing copy is aria-hidden
 * and a visually hidden copy carries the words until the typing ends.
 *
 * Timed on animation frames, so a hidden tab pauses it rather than racing on.
 * If the message is edited mid-way (v-html replaces the contents), it stops.
 */
import type { Directive } from 'vue'
import { revealSteps, typeDelays } from '@/motion/typing'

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

  const nodes: Text[] = []
  const walk = document.createTreeWalker(vis, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text)
  const steps = revealSteps(nodes.map(n => n.data))
  if (!steps.length) { el.append(...Array.from(vis.childNodes)); return }
  const delays = typeDelays(steps.length)
  nodes.forEach(n => { n.data = '' })

  const cursor = document.createElement('span')
  cursor.className = 'type-cursor'
  vis.appendChild(cursor)
  el.append(sr, vis)

  let raf = 0
  let blink: ReturnType<typeof setTimeout> | undefined
  let i = 0
  const t0 = performance.now()
  const finish = () => {
    // Hand the words back to the paragraph; the cursor stays to blink.
    el.replaceChildren(...Array.from(vis.childNodes))
    cursor.classList.add('done')
    blink = setTimeout(() => cursor.remove(), BLINKS_MS)
  }
  const frame = (now: number) => {
    if (!el.contains(vis)) return // replaced by an edit
    while (i < steps.length && delays[i] <= now - t0) {
      const [node, text] = steps[i++]
      nodes[node].data = text
    }
    if (i < steps.length) raf = requestAnimationFrame(frame)
    else finish()
  }
  raf = requestAnimationFrame(frame)
  el.__typeOut = {
    stop: () => {
      cancelAnimationFrame(raf)
      clearTimeout(blink)
      if (el.contains(vis)) {
        steps.forEach(([node, text]) => { nodes[node].data = text })
        el.replaceChildren(...Array.from(vis.childNodes))
      }
      cursor.remove()
    },
  }
}

export const vTypeOut: Directive<TypeEl, boolean | undefined> = {
  mounted(el, b) { if (b.value) start(el) },
  beforeUnmount(el) { el.__typeOut?.stop() },
}
