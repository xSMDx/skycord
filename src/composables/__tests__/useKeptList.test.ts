/** A list that was up on a phone stays made, hidden; a computer keeps its structure. */
import { describe, it, expect } from 'vitest'
import { effectScope, ref } from 'vue'
import { useKeptList } from '../useKeptList'

const set = (phone = true, up = false) => {
  const on = ref(phone), shown = ref(up)
  const made = effectScope().run(() => useKeptList(on, () => shown.value))!
  return { on, shown, made }
}

describe('a list on a phone', () => {
  it('is not made before it is first shown', () => {
    expect(set().made.value).toBe(false)
  })

  it('stays made once shown, also when that was for one moment', () => {
    const t = set()
    t.shown.value = true
    t.shown.value = false
    expect(t.made.value).toBe(true)
  })

  it('counts as shown from the start when it is up at once', () => {
    const t = set(true, true)
    t.shown.value = false
    expect(t.made.value).toBe(true)
  })
})

describe('on a computer', () => {
  it('is made only while shown', () => {
    const t = set(false, true)
    expect(t.made.value).toBe(true)
    t.shown.value = false
    expect(t.made.value).toBe(false)
  })

  it('forgets what a phone had kept, when the window is widened and narrowed again', () => {
    const t = set(true, true)
    t.shown.value = false
    t.on.value = false
    expect(t.made.value).toBe(false)
    t.on.value = true
    expect(t.made.value).toBe(false)
  })
})
