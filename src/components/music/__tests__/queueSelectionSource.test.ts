import { describe, it, expect } from 'vitest'
import modal from '../MusicModal.vue?raw'
import list from '../MusicQueueList.vue?raw'

/**
 * Picking several songs in a queue, then removing them: the drawer that holds
 * your own queue (MusicModal) and the channel's Up next (MusicQueueList). What
 * a pick and Select all do is selectionModel's, tested there; this reads how
 * the two surfaces wire it, because a component cannot be mounted in node.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const openingTag = (from: string): string => {
  let quote = ''
  for (let i = 0; i < from.length; i++) {
    const c = from[i]
    if (quote) { if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '>') return from.slice(0, i + 1)
  }
  return from
}
const tagWith = (src: string, tag: string, marker: string): string => {
  const at = src.indexOf(marker)
  expect(at, `"${marker}" is in the template`).toBeGreaterThan(-1)
  return openingTag(src.slice(src.lastIndexOf(`<${tag}`, at)))
}
const fnBody = (src: string, name: string): string => {
  const at = src.search(new RegExp(`const ${name} = (async )?\\(`))
  expect(at, `${name} is defined`).toBeGreaterThan(-1)
  const open = src.indexOf('{', src.indexOf('=>', at))
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i)
  }
  return ''
}

const mTpl = templateOf(modal)
const mScript = scriptOf(modal)
const mCss = styleOf(modal)

describe('your queue (the drawer): Select', () => {
  it('Select sits beside Clear above "Next in queue", and says whether picking is on', () => {
    const btn = tagWith(mTpl, 'button', '@click="toggleQSelecting"')
    expect(btn).toContain(':aria-pressed="qSelecting"')
    expect(mTpl.indexOf('toggleQSelecting')).toBeLessThan(mTpl.indexOf('@click="clearQueue"'))
  })

  it('only the songs you queued are rows to pick: the rest of the list follows the playlist', () => {
    const row = tagWith(mTpl, 'li', ':class="{ held: qHeld?.index === i')
    expect(row).toContain('picked: qIsPicked(i)')
    expect(mScript).toMatch(/const qOrder = computed\(\(\) => qKeys\.value\)/)
  })

  it('while picking, a checkbox replaces the grip and the ✕, and a click on the song picks instead of jumping', () => {
    const box = tagWith(mTpl, 'button', 'class="mm-check mm-qcheck"')
    expect(box).toContain('role="checkbox"')
    expect(box).toContain('v-if="qSelecting"')
    expect(box).toContain(':aria-checked="qIsPicked(i)"')
    expect(box).toContain('@click="qPick($event, i)"')
    expect(tagWith(mTpl, 'button', 'data-qgrip')).toContain('v-show="!qSelecting"')
    expect(tagWith(mTpl, 'button', "'Remove ' + t.title + ' from the queue'")).toContain('v-if="!qSelecting"')
    expect(tagWith(mTpl, 'button', "jumpTo({ kind: 'manual', index: i })")).toContain('@click="qSelecting ? qPick($event, i) : jumpTo({ kind: \'manual\', index: i })"')
  })

  it('Shift spans in the order drawn, anything else toggles, and a pick keeps its song when the queue moves (stable keys)', () => {
    const body = fnBody(mScript, 'qPick')
    expect(body).toMatch(/e\.shiftKey\s*\?\s*Sel\.range\(qSel\.value, qOrder\.value, key\)\s*:\s*Sel\.toggle\(qSel\.value, key\)/)
    expect(mScript).toMatch(/watch\(qKeys, keys => \{ qSel\.value = Sel\.retainVisible\(qSel\.value, keys\) \}\)/)
  })
})

describe('your queue (the drawer): the bar', () => {
  it('is the library\'s bar: Select all over the songs you queued, and one act, Remove, that is not a delete', () => {
    const use = tagWith(mTpl, 'LibrarySelectionBar', 'qSelecting && queueView.manual.length')
    expect(use).toContain(':total="queueView.manual.length"')
    expect(use).toContain(':count="qSel.ids.size"')
    expect(use).toContain(':show-queue="false"')
    expect(use).toContain(':in-playlist="true"')
    expect(use).toContain('remove-label="Remove from queue"')
    expect(use).toContain('@remove="removePickedFromQueue"')
    expect(use).toContain('@all="qPickAll"')
    expect(use).toContain('@none="qPickNone"')
    expect(use).toContain('@cancel="leaveQSelection"')
  })

  it('Remove takes them out in one edit by place, says so, and leaves picking', () => {
    const body = fnBody(mScript, 'removePickedFromQueue')
    expect(body).toContain('removeManyFromQueue(rows.map(r => r.i))')
    expect(body).toContain('sayInQueue(')
    expect(body).toContain('leaveQSelection()')
    expect(mScript).toMatch(/removeManyFromQueue,/)
  })

  it('Select all and Clear pick and drop what the drawer shows', () => {
    expect(fnBody(mScript, 'qPickAll')).toContain('Sel.selectAll(qSel.value, qOrder.value)')
    expect(fnBody(mScript, 'qPickNone')).toContain('Sel.clear(qSel.value)')
  })

  it('Ctrl or Cmd + A in the drawer picks all, outside a text field', () => {
    const body = fnBody(mScript, 'onQueueKey')
    expect(body).toMatch(/!\(e\.ctrlKey \|\| e\.metaKey\) \|\| e\.key\.toLowerCase\(\) !== 'a'/)
    expect(body).toContain("closest('input, textarea, select, [contenteditable]')")
    expect(tagWith(mTpl, 'section', 'class="mm-queue"')).toContain('@keydown="onQueueKey"')
  })
})

describe('your queue (the drawer): leaving', () => {
  it('closing the drawer, or an empty queue, ends picking', () => {
    expect(mScript).toMatch(/watch\(showQueue, \(open\) => \{ if \(!open\) leaveQSelection\(\) \}\)/)
    expect(mScript).toMatch(/watch\(\(\) => queueView\.value\.manual\.length, n => \{ if \(!n\) leaveQSelection\(\) \}\)/)
  })

  it('Escape leaves picking first, and the room stays open', () => {
    const body = fnBody(mScript, 'escapeSelection')
    expect(body).toMatch(/if \(qSelecting\.value && !menu\.open\) \{ leaveQSelection\(\); return true \}/)
  })

  it('the keyboard goes back to Select when its checkbox goes', () => {
    const body = fnBody(mScript, 'leaveQSelection')
    expect(body).toContain("closest('.lsb, .mm-qcheck')")
    expect(body).toContain('qSelectBtn.value?.focus()')
  })

  it('a picked song wears the library\'s picked look; the bar rises on the library bar\'s transition', () => {
    expect(mCss).toMatch(/\.mm-qrow\.picked\s*\{[^}]*var\(--active-bg\)[^}]*var\(--active-ring\)/)
    expect(mCss).toMatch(/\.mm-qrow\.picked \.mm-box\s*\{[^}]*background:\s*var\(--accent\)/)
    expect(tagWith(mTpl, 'Transition', 'name="mm-selbar"')).toBeTruthy()
  })
})

const lTpl = templateOf(list)
const lScript = scriptOf(list)
const lCss = styleOf(list)

describe('the channel\'s Up next: Select', () => {
  it('Select sits beside Clear and shows only to someone who can remove something', () => {
    const btn = tagWith(lTpl, 'button', '@click="toggleSelecting"')
    expect(btn).toContain('v-if="removable.length"')
    expect(btn).toContain(':aria-pressed="selecting"')
    expect(lScript).toMatch(/const removable = computed\(\(\) => props\.channel\.queue\.filter\(canRemove\)\)/)
  })

  it('only a row you may remove is a row to pick: without control, your own songs', () => {
    expect(lScript).toMatch(/const order = computed\(\(\) => removable\.value\.map\(e => e\.id\)\)/)
    const row = tagWith(lTpl, 'div', 'class="mq-row"')
    expect(row).toContain('picked: isPicked(e)')
    expect(row).toContain('@click="onRowClick($event, e)"')
    const box = tagWith(lTpl, 'button', 'class="mq-check"')
    expect(box).toContain('v-if="selecting && canRemove(e)"')
    expect(box).toContain('role="checkbox"')
    expect(box).toContain(':aria-checked="isPicked(e)"')
    const body = fnBody(lScript, 'onRowClick')
    expect(body).toContain("closest('button, a, input')")
    expect(body).toContain('canRemove(e)')
  })

  it('the grip is off while picking, so a drag cannot start under a click', () => {
    expect(tagWith(lTpl, 'span', 'class="mq-grip"')).toContain('v-show="!selecting"')
  })

  it('what is picked follows the queue: a song that played or left drops out, and another channel is another list', () => {
    expect(lScript).toMatch(/watch\(order, ids => \{ sel\.value = Sel\.retainVisible\(sel\.value, ids\) \}\)/)
    expect(lScript).toMatch(/watch\(\(\) => props\.channel\.id, \(\) => leaveSelection\(\)\)/)
    expect(lScript).toMatch(/watch\(removable, list => \{ if \(!list\.length\) leaveSelection\(\) \}\)/)
  })
})

describe('the channel\'s Up next: the bar', () => {
  it('is the library\'s bar with Select all over what you may remove, and only Remove', () => {
    const use = tagWith(lTpl, 'LibrarySelectionBar', '<LibrarySelectionBar')
    expect(use).toContain('v-if="selecting"')
    expect(use).toContain(':total="removable.length"')
    expect(use).toContain(':count="sel.ids.size"')
    expect(use).toContain(':show-queue="false"')
    expect(use).toContain(':in-playlist="true"')
    expect(use).toContain('remove-label="Remove from Up next"')
    expect(use).toContain('@remove="removePicked"')
    expect(use).toContain('@all="pickAll"')
    expect(use).toContain('@none="pickNone"')
    expect(use).toContain('@cancel="leaveSelection"')
  })

  it('Remove sends the same removal a row\'s menu does, once for each song, in the order they are listed, and leaves picking', () => {
    const body = fnBody(lScript, 'removePicked')
    expect(body).toContain('props.channel.queue.filter(e => sel.value.ids.has(e.id) && canRemove(e))')
    expect(body).toContain('removeMusic(props.channel.id, e.id)')
    expect(body).toContain('clearMusicError()')
    expect(body).toContain('leaveSelection()')
  })

  it('Escape leaves picking, from a row or the bar, before the panel around it does', () => {
    expect(tagWith(lTpl, 'section', 'class="mq"')).toContain('@keydown.esc="onSelectEscape"')
    const body = fnBody(lScript, 'onSelectEscape')
    expect(body).toContain('if (!selecting.value) return')
    expect(body).toContain('ev.stopPropagation()')
  })

  it('a picked row wears the library\'s picked look, and nothing eases under reduced motion', () => {
    expect(lCss).toMatch(/\.mq-row\.picked\s*\{[^}]*var\(--active-bg\)[^}]*var\(--active-ring\)/)
    expect(lCss).toMatch(/\.mq-row\.picked \.mq-box\s*\{[^}]*background:\s*var\(--accent\)/)
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(lCss)?.[1] ?? ''
    expect(reduced).toMatch(/\.mq-selbar-enter-from, \.mq-selbar-leave-to\s*\{\s*transform:\s*none/)
    expect(reduced).toMatch(/\.mq-box\s*\{\s*transition:\s*none/)
    expect(lCss).toMatch(/\.mq-selbar-enter-active\s*\{[^}]*var\(--dur-3\)/)
  })
})
