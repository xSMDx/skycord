/*
 * "Live now" above the chats. It cannot be mounted here (node, no DOM), so it
 * is read from the source, with ChatApp's wiring of it. Which rooms have people
 * and in which order is voiceRooms and roomHolder (phoneTabs.test).
 */
import { describe, it, expect } from 'vitest'
import strip from '../PhoneLiveNow.vue?raw'
import chatApp from '../../../views/ChatApp.vue?raw'

const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(strip)?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') ?? ''
const template = /<template>([\s\S]*)<\/template>/.exec(strip)?.[1].replace(/<!--[\s\S]*?-->/g, '') ?? ''
const style = [...strip.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
const app = chatApp.replace(/\r\n/g, '\n')
const between = (start: string, end: string): string => {
  const from = app.indexOf(start)
  const to = app.indexOf(end, from + start.length)
  if (from === -1 || to === -1) throw new Error(`not in ChatApp.vue: ${start} … ${end}`)
  return app.slice(from, to)
}

describe('what it shows', () => {
  it('only rooms with people that you may join, never your own', () => {
    expect(script).toContain('rows.filter(r => r.people.length && !r.locked && r.id !== liveId)')
  })

  it('draws nothing at all with none, not even a heading', () => {
    expect(template.trim()).toMatch(/^<section v-if="cards\.length" class="pln"/)
    expect(template).toContain('Live now')
    expect(template).toContain('Messages')
  })

  it('keeps the rooms in their places under a finger, and holds them while the list is hidden', () => {
    expect(script).toContain('roomHolder()')
    expect(script).toContain('if (away) return')
  })
})

describe('a card', () => {
  it('opens who is inside from the name, and joins from Join', () => {
    expect(template).toMatch(/<button type="button" class="pln-who"[^>]*@click="emit\('people', r\.id\)"/)
    expect(template).toMatch(/<PhoneRoomJoin[\s\S]*?:joining="r\.id === props\.joiningId"[\s\S]*?@join="emit\('join', r\.id\)"/)
  })

  it('looks as the mock: 12px corners, faces of 30px, the name 14/600 and the server 12px', () => {
    expect(style).toMatch(/\.pln-card \{[^}]*border-radius: var\(--edge-xl\)/)
    expect(style).toMatch(/\.pln-face \{[^}]*width: 30px; height: 30px/)
    expect(style).toMatch(/\.pln-name \{[^}]*font-size: 14px; font-weight: 600/)
    expect(style).toMatch(/\.pln-server \{[^}]*font-size: 12px/)
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })

  it('scrolls sideways by itself, leaving the page and the rows alone', () => {
    expect(style).toMatch(/\.pln-row \{[^}]*overflow-x: auto/)
    expect(style).toMatch(/\.pln-row \{[^}]*overscroll-behavior-x: contain/)
    expect(style).toMatch(/\.pln-row \{[^}]*touch-action: pan-x pan-y/)
  })
})

describe('in the app', () => {
  it('stands over the chats on a phone, inside the list', () => {
    const body = between('<div class="sb-body" @scroll.passive="openRow = null"', '<div class="sb-nav"')
    expect(body).toContain('<PhoneLiveNow v-if="isMobile"')
    for (const p of [':away="!chatsUp"', ':rooms="liveRows"', ':live-id="liveRoomId"', ':joining-id="joins.roomId.value"',
      '@join="joinFromVoice"', '@people="sheetId = $event"']) expect(body).toContain(p)
  })

  it('asks only for the servers that have somebody in a room, and only while the chats are up', () => {
    expect(app).toContain("const chatsUp = computed(() => isMobile.value && mobileNav.tab.value === 'chats')")
    expect(app).toContain('const facesMissing = (sid: string): boolean => (voiceUp.value || chatsUp.value) && !!voiceActivityByServer.value[sid] && !membersByServer.value[sid]')
    const want = between('// Live now, over the chats:', '{ immediate: true })')
    expect(want).toContain('chatsUp.value ? servers.value.filter(s => voiceActivityByServer.value[s.id]).map(s => s.id).join() :')
    expect(want).toContain('names.want(')
  })

  it('asks once more for what did not load, on coming back to Chats or on a reconnect', () => {
    const again = between('// One more try for what did not load', '\n})')
    expect(again).toContain('watch([chatsUp, socketConnected]')
    expect(again).toContain('if (!up || !on || (was && wasOn)) return')
    expect(again).toContain('names.retry(')
    expect(again).toContain('names.want(')
    expect(again).not.toMatch(/setTimeout|setInterval/)
  })

  it('does no work while the chats are hidden', () => {
    expect(app).toContain('const liveRows = computed<VoiceRoomRow[]>(() => (chatsUp.value ? rooms() : []))')
    expect(app).toContain('const voiceRows = computed<VoiceRoomRow[]>(() => !isMobile.value || !(voiceUp.value || sheetId.value) ? [] : rooms())')
  })

  it('joins the way the Voice tab does', () => {
    expect(between('const joinFromVoice = ', '\n}')).toContain('voiceRows.value.find(r => r.id === channelId) ?? liveRows.value.find(r => r.id === channelId)')
  })
})
