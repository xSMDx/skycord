/**
 * Pressing Check again, on its own, for a server that didn't answer.
 *
 * Windows can start Skycord at sign-in before the network is up. The saved
 * server then cannot be reached, and the picker says so. The network usually
 * arrives seconds later, so the picker keeps trying: 2, 4, 8 and 15 seconds
 * apart, then every 30, and stops after 40 tries (about twenty minutes) so a
 * server that is really gone does not keep a window busy for days.
 *
 * A try waits while the person is doing something in the picker (`busy`), and
 * a held try does not count. `stop()` ends it for good: the person has taken
 * over.
 *
 * A classic script, like pickerPage.js, which loads after it: it cannot import,
 * so it leaves `createPickerRetry` on the global. What "try" and "busy" mean is
 * the page's to say; only the timing lives here, where a test can reach it.
 */
(() => {
  const DELAYS_S = [2, 4, 8, 15, 30]
  const MAX_TRIES = 40

  interface Deps {
    /** Check the server and open it when it answers. True once it has. */
    attempt(): Promise<boolean>
    /** The person is editing or confirming something; this is not the time to switch. */
    busy(): boolean
    /** Called once when the last try has missed. */
    giveUp(): void
  }

  const createPickerRetry = (deps: Deps) => {
    let running = false
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const schedule = () => {
      const seconds = DELAYS_S[Math.min(tries, DELAYS_S.length - 1)]
      timer = setTimeout(() => void tick(), seconds * 1000)
    }

    const tick = async () => {
      timer = null
      if (!running) return
      if (deps.busy()) { schedule(); return }
      tries++
      let ok = false
      try { ok = await deps.attempt() } catch { ok = false }
      if (!running) return
      if (ok) { running = false; return }
      if (tries >= MAX_TRIES) { running = false; deps.giveUp(); return }
      schedule()
    }

    return {
      start() {
        if (running) return
        running = true
        tries = 0
        schedule()
      },
      stop() {
        running = false
        if (timer) clearTimeout(timer)
        timer = null
      },
      active: () => running,
    }
  }

  ;(globalThis as unknown as { createPickerRetry: typeof createPickerRetry }).createPickerRetry = createPickerRetry
})()
