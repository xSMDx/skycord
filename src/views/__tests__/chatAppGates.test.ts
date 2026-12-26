import { describe, it, expect } from 'vitest'
import source from '../ChatApp.vue?raw'

/**
 * Channel and category management is Manage Channels, not ownership.
 *
 * The server moved those endpoints onto the permission in v0.17 and the
 * sidebar drag followed, but the channel menu, the category menu and the
 * category `+` kept reading `isServerOwner` — so a moderator could drag a
 * channel and could not rename it.
 *
 * Read from the source because each gate is one identifier at a call site, and
 * mounting all of ChatApp to find three of them would test everything else.
 * The invariant is the useful part: ownership gates nothing here by itself.
 * The owner simply holds every permission.
 */
describe('ChatApp permission gates', () => {
  it('gates nothing on ownership', () => {
    expect(source).not.toContain('isServerOwner')
  })

  it('replaces the composer where the person may not send', () => {
    expect(source).toMatch(/<MessageInput\s+v-if="!composerLocked"/)
    // Only once their access is known: a server still loading is not a refusal.
    expect(source).toMatch(/const composerLocked = computed\([\s\S]{0,200}myAccessIn\([\s\S]{0,200}!abilities\.value\.send/)
  })

  it('sends a notification reply only into the conversation it named', () => {
    // A locked channel refuses to open and leaves another one on screen.
    expect(source).toContain('return activeChannelId.value === home.ch.id')
  })

  it('steps over locked channels with the keyboard', () => {
    expect(source).toMatch(/flatMap\(g => g\.text\)\.filter\(c => !c\.locked\)/)
  })

  it('reloads the history when the right to read it changes', () => {
    expect(source).toContain('abilities.value.readHistory !== couldRead')
  })

  it('offers only moves the server will take', () => {
    // The list under Move To, and what accepts a drop.
    expect(source.match(/canMoveInto\(/g)).toHaveLength(2)
    expect(source).toMatch(/canDragMember[\s\S]{0,400}canInChannel\(sid, channelId, 'MoveMembers'\)/)
  })

  it('tells the reply tree whether editing is allowed', () => {
    expect(source).toMatch(/<ReplyTreeModal[\s\S]{0,300}:can-send="abilities\.send"/)
  })

  it('tells the message list what may be done with a message', () => {
    expect(source).toContain(':can-send="abilities.send"')
    expect(source).toContain(':can-react="abilities.react"')
    expect(source).toContain('buildMessageMenu(')
  })
})

describe('ChatApp channel header', () => {
  it('shows the channel’s own topic, never a placeholder', () => {
    // A topic saved in Edit Channel round-tripped through the API and never
    // appeared: the header printed one hardcoded sentence for every channel
    // in every server.
    expect(source).not.toContain('Discuss anything on Skycord')
    expect(source).toMatch(/activeChannel\??\.topic/)
  })
})
