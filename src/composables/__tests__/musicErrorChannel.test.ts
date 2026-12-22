import { describe, it, expect, vi } from 'vitest'
import { music, onMusicError, clearMusicError } from '../useMusic'

vi.mock('../useSocket', () => ({ getSocket: () => ({ emit: vi.fn() }) }))

describe('music.errorChannelId', () => {
  it('names the channel a refusal came from, and clears with the refusal', () => {
    onMusicError({ reason: 'No.', channelId: 'c2' })
    expect(music.errorChannelId).toBe('c2')
    clearMusicError()
    expect(music.errorChannelId).toBeNull()
    expect(music.error).toBe('')
  })
  it('is null for a refusal that names no channel', () => {
    onMusicError({ reason: 'No.', channelId: 'c2' })
    onMusicError({ reason: 'No.' })
    expect(music.errorChannelId).toBeNull()
  })
})
