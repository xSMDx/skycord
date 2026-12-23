/**
 * A small burst of particles from an element (owner-approved K-01, animate-ui's
 * Icon Button): six 4px dots in the element's colour fly 30px out, 50ms apart,
 * fading over 0.8s. For moments like reacting (my pick: adding a reaction).
 * Nothing under Off motion or the OS setting; Reduced keeps it, halved.
 *
 * Use `burst(el)` from code, or `v-burst` to burst on every click.
 */
import type { Directive } from 'vue'
import { motionMode } from '@/motion/mode'

const COUNT = 6
const DISTANCE = 30
const DURATION = 800
const STAGGER = 50
const SIZE = 4

export function burst(el: Element) {
  if (motionMode().snap) return
  const m = motionMode()
  const r = el.getBoundingClientRect()
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2
  const color = getComputedStyle(el).color
  for (let i = 0; i < COUNT; i++) {
    const a = (i / COUNT) * Math.PI * 2 - Math.PI / 2
    const dot = document.createElement('span')
    dot.setAttribute('aria-hidden', 'true')
    Object.assign(dot.style, {
      position: 'fixed', left: `${cx - SIZE / 2}px`, top: `${cy - SIZE / 2}px`,
      width: `${SIZE}px`, height: `${SIZE}px`, borderRadius: '50%',
      background: color, pointerEvents: 'none', zIndex: '10001',
    })
    document.body.appendChild(dot)
    dot.animate(
      [{ transform: 'translate(0, 0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * DISTANCE}px, ${Math.sin(a) * DISTANCE}px) scale(.4)`, opacity: 0 }],
      { duration: DURATION * m.timeScale, delay: i * STAGGER * m.timeScale, easing: 'ease-out', fill: 'both' },
    ).finished.then(() => dot.remove(), () => dot.remove())
  }
}

export const vBurst: Directive<HTMLElement> = {
  mounted(el) { el.addEventListener('click', () => burst(el)) },
}
