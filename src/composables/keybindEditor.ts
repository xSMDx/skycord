/**
 * Recording a key on the Keybinds page. One row records at a time; while it
 * does, every key press belongs to the recorder, so Escape does not close
 * Settings and nothing that is bound fires.
 */
import { reactive, ref } from 'vue'
import {
  KEYBIND_ACTIONS, isTypingKey, readMouse, readPress, refusal, refusalText, sameChord, vkOf,
  type Chord, type KeybindAction,
} from './keybinds'
import { keybindView, loadKeybinds, setKeybind, setRecording } from './useKeybinds'
import { voiceSettings } from './useVoiceSettings'
import { appBridge } from './desktopBridge'

/** Why a bound key does nothing, by the status its listener reports. */
const PROBLEMS: Record<string, string> = {
  taken: 'Another program is using this key, so it does nothing. Pick another.',
  unsupported: "This system can't listen for that key, so it does nothing. Pick another.",
  unavailable: "The app can't listen for keys on this computer, so this keybind does nothing.",
}

const CAPTURE = { capture: true }

export const createKeybindEditor = (target: EventTarget) => {
  const recording = ref<KeybindAction | null>(null)
  /** The last refusal per action, in words; empty when there is none. */
  const errors = reactive(Object.fromEntries(KEYBIND_ACTIONS.map(a => [a.id, ''])) as Record<KeybindAction, string>)

  const eat = (e: Event) => { e.preventDefault(); e.stopPropagation() }

  /** Why this chord cannot go on this action, or '' when it can. */
  const whyNot = (action: KeybindAction, chord: Chord): string => {
    const why = refusal(chord)
    if (why) return refusalText(why)
    const other = KEYBIND_ACTIONS.find(a => a.id !== action && keybindView.binds[a.id] && sameChord(keybindView.binds[a.id]!, chord))
    return other ? refusalText('in-use', other.label) : ''
  }

  /** Why this particular press cannot be taken, whatever chord it reads as. */
  const inTheWay = (e: KeyboardEvent): string => {
    // AltGr reads as Ctrl+Alt, but it types a character.
    if (e.getModifierState?.('AltGraph') && isTypingKey(vkOf(e))) return refusalText('typing-key')
    // Push to talk hears its key whatever else is held.
    if (voiceSettings.inputMode === 'ptt' && e.code === voiceSettings.pttKey) return 'That is your push-to-talk key.'
    return ''
  }

  // The desktop app tells the page it was left; the page's own blur does not.
  let unfocus: (() => void) | undefined

  // The release of the captured key still arrives; on a focused button it
  // would be a click.
  let releasing: ((e: Event) => void) | null = null
  const swallowRelease = (keyCode: number) => {
    const onUp = (e: Event) => {
      if ((e as KeyboardEvent).keyCode !== keyCode) return
      eat(e)
      dropRelease()
    }
    dropRelease()
    releasing = onUp
    target.addEventListener('keyup', onUp, CAPTURE)
  }
  const dropRelease = () => {
    if (releasing) target.removeEventListener('keyup', releasing, CAPTURE)
    releasing = null
  }

  const cancel = () => {
    if (!recording.value) return
    // A refusal belongs to the attempt that is ending. What the shell refuses
    // is written after this, and stays.
    errors[recording.value] = ''
    recording.value = null
    target.removeEventListener('keydown', onKeydown, CAPTURE)
    target.removeEventListener('mousedown', onMouse, CAPTURE)
    target.removeEventListener('mouseup', onMouse, CAPTURE)
    target.removeEventListener('auxclick', onMouse, CAPTURE)
    target.removeEventListener('blur', cancel)
    target.removeEventListener('visibilitychange', cancel)
    unfocus?.()
    unfocus = undefined
    setRecording(false)
  }

  const save = async (action: KeybindAction, chord: Chord | null) => {
    try {
      const why = await setKeybind(action, chord)
      errors[action] = why ? refusalText(why) : ''
    } catch {
      errors[action] = "Couldn't save that keybind."
      // Show what is really in force.
      await loadKeybinds()
    }
  }

  /** Recording ends before the save: the shell can only say whether a key was
   *  free once it is listening again. */
  const take = (action: KeybindAction, chord: Chord) => {
    cancel()
    return save(action, chord)
  }

  const offer = (chord: Chord) => {
    const action = recording.value!
    const why = whyNot(action, chord)
    if (why) { errors[action] = why; return false }
    errors[action] = ''
    void take(action, chord)
    return true
  }

  function onKeydown(e: Event) {
    const k = e as KeyboardEvent
    // A plain Tab is how a keyboard leaves: stop recording and let it.
    if (k.keyCode === 9 && !k.ctrlKey && !k.altKey) { cancel(); return }
    eat(e)
    if (k.repeat) return
    const press = readPress(k)
    if (press.kind === 'cancel') { swallowRelease(k.keyCode); cancel() }
    else if (press.kind === 'windows-key') errors[recording.value!] = "The Windows or Command key can't be used."
    else if (press.kind === 'chord') {
      const why = inTheWay(k)
      if (why) errors[recording.value!] = why
      else if (offer(press.chord)) swallowRelease(k.keyCode)
    }
  }

  // A side button is also Back and Forward, which happen on the release: the
  // release is what records it, so nothing of the press is left over.
  function onMouse(e: Event) {
    const m = e as MouseEvent
    const chord = readMouse(m)
    if (!chord) return
    eat(e)
    if (e.type !== 'mouseup') return
    if (!keybindView.mouse) errors[recording.value!] = "Mouse buttons can't be used here."
    else offer(chord)
  }

  const begin = (action: KeybindAction) => {
    cancel()
    dropRelease()
    errors[action] = ''
    recording.value = action
    setRecording(true)
    target.addEventListener('keydown', onKeydown, CAPTURE)
    target.addEventListener('mousedown', onMouse, CAPTURE)
    target.addEventListener('mouseup', onMouse, CAPTURE)
    target.addEventListener('auxclick', onMouse, CAPTURE)
    // Not captured: that would hear every element losing focus.
    target.addEventListener('blur', cancel)
    target.addEventListener('visibilitychange', cancel)
    unfocus = appBridge()?.notifications?.onWindowFocus?.(inFront => { if (!inFront) cancel() })
  }

  const clear = (action: KeybindAction) => {
    cancel()
    return save(action, null)
  }

  const problem = (action: KeybindAction): string =>
    (keybindView.binds[action] ? PROBLEMS[keybindView.status[action] ?? 'ok'] ?? '' : '')

  const dispose = () => { cancel(); dropRelease() }

  return { recording, errors, begin, cancel, clear, problem, dispose }
}
