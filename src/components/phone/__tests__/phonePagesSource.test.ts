/// <reference types="node" />
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'

/*
 * The screens behind the phone's tabs cannot be mounted here (node, no DOM), so
 * they are read from the source. What they list and say are plain functions,
 * tested in composables/__tests__/phoneTabs.
 */
const sfc = (name: string) => {
  const path = resolve(__dirname, '..', `${name}.vue`)
  const all = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const script = /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(all)?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '') ?? ''
  const template = /<template>([\s\S]*)<\/template>/.exec(all)?.[1].replace(/<!--[\s\S]*?-->/g, '') ?? ''
  const style = [...all.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = (selector: string): string => {
    const found = new RegExp(`(?:^|\\n)${selector.replace(/[.()[\]"*+]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style)?.[1]
    expect(found, `${name}: ${selector} has a rule`).toBeDefined()
    return found!
  }
  const buttons = [...template.matchAll(/<button\b[\s\S]*?<\/button>/g)].map(m => m[0])
  const button = (cls: string): string => {
    const found = buttons.find(b => new RegExp(`class="(?:[^"]* )?${cls}(?: [^"]*)?"`).test(b.slice(0, b.indexOf('>') + 200)))
    expect(found, `${name}: a button .${cls}`).toBeTruthy()
    return found!
  }
  return { script, template, style, rule, buttons, button }
}

const head = sfc('PhoneTabHead')
const chats = sfc('PhoneChatsHeader')
const none = sfc('PhoneNoServers')
const you = sfc('PhoneYouTab')
const voice = sfc('PhoneVoiceTab')
const sheet = sfc('PhoneRoomSheet')
const join = sfc('PhoneRoomJoin')
const lost = sfc('PhoneLoadFailed')

describe('the head of a tab', () => {
  it('is a title and a place for buttons, at least 52px under the status bar', () => {
    expect(head.template).toMatch(/<h2 class="pth-title">\{\{ title \}\}<\/h2>\s*<slot \/>/)
    expect(head.rule('.pth')).toMatch(/min-height: calc\(52px \+ env\(safe-area-inset-top, 0px\)\)/)
    expect(head.rule('.pth')).toMatch(/padding: env\(safe-area-inset-top, 0px\) /)
    expect(head.rule('.pth-title')).toMatch(/font-size: 22px/)
    expect(head.rule('.pth-title')).toMatch(/font-weight: 700/)
    expect(head.rule('.pth-title')).toMatch(/var\(--font-display\)/)
  })

  it('is what every tab with a head uses', () => {
    expect(chats.template).toContain('<PhoneTabHead title="Chats"')
    expect(none.template).toContain('<PhoneTabHead title="Servers"')
    expect(voice.template).toContain('<PhoneTabHead v-if="!props.away" title="Voice"')
    expect(you.template).toContain('<PhoneTabHead title="You"')
  })
})

describe('the Chats header', () => {
  it('has Friends, which says how many requests wait, and New message', () => {
    expect(chats.script).toMatch(/defineProps<\{ requests: number \}>/)
    expect(chats.script).toMatch(/defineEmits<\{ friends: \[\]; newMessage: \[\]; search: \[\] \}>/)
    expect(chats.button('pch-friends')).toMatch(/:aria-label="friendsName\(props\.requests\)"/)
    expect(chats.button('pch-friends')).toMatch(/@click="emit\('friends'\)"/)
    expect(chats.button('pch-friends')).toMatch(/<span class="pch-badge" aria-hidden="true">\s*<UnreadBadge :count="props\.requests" :cap="99"/)
    expect(chats.button('pch-new')).toMatch(/aria-label="New message"/)
    expect(chats.button('pch-new')).toMatch(/@click="emit\('newMessage'\)"/)
  })

  it('gives both 44px and the small press', () => {
    expect(chats.button('pch-friends')).toMatch(/v-press="0\.94"/)
    expect(chats.button('pch-new')).toMatch(/v-press="0\.94"/)
    expect(chats.rule('.pch-btn')).toMatch(/width: 44px; height: 44px/)
  })

  it('has the search field as a button that says what it finds', () => {
    expect(chats.button('pch-find')).toMatch(/<span class="pch-find-text">Find or start a conversation<\/span>/)
    expect(chats.button('pch-find')).toMatch(/@click="emit\('search'\)"/)
    expect(chats.rule('.pch-find')).toMatch(/min-height: 44px/)
    expect(chats.template).not.toMatch(/<input/)
  })

  it('leaves the connection strip to the parent', () => {
    expect(chats.template).toContain('<PhoneTabHead')
    expect(chats.script + chats.template).not.toContain('ConnectionBanner')
  })
})

describe('in no server', () => {
  it('offers the three ways in, joining first and in the accent', () => {
    expect(none.script).toMatch(/defineEmits<\{ create: \[\]; join: \[\]; explore: \[\]; retry: \[\] \}>/)
    expect(none.buttons.map(b => [/emit\('(\w+)'\)/.exec(b)?.[1], />\s*([^<>]+?)\s*<\/button>/.exec(b)?.[1]])).toEqual([
      ['join', 'Join with an invite'], ['create', 'Create a server'], ['explore', 'Explore public servers'],
    ])
    expect(none.button('pns-main')).toContain("emit('join')")
    expect(none.rule('.pns-main')).toMatch(/background: var\(--accent\)/)
  })

  it('presses each as a full button, at least 46px', () => {
    for (const b of none.buttons) expect(b).toMatch(/\bv-press\b(?!=)/)
    expect(none.rule('.pns-btn')).toMatch(/min-height: 46px/)
  })
})

describe('the You tab', () => {
  it('opens the profile from the face and from the Status row', () => {
    expect(you.button('pyt-me')).toContain("emit('profile'")
    expect(you.button('pyt-status')).toContain("emit('profile'")
    expect(you.rule('.pyt-face')).toMatch(/width: 64px; height: 64px/)
    expect(you.template).toMatch(/<StatusDot[^>]*:status="props\.status"/)
  })

  // The app's profile popout hangs off the element that was tapped.
  it('hands the tap on, for the profile to open from', () => {
    expect(you.script).toMatch(/profile: \[e: MouseEvent\]/)
    for (const cls of ['pyt-me', 'pyt-status']) expect(you.button(cls)).toContain("@click=\"emit('profile', $event)\"")
  })

  it('has the two switches, which say what they hold', () => {
    const rows = [...you.template.matchAll(/<ToggleSwitch[\s\S]*?<\/ToggleSwitch>/g)].map(m => m[0])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatch(/:model-value="micShown" :disabled="props\.serverMuted"[^>]*@update:model-value="emit\('mic'\)"/)
    expect(rows[0]).toContain('Join calls with my mic on')
    expect(rows[1]).toMatch(/:model-value="soundShown" :disabled="props\.serverDeafened"[^>]*@update:model-value="emit\('sound'\)"/)
    expect(rows[1]).toContain('Sound on')
  })

  it('has Settings, and Your music only when there is music', () => {
    expect(you.button('pyt-settings')).toMatch(/@click="emit\('settings'\)"/)
    expect(you.button('pyt-music')).toMatch(/v-if="props\.music"[\s\S]*@click="emit\('music'\)"[\s\S]*Your music/)
    expect(you.buttons).toHaveLength(4)
  })

  it('wraps the status under the word Status when both do not fit, and cuts neither', () => {
    expect(you.button('pyt-status')).toMatch(/<span class="pyt-grow pyt-both">\s*<span>Status<\/span>\s*<span class="pyt-value">/)
    expect(you.rule('.pyt-both')).toMatch(/flex-wrap: wrap/)
    expect(you.rule('.pyt-value')).not.toMatch(/ellipsis|nowrap/)
  })

  it('says why a switch is held off, and dims only the switch', () => {
    expect(you.script).toContain('const micShown = computed(() => props.micOn && !props.serverMuted)')
    expect(you.script).toContain('const soundShown = computed(() => props.soundOn && !props.serverDeafened)')
    expect(you.template).toContain('<span v-if="props.serverMuted" class="pyt-why">A server has muted you</span>')
    expect(you.template).toContain('<span v-if="props.serverDeafened" class="pyt-why">A server has deafened you</span>')
    expect(you.rule('.pyt-why')).toMatch(/font-size: 13px[\s\S]*color: var\(--text-3\)/)
    // By weight, not by which stylesheet comes last: ToggleSwitch dims .tsw:disabled.
    expect(you.rule('.pyt-row.tsw:disabled')).toMatch(/opacity: 1/)
    expect(you.rule('.pyt-row.tsw:disabled :deep(.tsw-track)')).toMatch(/opacity: \.5/)
  })

  it('leaves the picture unnamed, since the button says the name', () => {
    // The name still picks the picture that stands in for one that does not load.
    expect(you.template).toMatch(/<span class="pyt-face" aria-hidden="true">\s*<Avatar still :src="props\.avatar" :alt="props\.name" /)
  })

  it('resets the switch rows itself, for a WebView that may not know :where', () => {
    expect(you.rule('.pyt-row')).toMatch(/border: 0/)
    expect(you.rule('.pyt-row')).toMatch(/background: none/)
    expect(you.rule('.pyt-row')).toMatch(/min-height: 50px/)
  })
})

describe('the Voice tab', () => {
  it('takes what it lists and marks you, and asks the parent for everything else', () => {
    expect(voice.script).toMatch(/defineProps<\{ rooms: VoiceRoomRow\[\]; loading: boolean; liveId: string \| null; selfId: string; joiningId\?: string \| null; failed\?: boolean; retrying\?: boolean; away\?: boolean; roomsFailed\?: boolean; roomsRetrying\?: boolean \}>/)
    expect(voice.script).toMatch(/defineEmits<\{ join: \[id: string\]; people: \[id: string\]; return: \[\]; invite: \[\]; retry: \[\]; retryRooms: \[\] \}>/)
    expect(voice.template).not.toContain('BottomSheet')
  })

  it('holds the rooms where they were while it is up', () => {
    // One holder for as long as the tab is up: made inside the watch it would forget.
    expect(voice.script).toMatch(/^let hold = roomHolder\(\)$/m)
    expect(voice.script).toContain('shown.value = hold(rooms, loading)')
    expect(voice.template).not.toContain('props.rooms.filter')
  })

  it('opens the sheet from the name, and joins only from Join', () => {
    for (const cls of ['pvt-name', 'pvt-quiet-name']) {
      expect(voice.button(cls)).toMatch(/@click="emit\('people', r\.id\)"/)
      expect(voice.button(cls)).not.toContain("emit('join'")
    }
    expect(voice.template).toContain('@join="emit(\'join\', r.id)" @return="emit(\'return\')"')
  })

  it('shows a locked room as a quiet one with a lock and no Join', () => {
    expect(voice.template).toMatch(/<div v-if="r\.locked" class="pvt-quiet-name pvt-locked">\s*<Lock\b/)
    expect(voice.template).toContain('(no access)')
    expect(voice.template).toMatch(/<PhoneRoomJoin\s+v-if="!r\.locked \|\| r\.id === props\.liveId" quiet/)
  })

  it('puts first names under the faces, and You for yourself', () => {
    expect(voice.script).toMatch(/roomFaces\(r\.people\)/)
    expect(voice.script).toMatch(/p\.id === props\.selfId \? 'You' : firstName\(p\.name\)/)
    expect(voice.template).toContain('<span aria-hidden="true">+{{ more }}</span><span class="sr-only">and {{ more }} more</span>')
  })

  it('cuts a long server name, never the number of people after it', () => {
    expect(voice.template).toMatch(/<span class="pvt-server">\{\{ r\.serverName \}\}<\/span><span class="pvt-count">, \{\{ peopleCount\(r\.people\.length\) \}\}<\/span>/)
    expect(voice.rule('.pvt-server')).toMatch(/min-width: 0[\s\S]*text-overflow: ellipsis/)
    expect(voice.rule('.pvt-count')).toMatch(/flex: none/)
  })

  it('draws the Join that is loading as a pill', () => {
    expect(voice.template).toMatch(/<Skeleton class="pvt-wait-pill"/)
    expect(voice.rule('.pvt-wait .pvt-wait-pill')).toMatch(/border-radius: var\(--edge-pill\)/)
  })

  it('draws a face as a plain image unless it moves or is framed', () => {
    expect(voice.template).toMatch(/<Avatar v-if="framed\(p\)" still/)
    expect(voice.template).toMatch(/<img v-else[^>]*@error="onFaceError\(\$event, p\.name\)"/)
  })

  it('says Quiet rooms, shows rows while loading, and has words for none', () => {
    expect(voice.template).toContain('Quiet rooms')
    expect(voice.template).toMatch(/v-if="props\.loading && !props\.failed"/)
    expect(voice.template).toContain('<Skeleton')
    expect(voice.template).toMatch(/v-else-if="!shown\.length && !props\.loading"/)
    expect(voice.template).toContain('No rooms yet')
    expect(voice.template).toContain('Voice rooms from your servers show up here, with the people who are in them.')
    expect(voice.button('pvt-invite')).toMatch(/@click="emit\('invite'\)"[\s\S]*Join with an invite/)
  })
})

describe('the sheet with who is inside', () => {
  it('fits what it holds and takes a room or nothing', () => {
    expect(sheet.script).toMatch(/defineProps<\{ room: VoiceRoomRow \| null; live: boolean; joining\?: boolean \}>/)
    expect(sheet.script).toMatch(/defineEmits<\{ close: \[\]; join: \[id: string\]; return: \[\]; person: \[id: string\] \}>/)
    expect(sheet.template).toMatch(/<BottomSheet :open="props\.room !== null"[^>]*height="fit"[^>]*@close="emit\('close'\)"/)
  })

  it('keeps the last room while it slides away, and follows the one it is given', () => {
    expect(sheet.script).toMatch(/watch\(\(\) => \[props\.room, props\.live, props\.joining\][\s\S]*?if \(props\.room\) held\.value = \{ room: props\.room, live: props\.live, joining: props\.joining \}[\s\S]*?\{ immediate: true \}\)/)
    expect(sheet.template).not.toContain('props.room.')
  })

  it('has a 48px row for each person, and words for nobody', () => {
    expect(sheet.button('prs-person')).toMatch(/@click="emit\('person', p\.id\)"/)
    expect(sheet.rule('.prs-person')).toMatch(/min-height: 48px/)
    expect(sheet.template).toContain('Nobody is here')
  })

  it('has Join or Return across the width, and no Join for a locked room', () => {
    expect(sheet.button('prs-go')).toMatch(/v-if="!held\.room\.locked \|\| held\.live"/)
    expect(sheet.button('prs-go')).toMatch(/held\.live \? emit\('return'\) : emit\('join', held\.room\.id\)/)
    expect(sheet.button('prs-go')).toContain(`<template v-if="held.live">Return</template><SwapText v-else :text="held.joining ? 'Joining' : 'Join'" />`)
    expect(sheet.button('prs-go')).toMatch(/v-press\b/)
    expect(sheet.rule('.prs-go')).toMatch(/width: 100%/)
  })
})

describe('the corners of the Voice tab and the sheet', () => {
  it('makes each card’s room name a heading', () => {
    expect(voice.template).toMatch(/<h3 class="pvt-heading">\s*<button type="button" class="pvt-name"[\s\S]*?<\/button>\s*<\/h3>/)
  })

  it('gives a quiet row 6px above and below, inside its name', () => {
    expect(voice.rule('.pvt-quiet-name')).toMatch(/padding: 6px 0/)
  })

  it('says a room locked meanwhile is out of reach, not empty', () => {
    expect(sheet.template).toContain("{{ held.room.locked ? 'You no longer have access to this room' : 'Nobody is here' }}")
  })

  it('wraps the room’s name in the sheet’s head', () => {
    expect(sheet.rule('.prs-room')).toMatch(/overflow-wrap: anywhere/)
    expect(sheet.rule('.prs-room')).not.toMatch(/nowrap|ellipsis/)
  })
})

describe('servers that could not be loaded', () => {
  it('are said so, with Try again, in place of the empty Servers and Voice', () => {
    expect(lost.script).toContain("title: 'Could not load your servers'")
    expect(lost.template).toContain('<h3 class="plf-title">{{ props.title }}</h3>')
    expect(lost.button('plf-again')).toMatch(/v-press\b(?!=)[\s\S]*@click="emit\('retry'\)"[\s\S]*<SwapText :text="props\.retrying \? 'Trying again…' : 'Try again'" \/>/)
    expect(lost.rule('.plf-again')).toMatch(/min-height: 46px/)
    // A try that failed again says so aloud: nothing else on screen changes.
    expect(lost.template).toContain('<p class="sr-only" role="status">{{ said }}</p>')
    expect(lost.script).toContain("watch(() => props.retrying, on => { said.value = on ? '' : props.title })")
    expect(none.template).toMatch(/<PhoneLoadFailed v-if="props\.failed" :retrying="props\.retrying" @retry="emit\('retry'\)" \/>\s*<template v-else>/)
    expect(voice.template).toMatch(/<PhoneLoadFailed :retrying="props\.retrying" @retry="emit\('retry'\)" \/>/)
    expect(voice.template).toContain('v-if="props.loading && !props.failed"')
    // Rooms that did not come are said too, in place of "No rooms yet".
    expect(voice.template).toMatch(/v-else-if="props\.roomsFailed && !shown\.length"[^>]*>\s*<PhoneLoadFailed title="Could not load your rooms" :retrying="props\.roomsRetrying" @retry="emit\('retryRooms'\)" \/>[\s\S]*v-else-if="!shown\.length && !props\.loading"/)
  })
})

describe('all of them', () => {
  const all = { head, chats, none, you, voice, sheet, join, lost }

  it('use nothing the Android app’s Chromium 86 does not know', () => {
    for (const [name, c] of Object.entries(all)) {
      expect(c.style, name).not.toMatch(/(^|[;{\s])(inset|translate|aspect-ratio):|:has\(|\ddvh|light-dark\(|color-mix\(/)
      expect(c.style, name).not.toBe('')
    }
  })

  // --bg-panel is the page's own colour in some themes, so the edge is the box.
  it('gives each box that stands on the page an edge', () => {
    for (const [c, box] of [[chats, '.pch-find'], [voice, '.pvt-room'], [you, '.pyt-group']] as const) {
      expect(c.rule(box)).toContain('border: 1px solid var(--border)')
    }
  })

  // The box they are mounted in ends above the tab bar (ChatApp's --tabs-h).
  it('scroll their own list, so the last row ends where their box does', () => {
    for (const [c, body] of [[none, '.pns-body'], [you, '.pyt-body'], [voice, '.pvt-body']] as const) {
      expect(c.rule(body)).toMatch(/flex: 1 1 0; min-height: 0; overflow-y: auto/)
    }
  })
})

describe('the Join or Return of a room in the Voice tab', () => {
  it('is one component, on the card and on the quiet row', () => {
    const uses = [...voice.template.matchAll(/<PhoneRoomJoin\b[\s\S]*?\/>/g)].map(m => m[0])
    expect(uses).toHaveLength(2)
    for (const u of uses) {
      for (const part of [':live="r.id === props.liveId"', ':joining="r.id === props.joiningId"', ':name="r.name"', ':server="r.serverName"']) expect(u).toContain(part)
    }
    expect(uses[0]).not.toContain(' quiet')
    expect(uses[1]).toContain(' quiet')
    expect(voice.template).not.toMatch(/<button[^>]*class="pvt-join/)
  })

  it('returns for the room you are in and joins for any other', () => {
    expect(join.script).toMatch(/defineProps<\{ live: boolean; joining: boolean; name: string; server: string; quiet\?: boolean \}>/)
    expect(join.script).toMatch(/defineEmits<\{ join: \[\]; return: \[\] \}>/)
    expect(join.button('pvt-join')).toContain(`@click="props.live ? emit('return') : emit('join')"`)
  })

  it('says Return, Join or Joining, and to a screen reader with the room and server', () => {
    expect(join.button('pvt-join')).toContain(':aria-label="joinLabel(props, props.name, props.server)"')
    expect(join.button('pvt-join')).toContain(`<template v-if="props.live">Return</template><SwapText v-else :text="props.joining ? 'Joining' : 'Join'" />`)
  })

  it('is 44px to hit and presses its pill, not the box around it', () => {
    expect(join.button('pvt-join')).toMatch(/v-press\b(?!=)/)
    expect(join.rule('.pvt-join')).toMatch(/min-height: 44px/)
    expect(join.rule('.pvt-join:active')).toMatch(/box-shadow: none/)
    expect(join.rule('.pvt-join:active .pvt-pill')).toMatch(/var\(--press-veil\)/)
  })

  it('says it in the sheet too, and keeps saying it while the sheet slides away', () => {
    const swap = `<SwapText v-else :text="`
    expect(sheet.button('prs-go')).toContain(`${swap}held.joining ? 'Joining' : 'Join'"`)
    expect(sheet.button('prs-go')).toContain(":aria-label=\"held.live ? undefined : `${held.joining ? 'Joining' : 'Join'} ${held.room.name}, ${held.room.serverName}`\"")
    expect(sheet.script).toContain('held.value = { room: props.room, live: props.live, joining: props.joining }')
  })
})
