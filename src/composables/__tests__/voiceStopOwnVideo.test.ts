/** Losing Video mid-call lets go of the camera and any screen share. */
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.stubGlobal('localStorage', {
  getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
})

vi.mock('../shareAudioTrack', () => ({
  takeShareAudioTrack: vi.fn(async () => null),
  stopShareAudioTrack: vi.fn(async () => {}),
}))

const { stopShareAudioTrack } = await import('../shareAudioTrack')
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

  // The share can be unpublished before this runs; its captured audio must
  // still be let go of.
  it('lets go of captured share audio even when the share is already gone', async () => {
    const room = fakeRoom(false)
    setRoom(room as never)
    vi.mocked(stopShareAudioTrack).mockClear()
    await stopOwnVideo()
    expect(stopShareAudioTrack).toHaveBeenCalled()
  })

  it('does nothing with no camera on', async () => {
    const room = fakeRoom(false)
    setRoom(room as never)
    await stopOwnVideo()
    expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled()
  })
})
