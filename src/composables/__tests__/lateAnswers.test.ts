/**
 * What was asked for before a sign-out and answered after it. The stores are at
 * module level and signing out does not reload the page, so such an answer
 * would write one account's data back into the next one's app.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import chatApp from '@/views/ChatApp.vue?raw'
import inviteCard from '@/components/chat/ServerInviteCard.vue?raw'
import createServer from '@/components/modals/CreateServerModal.vue?raw'
import musicPage from '@/components/settings/server/MusicPage.vue?raw'
import { createHistoryLoad, type HistoryLoadDeps, type NewestPage } from '../historyLoad'

// The stores read it as they are loaded, and node has none.
vi.hoisted(() => { (globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} } })

const waiting = vi.hoisted(() => [] as { resolve: (v: any) => void; reject: (e: unknown) => void }[])
const held = vi.hoisted(() => () => new Promise((resolve, reject) => { waiting.push({ resolve, reject }) }))
vi.mock('../useApi', () => ({
  useApi: () => ({ getMyServers: held, getServerDetail: held, getServerMembers: held, listRolesApi: held }),
}))
vi.mock('../useSocket', async () => {
  const { ref } = await import('vue')
  return { activeCalls: ref({}), voiceRoomServers: ref({}) }
})

const { useServers, resetServers, sameAccount } = await import('../useServers')
const { useServerRoles, rolesByServer } = await import('../serverRoles')

const settle = () => new Promise<void>(r => setTimeout(r, 0))
const server = { id: 's1', name: 'Old', icon: null, iconCrop: null, bannerColor: null, description: null, owner: 'u', memberCount: 1, isPublic: false }
const channel = { id: 'c1', server: 's1', name: 'general', type: 'text', position: 0, category: null }
const detail = { server, channels: [channel], categories: [], me: { isOwner: true, permissions: '0', highestPosition: 0 }, voiceRestrictions: [], privateChannels: [] }
const member = { id: 'u', username: 'u', displayName: 'U', avatar: null, roles: [] }

beforeEach(() => { waiting.length = 0; resetServers() })

describe('a server store answered after sign-out', () => {
  const late = async (ask: () => Promise<unknown>, answer: unknown) => {
    const asked = ask()
    resetServers()
    waiting[0].resolve(answer)
    await asked
  }

  it('keeps the list of servers empty', async () => {
    const s = useServers()
    await late(s.loadServers, { servers: [server] })
    expect(s.servers.value).toEqual([])
  })

  it('keeps no channels and no access of a server', async () => {
    const s = useServers()
    await late(() => s.loadServerDetail('s1'), detail)
    expect(s.servers.value).toEqual([])
    expect(s.channelsByServer.value).toEqual({})
    expect(s.myAccessIn('s1')).toBeNull()
  })

  it('keeps no members', async () => {
    const s = useServers()
    await late(() => s.loadServerMembers('s1'), { members: [member] })
    expect(s.membersByServer.value).toEqual({})
  })

  it('keeps no roles', async () => {
    await late(() => useServerRoles().loadServerRoles('s1'), { roles: [{ id: 'r', position: 0, isEveryone: true }] })
    expect(rolesByServer.value).toEqual({})
  })

  it('lands on no channel of a server that was opening', async () => {
    const s = useServers()
    await late(() => s.openServer('s1'), detail)
    expect(s.activeServerId.value).toBeNull()
    expect(s.activeChannelId.value).toBeNull()
  })

  it('leaves the next account on no channel when it loaded that server itself', async () => {
    const s = useServers()
    const opening = s.openServer('s1')
    resetServers()
    const loaded = s.loadServerDetail('s1')
    waiting[1].resolve(detail)
    await loaded
    waiting[0].resolve(detail)
    await opening
    expect(s.activeChannelId.value).toBeNull()
  })

  it('leaves the unread counts of the next account alone after an access change', async () => {
    const s = useServers()
    const first = s.loadServerDetail('s1')
    waiting[0].resolve(detail)
    await first
    const refreshed = s.refreshServerAccess('s1')
    resetServers()
    s.markUnread('c1')
    waiting[1].resolve(detail)
    await refreshed
    expect(s.unreadChannels.value).toEqual({ c1: 1 })
  })

  it('still takes what is asked for afterwards', async () => {
    const s = useServers()
    const asked = s.loadServers()
    waiting[0].resolve({ servers: [server] })
    await asked
    expect(s.servers.value.map(x => x.id)).toEqual(['s1'])
  })
})

describe('history answered after sign-out', () => {
  const page: NewestPage = { messages: [], hasOlder: false }
  const setup = (over: Partial<HistoryLoadDeps> = {}) => {
    const wrote: string[] = []
    const deps: HistoryLoadDeps = {
      fetchNewest: () => held() as Promise<NewestPage>,
      fetchAround: () => held() as Promise<any>,
      spotOf: () => null,
      forgetSpot: () => { wrote.push('forgetSpot') },
      setWindow: () => { wrote.push('setWindow') },
      clear: () => { wrote.push('clear') },
      touch: () => { wrote.push('touch') },
      evict: () => { wrote.push('evict') },
      scrollToBottom: () => {},
      onScreen: () => ({ kind: 'dm', id: 'a' }),
      ...over,
    }
    return { wrote, history: createHistoryLoad(deps) }
  }

  it.each([['an answer', true], ['a failure', false]])('%s writes nothing once stopped', async (_, ok) => {
    const { wrote, history } = setup()
    const opened = history.open({ kind: 'dm', id: 'a' })
    history.stop()
    if (ok) waiting[0].resolve(page)
    else waiting[0].reject(new Error('lost'))
    await opened
    expect(wrote).toEqual([])
  })

  it('a spot that turns out deleted is not forgotten once stopped', async () => {
    const { wrote, history } = setup({ spotOf: () => 'm1' })
    const loaded = history.load({ kind: 'dm', id: 'a' })
    waiting[0].resolve(page)
    await settle()
    history.stop()
    waiting[1].reject({ status: 404 })
    expect(await loaded).toBe(false)
    expect(wrote).toEqual([])
  })

  it('a load asked for after it is not made', async () => {
    const { wrote, history } = setup()
    history.stop()
    await history.open({ kind: 'dm', id: 'a' })
    await history.load({ kind: 'dm', id: 'a' }, { latest: true })
    expect(waiting).toEqual([])
    expect(wrote).toEqual([])
  })

  // ChatApp cannot be mounted here, so this reads its source.
  it('is stopped when the app is torn down', () => {
    const at = chatApp.indexOf('  resetServers()\n')
    const teardown = chatApp.slice(chatApp.lastIndexOf('onBeforeUnmount(', at), chatApp.indexOf('\n})', at))
    expect(teardown).toContain('\n  history.stop()\n')
  })
})

describe('an answer a component folds in itself', () => {
  it('can ask whether the account it asked for is still the one', () => {
    const still = sameAccount()
    expect(still()).toBe(true)
    resetServers()
    expect(still()).toBe(false)
    expect(sameAccount()()).toBe(true)
  })

  // The components cannot be mounted here, so these read their source.
  it.each([
    ['a joined invite', inviteCard, 'const still = sameAccount()\n    const res = await joinServerInvite(props.code)\n    if (!still()) return\n'],
    ['a created server', createServer, 'const still = sameAccount()\n  try {\n'],
    ['a created server, before it is folded in', createServer, 'if (!still()) return\n    // Fold it into state'],
    ['a saved music setting', musicPage, 'if (mine !== ticket || !still()) return\n    error.value = \'\'\n    upsertServer(res.server)'],
  ])('asks: %s', (_, source, guarded) => { expect(source.replace(/\r/g, '')).toContain(guarded) })

  it('a server created by a dialog that was only closed is still folded in', () => {
    const fold = createServer.indexOf('    receiveDetail(server,')
    expect(fold).toBeGreaterThan(-1)
    expect(fold).toBeLessThan(createServer.indexOf('if (gone) return'))
  })

  // The page sends what is waiting as it is torn down, after the reset: asked
  // then, the account would already be the next one.
  it('the music page remembers the account it was opened for', () => {
    expect(musicPage.replace(/\r/g, '')).toMatch(/^const still = sameAccount\(\)$/m)
  })
})
