/*
 * What the phone's call bar lies over and under. It has a live Leave button,
 * so anything that opens over the app must be above it: the real z-index
 * numbers are read from each file and compared.
 */
import { describe, it, expect } from 'vitest'
import bar from '../../components/voice/phone/PhoneCallBar.vue?raw'
import chatApp from '../ChatApp.vue?raw'
import details from '../../components/chat/ConversationDetails.vue?raw'
import input from '../../components/chat/MessageInput.vue?raw'
import viewer from '../../components/chat/MediaViewer.vue?raw'
import modal from '../../components/modals/ModalBase.vue?raw'
import popout from '../../components/profile/ProfilePopout.vue?raw'
import search from '../../components/search/SearchScreen.vue?raw'
import panel from '../../components/ui/AnchoredPanel.vue?raw'
import sheet from '../../components/ui/BottomSheet.vue?raw'
import menu from '../../components/ui/ContextMenu.vue?raw'
import toasts from '../../components/ui/ToastStack.vue?raw'
import flyout from '../../components/voice/CallFlyout.vue?raw'
import incoming from '../../components/voice/IncomingCallModal.vue?raw'
import screen from '../../components/voice/phone/PhoneCallScreen.vue?raw'

const z = (source: string, selector: string): number => {
  const text = source.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
  const name = selector.replace(/[.\-]/g, '\\$&')
  const found = new RegExp(`(?:^|[\\n}{])[ \\t]*${name}[ \\t]*\\{[^}]*?z-index:\\s*(\\d+)`).exec(text)
  if (!found) throw new Error(`no z-index for ${selector}`)
  return Number(found[1])
}
const own = z(bar, '.pcb-place')

describe('the call bar’s place in the stack', () => {
  it.each([
    ['the emoji sheet’s scrim', chatApp, '.emoji-scrim'],
    ['the emoji sheet', chatApp, '.emoji-float'],
    ['the members sheet’s scrim', chatApp, '.m-sheet-scrim'],
    ['the members sheet', chatApp, '.shell.mobile .members-panel'],
    ['a bottom sheet', sheet, '.bs-root'],
    ['a menu', menu, '.cm-scrim'],
    ['a popover', panel, '.ap'],
    ['a profile card', popout, '.pp'],
    ['a dialog', modal, '.overlay'],
    ['the image viewer', viewer, '.mv'],
    ['the search screen', search, '.ss'],
    ['the call screen', screen, '.pcs'],
    ['a call flyout', flyout, '.fly'],
    ['a toast', toasts, '.ts'],
    ['the incoming call', incoming, '.ic-overlay'],
  ])('is under %s', (_, source, selector) => {
    expect(own).toBeLessThan(z(source, selector))
  })

  it.each([
    ['the conversation’s details page', details, '.cd'],
    ['the pinned messages', chatApp, '.pinned-sidebar'],
    ['a command’s answer', input, '.cmd-note'],
  ])('is over %s, which keeps room for it', (_, source, selector) => {
    expect(own).toBeGreaterThan(z(source, selector))
  })
})

describe('the room kept for it', () => {
  const app = chatApp.replace(/\r\n/g, '\n')

  it('rests at the bottom edge of the details page and the pinned messages, which end above it', () => {
    expect(app).toContain('const barPageUp = computed(() => (showPinned.value && mobileNav.onConversation.value) || (showDetails.value && isMobile.value && (view.value === \'dm\' || view.value === \'group\')))')
    expect(app).toContain('barPageUp.value ? 0 : callBarBottom(')
    expect(app).toContain('.has-call-bar .cd,\n.has-call-bar .shell.mobile .pinned-sidebar{padding-bottom:calc(var(--call-bar-h) + env(safe-area-inset-bottom, 0px))}')
  })

  it('lifts what floats over the composer above the bar', () => {
    for (const s of ['.ac-float', '.tt-float', '.cmd-note']) {
      const rule = new RegExp(`\\n\\${s} \\{[^}]*`).exec(input.replace(/\r\n/g, '\n'))?.[0] ?? ''
      expect(rule, s).toContain('bottom: calc(100% + var(--call-bar-h, 0px))')
    }
  })
})
