/*
 * The wait for a phone's conversation to have slid away, before what is under
 * it may change: sooner, and the leaving screen changes in mid slide.
 */
export function createPopWait(follow: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  return {
    /** `up`: a conversation is on screen. */
    changed(up: boolean): void {
      stop()
      if (!up) timer = setTimeout(() => { timer = undefined; follow() }, ms)
    },
    /** One is still on its way off. */
    leaving: (): boolean => timer !== undefined,
    stop,
  }
}
