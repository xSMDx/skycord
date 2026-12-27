import { describe, it, expect } from 'vitest'
import row from '../PhoneChatRow.vue?raw'

/*
 * The row cannot be mounted here (node, no DOM), so it is read from the source,
 * as the other component tests are. The rules a swipe follows are plain
 * functions and are tested by behaviour in composables/__tests__/rowSwipe.
 */
const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(row)?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(row)?.[1].replace(/<!--[\s\S]*?-->/g, '') ?? ''
const style = [...row.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

/** The body of a `const name = (...) => { ... }` in the script. */
const fn = (name: string): string => {
  const found = new RegExp(`\\nconst ${name} = [\\s\\S]*?\\n}`).exec(script)?.[0]
  expect(found, `${name} is in the script`).toBeTruthy()
  return found!
}
const rule = (selector: string): string => {
  const found = new RegExp(`(?:^|\\n)${selector.replace(/[.()]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style)?.[1]
  expect(found, `${selector} has a rule`).toBeDefined()
  return found!
}
/** Each <button ...>...</button> of the template. */
const buttons = [...template.matchAll(/<button\b[\s\S]*?<\/button>/g)].map(m => m[0])
const button = (cls: string) => {
  const found = buttons.find(b => new RegExp(`class="${cls}"`).test(b))
  expect(found, `a button .${cls}`).toBeTruthy()
  return found!
}
const mainButton = () => button('pc-main')
const acts = /<div v-if="!server" class="pc-under pc-under-acts"[\s\S]*?\n    <\/div>/.exec(template)?.[0] ?? ''
const read = /<div class="pc-under pc-under-read"[\s\S]*?\n    <\/div>/.exec(template)?.[0] ?? ''

describe('the row and its names', () => {
  it('has one root that carries the chat id', () => {
    expect(template.trim()).toMatch(/^<div\s+ref="root" class="pc-row" :data-chat="props\.id"/)
  })

  it('is a real button named by rowName, from everything it shows', () => {
    expect(mainButton()).toMatch(/<button\s+ref="main" type="button" class="pc-main"/)
    expect(mainButton()).toMatch(/:aria-label="label"/)
    // A person's presence goes in by the dot's own word for it.
    expect(script).toMatch(/const label = computed\(\(\) => rowName\(\{ \.\.\.props, presence: props\.status && statusLabel\(props\.status\) \}\)\)/)
    expect(mainButton()).toMatch(/:aria-current="props\.active \? 'true' : undefined"/)
  })

  it('takes server, not actions, and draws the shield after the name', () => {
    expect(script).toMatch(/\bserver: boolean/)
    expect(script).not.toMatch(/\bactions\b/)
    expect(mainButton()).toMatch(/pc-name[\s\S]*?<ShieldCheck v-if="props\.server" class="pc-srv" :size="14" :stroke-width="2\.25"[\s\S]*?pc-time/)
    expect(rule('.pc-srv')).toMatch(/flex-shrink: 0/)
    expect(rule('.pc-srv')).toMatch(/color: var\(--text-3\)/)
  })

  it('shows the marks: room, call, pin only when read, mention, count capped at 99', () => {
    const order = ['pc-room', 'pc-call', 'pc-pin-mark', 'pc-at', '<UnreadBadge'].map(m => mainButton().indexOf(m))
    expect(order.every((at, i) => at > -1 && (i === 0 || at > order[i - 1]))).toBe(true)
    expect(mainButton()).toMatch(/v-if="props\.pinned && props\.unread === 0"[^>]*class="pc-pin-mark"/)
    expect(mainButton()).toMatch(/<UnreadBadge :count="props\.unread" :muted="props\.muted" :cap="99"/)
  })

  it('says typing with three dots in place of the line, and never as HTML', () => {
    expect(mainButton()).toMatch(/<template v-if="props\.typing">typing<span class="pc-tdots"[\s\S]*?<template v-else>\{\{ props\.who \}\}\{\{ props\.line \}\}<\/template>/)
    expect((mainButton().match(/class="pc-tdot( pc-t[23])?"/g) ?? []).length).toBe(3)
    expect(row).not.toMatch(/v-html/)
  })

  it('keeps the dots still, and fully there, when motion is off', () => {
    expect(style).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.pc-tdot \{ animation: none; opacity: 1;? \}/)
    expect(style).toMatch(/:global\(:root\[data-motion="off"\] \.pc-tdot\) \{ animation: none; opacity: 1;? \}/)
  })
})

describe('the face', () => {
  const face = () => /<span class="pc-face">[\s\S]*?<span class="pc-body">/.exec(mainButton())?.[0] ?? ''

  it('is drawn by the row from plain props, with no slot', () => {
    expect(template).not.toContain('<slot')
    expect(script).toContain("shape: 'person' | 'group' | 'server'; src: string | null; crop: AvatarCrop | null; status: string | null")
    expect((face().match(/<Avatar\b/g) ?? []).length).toBe(3)
    expect((face().match(/<Avatar\s+still\b/g) ?? []).length).toBe(3)
  })

  it('a person has a presence dot, a server a square picture, a group without one the people icon', () => {
    expect(face()).toMatch(/<template v-if="props\.shape === 'person'">[\s\S]*?<Avatar still :src="props\.src \?\? ''" :alt="props\.name" :crop="props\.crop" \/>\s*<StatusDot class="pr-dot" :status="props\.status" \/>/)
    expect(face()).toMatch(/v-else-if="props\.shape === 'server'"[^>]*:crop="props\.crop" square/)
    expect(face()).toMatch(/<span v-else class="pc-grp">\s*<Avatar still v-if="props\.src"[^>]*\/>\s*<UsersRound v-else :size="22" :stroke-width="2\.25" \/>/)
  })

  // A veil lies over the open row and a pressed one; a ring in the plain fill would show.
  it('rings the dot in the row’s fill under the same veil', () => {
    expect(rule('.pc-main.active .pr-dot')).toMatch(/border-color: transparent; background-image: linear-gradient\(var\(--hover\), var\(--hover\)\)/)
    expect(rule('.pc-main:active .pr-dot')).toMatch(/border-color: transparent; background-image: linear-gradient\(var\(--press-veil\), var\(--press-veil\)\)/)
    expect(rule('.pc-main.active:active .pr-dot')).toMatch(/linear-gradient\(var\(--press-veil\), var\(--press-veil\)\), linear-gradient\(var\(--hover\), var\(--hover\)\)/)
  })

  it('keeps the sizes it had', () => {
    expect(rule('.pc-face')).toMatch(/width: 48px; height: 48px/)
    expect(rule('.pc-grp')).toMatch(/width: 48px; height: 48px; border-radius: 50%/)
    expect(rule('.pr-dot')).toMatch(/right: -1px; bottom: -1px; width: 13px; height: 13px/)
    expect(rule('.pr-dot')).toMatch(/border: 2\.5px solid var\(--bg-raised\); background: var\(--bg-raised\)/)
  })
})

describe('a chat with nothing in its second line', () => {
  it('has no second line, so the name stands in the middle of the row', () => {
    expect(script).toContain('const bare = computed(() => !props.typing && !props.who && !props.line && !props.room && !props.inCall')
    expect(script).toContain('&& !props.pinned && !props.mentions && !props.unread)')
    expect(mainButton()).toContain('<span v-if="!bare" class="pc-bottom">')
    expect(rule('.pc-main')).toMatch(/align-items: center/)
    expect(rule('.pc-main')).toMatch(/min-height: 66px/)
  })
})

describe('the buttons under the row', () => {
  it('are real buttons, named by their words', () => {
    expect(button('pc-read')).toMatch(/<MailOpen[\s\S]*<span>Read<\/span>/)
    expect(button('pc-mute')).toMatch(/<span>\{\{ props\.muted \? 'Unmute' : 'Mute' \}\}<\/span>/)
    expect(button('pc-mute')).toMatch(/:is="props\.muted \? Bell : BellOff"/)
    expect(button('pc-pin')).toMatch(/<span>\{\{ props\.pinned \? 'Unpin' : 'Pin' \}\}<\/span>/)
    expect(button('pc-pin')).toMatch(/:is="props\.pinned \? PinOff : Pin"/)
  })

  it('are inert while covered, and hidden for a WebView that does not know inert', () => {
    expect(acts).toMatch(/:inert="props\.open \? undefined : true"/)
    expect(read).toMatch(/:inert="side === 'read' \? undefined : true"/)
    expect(acts).toMatch(/:class="\{ shown: side === 'acts' \}"/)
    expect(read).toMatch(/:class="\{ shown: side === 'read' \}"/)
    expect(rule('.pc-under')).toMatch(/visibility: hidden/)
    expect(rule('.pc-under.shown')).toMatch(/visibility: visible/)
  })

  it('do their job and then close the row', () => {
    for (const [cls, what] of [['pc-read', 'read'], ['pc-mute', 'mute'], ['pc-pin', 'pin']]) {
      expect(button(cls)).toContain(`@click="emit('${what}'); emit('open', false)"`)
    }
  })

  it('sit under an opaque row', () => {
    expect(rule('.pc-main')).toMatch(/background-color: var\(--bg-raised\)/)
    expect(rule('.pc-main')).toMatch(/z-index: 1/)
    // the computer's selected tint is see-through, so it goes over the fill
    expect(rule('.pc-main.active')).toMatch(/background-image: linear-gradient\(var\(--hover\), var\(--hover\)\)/)
  })
})

describe('the finger', () => {
  it('leaves scrolling to the list', () => {
    expect(rule('.pc-row')).toMatch(/touch-action: pan-y/)
  })

  it('is not a mouse, not a second finger, and not at the edge', () => {
    const down = fn('onDown')
    expect(down).toMatch(/if \(!e\.isPrimary\) return/)
    expect(down).toMatch(/if \(e\.pointerType === 'mouse'\) return/)
    expect(down).toMatch(/if \(inDeadEdge\(e\.clientX, box\.left, box\.right\)\) return/)
    for (const name of ['onMove', 'onUp', 'onCancel']) expect(fn(name)).toMatch(/e\.pointerId !== gesture\.id\) return/)
  })

  it('lets a new primary finger in when the old one never reported its end', () => {
    // two primary pointers cannot be down at once, so the old one is gone
    const down = fn('onDown')
    expect(down).not.toMatch(/claimed\) return/)
    // a row left mid-drag goes back to where it rested, or a plain tap would strand it
    expect(down).toMatch(/if \(gesture\?\.claimed\) goTo\(props\.open \? REST : 0\)\s*gesture = null/)
  })

  it('takes the row only once claimed, from where the row is', () => {
    const move = fn('onMove')
    expect(move).toMatch(/claim\(dx, dy, props\.open \|\| x < 0, can\(\)\)/)
    expect(move).toMatch(/if \(owner === 'scroll'\) \{ gesture = null; return \}/)
    expect(move.indexOf('spring.jump(x)')).toBeGreaterThan(-1)
    expect(move.indexOf('setPointerCapture')).toBeGreaterThan(move.indexOf("owner === 'scroll'"))
    expect(move).toMatch(/rowFrom\(gesture\.base, dx, can\(\)\)/)
  })

  it('reads on letting go, hands the spring the speed and asks the parent', () => {
    const up = fn('onUp')
    expect(up).toMatch(/fingerSpeed\(samples, e\.timeStamp\)/)
    expect(up).toMatch(/settle\(x, speed, can\(\)\)/)
    expect(up).toMatch(/if \(result\.read\) emit\('read'\)/)
    expect(up).toMatch(/goTo\(result\.to, speed\)/)
    expect(up).toMatch(/if \(open !== props\.open\) emit\('open', open\)/)
  })

  it('puts a cancelled drag back and reads nothing', () => {
    const cancel = fn('onCancel')
    expect(cancel).toMatch(/goTo\(props\.open \? REST : 0\)/)
    expect(cancel).not.toMatch(/emit\(/)
    expect(template).toMatch(/@pointercancel="onCancel"/)
    // the capture is handed from the button to the row, and the button's loss of it is not ours
    expect(template).toMatch(/@lostpointercapture\.self="onCancel"/)
  })

  it('swallows the click after its own drag, and only that one', () => {
    expect(template).toMatch(/@click\.capture="onClick"/)
    const click = fn('onClick')
    expect(click).toMatch(/if \(!swallow \|\| e\.detail === 0\) return/)
    expect(click).toMatch(/swallow = false[\s\S]*e\.stopPropagation\(\)/)
    // a browser that sent no click must not cost the next tap
    expect(fn('onDown')).toMatch(/swallow = false/)
    expect(fn('onUp')).toMatch(/swallow = true/)
  })

  it('only closes an open row on a tap', () => {
    expect(fn('onTap')).toMatch(/if \(props\.open\) emit\('open', false\)\s*else emit\('select'\)/)
  })

  it('gives a long press its menu, closing the row, and never in the middle of a drag', () => {
    const menu = fn('onMenu')
    expect(menu).toMatch(/if \(gesture\?\.claimed\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); return \}/)
    expect(menu).toMatch(/gesture = null[\s\S]*emit\('menu', e\)[\s\S]*if \(props\.open\) emit\('open', false\)/)
    expect(template).toMatch(/@contextmenu="onMenu"/)
  })
})

describe('the spring', () => {
  it('is the palette tabs spring and no other', () => {
    expect([...script.matchAll(/createSpring\(([^,]+),/g)].map(m => m[1])).toEqual(['PALETTE.tabs'])
    expect(style).not.toMatch(/transition/)
  })

  it('follows the parent, except while the finger holds the row', () => {
    expect(script).toMatch(/watch\(\(\) => props\.open, open => \{\s*if \(!gesture\?\.claimed\) goTo\(open \? REST : 0\)\s*\}\)/)
  })

  it('draws where the parent has it on arrival, and stops with the row', () => {
    expect(script).toMatch(/createSpring\(PALETTE\.tabs, [^\n]*props\.open \? REST : 0/)
    expect(script).toMatch(/onBeforeUnmount\(\(\) => \{ gesture = null; spring\.stop\(\) \}\)/)
    expect(script).not.toMatch(/addEventListener/)
  })
})
