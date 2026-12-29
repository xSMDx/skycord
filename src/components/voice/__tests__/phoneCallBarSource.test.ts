/*
 * The bar cannot be mounted here (node, no DOM), so it is read from the source,
 * as the other component tests are. Where it rests is callBarPlace.test, and
 * what locks its microphone callMicLock.test.
 */
import { describe, it, expect } from 'vitest'
import bar from '../phone/PhoneCallBar.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(bar)?.[1] ?? ''
const code = script.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
const template = /<template>([\s\S]*)<\/template>/.exec(bar)?.[1].replace(/<!--[\s\S]*?-->/g, '') ?? ''
const style = [...bar.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

const buttons = [...template.matchAll(/<button\b[\s\S]*?<\/button>/g)].map(m => m[0])
const [name, mic, leave] = buttons
const rule = (selector: string): string => {
  const found = new RegExp(`(?:^|\\n)${selector.replace(/[.()[\]"]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style)?.[1]
  expect(found, `${selector} has a rule`).toBeDefined()
  return found!
}

describe('the three buttons', () => {
  it('stand side by side, none inside another', () => {
    expect(buttons).toHaveLength(3)
    for (const b of buttons) expect(b.match(/<button\b/g)).toHaveLength(1)
  })

  it('open the call screen from the name, saying the call and its time, or why it failed', () => {
    expect(name).toContain('pcb-open')
    expect(name).toMatch(/:aria-label="`Return to call: \$\{held\.name\}, \$\{held\.failure \?\? time\}`"/)
    expect(name).toContain("@click=\"press(() => emit('open'))\"")
  })

  it('say what the microphone does, and are shut with the reason when it is locked', () => {
    expect(mic).toContain(':aria-pressed="held.muted || held.micLocked"')
    expect(mic).toContain(":aria-label=\"held.micLocked ? held.micReason : held.muted ? 'Unmute' : 'Mute'\"")
    expect(mic).toContain(':disabled="held.micLocked"')
    expect(mic).toContain("@click=\"press(() => emit('mic'))\"")
  })

  it('leave the call', () => {
    expect(leave).toContain('aria-label="Leave call"')
    expect(leave).toContain('@click="onLeave"')
  })

  it('have no microphone when the join failed, and keep Leave', () => {
    expect(mic).toContain('v-if="!held.failure"')
    expect(leave).not.toContain('v-if')
  })

  it('are each at least 44px', () => {
    expect(rule('.pcb-btn')).toMatch(/width: 44px;[\s\S]*height: 44px/)
    expect(rule('.pcb-open')).toMatch(/min-height: 52px/)
  })

  it('press at .94 on the icons', () => {
    expect(mic).toContain('v-press="0.94"')
    expect(leave).toContain('v-press="0.94"')
  })
})

describe('a failed join', () => {
  it('turns the bar red, as a status, with the reason in place of the time', () => {
    expect(template).toContain(":role=\"held.failure ? 'status' : undefined\"")
    expect(template).toContain('{{ held.failure ?? time }}')
    expect(rule('.pcb.failed')).toMatch(/background: var\(--danger-hover\)[\s\S]*color: var\(--text-on-danger-hover\)/)
  })
})

describe('leaving', () => {
  it('ignores presses once Leave was pressed, until the bar has gone', () => {
    expect(code).toMatch(/const onLeave = \(\) => press\(\(\) => \{\s*left = true\s*guard\(\)\s*emit\('leave'\)\s*\}\)/)
    expect(code).toMatch(/if \(shown\) left = false/)
  })

  it('keeps what lies under it from being pressed for 300ms, however it goes', () => {
    expect(code).toContain('const SHIELD_MS = 300')
    expect(code).toMatch(/if \(!shown && [^)]*\) guard\(\)/)
    // And for as long as the slide takes, on a slow phone too.
    expect(template).toContain('v-if="shielded || (drawn && !props.shown)" class="pcb-shield"')
    expect(template).toContain('@click.stop')
  })

  it('takes no press while it slides, and lets Send have one while the keyboard is up', () => {
    expect(code).toContain('barTakesPress({ shown: props.shown, keyboard: props.keyboard, moving, left })')
    expect(code).toContain('moving = true')
    expect(template).toContain(':class="{ failed: !!held.failure, away: props.keyboard }"')
    expect(bar).toContain('.pcb.away { pointer-events: none; }')
  })

  it('holds as much room after Leave as the bar really took', () => {
    expect(template).toContain(':style="{ height: `${high}px` }"')
    expect(code).toContain('if (px) high.value = px')
  })

  it('keeps off a cut-out on either side', () => {
    expect(bar).toContain('padding-left: env(safe-area-inset-left, 0px)')
    expect(bar).toContain('padding-right: calc(6px + env(safe-area-inset-right, 0px))')
  })

  it('keeps what it said while it goes', () => {
    // Watching whether it shows too: the screen’s own microphone button is read
    // as the bar comes back.
    expect(code).toContain('watch(() => (props.shown ? snapshot() : null), now => { if (now) held.value = now })')
  })
})

describe('its motion', () => {
  it('rides the toast spring, and 315/32 out of the way of the keyboard', () => {
    expect(code).toContain('PALETTE.toast')
    expect(code).toContain('{ stiffness: 315, damping: 32 }')
    expect(code).toContain('createSpring')
  })

  it('moves by transform, travelling with the pane and never while a finger has it', () => {
    expect(rule('.pcb-place')).toContain('translateY(calc(-1 * max(env(safe-area-inset-bottom, 0px), var(--rest, 0px))))')
    expect(rule('.pcb-place.travel')).toMatch(/transition: transform var\(--dur-4\) var\(--ease-out\)/)
    expect(template).toContain(':class="{ travel: travelling && !props.dragging }"')
  })

  it('lies over the app’s panes and under the search screen, sheets and modals', () => {
    expect(Number(/z-index: (\d+)/.exec(rule('.pcb-place'))?.[1])).toBeLessThan(900)
  })

  it('says how high it is, so that room is kept free under it', () => {
    expect(code).toContain('ResizeObserver')
    expect(code).toContain("emit('height'")
  })
})

describe('the look', () => {
  it('is a green-tinted ground of its own, with the time in the green text token', () => {
    expect(rule('.pcb')).toMatch(/background: linear-gradient\(rgba\(var\(--green-rgb\), [.\d]+\), rgba\(var\(--green-rgb\), [.\d]+\)\), var\(--bg-panel\)/)
    expect(rule('.pcb-time')).toContain('var(--green-text)')
    expect(rule('.pcb-time')).toContain('tabular-nums')
    expect(rule('.pcb-name')).toMatch(/font-size: 14px/)
  })

  it('writes no hex, and nothing Chromium 86 does not know', () => {
    expect(bar).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(style).not.toMatch(/:has\(|light-dark|\btranslate:|\binset:|color-mix/)
  })

  it('takes a moving dot away with reduced motion', () => {
    expect(style).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('formats its timer with the same formatter as the screen', () => {
    expect(script).toContain("import { formatElapsed } from '@/composables/phoneCallRules'")
  })

  it('stops its clock and its timers when it goes', () => {
    expect(code).toMatch(/onBeforeUnmount\([\s\S]*?clearInterval[\s\S]*?clearTimeout/)
  })
})
