import { describe, it, expect } from 'vitest'
import search from '../MusicSearch.vue?raw'

/**
 * Picking several search results, then adding them. What the picks and the
 * order are is musicSearchLogic's (run in musicSearchLogic.test.ts) and what a
 * batch does against a channel is channelBatch's; this reads how the panel
 * wires them, because a component cannot be mounted in node.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const tpl = templateOf(search)
const script = scriptOf(search)
const css = styleOf(search)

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

describe('search: the Select button and the checkboxes', () => {
  it('Select sits above the results, says whether picking is on, and shows only with results', () => {
    const btn = tagWith(tpl, 'button', '@click="toggleSelecting"')
    expect(btn).toContain(':aria-pressed="selecting"')
    expect(btn).toContain('class="ms-select"')
    expect(tpl).toMatch(/<div v-if="!empty" class="ms-pickbar">/)
  })

  it('while picking, each row opens with a checkbox that says whether it is checked', () => {
    const box = tagWith(tpl, 'button', 'class="ms-check"')
    expect(box).toContain('role="checkbox"')
    expect(box).toContain('v-if="selecting"')
    expect(box).toContain(':aria-checked="isPicked(h)"')
    expect(box).toContain('@click.stop="pickRow($event, h)"')
  })

  it('a click on the row picks while picking, and so does a Shift, Ctrl or Cmd click; a click on a control inside stays that control\'s', () => {
    const row = tagWith(tpl, 'div', 'class="ms-row"')
    expect(row).toContain('@click="onRowClick($event, h)"')
    expect(row).toContain(':class="{ picked: isPicked(h) }"')
    const body = fnBody(script, 'onRowClick')
    expect(body).toContain("closest('button, a, input')")
    expect(body).toMatch(/if \(selecting\.value \|\| e\.shiftKey \|\| e\.metaKey \|\| e\.ctrlKey\) pickRow\(e, h\)/)
  })

  it('Shift spans from the last row picked in the order drawn; anything else toggles; either turns picking on', () => {
    const body = fnBody(script, 'pickRow')
    expect(body).toContain('selecting.value = true')
    expect(body).toMatch(/e\.shiftKey\s*\?\s*Sel\.range\(sel\.value, order\.value, key\)\s*:\s*Sel\.toggle\(sel\.value, key\)/)
    expect(script).toMatch(/const order = computed\(\(\) => shownKeys\(s\.shown\.value\)\)/)
  })
})

describe('search: what is picked follows what is shown', () => {
  it('drops the picks that are no longer on screen when the results change', () => {
    expect(script).toMatch(/watch\(order, keys => \{ if \(!bulk\.total\) sel\.value = Sel\.retainVisible\(sel\.value, keys\) \}\)/)
  })

  it('another set of results is another selection: picking ends when the pane changes (after a run in hand)', () => {
    expect(script).toMatch(/watch\(pane, \(\) => \{ if \(bulk\.total\) \{ stopRun\(\); return \} leaveSelection\(\) \}\)/)
  })

  it('leaving picking forgets the picks and what the last run said', () => {
    const body = fnBody(script, 'leaveSelection')
    expect(body).toContain('selecting.value = false')
    expect(body).toContain('Sel.clear(sel.value)')
    expect(body).toContain("note.value = ''")
  })
})

describe('search: the bar', () => {
  it('is the library\'s bar, with only the add act, and Select all over what is shown', () => {
    const use = tagWith(tpl, 'LibrarySelectionBar', '<LibrarySelectionBar')
    expect(search).toMatch(/import LibrarySelectionBar from '\.\/LibrarySelectionBar\.vue'/)
    expect(use).toContain('v-if="selecting"')
    expect(use).toContain(':show-remove="false"')
    expect(use).toContain(':count="sel.ids.size"')
    expect(use).toContain(':total="order.length"')
    expect(use).toContain(':progress="bulk.total ? bulk : null"')
    expect(use).toContain(':note="note"')
    expect(use).toContain('@queue="addPicked"')
    expect(use).toContain('@all="pickAll"')
    expect(use).toContain('@none="pickNone"')
    expect(use).toContain('@cancel="cancelSelection"')
  })

  it('says where the songs go: the channel by name, else your own queue', () => {
    const use = tagWith(tpl, 'LibrarySelectionBar', '<LibrarySelectionBar')
    expect(use).toContain(":queue-label=\"chan ? `Add to ${chan.name}` : 'Add to your queue'\"")
  })

  it('Select all and Clear are the selection model\'s, over the rows drawn, and are off during a run', () => {
    expect(fnBody(script, 'pickAll')).toMatch(/if \(bulk\.total\) return\s*sel\.value = Sel\.selectAll\(sel\.value, order\.value\)/)
    expect(fnBody(script, 'pickNone')).toMatch(/if \(bulk\.total\) return\s*sel\.value = Sel\.clear\(sel\.value\)/)
  })
})

describe('search: adding the picked songs', () => {
  it('to a channel: one at a time through queueMusic with the single add\'s source and want, the first refusal ending the run', () => {
    const body = fnBody(script, 'addPickedToChannel')
    expect(body).toContain('runChannelBatch(')
    expect(body).toMatch(/queueToChannel\(\{\s*channelId: ch\.id, source: hitSource\(h\), want: wantOf\(h\), me: me\.value,\s*onSend: \(\) => refusals\.sent\(myId\)/)
    expect(body).toContain('signal: stop.signal')
    expect(body).toMatch(/onSent: n => \{ bulk\.done = n \}/)
    expect(body).toContain('channelBatchText(')
  })

  it('Undo takes back only what is in Up next, as the single add does (a song that went straight to now stays)', () => {
    const body = fnBody(script, 'addPickedToChannel')
    expect(body).toMatch(/undoable\(\{ position: r\.position \?\? null \}\)/)
  })

  it('what the channel did not take stays picked, with why on the bar; all of it taken leaves picking and says so once, with one Undo', () => {
    const body = fnBody(script, 'addPickedToChannel')
    expect(body).toMatch(/Sel\.retainVisible\(\{ ids: new Set\(out\.left\.map\(hitKey\)\), anchor: null \}, order\.value\)/)
    expect(body).toContain('note.value = message')
    expect(body).toMatch(/pushToast\(message, added\.length \? \{ actions: \[\{ label: 'Undo', primary: true, run: \(\) => added\.forEach\(id => removeMusic\(ch\.id, id\)\) \}\] \} : \{\}\)/)
  })

  it('with no channel: your own queue, in the order drawn, all at once', () => {
    const body = fnBody(script, 'addPicked')
    expect(body).toContain('addAllToQueue(hits.map(hitToLibTrack))')
    expect(body.indexOf('addPickedToChannel')).toBeLessThan(body.indexOf('addAllToQueue'))
    expect(body).toContain('pickedHits(s.shown.value, sel.value.ids)')
  })

  it('closing the panel stops a run in hand and lets nothing after it touch the panel', () => {
    expect(script).toMatch(/onBeforeUnmount\(\(\) => \{[^}]*runStop\?\.abort\(\)/)
    expect(fnBody(script, 'addPickedToChannel')).toContain('if (gone) return')
  })
})

describe('search: Escape and the surround', () => {
  it('Escape leaves picking before it clears the text, and the surround is told there is something to leave', () => {
    const esc = fnBody(script, 'onEscape')
    expect(esc).toContain("escapeLayer({ selecting: selecting.value, text: s.text.value })")
    expect(script).toMatch(/const hasText = \(\): boolean => selecting\.value \|\| s\.text\.value\.length > 0 \|\| s\.view\.value !== 'idle'/)
    expect(script).toMatch(/defineExpose\(\{ hasText, clear: back \}\)/)
  })
})

describe('search: look and motion', () => {
  it('a picked row wears the library\'s picked look, and the bar rises on the library bar\'s tokens', () => {
    expect(css).toMatch(/\.ms-row\.picked\s*\{[^}]*background:\s*var\(--active-bg\)[^}]*var\(--active-ring\)/)
    expect(css).toMatch(/\.ms-selbar-enter-active\s*\{[^}]*var\(--dur-3\)[^}]*var\(--ease-out\)/)
    expect(css).toMatch(/\.ms-selbar-leave-active\s*\{[^}]*var\(--dur-exit\)[^}]*var\(--ease-in\)/)
  })

  it('under reduced motion the bar does not travel and nothing eases', () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/g
    const all = [...css.matchAll(reduced)].map(m => m[1]).join('\n')
    expect(all).toMatch(/\.ms-selbar-enter-from, \.ms-selbar-leave-to\s*\{\s*transform:\s*none/)
    expect(all).toMatch(/\.ms-select, \.ms-box\s*\{\s*transition:\s*none/)
  })

  it('every new control is a finger\'s size on touch', () => {
    const coarse = /@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    expect(coarse).toMatch(/\.ms-select\s*\{[^}]*min-height:\s*44px/)
    expect(coarse).toMatch(/\.ms-check\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/)
  })
})
