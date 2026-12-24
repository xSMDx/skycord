/**
 * useVoiceMedia — camera + screen-share for the active voice call. Publishes
 * local video tracks into the shared LiveKit Room (voiceRoom) and keeps a
 * reactive map of every video publication (local + remote) for the call stage.
 * useVoice stays the audio/connection authority; this file owns video only.
 */
import { reactive, markRaw } from 'vue'
import {
  Track,
  type ScreenShareCaptureOptions, type TrackPublishOptions,
  type RemoteTrack, type LocalVideoTrack, type LocalTrackPublication,
  type TrackPublication, type Participant, type RemoteParticipant, type Room,
} from 'livekit-client'
import { getRoom } from './voiceRoom'
import { voiceSettings } from './useVoiceSettings'
import { permits } from './voicePermits'
import { useViewport } from './useViewport'
import { appBridge } from './desktopBridge'
import { shareOptions, pickerHints, raisedNotice } from './shareOptions'
import { takeShareAudioTrack, stopShareAudioTrack } from './shareAudioTrack'

export interface VideoTrackInfo {
  participantId: string
  name:          string
  source:        'camera' | 'screen'
  track:         RemoteTrack | LocalVideoTrack
  local:         boolean
}

interface MediaState {
  localCamOn:    boolean
  localScreenOn: boolean
  /** "Hide stream preview", chosen in the Windows app's share picker: your own
   *  screen share isn't drawn for you. Others still see it. */
  hideOwnScreen: boolean
  videoTracks:   Map<string, VideoTrackInfo>   // key = `${identity}:${source}`
  /**
   * Who in the call is sharing a screen, by identity — joined or not.
   *
   * `videoTracks` only holds what this member downloads, and a share is not
   * downloaded until Join stream, so without this a share you have not joined
   * would be invisible: no tile, and no button to join it from. Remote only;
   * your own share is in `videoTracks` as it always was.
   */
  streamsAvailable: Set<string>
  /** The ones among them sharing sound too — what Stream Volume acts on. */
  streamsWithAudio: Set<string>
}

export const media = reactive<MediaState>({
  localCamOn: false,
  localScreenOn: false,
  hideOwnScreen: false,
  videoTracks: new Map(),
  streamsAvailable: new Set(),
  streamsWithAudio: new Set(),
})

// Fixed P1 encodings (picker is P2).
const CAM_RES    = { width: 1280, height: 720 }
const SCREEN_RES = { width: 1920, height: 1080 }

export const keyFor = (identity: string, source: 'camera' | 'screen') => `${identity}:${source}`
const srcOf  = (s: Track.Source): 'camera' | 'screen' | null =>
  s === Track.Source.Camera ? 'camera' : s === Track.Source.ScreenShare ? 'screen' : null

// After a local publish resolves, read the freshly-created publication's track
// and register it so the local user sees their own tile.
const registerLocalVideo = (source: Track.Source) => {
  const room = getRoom(); if (!room) return
  const s = srcOf(source); if (!s) return
  const pub = room.localParticipant.getTrackPublication(source)
  const track = pub?.track as LocalVideoTrack | undefined
  if (!track) return
  media.videoTracks.set(keyFor(room.localParticipant.identity, s), {
    participantId: room.localParticipant.identity,
    name: room.localParticipant.name || 'You',
    source: s, track: markRaw(track), local: true,
  })
}
const unregisterLocalVideo = (source: 'camera' | 'screen') => {
  const room = getRoom(); if (!room) return
  media.videoTracks.delete(keyFor(room.localParticipant.identity, source))
}

// Both toggles resolve to null on success, or a user-facing error message the
// caller should surface (toast). Device-in-use failures are deliberately
// SILENT in the UI (per user request) — details go to the console instead.
export const toggleCamera = async (): Promise<string | null> => {
  const room = getRoom(); if (!room) return null
  const next = !room.localParticipant.isCameraEnabled

  // Turning it OFF is always allowed — a permission that could trap a camera on
  // would be worse than one that never let it start. Only the ON path is gated.
  if (next && !permits.video) {
    return 'You do not have permission to share video in this channel'
  }

  if (!next) {
    try {
      await room.localParticipant.setCameraEnabled(false)
      media.localCamOn = false
      unregisterLocalVideo('camera')
    } catch (e) {
      console.warn('[voice-media] camera disable failed', e)
      media.localCamOn = room.localParticipant.isCameraEnabled
    }
    return null
  }

  // Enable: try the preferred device first, then EVERY other camera device.
  // One physical camera can't be shared across two apps on Windows, but when a
  // second device exists (virtual cam + real webcam), fall through to it
  // instead of failing.
  const candidates: (string | undefined)[] = [voiceSettings.cameraDeviceId || undefined]
  try {
    const devs = await navigator.mediaDevices.enumerateDevices()
    for (const d of devs) {
      if (d.kind === 'videoinput' && d.deviceId && d.deviceId !== voiceSettings.cameraDeviceId) {
        candidates.push(d.deviceId)
      }
    }
  } catch { /* enumeration denied — preferred/default attempt still runs */ }

  let lastErr: unknown = null
  const tried: string[] = []
  for (const id of candidates) {
    try {
      await room.localParticipant.setCameraEnabled(true, { deviceId: id, resolution: CAM_RES })
      media.localCamOn = true
      registerLocalVideo(Track.Source.Camera)
      return null
    } catch (e) {
      lastErr = e
      tried.push(id || 'default')
      const name = (e as DOMException)?.name
      // Permission denials apply to all devices — don't spam retries.
      if (name === 'NotAllowedError' || name === 'SecurityError') break
    }
  }

  console.warn('[voice-media] camera enable failed on every device', { tried, lastErr })
  media.localCamOn = room.localParticipant.isCameraEnabled
  const name = (lastErr as DOMException)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera permission denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found'
  return null   // in-use/unknown: silent by design — see console for the device list tried
}

/**
 * Whether this browser can actually capture a screen.
 *
 * Feature detection ALONE lies here, and the lie is the whole reason the share
 * button appeared to do nothing on a phone. iOS Safari has no getDisplayMedia
 * at all, which detects correctly — but **Android Chrome defines the method and
 * then always rejects with NotAllowedError**. `toggleScreenShare` treats that
 * name as "the user dismissed the picker" and deliberately stays silent, which
 * is right on a desktop and useless on a phone: the button did nothing and said
 * nothing.
 *
 * So: the method must exist AND the device must not be a phone. There is no
 * capability flag that distinguishes "will really work" from "will pretend" —
 * a coarse pointer at phone width is the best available proxy, and it errs
 * toward hiding a button that would have failed anyway.
 *
 * Not fixable in a browser. Screen capture from a mobile web page needs the
 * platform's own APIs (ReplayKit / MediaProjection), i.e. the native apps.
 */
export const canScreenShare = (): boolean => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) return false
  const { isMobile, isCoarse } = useViewport()
  return !(isMobile.value && isCoarse.value)
}

export const toggleScreenShare = async (): Promise<string | null> => {
  if (!canScreenShare()) return 'Screen sharing needs the desktop app — phone browsers cannot capture a screen'
  const room = getRoom(); if (!room) return null
  const next = !room.localParticipant.isScreenShareEnabled
  // Same gate and the same asymmetry as the camera: stopping is never refused.
  if (next && !permits.video) {
    return 'You do not have permission to share your screen in this channel'
  }
  let capture: ScreenShareCaptureOptions = {
    audio: voiceSettings.screenAudio,
    resolution: { ...SCREEN_RES, frameRate: 30 },
    // Keep the call's own audio out of the capture: hide Skycord's tab from
    // the share picker, and drop the "share system audio" option on monitor
    // captures (system audio always contains the call → far side hears
    // themselves). Tab shares still offer that tab's audio, which is safe.
    selfBrowserSurface: 'exclude',
    systemAudio: 'exclude',
  }
  /**
   * The browser's own picker has no quality controls, but the publish side
   * still needs the two settings that stop a share going soft: one layer, so
   * no viewer's client can ask for a smaller copy because its tile is small,
   * and frames given up before pixels when the machine is struggling. The
   * app's picker replaces this wholesale, with a bitrate to match its choice.
   *
   * It also says what to encode. Left out, LiveKit's room default applies,
   * which is a 1080p share at 15 fps and 2.5 Mbps — every browser share was
   * held to 15 fps however fast the screen moved. This is the app's own 1080p
   * 30 fps Auto, so the two ways of sharing start from the same place.
   */
  // The browser's share is always 1080p at 30 fps; the one thing the person
  // chooses is the bitrate, in Voice & Video settings.
  const browserShare = { kind: 'screen', resolution: 1080, frameRate: 30, audio: false, bitrate: voiceSettings.shareBitrate } as const
  const browserOpts = shareOptions(browserShare)
  // Set when the bitrate chosen was too low for the picture and was raised.
  let raised = next && browserOpts.raisedTo ? raisedNotice(browserOpts.raisedTo, browserShare) : ''
  let publish: TrackPublishOptions | undefined = {
    screenShareEncoding: browserOpts.publish.screenShareEncoding,
    simulcast: false,
    degradationPreference: 'maintain-resolution',
  }
  // Inside the Windows app, its own picker comes first and brings stream
  // quality and audio with it. Closing it is a choice, not a failure.
  const bridge = next ? appBridge() : null
  let hideOwn = false
  // The app clears `audio` when it wanted to capture an application's sound
  // and could not. A pid with no audio is exactly that case, and the only
  // way the page learns of it.
  let audioRefused = false
  if (bridge?.pickShare) {
    // `bitrate` tells the app this page applies one, so it only shows the
    // control to a page that will honour it.
    const choice = await bridge.pickShare({ ...pickerHints(), bitrate: true })
    if (!choice) return null
    audioRefused = choice.kind === 'window' && typeof choice.pid === 'number' && !choice.audio
    const opts = shareOptions(choice)
    ;({ capture, publish } = opts)
    // The app's own picker has its own bitrate; the browser's setting is not read.
    raised = opts.raisedTo ? raisedNotice(opts.raisedTo, choice) : ''
    hideOwn = choice.hidePreview === true
  }
  try {
    await room.localParticipant.setScreenShareEnabled(next, capture, publish)
    media.localScreenOn = next
    media.hideOwnScreen = next && hideOwn
    next ? registerLocalVideo(Track.Source.ScreenShare) : unregisterLocalVideo('screen')
    if (next) {
      // A window's sound is its own track, captured natively and published
      // beside the video rather than inside it.
      const audioTrack = await takeShareAudioTrack()
      if (audioTrack) await room.localParticipant.publishTrack(audioTrack, { source: Track.Source.ScreenShareAudio })
    } else {
      await stopShareAudioTrack()
      // `bridge` is only read when starting, so ask for it again here.
      appBridge()?.stopShareAudio?.()
    }
    // The share is never refused over sound. The video was the point.
    // Neither is a failure, so both can be said together.
    const notes = [audioRefused ? "Couldn't capture that app's sound — sharing video only" : '', raised].filter(Boolean)
    return notes.length ? notes.join('. ') : null
  } catch (e) {
    console.warn('[voice-media] screen share toggle cancelled/failed', e)
    await stopShareAudioTrack()
    appBridge()?.stopShareAudio?.()
    media.localScreenOn = room.localParticipant.isScreenShareEnabled
    // Cancelling the OS picker rejects with NotAllowedError — that's a user
    // choice, not a failure; stay silent. Anything else deserves a toast.
    const name = (e as DOMException)?.name
    if (!next || name === 'NotAllowedError') return null
    return "Couldn't start screen share"
  }
}

/** Video was taken away mid-call: let go of the camera and any screen share. */
export const stopOwnVideo = async (): Promise<void> => {
  const room = getRoom(); if (!room) return
  if (room.localParticipant.isCameraEnabled) await toggleCamera()
  if (room.localParticipant.isScreenShareEnabled) await toggleScreenShare()
  else {
    // Already unpublished by the media server: nothing left to switch off, but
    // the audio captured for it (by the desktop app) is still ours to stop.
    await stopShareAudioTrack()
    appBridge()?.stopShareAudio?.()
  }
}

export const addRemoteVideo = (track: RemoteTrack, participant: RemoteParticipant) => {
  if (track.kind !== Track.Kind.Video) return
  const s = srcOf(track.source); if (!s) return
  media.videoTracks.set(keyFor(participant.identity, s), {
    participantId: participant.identity,
    name: participant.name || participant.identity,
    source: s, track: markRaw(track), local: false,
  })
}

export const removeRemoteVideo = (track: RemoteTrack, participant?: Participant) => {
  if (!participant) return
  const s = srcOf(track.source); if (!s) return
  media.videoTracks.delete(keyFor(participant.identity, s))
}

// Turning a camera OFF doesn't unpublish in LiveKit — it MUTES the track, so
// the far side never gets TrackUnsubscribed and would keep a frozen black tile.
// Mirror mute/unmute into the tile map: muted video = no tile (back to avatar),
// unmuted = tile returns.
export const onRemoteVideoMuted = (pub: TrackPublication, participant: Participant) => {
  if (participant.isLocal) return
  const s = srcOf(pub.source); if (!s) return
  media.videoTracks.delete(keyFor(participant.identity, s))
}
export const onRemoteVideoUnmuted = (pub: TrackPublication, participant: Participant) => {
  if (participant.isLocal) return
  const s = srcOf(pub.source); if (!s) return
  const track = pub.track as RemoteTrack | undefined
  if (!track) return
  media.videoTracks.set(keyFor(participant.identity, s), {
    participantId: participant.identity,
    name: participant.name || participant.identity,
    source: s, track: markRaw(track), local: false,
  })
}

// A participant leaving must never strand their tiles — TrackUnsubscribed
// usually handles it, but abrupt drops can skip it (the "doesn't fully
// disconnect" ghost). Purge everything they published.
export const purgeParticipantVideos = (identity: string) => {
  media.videoTracks.delete(keyFor(identity, 'camera'))
  media.videoTracks.delete(keyFor(identity, 'screen'))
}

// Sync local flags + map when a local track is unpublished OUTSIDE our toggles —
// e.g. Chrome's native "Stop sharing" bar, or a camera device ending mid-call.
// Without this the button stays green and a dead tile lingers (frozen LIVE).
// Idempotent, so it also firing for our own toggle-off path is harmless.
export const onLocalTrackUnpublished = (pub: LocalTrackPublication) => {
  const room = getRoom(); if (!room) return
  const s = srcOf(pub.source); if (!s) return
  media.videoTracks.delete(keyFor(room.localParticipant.identity, s))
  media.localCamOn = room.localParticipant.isCameraEnabled
  media.localScreenOn = room.localParticipant.isScreenShareEnabled
}

/** Make `into` hold exactly `want`, touching only what differs, so a re-read
 *  that changes nothing wakes nothing that renders from it. */
const setTo = (into: Set<string>, want: Set<string>) => {
  for (const id of [...into]) if (!want.has(id)) into.delete(id)
  for (const id of want) into.add(id)
}

/**
 * Re-read who is sharing from the room's publications.
 *
 * Read from the room rather than kept up per event, because the events that
 * change it do not agree on what they carry: Connected and Reconnected bring
 * a whole room at once, and LiveKit removes a leaving participant before it
 * says so. useVoice calls this wherever a publication can appear or go.
 */
export const syncRemoteStreams = (room: Pick<Room, 'remoteParticipants'> | null) => {
  const sharing = new Set<string>(), withAudio = new Set<string>()
  room?.remoteParticipants.forEach((p) => {
    let screen = false, sound = false
    p.trackPublications.forEach((pub) => {
      if (pub.source === Track.Source.ScreenShare) screen = true
      else if (pub.source === Track.Source.ScreenShareAudio) sound = true
    })
    if (screen) sharing.add(p.identity)
    if (screen && sound) withAudio.add(p.identity)
  })
  setTo(media.streamsAvailable, sharing)
  setTo(media.streamsWithAudio, withAudio)
}

// State-only reset for teardown/cleanup. The Room disconnect (in useVoice)
// tears down the actual tracks; we just clear flags + the map, and never
// auto-republish on reconnect.
export const stopMedia = () => {
  media.localCamOn = false
  media.localScreenOn = false
  media.videoTracks.clear()
  media.streamsAvailable.clear()
  media.streamsWithAudio.clear()
}

export const useVoiceMedia = () => ({
  media, toggleCamera, toggleScreenShare, addRemoteVideo, removeRemoteVideo,
  onRemoteVideoMuted, onRemoteVideoUnmuted, purgeParticipantVideos,
  onLocalTrackUnpublished, stopMedia,
})
