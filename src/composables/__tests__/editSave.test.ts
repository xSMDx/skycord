import { describe, expect, it, vi } from 'vitest'
import { saveEdit } from '../editSave'
import type { Message } from '../../types'

const list = () => [{ id: 1, content: 'old', edited: false }] as unknown as Message[]

describe('saveEdit', () => {
  it('shows the new text at once and keeps it when the server agrees', async () => {
    const messages = list()
    let during = ''
    const why = await saveEdit(messages, { id: 1, content: 'new' }, async () => {
      during = messages[0].content
      return { ok: true }
    })
    expect(during).toBe('new')
    expect(why).toBeNull()
    expect(messages[0]).toMatchObject({ content: 'new', edited: true })
  })

  it('puts the old text back and says so when the server refuses', async () => {
    const messages = list()
    const why = await saveEdit(messages, { id: 1, content: 'new' }, async () => ({ ok: false, error: 'Not allowed' }))
    expect(why).toBe('Your edit was not saved')
    expect(messages[0]).toMatchObject({ content: 'old', edited: false })
  })

  it('gives the reason when it is that you may not send here', async () => {
    const why = await saveEdit(list(), { id: 1, content: 'new' },
      async () => ({ ok: false, error: 'You cannot send messages here' }))
    expect(why).toBe('Your edit was not saved: you cannot send messages here')
  })

  it('leaves a newer text that arrived meanwhile', async () => {
    const messages = list()
    await saveEdit(messages, { id: 1, content: 'new' }, async () => {
      messages[0].content = 'newer'
      return { ok: false, error: 'Not allowed' }
    })
    expect(messages[0].content).toBe('newer')
  })

  it('edits only here when there is nothing to send', async () => {
    const messages = list()
    expect(await saveEdit(messages, { id: 1, content: 'new' }, null)).toBeNull()
    expect(messages[0].content).toBe('new')
  })

  it('does nothing for a message that is no longer listed', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    expect(await saveEdit(list(), { id: 9, content: 'new' }, send)).toBeNull()
    expect(send).toHaveBeenCalled()
  })
})
