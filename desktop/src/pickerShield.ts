/**
 * The shield on the server picker: a quick way to change how Skycord connects when
 * a server will not load (a VPN in the way, a system proxy that cannot be reached).
 * Its icon shows the state; pressing it opens a small panel with the system-proxy
 * switch and the adapter list. Windows only: without `skycordPicker.network` the
 * button stays hidden.
 *
 * A classic script, like pickerPage.js: it cannot import, so the pure mapping from
 * state to icon is left on the global as `shieldState`, where a test can reach it.
 * The choices themselves are the main process's: this page asks and shows what it
 * answers, and the main process checks every call.
 */
(() => {
  interface View {
    adapters: { name: string; address: string }[]
    saved: { adapter: string | null; systemProxy: boolean }
    inForce: { adapter: string | null; address: string | null; systemProxy: boolean; missing: string | null }
    health: { failures: number; lastCode: string | null }
  }
  type Kind = 'system' | 'direct' | 'adapter' | 'warn'

  const shieldState = (v: View): { kind: Kind; label: string } => {
    const f = v.inForce
    if (f.missing) return { kind: 'warn', label: `${f.missing} isn’t available, so Skycord is using Automatic` }
    if (f.adapter) {
      if (v.health.failures > 0) return { kind: 'warn', label: `Connections through ${f.adapter} are failing` }
      return { kind: 'adapter', label: `Connecting through ${f.adapter}` }
    }
    return f.systemProxy
      ? { kind: 'system', label: 'Connection: Windows decides, system proxy followed' }
      : { kind: 'direct', label: 'Connection: Windows decides, system proxy skipped' }
  }
  ;(globalThis as unknown as { shieldState: typeof shieldState }).shieldState = shieldState

  if (typeof document === 'undefined') return

  interface Api {
    network: { open(): Promise<void>; state(): Promise<View | null>; save(n: { adapter: string | null; systemProxy: boolean }): Promise<View | null> } | null
  }
  const api = (window as unknown as { skycordPicker: Api }).skycordPicker
  const net = api?.network
  if (!net) return

  const SHIELD = '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'
  const MARK: Record<Kind, string> = {
    system: '',
    direct: '<path d="m2 2 20 20"/>',
    adapter: '<path d="m9 12 2 2 4-4"/>',
    warn: '<path d="M12 8v4"/><path d="M12 16h.01"/>',
  }
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // The owner's springs, sampled into CSS easing (same as the Network window): 500/40 for the surface
  // that follows the pointer and the choice, 550/30 for a press's release, 300/25 for the switch knob.
  const springCurve = (stiffness: number, damping: number) => {
    const w0 = Math.sqrt(stiffness), z = damping / (2 * Math.sqrt(stiffness))
    const T = Math.min(3, z < 0.999 ? Math.log(500) / (z * w0) : 9 / w0)
    const x = (t: number) => {
      if (z < 0.999) { const wd = w0 * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)) }
      return 1 - Math.exp(-w0 * t) * (1 + w0 * t)
    }
    const pts = Array.from({ length: 65 }, (_, i) => (i === 64 ? 1 : x((i / 64) * T)))
    return { duration: Math.round(T * 1000), easing: `linear(${pts.map(v => +v.toFixed(4)).join(', ')})` }
  }
  const GLIDE = springCurve(500, 40)
  const RELEASE = springCurve(550, 30)
  const KNOB = springCurve(300, 25)
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const text = (tag: string, cls: string | null, value: string) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    e.textContent = value
    return e
  }

  let view: View | null = null
  let busy = false
  let isOpen = false
  // Where things were last drawn, so a repaint glides from there instead of jumping.
  let lastSelTop: number | null = null
  let lastHoverTop: number | null = null
  let lastProxyOn: boolean | null = null

  const paintIcon = () => {
    if (!view) return
    const s = shieldState(view)
    const btn = $('shield')
    btn.dataset.kind = s.kind
    btn.setAttribute('aria-label', s.label)
    btn.title = s.label
    btn.querySelector('svg')!.innerHTML = SHIELD + MARK[s.kind]
  }

  const save = async (next: { adapter: string | null; systemProxy: boolean }) => {
    if (busy) return
    busy = true
    try { const v = await net.save(next); if (v) { view = v; paintIcon(); if (isOpen) paintPanel() } } finally { busy = false }
  }

  const paintPanel = () => {
    if (!view) return
    const v = view
    const panel = $('shield-pop')
    const adapterChosen = !!v.inForce.adapter
    const proxyOn = v.saved.systemProxy && !adapterChosen

    const sw = document.createElement('button')
    sw.type = 'button'; sw.className = 'sw'; sw.setAttribute('role', 'switch')
    sw.setAttribute('aria-checked', String(proxyOn)); sw.setAttribute('aria-disabled', String(adapterChosen))
    sw.setAttribute('aria-labelledby', 'shield-proxy-label')
    const knob = Object.assign(document.createElement('span'), { className: 'knob' })
    sw.append(knob)
    if (lastProxyOn !== null && lastProxyOn !== proxyOn && !reduced()) {
      knob.animate([{ transform: `translateX(${proxyOn ? -20 : 20}px)` }, { transform: 'translateX(0)' }], KNOB)
    }
    lastProxyOn = proxyOn
    sw.addEventListener('click', () => { if (!adapterChosen) void save({ adapter: v.saved.adapter, systemProxy: !v.saved.systemProxy }) })

    const proxyRow = document.createElement('div'); proxyRow.className = 'srow'
    const what = document.createElement('div')
    what.append(Object.assign(text('strong', null, 'Use the Windows system proxy'), { id: 'shield-proxy-label' }),
      text('span', null, adapterChosen ? 'Not used while an adapter is chosen.' : proxyOn ? 'On: as before. Turn off to connect directly.' : 'Off: Skycord connects directly.'))
    proxyRow.append(what, sw)

    const group = document.createElement('div'); group.className = 'sopts'; group.setAttribute('role', 'radiogroup'); group.setAttribute('aria-label', 'Network adapter')
    const hoverSurface = Object.assign(document.createElement('div'), { className: 'surface hover' })
    const selSurface = Object.assign(document.createElement('div'), { className: 'surface sel' })
    group.append(hoverSurface, selSurface)
    let hoverTimer: ReturnType<typeof setTimeout> | null = null
    const glideTo = (surface: HTMLElement, row: HTMLElement, from: number | null) => {
      const to = `translateY(${row.offsetTop}px)`
      surface.style.height = `${row.offsetHeight}px`
      surface.style.opacity = '1'
      if (from !== null && from !== row.offsetTop && !reduced()) surface.animate([{ transform: `translateY(${from}px)` }, { transform: to }], GLIDE)
      surface.style.transform = to
    }
    group.addEventListener('pointerleave', () => { hoverTimer = setTimeout(() => { hoverSurface.style.opacity = '0' }, 200) })
    const opt = (name: string | null, title: string, addr: string) => {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'sopt'; b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String(v.saved.adapter === name))
      b.append(text('span', null, title))
      if (addr) b.append(text('small', null, addr))
      b.addEventListener('click', () => { void save({ adapter: name, systemProxy: v.saved.systemProxy }) })
      // One surface follows the pointer from row to row; it fades 200ms after the pointer leaves.
      b.addEventListener('pointerenter', () => {
        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null }
        glideTo(hoverSurface, b, hoverSurface.style.opacity === '1' ? lastHoverTop : null)
        lastHoverTop = b.offsetTop
      })
      return b
    }
    group.append(opt(null, 'Automatic', ''))
    for (const a of v.adapters) group.append(opt(a.name, a.name, a.address))
    if (v.saved.adapter && !v.adapters.some(a => a.name === v.saved.adapter)) group.append(opt(v.saved.adapter, v.saved.adapter, 'not available'))

    const state = shieldState(v)
    const note = text('p', state.kind === 'warn' ? 'snote warn' : 'snote', state.label + (state.kind === 'warn' && v.health.lastCode ? ` (${v.health.lastCode})` : '') + '.')
    const more = text('button', 'btn quiet small', 'More network settings…')
    ;(more as HTMLButtonElement).type = 'button'
    more.addEventListener('click', () => { close(); void net.open() })

    panel.replaceChildren(text('h3', null, 'Connection'), proxyRow, text('div', 'ssect', 'Network adapter'), group, note, more)
    // The chosen row's fill glides from where it was (the panel is in the document by now, so rows have a position).
    const chosen = group.querySelector<HTMLElement>('.sopt[aria-checked="true"]')
    if (chosen && !panel.hidden) { glideTo(selSurface, chosen, lastSelTop); lastSelTop = chosen.offsetTop }
  }

  const open = async () => {
    const v = await net.state().catch(() => null)
    if (!v) return
    view = v; paintIcon()
    const panel = $('shield-pop')
    panel.hidden = false
    isOpen = true
    lastSelTop = null; lastHoverTop = null; lastProxyOn = null
    paintPanel()
    $('shield').setAttribute('aria-expanded', 'true')
    // Grows out of the shield, from a 4px blur (220ms).
    if (!reduced()) panel.animate(
      [{ opacity: 0, transform: 'scale(.9)', filter: 'blur(4px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }],
      { duration: 220, easing: 'cubic-bezier(.215,.61,.355,1)' })
    panel.querySelector<HTMLElement>('.sopt[aria-checked="true"]')?.focus()
  }
  const close = () => {
    if (!isOpen) return
    isOpen = false
    $('shield').setAttribute('aria-expanded', 'false')
    const panel = $('shield-pop')
    const done = () => { panel.hidden = true }
    if (reduced()) { done(); return }
    panel.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: 'blur(4px)' }], { duration: 150, easing: 'cubic-bezier(0,0,.58,1)' }).onfinish = done
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const btn = $('shield')
    btn.hidden = false
    // A press lands at once and springs back.
    btn.addEventListener('pointerdown', () => { btn.style.transform = 'scale(.94)' })
    const up = () => { if (btn.style.transform) { btn.style.transform = ''; if (!reduced()) btn.animate([{ transform: 'scale(.94)' }, { transform: 'scale(1)' }], RELEASE) } }
    btn.addEventListener('pointerup', up); btn.addEventListener('pointerleave', up)
    btn.addEventListener('click', () => { if (isOpen) close(); else void open() })
    document.addEventListener('pointerdown', e => {
      if (isOpen && !(e.target as Element).closest('#shield-pop, #shield')) close()
    })
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen) { close(); btn.focus() } })
    view = await net.state()
    paintIcon()
    // The icon follows the state when it changes underneath: an adapter going, connections failing.
    setInterval(async () => { if (busy) return; const v = await net.state().catch(() => null); if (v) { view = v; paintIcon(); if (isOpen) paintPanel() } }, 5000)
  })
})()
