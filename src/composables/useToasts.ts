/**
 * The toast stack (owner-approved O-07, animate-ui's Toast): one stack of at
 * most three, newest in front. Ordinary toasts go after 3.5s; a sticky one
 * (the update notice) waits for an answer. A fourth push drops the oldest
 * toast that is not sticky. The clock holds while the pointer or focus is on
 * the stack, so nothing disappears while it is being read.
 */
import { ref } from 'vue'

export type ToastTone = 'info' | 'success' | 'warn'
export type ToastAction = { label: string; run: () => void; primary?: boolean }
export type Toast = { id: string; text: string; tone: ToastTone; sticky: boolean; actions: ToastAction[]; image: string | null }

export const TOAST_MAX = 3
export const TOAST_MS = 3500

export const toasts = ref<Toast[]>([])

let seq = 0
let paused = false
/** Time left for each ordinary toast, and its running timer. */
const left = new Map<string, number>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const startedAt = new Map<string, number>()

const arm = (id: string) => {
  const ms = left.get(id)
  if (ms === undefined || paused) return
  startedAt.set(id, Date.now())
  timers.set(id, setTimeout(() => dismissToast(id), ms))
}

export function pushToast(
  text: string,
  opts: { tone?: ToastTone; sticky?: boolean; actions?: ToastAction[]; image?: string | null } = {},
): string {
  const t: Toast = { id: `toast-${++seq}`, text, tone: opts.tone ?? 'info', sticky: !!opts.sticky, actions: opts.actions ?? [], image: opts.image ?? null }
  const next = [t, ...toasts.value]
  while (next.length > TOAST_MAX) {
    let drop = -1
    for (let i = next.length - 1; i >= 0; i--) if (!next[i].sticky) { drop = i; break }
    const [gone] = next.splice(drop < 0 ? next.length - 1 : drop, 1)
    forget(gone.id)
  }
  toasts.value = next
  if (!t.sticky) { left.set(t.id, TOAST_MS); arm(t.id) }
  return t.id
}

const forget = (id: string) => {
  const tm = timers.get(id)
  if (tm) clearTimeout(tm)
  timers.delete(id); left.delete(id); startedAt.delete(id)
}

export function dismissToast(id: string) {
  forget(id)
  toasts.value = toasts.value.filter(t => t.id !== id)
}

/** Hold every ordinary toast's clock (true) or let them run on (false). */
export function pauseToasts(on: boolean) {
  if (on === paused) return
  paused = on
  for (const id of left.keys()) {
    if (on) {
      const tm = timers.get(id)
      if (tm) clearTimeout(tm)
      timers.delete(id)
      left.set(id, Math.max(0, (left.get(id) ?? 0) - (Date.now() - (startedAt.get(id) ?? Date.now()))))
    } else arm(id)
  }
}
