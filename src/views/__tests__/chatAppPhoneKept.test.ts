import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'
import voice from '../../components/phone/PhoneVoiceTab.vue?raw'

/**
 * The phone's Chats and Voice lists stay made once shown, hidden while another
 * tab is up. Hidden, they must not count as up for anything. Read from the
 * source, like the other ChatApp tests.
 */
const app = source.replace(/\r\n/g, '\n')
const template = app.slice(app.indexOf('\n<template>'), app.indexOf('\n<style'))
const home = template.slice(template.indexOf('<aside v-if="homeMade"'), template.indexOf('<!-- Channel sidebar (server view)'))

describe('the kept lists', () => {
  it('are made by useKeptList, on a phone only', () => {
    expect(app).toContain("const homeMade = useKeptList(isMobile, () => shownList.value === 'home')")
    expect(app).toContain("const voiceUp = computed(() => isMobile.value && mobileNav.tab.value === 'voice')")
    expect(app).toContain('const voiceMade = useKeptList(isMobile, () => voiceUp.value)')
  })

  it('are hidden, not taken down', () => {
    expect(template).toContain('<aside v-if="homeMade" v-show="shownList===\'home\'"')
    expect(template).toContain('<aside v-if="voiceMade" v-show="voiceUp"')
    expect(template).toContain(':away="!voiceUp"')
  })

  it('leave the other lists a chain of their own', () => {
    expect(template).toContain('<aside v-if="isMobile && shownList===\'server\' && (noServers || serversLost)"')
    expect(template).toContain('<aside v-else-if="shownList===\'server\'"')
    expect(template).toContain('<aside v-if="isMobile && mobileNav.tab.value === \'you\'"')
  })

  it('hold nothing but the rows while hidden: no strip, player or call panel', () => {
    const around = [...home.matchAll(/<template v-if="shownList==='home'">[\s\S]*?\n {8}<\/template>/g)].map(m => m[0]).join('')
    for (const part of ['<PhoneChatsHeader', '<ConnectionBanner row', '<MiniPlayer', '<VoiceConnectedPanel']) {
      expect(around, part).toContain(part)
    }
    expect(around).not.toContain('class="sb-body"')
  })

  it('stop the minute clock of the rows while hidden', () => {
    expect(app).toContain("watch([isMobile, appFocused, shownList], () => rowClock(isMobile.value && shownList.value === 'home'), { immediate: true })")
  })

  it('leave no head or strip in a hidden Voice list, and sort it anew each time it is shown', () => {
    expect(voice).toContain('<PhoneTabHead v-if="!props.away" title="Voice" />')
    expect(voice).toContain('<ConnectionBanner v-if="!props.away" row />')
    expect(voice).toContain('if (old?.[2]) hold = roomHolder()')
  })
})

describe('what happens while the chats list is hidden', () => {
  it('leaves its rows as they were drawn', () => {
    const rows = app.slice(app.indexOf('const phoneChats = computed'), app.indexOf('/** The tab bar\'s counts.'))
    expect(rows).toContain("if (shownList.value !== 'home') return was ?? []")
    // Before anything else is read: what is read is what draws the list again.
    expect(rows.indexOf("shownList.value !== 'home'")).toBeLessThan(rows.indexOf('authUser.value'))
  })

  it('and an unchanged row is not made again, so that drawing the view costs it nothing', () => {
    expect(template).toContain('v-memo="[c, row, openRow === c.id]"')
  })
})
