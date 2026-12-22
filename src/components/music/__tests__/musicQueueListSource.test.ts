import { describe, it, expect } from 'vitest'
import list from '../MusicQueueList.vue?raw'

/**
 * The shared Up next list.
 *
 * What the actions do to the queue is the server's, and which index Play next
 * targets is musicControl's playNextIndex (unit-tested). What is left is the
 * wiring in a component that cannot be mounted here (vitest runs in node), so
 * it is read from the source, as the other *Source tests do.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

const tpl = templateOf(list)
const script = scriptOf(list)
const style = styleOf(list)

describe('MusicQueueList: hide-title', () => {
  it('can hide only its own title, keeping the turns line and Clear', () => {
    expect(script).toMatch(/hideTitle\?:\s*boolean/)
    expect(tpl).toMatch(/<h3 v-if="!hideTitle" class="mq-title">Up next<\/h3>/)
    expect(tpl).toMatch(/<p v-if="turns" class="mq-turns">/)
    expect(tpl).toContain('@click="confirming = true"')
  })
})

describe('MusicQueueList: rows and highlight', () => {
  it('takes the channel, the people, control and who I am', () => {
    expect(script).toMatch(/channel:\s*MusicChannelView/)
    expect(script).toMatch(/people:\s*readonly CallPerson\[\]|people:\s*CallPerson\[\]/)
    expect(script).toMatch(/canControl:\s*boolean/)
    expect(script).toMatch(/me:\s*string/)
  })
  it('lights rows with one shared surface, not per-row tints', () => {
    expect(script).toMatch(/useSharedHighlight\(/)
    expect(style).not.toMatch(/\.mq-row:hover\s*\{[^}]*background/)
  })
  it('renders the turns line and the Up next title', () => {
    expect(script).toMatch(/turnsText\(/)
    expect(tpl).toContain('Up next')
  })
  it('leaves out the name of an adder it does not know', () => {
    expect(script).not.toMatch(/\?\?\s*(e|entry)\.addedBy/)
  })
})

describe('MusicQueueList: motion', () => {
  it('joins on the slide spring and moves the rest with flipDeltas', () => {
    expect(script).toMatch(/springAnimate\(/)
    expect(script).toMatch(/PALETTE\.slide/)
    expect(script).toMatch(/flipDeltas\(/)
    expect(script).toMatch(/translateX\(-28px\)/)
  })
  it('squeezes a leaving row out in 160ms, then closes up on closeUpSpring', () => {
    expect(script).toMatch(/scale\(\.92\)/)
    expect(script).toMatch(/blur\(4px\)/)
    expect(script).toMatch(/duration:\s*160/)
    expect(script).toMatch(/closeUpSpring\(/)
  })
  it('does not animate the first render', () => {
    expect(script).toMatch(/channel\.id/)
  })
  it('animates no height or width', () => {
    expect(list).not.toMatch(/glideHeight|glideWidth/)
    expect(style).not.toMatch(/transition[^;]*\b(height|width)\b/)
    expect(style).not.toMatch(/transition:\s*all/)
  })
})

describe('MusicQueueList: actions', () => {
  it('removes, clears and moves through the shared sends', () => {
    expect(script).toMatch(/removeMusic\(/)
    expect(script).toMatch(/clearMusic\(/)
    expect(script).toMatch(/moveMusic\(/)
  })
  it('plays an entry next by moving it, never by queueing a second copy', () => {
    expect(script).toMatch(/playNextIndex\(/)
    expect(script).not.toMatch(/queueMusic\(/)
  })
  it('keeps Move up and Move down as the keyboard and touch path beside the mouse drag handle', () => {
    expect(script).toContain('Move up')
    expect(script).toContain('Move down')
    // The handle is mouse only, and only for someone who may control the channel.
    expect(list).toMatch(/v-if="dragOk"/)
    expect(list).not.toMatch(/draggable/i)
  })
  it('hides control actions without control, keeping Remove on my own songs', () => {
    expect(script).toMatch(/props\.canControl\s*\|\|\s*\w+\.addedBy\s*===\s*props\.me/)
    expect(script).toMatch(/if\s*\(props\.canControl\)/)
  })
  it('shows Clear only with control and a non-empty queue', () => {
    expect(tpl).toMatch(/v-if="canControl && channel\.queue\.length"/)
  })
  it('asks before clearing, naming the count and the channel', () => {
    expect(tpl).toContain('<ConfirmModal')
    expect(script).toContain('Clear Up next?')
    expect(script).toContain('The song playing now keeps playing.')
    expect(tpl).toContain('confirm-label="Clear"')
  })
  it('opens the row menu from a click, the keyboard and a right click', () => {
    expect(script).toMatch(/openMenu\(/)
    expect(tpl).toMatch(/@contextmenu/)
    expect(tpl).toMatch(/@click="rowMenu/)
  })
})
