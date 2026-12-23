/** Losing Video mid-call lets go of the camera and any screen share. */
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.stubGlobal('localStorage', {
  getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
})

const { setRoom } = await import('../voiceRoom')
const { stopOwnVideo, media } = await import('../useVoiceMedia')

const fakeRoom = (camera: boolean) => {
  const p = {
    identity: 'me',
    isCameraEnabled: camera,
    isScreenShareEnabled: false,
    setCameraEnabled: vi.fn(async (on: boolean) => { p.isCameraEnabled = on }),
  }
  return { localParticipant: p }
}

describe('stopOwnVideo', () => {
  beforeEach(() => { media.localCamOn = false })

  it('turns a live camera off', async () => {
    const room = fakeRoom(true)
    setRoom(room as never)
    media.localCamOn = true
    await stopOwnVideo()
    expect(room.localParticipant.setCameraEnabled).toHaveBeenCalledWith(false)
    expect(media.localCamOn).toBe(false)
  })

  it('does nothing with no camera on', async () => {
    const room = fakeRoom(false)
    setRoom(room as never)
    await stopOwnVideo()
    expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled()
  })
})
