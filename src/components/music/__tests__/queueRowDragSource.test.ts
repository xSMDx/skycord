import { describe, it, expect } from 'vitest'
import queue from '../MusicQueueList.vue?raw'
import queueReorder from '@/motion/queueReorder.ts?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(queue)?.[1] ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(queue)?.[1] ?? ''
const style = [...queue.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the handle', () => {
  it('is on every row, only for someone who may control the channel, and hidden from assistive tech', () => {
    expect(template).toMatch(/<span\s+v-if="dragOk"\s+class="mq-grip"[^>]*aria-hidden="true"/)
    expect(template).toMatch(/@pointerdown="onGripDown\(\$event, e\.id\)"/)
    expect(script).toMatch(/canDrag\(props\.canControl, props\.channel\.queue\.length\)/)
  })
  it('shows on hover and is mouse only: the row menu stays the keyboard and touch path', () => {
    expect(style).toMatch(/\.mq-row:hover \.mq-grip/)
    expect(style).toMatch(/@media \(hover: none\)\s*\{[^}]*\.mq-grip\s*\{\s*display:\s*none/)
    expect(script).toMatch(/startsDrag\(ev\)/)
    expect(script).toMatch(/label: 'Move up'/)
    expect(script).toMatch(/label: 'Move down'/)
  })
})

describe('who may drag: today\'s rules, unchanged', () => {
  it('uses the same gate as Move up and Move down, with no pinned or taking-turns condition', () => {
    // The menu offers Move up/down to anyone who controls the channel, on any row, pinned or not;
    // the server decides the result (it pins every move). The handle asks no more than that.
    expect(script).toMatch(/if \(props\.canControl\) \{[\s\S]*?Move up/)
    expect(script).toMatch(/canDrag\(props\.canControl, props\.channel\.queue\.length\)/)
    const gate = /const dragOk = computed\([^\n]*\)/.exec(script)?.[0] ?? ''
    expect(gate).not.toMatch(/pinned|takeTurns|addedBy/)
    expect(/export const canDrag[^\n]*/.exec(queueReorder)?.[0] ?? '').not.toMatch(/pinned/)
  })
  it('finishes the answer to a drop on the tile spring', () => {
    expect(script).toMatch(/dropping \? PALETTE\.tile/)
  })
})

describe('the drag', () => {
  it('moves rows with the translate property: 1:1 for the held row, tile spring for the others', () => {
    expect(script).toMatch(/style\.translate = /)
    expect(script).toMatch(/createSpring\(PALETTE\.tile/)
  })
  it('lifts the held row to 1.02 on the press spring, with no tilt', () => {
    expect(script).toMatch(/PALETTE\.press/)
    expect(script).toMatch(/\.to\(1\.02\)/)
    expect(script).not.toMatch(/rotate\(/)
    const drag = /\.mq-row\.lifted[^{]*\{[^}]*\}/.exec(style)?.[0] ?? ''
    expect(drag).not.toMatch(/rotate|transform/)
  })
  it('insets every row the same, for every viewer and queue length; the handle sits in that space', () => {
    expect(template).not.toMatch(/grips:/)
    expect(/\n\.mq-row\s*\{[^}]*\}/.exec(style)?.[0] ?? '').toMatch(/padding:\s*6px 8px 6px 28px/)
    expect(style).not.toMatch(/\.mq-list\.grips/)
    expect(/\.mq-grip\s*\{[^}]*\}/.exec(style)?.[0] ?? '').toMatch(/left:\s*3px/)
  })
  it('fills the held row with the chat bar colour', () => {
    expect(style).toMatch(/\.mq-row\.lifted\s*\{[^}]*background:\s*var\(--bg-chatbar\)/)
  })
  it('gives the held cover a hairline in every theme', () => {
    expect(style).toMatch(/\n\.mq-row\.lifted \.mq-art\s*\{[^}]*inset 0 0 0 1px var\(--border\)/)
    expect(style).not.toMatch(/data-theme/)
  })
  it('latches a drag by the pointer travelling', () => {
    expect(script).toMatch(/g\.latched = latches\(g\.latched, g\.startY, g\.lastY\)/)
  })
  it('latches a drag by the wheel, heard on the scroller from the press', () => {
    const press = /const onGripDown[\s\S]*?\n\}\r?\n/.exec(script)?.[0] ?? ''
    expect(press).toMatch(/scroller = scrollerOf\(list\)/)
    expect(press).toMatch(/scroller\?\.addEventListener\('wheel', onWheel, \{ passive: true \}\)/)
    expect(script).toMatch(/const onWheel = \(e: WheelEvent\)[^\n]*latches\(d\.latched, d\.startY, d\.lastY, e\)/)
  })
  it('lets the wheel listener go with the others, from the element it was added to', () => {
    const body = /const unlisten[\s\S]*?\n\}\r?\n/.exec(script)?.[0] ?? ''
    expect(body).toMatch(/g\.scroller\?\.removeEventListener\('wheel', onWheel\)/)
  })
  it('never takes a scroll position for the person scrolling', () => {
    expect(queue).not.toMatch(/scroll0/)
    expect(queueReorder).not.toMatch(/scroll0/)
  })
  it('auto-scrolls only once the press is a drag, so a still press never scrolls or sends', () => {
    expect(script).toMatch(/const v = g\.latched \? autoScrollSpeed\(/)
  })
  it('keeps each row where it is drawn when the queue changes mid-drag', () => {
    const body = /const queueChangedWhileDragging[\s\S]*?\n\}\n/.exec(script)?.[0] ?? ''
    expect(body.indexOf('const was =')).toBeGreaterThan(-1)
    expect(body.indexOf('const was =')).toBeLessThan(body.indexOf('nextTick'))
    expect(body).toMatch(/sp\.jump\(/)
  })
  it('grabs a row where it is drawn, without snapping or sending a move of its own', () => {
    expect(script).toMatch(/drawnBases\(/)
    expect(script).toMatch(/latches\(/)
    expect(script).toMatch(/commitFor\(g\.ids, g\.id, /)
    expect(script).not.toMatch(/phase === 'settle'\) reset\(\)/)
    // The drawn position is read before a running FLIP is cancelled.
    expect(script.indexOf('const drawn =')).toBeGreaterThan(-1)
    expect(script.indexOf('const drawn =')).toBeLessThan(script.indexOf('flying.get(r)?.cancel()', script.indexOf('const drawn =')))
  })
  it('ends the wait only for a refusal of this channel, and clears only that one', () => {
    expect(script).toMatch(/\[music\.error, music\.errorChannelId\]/)
    expect(script).toMatch(/if \(music\.errorChannelId === props\.channel\.id\) clearMusicError\(\)/)
  })
  it('leaves the row menu working while a drop waits', () => {
    expect(script).toMatch(/if \(d\?\.phase === 'drag'\) return/)
  })
  it('does not treat an equal-order update as the answer', () => {
    expect(script).not.toMatch(/end-wait/)
  })
  it('holds still for a list with the same songs, and glides back (never snaps) on a refusal or a timeout', () => {
    expect(script).toMatch(/classifyUpdate\(/)
    expect(script).toMatch(/giveBack\(\)/)
    expect(script).toMatch(/watch\(\(\) => \[music\.error, music\.errorChannelId\]/)
    expect(script).toMatch(/setTimeout\(\(\) => \{[^}]*giveBack\(\)/)
    expect(script).toMatch(/PAUSE_SETTLE_MS/)
  })
  it('lets the shared highlight alone while a drag is live, and hides it after', () => {
    expect(script).toMatch(/stopImmediatePropagation[\s\S]*?addEventListener\('pointerover', blockHighlight, true\)/)
  })
  it('survives the held song moving in the list, cancels a running FLIP first, and ignores a right click mid-drag', () => {
    expect(script).toMatch(/isConnected\) \{[\s\S]*?setPointerCapture/)
    expect(script).toMatch(/flying\.get\(r\)\?\.cancel\(\)/)
    expect(script).toMatch(/const rowMenu = [^\n]*\n(\s*\/\/[^\n]*\n)*\s*if \(d\?\.phase === 'drag'\) return/)
  })
  it('puts the Clear confirm above the music panel', () => {
    expect(template).toMatch(/<ConfirmModal[\s\S]*?:z="9000"/)
  })
})

describe('the drag (rest)', () => {
  it('sends the move by song id when released, and nothing when dropped where it started', () => {
    expect(script).toMatch(/commitFor\(/)
    expect(script).toMatch(/moveMusic\(props\.channel\.id, cm\.entryId, cm\.toIndex\)/)
  })
  it('follows a queue that changes: finds the song again by id, ends quietly when it is gone', () => {
    expect(script).toMatch(/rebase\(ids, g\.id\)/)
    expect(script).toMatch(/< 0\) \{[\s\S]*?reset\(\)/)
  })
  it('gives the song back on Escape, a cancelled pointer, a lost capture or the window losing focus', () => {
    expect(script).toMatch(/addEventListener\('keydown', onEscape, true\)/)
    expect(script).toMatch(/e\.key !== 'Escape'/)
    expect(script).toMatch(/addEventListener\('blur', onBlur\)/)
    expect(script).toMatch(/'pointercancel'/)
    expect(script).toMatch(/'lostpointercapture'/)
  })
  it('ends when the channel changes or the handle goes away', () => {
    expect(script).toMatch(/if \(d && chId !== prevCh\) reset\(\)/)
    expect(script).toMatch(/watch\(dragOk, ok => \{ if \(!ok && d\) reset\(\) \}\)/)
  })
  it('scrolls the list near its edges', () => {
    expect(script).toMatch(/autoScrollSpeed\(/)
    expect(script).toMatch(/requestAnimationFrame\(tick\)/)
  })
  it('lets the server answer land without replaying the move, and lets go of everything on unmount', () => {
    expect(script).toMatch(/if \(d\) reset\(\)/)
    expect(script).toMatch(/onBeforeUnmount\(\(\) => \{[^}]*reset\(\)/)
  })
})
