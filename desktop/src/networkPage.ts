/**
 * The Network window's page: which adapter Skycord's connections leave from, and
 * whether it follows the Windows system proxy.
 *
 * It lives here, in the shell's own window, and not in the web client, because
 * the client is a server's page: nothing that page can call may switch the proxy
 * off or read the adapters and addresses on this machine. It reaches the main
 * process only through `skycordNetwork`, and the main process checks every call.
 *
 * Motion (the owner's taste, see the skill): one surface glides to the hovered
 * row (500/40) and one to the chosen row; a press lands at once and springs back
 * (550/30); the switch knob glides on 300/25. All of it is off under reduced motion.
 */
(() => {
  const params = new URLSearchParams(location.search)
  document.documentElement.dataset.theme = params.get('theme') === 'light' ? 'light' : 'dark'

  interface View {
    adapters: { name: string; address: string }[]
    saved: { adapter: string | null; systemProxy: boolean }
    inForce: { adapter: string | null; address: string | null; systemProxy: boolean; missing: string | null }
    health: { failures: number; lastCode: string | null }
  }
  interface Api {
    state(): Promise<View | null>
    save(next: { adapter: string | null; systemProxy: boolean }): Promise<View | null>
    close(): Promise<void>
  }
  const api = (window as unknown as { skycordNetwork: Api }).skycordNetwork

  // ── springs, as WAAPI easing (the palette's analytic spring, sampled) ──
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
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
  const GLIDE = springCurve(500, 40)   // shared surface
  const RELEASE = springCurve(550, 30) // press release
  const KNOB = springCurve(300, 25)    // switch

  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const text = (tag: string, cls: string | null, value: string) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    e.textContent = value
    return e
  }

  let view: View | null = null
  let busy = false
  let last = ''

  // The two surfaces, created once; the list's rows come and go around them.
  const hover = document.createElement('div'); hover.className = 'surface hover'
  const sel = document.createElement('div'); sel.className = 'surface sel'

  const place = (surface: HTMLElement, row: HTMLElement | null, animate: boolean) => {
    if (!row) { surface.style.opacity = '0'; return }
    const to = `translateY(${row.offsetTop}px)`
    const wasHidden = surface.style.opacity !== '1'
    surface.style.height = `${row.offsetHeight}px`
    surface.style.opacity = '1'
    if (animate && !wasHidden && !reduced()) {
      const from = surface.style.transform || to
      surface.animate([{ transform: from }, { transform: to }], { duration: GLIDE.duration, easing: GLIDE.easing })
    }
    surface.style.transform = to
  }

  let hoverTimer: ReturnType<typeof setTimeout> | null = null
  const showHover = (row: HTMLElement | null) => {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null }
    if (row) { place(hover, row, true); return }
    // Leaves 200ms after the pointer does, and fades.
    hoverTimer = setTimeout(() => { hover.style.opacity = '0' }, 200)
  }

  /** A press lands at once; the release springs back. */
  const pressable = (node: HTMLElement, depth = 0.97) => {
    node.addEventListener('pointerdown', () => { node.getAnimations().forEach(a => a.cancel()); node.style.transform = `scale(${depth})` })
    const up = () => {
      if (!node.style.transform) return
      node.style.transform = ''
      if (!reduced()) node.animate([{ transform: `scale(${depth})` }, { transform: 'scale(1)' }], { duration: RELEASE.duration, easing: RELEASE.easing })
    }
    node.addEventListener('pointerup', up)
    node.addEventListener('pointerleave', up)
  }

  const rows = (): HTMLElement[] => [...el('list').querySelectorAll<HTMLElement>('.opt')]
  const chosenRow = () => rows().find(r => r.getAttribute('aria-checked') === 'true') ?? null

  const choose = async (adapter: string | null) => {
    if (busy || !view) return
    busy = true
    try {
      const next = await api.save({ adapter, systemProxy: view.saved.systemProxy })
      if (next) render(next, true)
    } finally { busy = false }
  }
  const setProxy = async (on: boolean) => {
    if (busy || !view) return
    busy = true
    try {
      const next = await api.save({ adapter: view.saved.adapter, systemProxy: on })
      if (next) render(next, true)
    } finally { busy = false }
  }

  const status = (v: View) => {
    const box = el('status')
    box.replaceChildren()
    box.classList.remove('warn')
    const f = v.inForce
    if (f.missing) {
      box.classList.add('warn')
      box.append(
        text('b', null, f.missing),
        document.createTextNode(` isn’t available right now, so Skycord is using Automatic. It goes back to ${f.missing} when it returns.`),
      )
      return
    }
    if (f.adapter) {
      box.append(document.createTextNode('Skycord’s connections leave from '), text('b', null, f.adapter), document.createTextNode(` (${f.address}). The Windows proxy is not used.`))
      if (v.health.failures > 0) {
        box.classList.add('warn')
        box.append(document.createTextNode(` ${v.health.failures} connection${v.health.failures === 1 ? '' : 's'} through it failed in the last minute${v.health.lastCode ? ` (${v.health.lastCode})` : ''}. If Skycord won’t load, go back to Automatic.`))
      }
      return
    }
    box.append(document.createTextNode(f.systemProxy
      ? 'Automatic: Windows chooses the network, and the Windows system proxy is followed.'
      : 'Automatic: Windows chooses the network, and the system proxy is ignored — Skycord connects directly.'))
  }

  const render = (v: View, animate: boolean) => {
    view = v
    const key = JSON.stringify(v)
    if (key === last) return
    last = key

    const focused = document.activeElement?.getAttribute('data-name')
    const list = el('list')
    const mk = (name: string | null, title: string, meta: string, address: string) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'opt'
      b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String((v.saved.adapter ?? null) === name))
      b.dataset.name = name ?? ''
      const left = document.createElement('span')
      left.append(text('strong', null, title), text('span', 'meta', meta))
      b.append(left)
      if (address) b.append(text('span', 'addr', address))
      b.addEventListener('click', () => { void choose(name) })
      b.addEventListener('pointerenter', e => { if ((e as PointerEvent).pointerType !== 'touch') showHover(b) })
      pressable(b)
      return b
    }
    const items = [mk(null, 'Automatic', 'Windows decides', '')]
    for (const a of v.adapters) items.push(mk(a.name, a.name, 'IPv4', a.address))
    // The adapter that was chosen but is gone stays on the list, so the choice is still visible.
    if (v.saved.adapter && !v.adapters.some(a => a.name === v.saved.adapter)) {
      items.push(mk(v.saved.adapter, v.saved.adapter, 'Not available right now', ''))
    }
    list.replaceChildren(hover, sel, ...items)
    list.onpointerleave = () => showHover(null)
    if (v.adapters.length === 0) list.append(text('p', 'empty', 'No other network adapters are connected.'))
    if (focused !== undefined && focused !== null) list.querySelector<HTMLElement>(`[data-name="${CSS.escape(focused)}"]`)?.focus()
    // Roving tabindex: the chosen row is the one Tab lands on.
    const chosen = chosenRow()
    rows().forEach(r => { r.tabIndex = r === (chosen ?? rows()[0]) ? 0 : -1 })
    place(sel, chosen, animate)

    // The proxy switch. With an adapter chosen the proxy is not in play at all, and it says so.
    const sw = el('proxy')
    const adapterChosen = !!v.inForce.adapter
    // With an adapter in force the proxy is not in play, so the switch shows off (the saved choice is kept for later).
    const proxyOn = v.saved.systemProxy && !adapterChosen
    sw.setAttribute('aria-checked', String(proxyOn))
    sw.setAttribute('aria-disabled', String(adapterChosen))
    el('proxy-note').textContent = adapterChosen
      ? 'Not used while an adapter is chosen: its connections go direct.'
      : v.saved.systemProxy ? 'On: follow the proxy set in Windows, as before. Off: connect directly.' : 'Off: Skycord connects directly, whatever Windows says.'
    const knob = el('knob')
    const x = proxyOn ? 23 : 3
    const from = knob.style.left || `${x}px`
    knob.style.left = `${x}px`
    if (animate && !reduced() && from !== `${x}px`) knob.animate([{ transform: `translateX(${parseFloat(from) - x}px)` }, { transform: 'translateX(0)' }], KNOB)

    el('auto').hidden = !(v.saved.adapter || !v.saved.systemProxy)
    status(v)
  }

  const poll = async () => { if (!busy) { const v = await api.state().catch(() => null); if (v) render(v, true) } }

  document.addEventListener('DOMContentLoaded', async () => {
    pressable(el('close'), 0.94)
    el('close').addEventListener('click', () => { void api.close() })
    document.addEventListener('keydown', e => { if (e.key === 'Escape') void api.close() })
    const sw = el('proxy')
    pressable(sw, 0.97)
    sw.addEventListener('click', () => { if (sw.getAttribute('aria-disabled') !== 'true') void setProxy(sw.getAttribute('aria-checked') !== 'true') })
    el('auto').addEventListener('click', async () => {
      if (busy || !view) return
      busy = true
      try { const next = await api.save({ adapter: null, systemProxy: true }); if (next) render(next, true) } finally { busy = false }
    })
    // Arrow keys move the choice, as in any radio group.
    el('list').addEventListener('keydown', e => {
      const rs = rows()
      const i = rs.indexOf(document.activeElement as HTMLElement)
      if (i < 0 || !['ArrowDown', 'ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const to = rs[(i + (e.key === 'ArrowDown' ? 1 : rs.length - 1)) % rs.length]
      to.focus()
      void choose(to.dataset.name || null)
    })
    const first = await api.state()
    if (first) render(first, false)
    // Adapters come and go, and connections can start failing: look again now and then.
    setInterval(poll, 4000)
  })
})()
