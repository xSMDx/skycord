import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useMobileNav, MOBILE_TABS, type MobileTab } from '../useMobileNav'

const nav = useMobileNav()

// The module keeps its state between tests, as it does between views.
beforeEach(() => { nav.selectTab('chats') })

describe('the tabs', () => {
  it('are four, in the order of the bar', () => {
    expect([...MOBILE_TABS]).toEqual(['chats', 'servers', 'voice', 'you'])
  })

  it('start on the chats list', async () => {
    vi.resetModules()
    const fresh = (await import('../useMobileNav')).useMobileNav()
    expect(fresh.tab.value).toBe('chats')
    expect(fresh.screen.value).toBe('list')
  })

  it('opening a conversation keeps the tab, and back returns to it', () => {
    nav.selectTab('voice')
    nav.openConversation()
    expect(nav.tab.value).toBe('voice')
    expect(nav.screen.value).toBe('conversation')
    nav.backToList()
    expect(nav.tab.value).toBe('voice')
    expect(nav.screen.value).toBe('list')
  })

  it('opening with a home tab goes there, with the conversation over it', () => {
    nav.openConversation('servers')
    expect(nav.tab.value).toBe('servers')
    expect(nav.screen.value).toBe('conversation')
    expect(nav.progress.value).toBe(1)
    nav.backToList()
    expect(nav.tab.value).toBe('servers')
  })

  it('a home that is not a tab does not become the tab', () => {
    nav.selectTab('you')
    // A template that passes the handler by name hands it the event.
    for (const junk of [{ type: 'click' }, 'friends', '', null, 0]) {
      nav.openConversation(junk as unknown as MobileTab)
      expect(nav.tab.value).toBe('you')
      expect(nav.screen.value).toBe('conversation')
    }
  })

  it('choosing a tab takes a pushed conversation off the screen', () => {
    nav.openConversation()
    nav.selectTab('servers')
    expect(nav.tab.value).toBe('servers')
    expect(nav.screen.value).toBe('list')
    expect(nav.progress.value).toBe(0)
  })

  it('a swipe does not change the tab', () => {
    nav.selectTab('voice')
    nav.openConversation()
    nav.setDragging(true)
    nav.setProgress(0.4)
    nav.setDragging(false)
    nav.settle(false)
    expect(nav.tab.value).toBe('voice')
    nav.settle(true)
    expect(nav.tab.value).toBe('voice')
  })

  it('a home can be set with the screen left as it is', () => {
    nav.selectTab('voice')
    nav.setHome('chats')
    expect(nav.tab.value).toBe('chats')
    expect(nav.screen.value).toBe('list')
    nav.openConversation()
    nav.setHome('servers')
    expect(nav.tab.value).toBe('servers')
    expect(nav.screen.value).toBe('conversation')
    expect(nav.progress.value).toBe(1)
  })

  it('the tab is read-only', () => {
    ;(nav.tab as { value: string }).value = 'you'
    expect(nav.tab.value).toBe('chats')
  })
})
