/**
 * A phone's chat row is made again only when something it shows has changed
 * (v-memo). Whatever it keeps includes its tap, so the tap must never hand
 * over an older copy of the chat. ChatApp cannot be mounted here: its memo is
 * read from the source and run in a list of the same shape.
 */
import { describe, it, expect } from 'vitest'
import * as Vue from 'vue'
import { compile } from '@vue/compiler-dom'
import source from '../ChatApp.vue?raw'

const memo = /<PhoneChatRow[\s\S]*?v-memo="([^"]*)"/.exec(source)![1]

describe('a row of the phone’s chat list', () => {
  it('opens the chat as it is now, also when the row itself looks as before', async () => {
    const code = compile(
      '<p v-for="{ c, row } in list" :key="c.id" v-memo="' + memo + '" @click="open(c)">{{ row.name }}</p>',
      { mode: 'function', prefixIdentifiers: false },
    ).code
    type El = { tag: string; children: El[]; on: Record<string, () => void> }
    const el = (tag: string): El => ({ tag, children: [], on: {} })
    const { createApp } = Vue.createRenderer<El, El>({
      createElement: el, createText: () => el('#text'), createComment: () => el('#comment'),
      insert: (child, parent) => { if (!parent.children.includes(child)) parent.children.push(child) },
      remove: () => {}, setText: () => {}, setElementText: () => {}, parentNode: () => null, nextSibling: () => null,
      patchProp: (node, key, _, next) => { if (key === 'onClick') node.on.click = next },
    })
    const row = { name: 'Fin' }
    const list = Vue.shallowRef([{ c: { id: 'a', v: 1 }, row }])
    const opened: number[] = []
    const root = el('root')
    createApp({ render: new Function('Vue', code)(Vue), setup: () => ({ list, openRow: null, open: (c: { v: number }) => opened.push(c.v) }) }).mount(root)

    list.value = [{ c: { id: 'a', v: 2 }, row }]
    await Vue.nextTick()
    root.children.find(n => n.tag === 'p')!.on.click()
    expect(opened).toEqual([2])
  })
})
