import { describe, it, expect } from 'vitest'
import app from '../ChatApp.vue?raw'
import voice from '@/components/phone/PhoneVoiceTab.vue?raw'
import you from '@/components/phone/PhoneYouTab.vue?raw'
import none from '@/components/phone/PhoneNoServers.vue?raw'
import details from '@/components/chat/ConversationDetails.vue?raw'
import notices from '@/components/chat/ServerNoticeView.vue?raw'

/* ChatApp cannot be mounted here (node, no DOM), so it is read from the source. */
const clean = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const source = clean(app)
const style = source.slice(source.indexOf('<style scoped>'))
const row = '<ConnectionBanner row />'

describe('the edge swipe in the app', () => {
  it('goes where the gesture says: true is the conversation', () => {
    expect(source).toMatch(/onSettle: toConversation => \{ mobileNav\.setDragging\(false\); mobileNav\.settle\(toConversation\) \}/)
  })

  it('keeps sideways drags on the conversation from the browser, and pinching to it', () => {
    expect(style).toMatch(/\.shell\.mobile \.main-content,\s*\.shell\.mobile \.chat\{[^}]*touch-action:pan-y pinch-zoom;[^}]*overscroll-behavior-x:none/)
  })
})

describe('the strip’s place on a phone', () => {
  it('is a row under each head', () => {
    expect(source).toMatch(new RegExp(`<div v-else class="sb-search">[\\s\\S]{0,600}?</div>\\s*${row}`))
    expect(source).toMatch(new RegExp(`</div>\\s*${row}\\s*<div[^>]*class="sb-body`))
    expect(source.match(new RegExp(row, 'g'))!.length).toBe(5)
    for (const page of [you, none]) expect(clean(page)).toMatch(new RegExp(`<PhoneTabHead title="\\w+" />\\s*${row}`))
    // Voice's head and strip are not there while the tab is away (chatAppPhoneKept).
    expect(clean(voice)).toMatch(/<PhoneTabHead v-if="!props\.away" title="Voice" \/>\s*<ConnectionBanner v-if="!props\.away" row \/>/)
    expect(clean(details)).toMatch(new RegExp(`</header>\\s*${row}`))
    expect(clean(notices)).toMatch(new RegExp(`</header>\\s*${row}`))
  })

  it('stays at the top over the call screen, the settings and the search', () => {
    const covered = /const fullScreenUp = computed\(\(\) =>([\s\S]*?)\n\S/.exec(source)?.[1] ?? ''
    for (const what of ['showSettings', 'serverSettingsFor', 'showSearchScreen', 'phoneCall.open']) expect(covered).toContain(what)
    expect(source).toContain('watchEffect(() => { connInRows.value = isMobile.value && !fullScreenUp.value })')
  })

  it('lets the server head grow by the status bar, as the other heads do', () => {
    expect(style).toContain('.shell.mobile .sb-header{height:calc(48px + var(--head-inset));padding-top: var(--head-inset)}')
  })
})
