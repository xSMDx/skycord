import { nextTick, watch, type Ref } from 'vue'

/**
 * Keeps the keyboard inside a dialog while its request runs.
 *
 * The pressed button is disabled for that time, and a browser drops the focus
 * of a disabled button to the page. From there Escape no longer reaches the
 * dialog: it closed Server Settings underneath and left the dialog up. So the
 * dialog itself holds focus meanwhile, and the button gets it back if the
 * dialog is still there afterwards, which means it did not work.
 */
export const useBusyFocus = (busy: () => boolean | undefined, button: Ref<HTMLElement | null>): void => {
  let shell: HTMLElement | null = null
  watch(busy, now => {
    if (now) {
      shell = button.value?.closest<HTMLElement>('[role="dialog"]') ?? null
      shell?.focus({ preventScroll: true })
    } else {
      void nextTick(() => {
        // Only if it was not moved on purpose since.
        if (document.activeElement === shell || document.activeElement === document.body) button.value?.focus()
      })
    }
  }, { flush: 'pre' })
}
