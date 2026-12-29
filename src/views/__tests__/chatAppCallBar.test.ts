/*
 * The running call at the bottom of a phone, as the app wires it. Where the bar
 * rests and which of bar and chip stands in are callBarPlace.test; the bar
 * itself phoneCallBarSource.test. ChatApp cannot be mounted here.
 */
import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'
import chip from '../../components/voice/phone/PhoneCallChip.vue?raw'
import toastStack from '../../components/ui/ToastStack.vue?raw'

const app = source.replace(/\r\n/g, '\n')
const between = (start: string, end: string): string => {
  const from = app.indexOf(start)
  const to = app.indexOf(end, from + start.length)
  if (from === -1 || to === -1) throw new Error(`not in ChatApp.vue: ${start} … ${end}`)
  return app.slice(from, to)
}
const template = app.slice(app.indexOf('\n<template>'), app.indexOf('\n<style'))
const style = app.slice(app.indexOf('\n<style'))
const tags = (name: string) => [...template.matchAll(new RegExp(`<${name}\\b[\\s\\S]*?/>`, 'g'))].map(m => m[0])

describe('the chat’s name beside the chip', () => {
  const src = source.replace(/\r\n/g, '\n')

  it('drops the line under the name at 360 and below while the chip shows', () => {
    expect(src).toContain(":class=\"{ 'has-chip': barPlace === 'chip' }\"")
    expect(src).toContain('@media (max-width: 360px){\n  .shell.mobile .chat-header.has-chip .ch-topic,\n  .shell.mobile .chat-header.has-chip .ch-chev{display:none}')
  })
})

describe('the bar', () => {
  const bar = () => { expect(tags('PhoneCallBar')).toHaveLength(1); return tags('PhoneCallBar')[0] }

  it('is one element at app level, on a touch phone whenever the call screen is down', () => {
    for (const p of [':shown="returnBarShown"', ':keyboard="returnBarShown && barPlace !== \'bar\'"', ':bottom="barBottom"',
      ':conversation="mobileNav.onConversation.value"', ':dragging="mobileNav.dragging.value"', '@height="barHeight = $event"']) expect(bar()).toContain(p)
  })

  it('rests on the tabs or the composer, going between them with the pane', () => {
    expect(app).toContain('barPageUp.value ? 0 : callBarBottom(mobileProgress.value, tabsHeight.value, composerHeight.value))')
    expect(app).toMatch(/const tabsHeight = useBoxHeight\(\(\) => tabsDockRef\.value\)/)
    expect(template).toContain('<div v-if="isMobile" v-show="!keyboardOpen" ref="tabsDockRef" class="tabs-dock">')
  })

  it('measures the composer, which grows with its text, or the line that stands where it would be', () => {
    expect(app).toContain("const composerHeight = useBoxHeight(() => (composerRef.value?.$el as HTMLElement | undefined) ?? lockedRef.value)")
    expect(template).toContain('<p v-else ref="lockedRef" class="composer-locked">')
  })

  it('has the call’s name, people and state, and the same microphone as the screen', () => {
    for (const p of [':name="voice.activeName"', ':talking="callTalking"', ':started-at="voice.connectedAt"', ':failure="callFailure"',
      ':people="barPeople"', ':muted="micOff"', ':mic-locked="callLock !== null"', ':mic-reason="callLock ?? \'\'"',
      '@open="backFromBar"', '@mic="onToggleMute"', '@leave="leaveFromBar"']) expect(bar()).toContain(p)
    expect(app).toContain('const callLock = computed(() => callMicLock({')
    expect(between('const barPeople = computed', '\n)')).toContain('!p.local')
  })

  it('leaves as the call screen’s Leave does, dropping a join still on its way', () => {
    expect(between('const leaveFromBar = () => {', '\n}')).toMatch(/joins\.drop\(\)\s*void vLeave\(\)/)
  })
})

describe('the room kept free under it', () => {
  it('is the bar’s own height, only while it is the one standing in', () => {
    expect(app).toContain("const barRoom = computed(() => (barPlace.value === 'bar' ? barHeight.value : 0))")
    expect(template).toContain(":class=\"{ 'has-call-bar': barRoom > 0 }\"")
    // The toasts are teleported to the body: the height goes on the root element.
    expect(app).toContain("document.documentElement.style.setProperty('--call-bar-h', `${px}px`)")
    expect(app).toContain("onBeforeUnmount(() => document.documentElement.style.removeProperty('--call-bar-h'))")
  })

  it('no longer steps the app down', () => {
    expect(style).not.toContain('margin-top: calc(var(--conn-h, 0px) + var(--call-bar-h')
    expect(style).not.toMatch(/- var\(--call-bar-h, 0px\)\) \/ var\(--zoom-factor/)
  })

  it('is free below both lists, above the composer and at the foot of a screen without one', () => {
    expect(style).toContain('.shell.mobile .rail,\n.shell.mobile .sidebar{bottom:calc(var(--tabs-h) + var(--call-bar-h, 0px))}')
    expect(style).toContain('.shell.mobile .chat :deep(.input-area),\n.shell.mobile .chat .composer-locked{margin-top:var(--call-bar-h, 0px)}')
    expect(style).toContain('.has-call-bar .shell.mobile .main-content{padding-bottom:calc(var(--call-bar-h) + env(safe-area-inset-bottom, 0px))}')
  })

  it('lifts the toasts over it', () => {
    expect(toastStack).toContain('+ var(--call-bar-h, 0px) + 24px)')
  })
})

describe('the chip', () => {
  it('stands in the header of a conversation while the keyboard is up', () => {
    const found = tags('PhoneCallChip')
    expect(found).toHaveLength(2)
    for (const t of found) {
      for (const p of ['v-if="barPlace === \'chip\'"', ':started-at="voice.connectedAt"', ':muted="micOff || callLock !== null"', '@open="backFromBar"']) expect(t).toContain(p)
    }
    expect(app).toContain("const barPlace = computed(() => callPlace({ shown: returnBarShown.value, keyboard: keyboardOpen.value, onConversation: mobileNav.onConversation.value }))")
  })

  it('is a button with the time and the microphone, 44px to hit', () => {
    expect(chip).toMatch(/<button[^>]*type="button"[^>]*:aria-label="label"[^>]*@click="emit\('open'\)"/)
    expect(chip).toContain('formatElapsed(')
    expect(chip).toMatch(/props\.muted \? MicOff : Mic/)
    expect(chip).toMatch(/\.pcc \{[^}]*min-height: 44px/)
    expect(chip).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('folding away a call joined from Chats', () => {
  it('goes back to the list, so the channel under the stage is not read', () => {
    expect(between('const backToVoice = () => {', '\n')).toContain("mobileNav.tab.value !== 'servers'")
  })
})
