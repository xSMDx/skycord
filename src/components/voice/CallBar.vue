<script setup lang="ts">
import SlashIcon from '@/components/ui/SlashIcon.vue'
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { Mic, PhoneOff, Video, MonitorUp, Ellipsis, ChevronDown, Phone, X, Maximize2, Minimize2, Music2 } from 'lucide-vue-next'
import { useVoice } from '@/composables/useVoice'
import { useServers } from '@/composables/useServers'
import CallStage from './CallStage.vue'
import MicFlyout from './MicFlyout.vue'
import MusicFlyout from './MusicFlyout.vue'
import { music, musicAvailable, isPaused } from '@/composables/useMusic'

/**
 * Music playing in this call that you are not hearing.
 *
 * The button only lit up once you had tuned in, so a song your friends were
 * listening to was invisible from the call until you went looking. Now the
 * button carries a dot and its tip names the song.
 */
// A playing channel before a held one: the dot is for music you could hear.
// Held, it stays (there is music here) but stops breathing.
const musicNearby = computed(() =>
  music.listeningTo ? null
    : music.channels.find(c => c.now && !isPaused(c)) ?? music.channels.find(c => c.now) ?? null)
const musicTip = computed(() => {
  if (music.listeningTo) return 'Music — you are listening'
  const c = musicNearby.value
  if (!c) return 'Music'
  return `Music — “${c.now?.title ?? 'a linked track'}” is ${isPaused(c) ? 'paused' : 'playing'} in ${c.name}`
})
import CameraFlyout from './CameraFlyout.vue'
import MoreFlyout from './MoreFlyout.vue'
import { useVoiceMedia, canScreenShare, type VideoTrackInfo } from '@/composables/useVoiceMedia'
import { voiceSettings, setVoiceSettings, noPushToTalkKey } from '@/composables/useVoiceSettings'
import { userPref, setUserPref, setStreamVolume, userVolumeMax, joinedStreams, joinStream, leaveStream } from '@/composables/useVoice'
import PhoneCallScreen from './phone/PhoneCallScreen.vue'
import PhoneCallSheet from './phone/PhoneCallSheet.vue'
import PhoneMusicSheet from './phone/PhoneMusicSheet.vue'
import PhonePersonSheet from './phone/PhonePersonSheet.vue'
import PhoneWatchersSheet from './phone/PhoneWatchersSheet.vue'
import { streamWatchers } from '@/composables/useSocket'
import { currentCallRoom } from '@/composables/useVoice'
import { shareTip } from './shareTip'
import { watchersFor, facesOf } from '@/composables/streamWatchers'
import { phoneCall, minimizePhoneCall } from '@/composables/phoneCall'
import { callSubtitle, type FocusKind } from '@/composables/phoneCallRules'
import { joinProgress, failedCallId } from '@/composables/callStatus'
import { DROP_NOTICE } from '@/composables/callDrops'
import { micNotice } from '@/composables/micState'
import { soundDialStart, soundDialStop } from '@/composables/useSocket'
// Aliased: this component already has its own `openMenu` ref for the flyouts.
import { openMenu as openCtxMenu } from '@/composables/useContextMenu'
import { ownTileMenu, participantMenu, streamTileMenu, calleeMenu } from '@/composables/contextMenus/callMenu'

// Persistent call surface at the top of the chat. Shows whenever a call is active
// in THIS conversation — joined, connecting, or ongoing-not-joined.
//   • in call (joined OR connecting) → participant tiles + Discord-style controls.
//     Starting a call shows YOUR tile immediately; the "connecting" state lives
//     only in the bottom-left Voice panel.
//   • ongoing (not joined)           → who's in the call + a Join button.
//
// A voice CHANNEL is the third kind. It reaches this component only once you're
// in it (ChatApp only calls a channel "the call in view" when you're connected
// to one in the open server), so the ongoing/not-joined half is unreachable for
// a channel today — but the labels below still branch for it rather than
// calling a room of people "a call" if that ever changes.
const props = defineProps<{
  convId: string
  kind: 'dm' | 'group' | 'channel'
  name: string
  // Server-presence participants resolved to display info (incl. you, if joined).
  participants: { id: string; name: string; avatar: string; local: boolean }[]
  // The local user, for the optimistic self-tile shown while connecting.
  me?: { name: string; avatar: string | null }
  // Who we're calling, in a DM. They aren't a call participant until they
  // answer, so without this there is nothing on the stage to ring — the caller
  // stares at their own tile with no sign anyone is being called.
  callee?: { id: string; name: string; avatar: string }
  dismissed?: boolean
  // The call IS the chat column, not a bar sitting above one — a voice
  // channel's stage, where the parent has already hidden the message list and
  // composer. Hide-chat is therefore not a mode the user opts into here: it is
  // simply on, its toggle is suppressed (a button whose only outcome would be
  // to reveal an empty pane), and the drag-to-resize edge goes with it since
  // there is nothing left to share the column with.
  ownsPane?: boolean
}>()
const emit = defineEmits<{
  dismiss: []; toast: [msg: string]; openSettings: [page?: 'voice']
  expand: [on: boolean]; profile: [u: { id: string; displayName: string; avatar: string }]
  previewCamera: []; openMusicLibrary: []
  /** The phone call screen was minimised. A voice channel's stage closes with it. */
  minimize: []
  /** Invite people, from the phone call screen: ChatApp owns the invite sheets. */
  invite: []
}>()

const { voice, connect, leave, toggleMute, toggleDeafen } = useVoice()
const { media, toggleCamera, toggleScreenShare } = useVoiceMedia()
// Phone browsers cannot capture a screen at all — see canScreenShare.
const shareSupported = canScreenShare()

// Media toggles return a user-facing error message on failure (e.g. camera
// held by another app) — bubble it up to ChatApp's toast instead of failing
// silently.
// Preview gates turning the camera ON only. Turning it off is never something
// you want a confirmation dialog for.
const onCamera = async () => {
  if (!media.localCamOn && voiceSettings.alwaysPreviewVideo) { emit('previewCamera'); return }
  const err = await toggleCamera(); if (err) emit('toast', err)
}
const onShare  = async () => { const err = await toggleScreenShare(); if (err) emit('toast', err) }

const openMenu = ref<'' | 'mic' | 'cam' | 'more' | 'music'>('')
const toggleMenu = (m: 'mic' | 'cam' | 'more' | 'music') => { openMenu.value = openMenu.value === m ? '' : m }

const joinedHere     = computed(() => voice.connected  && voice.activeConvId     === props.convId)
const connectingHere = computed(() => voice.connecting && voice.connectingConvId === props.convId)
const inCall         = computed(() => joinedHere.value || connectingHere.value)

// Leaving the call (or it ending) must not leave a flyout open for next join,
// must not strand the user in fullscreen (the ongoing/not-joined view has no ⛶
// button), and must hand the chat column back to the message list.
watch(inCall, (v) => {
  if (!v) {
    openMenu.value = ''
    if (isFullscreen.value) document.exitFullscreen?.().catch(() => {})
    if (expanded.value) { expanded.value = false; emit('expand', false) }
  }
})

const callActive     = computed(() => props.participants.length > 0)
// Ongoing call you haven't joined (and haven't dismissed).
const showOngoing    = computed(() => callActive.value && !inCall.value && !props.dismissed)
const visible        = computed(() => inCall.value || showOngoing.value)

const others = computed(() => props.participants.filter(p => !p.local))
// "in a call" is a DM/group phrase — you are being called. Nobody calls a voice
// channel; people are simply in it.
const ongoingLabel = computed(() => {
  const n = others.value.length
  if (props.kind === 'channel') return n === 1 ? `${others.value[0].name} is in voice` : `${n} people in voice`
  return n === 1 ? `${others.value[0].name} is in a call` : `${n} people in a call`
})
const initial = (n: string) => (n || '?').charAt(0).toUpperCase()
// id → avatar, so joined-mode tiles (live LiveKit participants don't carry
// avatars) can show real avatars from server presence.
//
// Sticky for the life of the call, and that is the whole point. Socket presence
// and the LiveKit room are two independent connections that can disagree: if
// someone's socket drops while their media session is still up, they fall out
// of `participants` while you can still hear them talking. Deriving this map
// fresh each tick meant their photo silently became a grey initial mid-sentence.
// LiveKit decides who is IN the call; presence only ever adds detail to that.
const avatarCache = ref<Record<string, string>>({})
watch(() => props.participants, (list) => {
  let next: Record<string, string> | null = null
  for (const p of list) {
    if (p.avatar && avatarCache.value[p.id] !== p.avatar) {
      next ??= { ...avatarCache.value }
      next[p.id] = p.avatar
    }
  }
  if (next) avatarCache.value = next
}, { immediate: true, deep: true })
// A new call must not inherit the last one's faces.
watch(inCall, (on) => { if (!on) avatarCache.value = {} })
const avatarById = computed(() => avatarCache.value)

// Tiles for the in-call stage. Joined → live LiveKit participants. Connecting →
// an optimistic self tile (so you "land" in the call instantly) plus anyone
// already present.
type Tile = { id: string; name: string; avatar: string; speaking: boolean; muted: boolean; serverMuted?: boolean; ring?: 'ringing' | 'no-answer' }
// A mute the server imposed is drawn red, so the tiles need it apart from
// `muted`. A server deafen takes the microphone too (canPublishUnder). Only a
// server's voice channel has either; a DM or group call never does.
const { channelsByServer, voiceRestrictionOf } = useServers()
const callServerId = computed(() => props.kind !== 'channel' ? undefined
  : Object.keys(channelsByServer.value).find(
      s => (channelsByServer.value[s] ?? []).some(c => c.id === props.convId)))
const serverMutedHere = (userId: string): boolean => {
  if (!callServerId.value) return false
  const { mute, deafen } = voiceRestrictionOf(callServerId.value, userId)
  return mute || deafen
}
const stageTiles = computed<Tile[]>(() => {
  if (joinedHere.value) {
    const live: Tile[] = voice.participants.map(p => ({
      id: p.id,
      name: p.local ? (props.me?.name || p.name) : p.name,
      avatar: avatarById.value[p.id] || (p.local ? (props.me?.avatar || '') : ''),
      speaking: p.speaking && !p.muted,
      muted: p.muted,
      serverMuted: serverMutedHere(p.id),
    }))
    // Nobody has answered yet — show who we're calling, ringing, beside you.
    // The tile stays after the ring times out (as "no answer") so the call
    // doesn't silently become a room with one person in it, and so there's
    // something to right-click for "Ring Again".
    if (dialing.value && props.callee) {
      live.push({
        id: 'ringing', name: props.callee.name, avatar: props.callee.avatar,
        speaking: false, muted: false, ring: rangOut.value ? 'no-answer' : 'ringing',
      } as Tile)
    }
    return live
  }
  const meTile: Tile = { id: 'me', name: props.me?.name || 'You', avatar: props.me?.avatar || '', speaking: false, muted: voice.localMuted }
  return [meTile, ...others.value.map(o => ({ id: o.id, name: o.name, avatar: o.avatar, speaking: false, muted: false, serverMuted: serverMutedHere(o.id) }))]
})
// Camera/screen buttons are disabled until joinedHere: publishing during the
// connecting window would register under the real LiveKit identity while the
// optimistic stage tile still uses the 'me' placeholder id → duplicate self-cells.
const videoList = computed(() => [...media.videoTracks.values()] as VideoTrackInfo[])

/** Screen share specifically. A shared screen is mostly small text, so it needs
 *  far more room than a face does to be worth looking at. */
const hasScreen = computed(() => videoList.value.some(v => v.source === 'screen'))

const join = () => { connect(props.convId, props.kind, props.name).catch(() => {}) }

// ── Fullscreen ──────────────────────────────────────────────────────────────
// Fullscreen the whole call surface (stage + control pill), so it becomes the
// theater view with the message list hidden behind. isFullscreen tracks the
// fullscreenchange event so the icon stays correct even when the user exits
// with Esc rather than the button.
// ── Expand ("hide chat") ────────────────────────────────────────────────────
// Grows the call to fill the chat column by hiding the message list + composer
// (ChatApp applies that via the `expand` event). Rails stay visible — this is
// the in-app expanded view, distinct from browser fullscreen.
const expanded = ref(false)
const toggleExpand = () => { expanded.value = !expanded.value; emit('expand', expanded.value) }
/**
 * Is the chat hidden right now, for ANY reason?
 *
 * `expanded` stays the user's own toggle — it is what `toggleExpand`, the
 * resize drag and the unmount handoff own, and it is what gets emitted back to
 * the parent. `ownsPane` is the parent having already given us the column
 * (a voice channel's stage), which needs the same fill-the-column layout but
 * must not be turned off from in here. Every LAYOUT read goes through this;
 * every `emit('expand', …)` keeps reading `expanded`, so the parent is never
 * told to un-hide a chat it hid itself.
 */
const chatHidden = computed(() => props.ownsPane || expanded.value)

const callbarRef  = ref<HTMLElement | null>(null)
const isFullscreen = ref(false)
// Filmstrip of non-focused tiles only earns its space once the call has room.
const showFilmstrip = computed(() => chatHidden.value || isFullscreen.value)

// ── Vertical resize ─────────────────────────────────────────────────────────
// Drag the call bar's bottom edge to size it. Stored as a FRACTION of the chat
// column so it stays proportional across window sizes. Dragging past EXPAND_AT
// slides straight into hide-chat; dragging back down leaves it again.
/*
 * Minimum height depends on what's on the stage.
 *
 * An audio call is avatars and a control row — 212px holds that comfortably. A
 * shared screen is mostly small text, and below roughly 500px it's present but
 * unreadable, which is worse than not showing it: the space is spent and the
 * content still can't be used. So the floor rises when a screen appears, and
 * the bar grows to meet it rather than leaving the user to drag.
 */
const MIN_AUDIO_PX  = 212
const MIN_SCREEN_PX = 500
const minPx = computed(() => (hasScreen.value ? MIN_SCREEN_PX : MIN_AUDIO_PX))

const EXPAND_AT = 0.9    // fraction of the column past which we flip to hide-chat
const heightPx  = ref(voiceSettings.callHeightPx ?? 220)

// Grow to meet the new floor the moment a screen appears, and don't shrink back
// when it ends — the user's own sizing is remembered, and yanking the layout
// out from under them the instant someone stops sharing is worse than leaving
// the extra room.
watch(hasScreen, on => {
  if (on && heightPx.value < MIN_SCREEN_PX) heightPx.value = MIN_SCREEN_PX
})
const dragging  = ref(false)
let stopDrag: (() => void) | null = null

// Explicit height only while the call shares the column — hide-chat (whether
// the user's toggle or a stage that owns the pane) and fullscreen have their
// own fill rules. Leaving the pinned height on for a stage that owns the pane
// is exactly the reported bug: a squashed strip with dead space beneath it.
const barStyle = computed(() => {
  // Resizable in ANY call — audio-only too, not just when video is on the stage.
  if (!(inCall.value && !chatHidden.value && !isFullscreen.value)) return {}
  // Clamp on read too: a hand-edited or legacy value must never render the bar
  // unusably small.
  return { flex: '0 0 auto', height: Math.max(heightPx.value, minPx.value) + 'px' }
})

const onResizeDown = (e: PointerEvent) => {
  const column = callbarRef.value?.parentElement
  if (!column || !callbarRef.value) return
  const colHeight = column.getBoundingClientRect().height
  // Measure from the BAR's own top, not the column's — the chat header sits
  // between them, and using the column top would offset every drag by its height.
  const barTop = callbarRef.value.getBoundingClientRect().top
  if (colHeight <= 0) return
  dragging.value = true

  const move = (ev: PointerEvent) => {
    const px = ev.clientY - barTop
    if (px >= colHeight * EXPAND_AT) {            // slide into hide-chat
      if (!expanded.value) { expanded.value = true; emit('expand', true) }
      return
    }
    if (expanded.value) { expanded.value = false; emit('expand', false) }
    heightPx.value = Math.min(Math.max(px, minPx.value), colHeight * EXPAND_AT)
  }
  const up = () => {
    dragging.value = false
    setVoiceSettings({ callHeightPx: Math.round(heightPx.value) })
    stopDrag?.()
  }
  stopDrag = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    // pointercancel (touch-scroll takeover, alt-tab, system dialog) must tear the
    // drag down too, or stale listeners fire on the next unrelated click.
    window.removeEventListener('pointercancel', up)
    stopDrag = null
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
  e.preventDefault()
}

// "Reset all Voice & Video settings" can fire mid-call — follow it, but never
// yank the bar out from under an active drag.
watch(() => voiceSettings.callHeightPx, (v) => {
  if (!dragging.value && typeof v === 'number') heightPx.value = v
})
// ── Tile context menus ──────────────────────────────────────────────────────
const copyText = (text: string, what: string) => {
  navigator.clipboard.writeText(text)
    .then(() => emit('toast', `${what} copied`))
    .catch(() => emit('toast', `Couldn’t copy the ${what}`))
}

const menuHandlers = {
  openProfile:     (u: any) => emit('profile', u),
  previewCamera:   () => emit('previewCamera'),
  toggleMute:      () => toggleMute(),
  toggleDeafen:    () => toggleDeafen(),
  openVoiceSettings: () => emit('openSettings', 'voice'),
  copy:            copyText,
  setUserVolume:   (id: string, v: number) => setUserPref(id, { volume: v }),
  setStreamVolume: (id: string, v: number) => setStreamVolume(id, v),
  toggleUserMute:  (id: string) => setUserPref(id, { muted: !userPref(id).muted }),
  toggleUserVideo: (id: string) => setUserPref(id, { videoOff: !userPref(id).videoOff }),
  joinStream:      (id: string) => joinStream(id),
  leaveStream:     (id: string) => leaveStream(id),
  toggleShowNonVideo:  () => setVoiceSettings({ showNonVideo:  !voiceSettings.showNonVideo }),
  toggleShowOwnCamera: () => setVoiceSettings({ showOwnCamera: !voiceSettings.showOwnCamera }),
}

// Passed as BUILDERS, not arrays: these menus contain live state (checkmarks
// for mute/deafen, the volume readout), and an array is a snapshot that can
// never update while the menu is open.
const onTileCtx = (e: MouseEvent, t: { id: string; name: string; avatar: string; local: boolean; stream?: boolean }) => {
  const u = { id: t.id, displayName: t.name, avatar: t.avatar }
  const base = () => ({
    selfMuted: voice.localMuted, selfDeafened: voice.localDeafened,
    showNonVideo: voiceSettings.showNonVideo, showOwnCamera: voiceSettings.showOwnCamera,
    channelId: props.convId,
  })
  // The callee hasn't joined, so they have no LiveKit id and no per-participant
  // state — their tile gets the ring controls instead of the usual menu.
  if (t.id === 'ringing' && props.callee) {
    const c = { id: props.callee.id, displayName: props.callee.name, avatar: props.callee.avatar }
    openCtxMenu(e, () => calleeMenu(c, { ringing: !rangOut.value, channelId: props.convId }, {
      ringAgain, stopRinging, openProfile: (x: any) => emit('profile', x), copy: copyText,
    }))
    return
  }
  // Your own share keeps your own menu: joining does not touch your preview,
  // so there is no Join, Leave or Stream Volume for it.
  if (t.local) openCtxMenu(e, () => ownTileMenu(u, base(), menuHandlers))
  else openCtxMenu(e, () => {
    const p = userPref(t.id)
    // Read inside the builder: the Stream Volume slider and Join / Leave
    // stream come and go as they start or stop sharing, or you join, even
    // while the menu is open.
    const state = { ...base(), volume: p.volume, muted: p.muted, videoOff: p.videoOff,
      userVolumeMax: userVolumeMax(),
      streamVolume: p.streamVolume, sharesScreenAudio: media.streamsWithAudio.has(t.id),
      sharing: media.streamsAvailable.has(t.id), joinedStream: joinedStreams.has(t.id) }
    // A right-clicked shared screen leads with the stream's rows; a person's
    // tile offers Join / Leave stream among theirs while they share.
    return t.stream ? streamTileMenu(u, state, menuHandlers) : participantMenu(u, state, menuHandlers)
  })
}

// Right-clicking the mic / camera buttons opens the same flyout their chevron
// does — the chevron is easy to miss, and right-click is where people reach.
const onCtrlCtx = (e: MouseEvent, which: 'mic' | 'cam') => {
  e.preventDefault()
  if (which === 'cam' && !joinedHere.value) return
  openMenu.value = which     // open, not toggle — right-click shouldn't close it
}

// ── Outgoing dial ───────────────────────────────────────────────────────────
// You're in a 1:1 call and nobody else has picked up yet: without this the
// caller gets total silence and can't tell whether the call is even trying.
// Stops the instant anyone joins, and on leave/unmount.
//
// It also gives up. Ringing forever means a caller who walked away leaves a
// tone playing into an empty room and a callee being pestered indefinitely;
// 40s is long enough to reach a phone in another room and short enough not to
// become noise. After that the call stays OPEN — they can still answer — but
// the tone stops and the stage offers to ring again.
const RING_FOR_MS = 40_000

/**
 * True while we're dialling and nobody has answered.
 *
 * Counts LiveKit participants, NOT socket presence. Presence can drop out from
 * under someone whose media session is still up — do this off `others` and a
 * friend's socket blip makes the app decide they never answered, adding a
 * phantom "ringing…" tile and starting the dial tone at a person you are
 * mid-sentence with. The room is the authority on who is in the call.
 *
 * DM-only, and that is the real branch for the other two kinds rather than an
 * oversight: a group call rings through the incoming-call modal, and a voice
 * channel rings nobody at all — you walk into an empty room and wait, which is
 * the whole difference between a channel and a call. Dialling either would
 * start a tone with no callee for it to be aimed at.
 */
const dialing   = computed(() =>
  joinedHere.value && props.kind === 'dm' && !voice.participants.some(p => !p.local))
const rangOut   = ref(false)
let ringTimer: ReturnType<typeof setTimeout> | null = null

const clearRingTimer = () => { if (ringTimer) { clearTimeout(ringTimer); ringTimer = null } }

const startRinging = () => {
  clearRingTimer()
  rangOut.value = false
  soundDialStart()
  ringTimer = setTimeout(() => { soundDialStop(); rangOut.value = true; ringTimer = null }, RING_FOR_MS)
}

/** Offered once the ring times out — same call, fresh attempt. */
const ringAgain = () => { if (dialing.value) startRinging() }
/** Give up early. The call stays open; only the tone and the timer stop. */
const stopRinging = () => { clearRingTimer(); soundDialStop(); rangOut.value = true }

watch(dialing, (on) => {
  if (on) startRinging()
  else { clearRingTimer(); soundDialStop(); rangOut.value = false }
}, { immediate: true })

onBeforeUnmount(() => { clearRingTimer(); soundDialStop() })

// ── The phone call screen ───────────────────────────────────────────────────
// On a touch phone in this call, the full-screen phone call screen takes over
// from the bar: the template draws it, or nothing while it is minimised (the
// return bar at the top of the app stands in). It is hosted here, not by
// ChatApp, because everything it shows is already this component's — the ring
// and its timer, the callee, the faces, the camera action with its preview.
//
// "Touch phone" is noPushToTalkKey (a small screen AND a finger), never the
// width alone: a narrow desktop window keeps this bar, screen share included.
// Whether it is open is ChatApp's to decide (phoneCall.open); minimising is
// the one thing decided here, because the screen's chevron is here.

/**
 * This conversation's join has failed, and the failure is still held (the
 * seconds before useVoice leaves on its own). Not in the call any more, but
 * on a phone the screen stays up through it, saying so, until it is
 * dismissed or the hold ends: the desktop's VoiceConnectedPanel, the one
 * other place that says it, is not drawn on a phone.
 */
const failedHere = computed(() => failedCallId(voice) === props.convId)

/** You, as the screen's stage knows you: your LiveKit id once joined, the optimistic tile's before. */
const selfId = computed(() =>
  (joinedHere.value ? voice.participants.find(p => p.local)?.id : null) ?? 'me')

/** Who is in the call, for the sheet's list: everyone on the stage but the person being rung. */
const phonePeople = computed(() => stageTiles.value.filter(t => !t.ring))

/** What the screen has put in its big slot, as it reports it. */
const phoneFocus = ref<{ kind: FocusKind; id: string } | null>(null)

/** Whose camera fills the screen, when it is someone else's — the subtitle names them. */
const onCameraName = computed(() => {
  const f = phoneFocus.value
  if (f?.kind !== 'camera') return null
  const v = videoList.value.find(x => x.participantId === f.id && x.source === 'camera' && !x.local)
  return v ? (stageTiles.value.find(t => t.id === f.id)?.name || v.name || null) : null
})

const phoneOpen = computed(() => noPushToTalkKey.value && (inCall.value || failedHere.value) && phoneCall.open)

// The call's timer reads a clock that ticks only while the screen is up.
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null
watch(phoneOpen, on => {
  if (clock !== null) { clearInterval(clock); clock = null }
  if (!on) return
  now.value = Date.now()
  clock = setInterval(() => { now.value = Date.now() }, 1000)
}, { immediate: true })
onBeforeUnmount(() => { if (clock !== null) clearInterval(clock) })

/**
 * The line under the call's name. Joining, or failed to, the same words the
 * desktop's connection strip shows (connecting, trying again, couldn't
 * connect); in the call, the head count and the timer, or who is on camera.
 * Nothing while a DM rings: nobody has answered, so there is no call to time
 * yet, and "Ringing…" / "No answer" already sit under their avatar.
 */
const phoneSubtitle = computed(() => {
  if (connectingHere.value || failedHere.value) return joinProgress(voice)?.label ?? ''
  if (dialing.value) return ''
  return callSubtitle({
    kind: props.kind,
    count: phonePeople.value.length,
    onCamera: onCameraName.value,
    elapsedMs: voice.connectedAt === null ? null : now.value - voice.connectedAt,
  })
})

/** The subtitle is a join going wrong (no route, couldn't connect): the screen draws it in red. */
const phoneSubtitleFailing = computed(() =>
  (connectingHere.value || failedHere.value) && joinProgress(voice)?.failing === true)

/** The line under that: a call that keeps dropping, else the microphone's trouble. */
const phoneNotice = computed(() =>
  (voice.unstable && inCall.value ? DROP_NOTICE : null) ?? (joinedHere.value ? micNotice(voice.mic) : null))

/** The sheet is pulled up: the controls never fade while it is. */
const sheetExpanded = ref(false)
/** The shut sheet's measured height, which the stage keeps its small tiles above. */
const sheetHeight = ref<number | null>(null)
/** Its height pulled up, which the stage keeps its big avatar clear of. */
const sheetOpenHeight = ref<number | null>(null)
/** The call's music, as a phone sheet over the screen. */
const phoneMusicOpen = ref(false)

/** One person's sheet over the screen: their volumes, the local Mute, Leave stream. */
const personOpen = ref(false)
/** Who it shows. Kept once it closes, so the sheet still has them while it slides away. */
const person = ref<{ id: string; name: string; avatar: string } | null>(null)

/**
 * Open someone's sheet: from their row in the call sheet, or a long-press on
 * the stream of theirs you joined. Never yours — nothing of yours is set
 * there — and only for someone in the call.
 */
const openPerson = (id: string) => {
  if (id === selfId.value) return
  const p = phonePeople.value.find(p => p.id === id)
  if (!p) return
  person.value = { id: p.id, name: p.name, avatar: p.avatar }
  personOpen.value = true
}

/**
 * Everyone watching a stream, as a sheet (spec, "UI: phones"): a tap on the
 * faces in the stage's slot. Kept live from the server's list for this call,
 * and closed when nobody is left watching (the share ended, or they all left).
 */
const watchersOpen = ref(false)
const watchingOf = ref<string | null>(null)
const watchingList = computed(() => facesOf(watchersFor(streamWatchers.value, currentCallRoom.value, watchingOf.value), stageTiles.value))
const openWatchers = (sharerId: string) => { watchingOf.value = sharerId; watchersOpen.value = true }
watch(() => watchingList.value.length, n => { if (!n) watchersOpen.value = false })

// The person whose sheet is open has left the call: its controls would act on
// nobody, so it closes. Someone still here keeps their name and face current.
watch(phonePeople, list => {
  const cur = person.value
  if (!cur) return
  const p = list.find(x => x.id === cur.id)
  if (!p) { personOpen.value = false; return }
  if (p.name !== cur.name || p.avatar !== cur.avatar) person.value = { id: p.id, name: p.name, avatar: p.avatar }
})

// Closed is done with: the next screen starts with its sheets down.
watch(phoneOpen, on => {
  if (on) return
  phoneMusicOpen.value = false
  personOpen.value = false
  sheetExpanded.value = false
  phoneFocus.value = null
})

const onPhoneMinimize = () => {
  // Escape from a keyboard lands on the screen even with a sheet over it; it
  // closes what is on top first, as Android Back does.
  if (personOpen.value) { personOpen.value = false; return }
  if (phoneMusicOpen.value) { phoneMusicOpen.value = false; return }
  // A join that failed has no call to go back to: closing the screen
  // dismisses it, as hanging up does, rather than leaving a bar that says so.
  if (failedHere.value) { void leave(); return }
  minimizePhoneCall()
  // A voice channel's stage would be an empty column without the screen, so
  // ChatApp closes it too (viewedVoiceId), landing on the server's text side.
  emit('minimize')
}

/** "Your library" hands over to the music modal, which takes the screen's place on top. */
const openPhoneMusicLibrary = () => {
  phoneMusicOpen.value = false
  emit('openMusicLibrary')
}

const syncFullscreen = () => { isFullscreen.value = document.fullscreenElement === callbarRef.value }
const toggleFullscreen = () => {
  if (!isFullscreen.value) callbarRef.value?.requestFullscreen?.().catch(() => {})
  else document.exitFullscreen?.().catch(() => {})
}
onMounted(() => document.addEventListener('fullscreenchange', syncFullscreen))
onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', syncFullscreen)
  stopDrag?.()   // an interrupted drag must not leave window listeners behind
  // CallBar is destroyed whenever you view a DIFFERENT conversation — even while
  // still connected to this call — so the inCall watch never runs. Hand the chat
  // column back on the way out, or ChatApp stays stuck in hide-chat forever.
  if (expanded.value) emit('expand', false)
})
</script>

<template>
  <!-- ── A touch phone in this call: the phone call screen ──────────────────
       Full screen, teleported to the body. Minimised, nothing is drawn here:
       the return bar at the top of the app stands in for it. -->
  <PhoneCallScreen
    v-if="noPushToTalkKey && (inCall || failedHere) && phoneCall.open"
    :name="name"
    :subtitle="phoneSubtitle"
    :subtitle-failing="phoneSubtitleFailing"
    :notice="phoneNotice"
    :tiles="stageTiles"
    :videos="videoList"
    :self-id="selfId"
    :ring-again="dialing && rangOut"
    :sheet-expanded="sheetExpanded"
    :sheet-height="sheetHeight"
    :sheet-open-height="sheetOpenHeight"
    @minimize="onPhoneMinimize"
    @ring-again="ringAgain"
    @focus="phoneFocus = $event"
    @person="openPerson"
    @watchers="openWatchers"
  >
    <template #default="{ hidden }">
      <PhoneCallSheet
        :participants="phonePeople"
        :self-id="selfId"
        :can-invite="kind !== 'dm'"
        :joined="joinedHere"
        :failed="failedHere"
        :hidden="hidden"
        @camera="onCamera"
        @invite="emit('invite')"
        @voice-settings="emit('openSettings', 'voice')"
        @music="phoneMusicOpen = true"
        @person="openPerson"
        @leave="leave"
        @expanded="sheetExpanded = $event"
        @height="sheetHeight = $event"
        @open-height="sheetOpenHeight = $event"
      />
      <!-- A sheet of its own, teleported over the screen; mounted with it so
           it can never outlive it. -->
      <PhoneMusicSheet
        :open="phoneMusicOpen"
        @close="phoneMusicOpen = false"
        @open-library="openPhoneMusicLibrary"
      />
      <PhonePersonSheet
        :open="personOpen"
        :person="person"
        @close="personOpen = false"
      />
      <PhoneWatchersSheet
        :open="watchersOpen"
        :watchers="watchingList"
        :self-id="selfId"
        @close="watchersOpen = false"
        @person="openPerson"
      />
    </template>
  </PhoneCallScreen>

  <!-- ── Everywhere else: the bar ─────────────────────────────────────────
       Never on a touch phone in the call (the screen above, or the return
       bar), so none of the desktop controls below reach a phone mid-call. A
       call you have not joined still draws here on a phone, with its Join. -->
  <div v-else-if="visible && !(noPushToTalkKey && (inCall || failedHere))" ref="callbarRef" class="callbar" data-surface="media" :style="barStyle" :class="{ 'has-video': inCall && videoList.length, 'sharing': inCall && hasScreen, 'is-expanded': chatHidden, 'is-fs': isFullscreen, 'is-dragging': dragging, 'is-touch-phone': noPushToTalkKey }">
    <!-- ── In a call (joined or connecting): stage + controls ────────────── -->
    <template v-if="inCall">
      <!-- stage wrapper is the positioning context for the ⛶ overlay, so the
           button sits over the video area (not down at the control-bar row) -->
      <div class="cb-stagewrap">
        <CallStage class="cb-callstage" :tiles="stageTiles" :videos="videoList" :show-filmstrip="showFilmstrip" @profile="emit('profile', $event)" @tile-ctx="onTileCtx" />
      </div>

      <!-- Discord-style grouped pill controls -->
      <div class="cb-bar">
        <div class="cb-group">
          <!-- mic/camera + their ▾ read as ONE control: hovering either lights the pair -->
          <div class="cb-split" :class="{ menuopen: openMenu === 'mic' }">
            <button v-press="0.94" class="cb-b cb-mic" :class="{ off: voice.localMuted }" v-tip="voice.localMuted ? 'Unmute' : 'Mute'" @click="toggleMute" @contextmenu="onCtrlCtx($event, 'mic')">
              <SlashIcon :icon="Mic" :off="voice.localMuted" :size="20" :stroke-width="2.25" />
            </button>
            <button v-press="0.94" class="cb-chev" :class="{ open: openMenu === 'mic' }" v-tip="'Audio settings'" @click="toggleMenu('mic')"><ChevronDown :size="12" :stroke-width="2.25" /></button>
            <MicFlyout v-if="openMenu === 'mic'" @close="openMenu = ''" @open-settings="emit('openSettings')" />
          </div>
          <div class="cb-split" :class="{ menuopen: openMenu === 'cam' }">
            <button v-press="0.94" class="cb-b cb-cam" :disabled="!joinedHere" :class="{ on: media.localCamOn }" v-tip="!joinedHere ? 'Connecting…' : (media.localCamOn ? 'Turn off camera' : 'Turn on camera')" @click="onCamera" @contextmenu="onCtrlCtx($event, 'cam')">
              <SlashIcon :icon="Video" :off="!media.localCamOn" :size="20" :stroke-width="2.25" />
            </button>
            <button v-press="0.94" class="cb-chev" :class="{ open: openMenu === 'cam' }" :disabled="!joinedHere" v-tip="'Video settings'" @click="toggleMenu('cam')"><ChevronDown :size="12" :stroke-width="2.25" /></button>
            <CameraFlyout v-if="openMenu === 'cam'" @close="openMenu = ''" @open-settings="emit('openSettings')" @preview-camera="emit('previewCamera')" />
          </div>
        </div>
        <div class="cb-group">
          <button
            v-press="0.94"
            class="cb-b cb-share"
            :disabled="!joinedHere || !shareSupported"
            :class="{ on: media.localScreenOn }"
            v-tip="!shareSupported ? 'Screen sharing needs the desktop app — a phone browser cannot capture its screen'
                   : !joinedHere ? 'Connecting…'
                   : shareTip(kind, media.localScreenOn, voiceSettings.sharePreview)"
            @click="onShare">
            <MonitorUp :size="20" :stroke-width="2.25" />
          </button>
          <div class="cb-split" :class="{ menuopen: openMenu === 'more' }">
            <button v-press="0.94" class="cb-b cb-more" v-tip="'More'" @click="toggleMenu('more')"><Ellipsis :size="20" :stroke-width="2.25" /></button>
            <MoreFlyout v-if="openMenu === 'more'" @close="openMenu = ''" @open-settings="emit('openSettings')" />
          </div>
        </div>

        <!--
          Music, in its own group rather than beside share.
          The groups on this bar are not decoration: each holds controls that
          belong to one thing, and music is not screen sharing. Only when the
          instance runs the service — a control that cannot work is worse than
          an absent one.
        -->
        <div v-if="musicAvailable" class="cb-group">
          <div class="cb-split" :class="{ menuopen: openMenu === 'music' }">
            <button
              v-press="0.94"
              class="cb-b cb-music" :class="{ listening: !!music.listeningTo }"
              v-tip="musicTip" :aria-label="musicTip"
              @click="toggleMenu('music')"
            >
              <Music2 :size="20" :stroke-width="2.25" />
              <span v-if="musicNearby" class="cb-musicdot" :class="{ still: isPaused(musicNearby) }" aria-hidden="true" />
            </button>
            <MusicFlyout
              v-if="openMenu === 'music'" dir="up"
              @close="openMenu = ''" @open-library="emit('openMusicLibrary')"
            />
          </div>
        </div>
        <!-- Hide-chat and fullscreen only exist once there's something worth
             enlarging. On an audio call they were two controls that changed
             nothing visible. They live in the control row rather than floating
             over the stage corners so every call action sits on one line. -->
        <!-- Available in every call, not only one with video on the stage.
             This was gated on `hasVideo` since August, which meant an
             audio-only DM or group call had no way to hide the chat or go
             fullscreen at all — but wanting the call bigger has nothing to
             do with whether anyone has a camera on. -->
        <div class="cb-group">
          <!-- DM and group only. A voice channel has no bar chrome to hang
               these from: its stage owns the column outright, and you leave
               it by clicking a text channel, not by shrinking it. -->
          <button v-if="!ownsPane" class="cb-b" v-tip="expanded ? 'Show chat' : 'Hide chat'" @click="toggleExpand">
            <!-- points DOWN normally; flips UP once the chat is hidden -->
            <ChevronDown :size="20" :stroke-width="2.25" :style="expanded ? 'transform: rotate(180deg)' : ''" />
          </button>
          <button v-if="!ownsPane" class="cb-b" v-tip="isFullscreen ? 'Exit fullscreen' : 'Fullscreen'" @click="toggleFullscreen">
            <component :is="isFullscreen ? Minimize2 : Maximize2" :size="20" :stroke-width="2.25" />
          </button>
        </div>

        <button v-press="0.94" class="cb-leave" v-tip="connectingHere ? 'Cancel' : 'Leave Call'" @click="leave"><PhoneOff :size="20" :stroke-width="2.25" /></button>
      </div>

      <!-- Drag the bottom edge to resize; past the top it becomes hide-chat.
           Nothing to resize against once the call owns the pane — there is no
           message list below to trade height with, and the drag's only other
           outcome is the hide-chat flip that does not apply here. -->
      <div
        v-if="!isFullscreen && !ownsPane"
        class="cb-resize" :class="{ on: dragging }"
        v-tip="'Drag to resize the call'"
        @pointerdown="onResizeDown"
      />
    </template>

    <!-- ── Ongoing call you haven't joined ───────────────────────────────── -->
    <template v-else>
      <div class="cb-stage">
        <div v-for="p in others" :key="p.id" class="cb-tile">
          <div class="cb-av"><Avatar v-if="p.avatar" :src="p.avatar" :alt="p.name" :crop="(p as any).avatarCrop" /><template v-else>{{ initial(p.name) }}</template></div>
          <span class="cb-name">{{ p.name }}</span>
        </div>
      </div>
      <div class="cb-ongoing-label">{{ ongoingLabel }}</div>
      <div class="cb-join-row">
        <button v-press="0.97" class="cb-join" @click="join">
          <Phone :size="18" :stroke-width="2.25" /> {{ kind === 'channel' ? 'Join Voice' : 'Join Call' }}
        </button>
        <!-- Dismissible only for a DM, and only a DM. A group call and a voice
             channel are both places that stay open with or without you — there
             is no ring to silence and nothing that would ever un-dismiss, so a
             dismiss button there just hides a room that is still there. -->
        <button v-if="kind === 'dm'" class="cb-dismiss" v-tip="'Dismiss'" @click="emit('dismiss')"><X :size="18" :stroke-width="2.25" /></button>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* The call controls fired a 300–500ms cartoon on every pointer traverse — a
   1.3x scale on a 20px icon, a 20-degree swing on the leave button. Each of
   these already reported hover with a background tint in 120ms, so the
   animation was a second answer at 3–5x the duration hover feedback should
   take, in an app people keep open all day. Replaced by the press response
   they never had. */
/* Pressed through v-press (owner-approved K-01). */
.cb-b, .cb-chev, .cb-leave { transition:
  background var(--dur-1) var(--ease-out),
  color      var(--dur-1) var(--ease-out),
  transform  var(--dur-1) var(--ease-out); }
.callbar {
  position: relative;
  background: var(--bg-floor); border-bottom: 1px solid var(--border);
  padding: 20px 16px 16px; display: flex; flex-direction: column; align-items: center; gap: 18px;
}
/* Kill the default browser button border (the ugly 2-tone bevel) on every control */
.callbar button { border: none; cursor: pointer; box-sizing: border-box; }

/* Stage — circular avatar tiles, Discord voice-call style */
.cb-stage { display: flex; flex-wrap: wrap; gap: 24px; justify-content: center; }
.cb-tile { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.cb-av {
  width: 72px; height: 72px; border-radius: 50%; position: relative;
  background: var(--accent); color: var(--text-on-accent);
  display: flex; align-items: center; justify-content: center;
  font-size: 26px; font-weight: 700;
  box-shadow: 0 0 0 0 transparent; transition: box-shadow var(--dur-2) var(--ease-out);
}
/* Clip the image to the circle on the IMAGE itself, NOT the container — the
   container must stay un-clipped so the .cb-mute badge can overhang the corner. */
.cb-av img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
.cb-av.speaking { box-shadow: 0 0 0 3px var(--green); }
.cb-mute {
  position: absolute; right: -2px; bottom: -2px; width: 22px; height: 22px;
  border-radius: 50%; background: var(--bg-chatbar); color: var(--text-2);
  display: flex; align-items: center; justify-content: center; border: 3px solid var(--bg-floor);
}
.cb-name { font-size: 13px; color: var(--text-1); font-weight: 600; }

/* Discord-style controls — no container shape, buttons float on the call bg */
.cb-bar { display: flex; align-items: center; gap: 8px; }
.cb-group { display: flex; align-items: center; gap: 2px; background: var(--bg-input); border-radius: var(--edge-xl); padding: 4px; }
/* One of these groups holds controls that only exist for DM and group calls.
   In a voice channel it has no children at all and rendered as a bare 10px
   pill — its own padding and nothing else — plus the 8px gap beside it. On a
   desktop that is an unnoticed nub; on a phone the 18px it wasted was exactly
   what pushed Leave Call onto a second row. */
.cb-group:empty { display: none; }
.cb-b {
  width: 40px; height: 40px; border-radius: var(--edge-lg);
  background: transparent; color: var(--text-strong);
  display: flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.cb-b:hover:not(:disabled) { background: var(--hover); }
.cb-b:disabled { opacity: .45; cursor: not-allowed; }
/* No ugly browser focus ring — a subtle bg highlight stands in for keyboard focus */
.cb-b:focus, .cb-chev:focus, .cb-leave:focus { outline: none; }
.cb-b:focus-visible, .cb-chev:focus-visible { background: var(--hover-strong); }
.cb-b.off { background: var(--danger); color: var(--text-on-danger); }
.cb-b.off:hover:not(:disabled) { background: var(--danger-hover); color: var(--text-on-danger-hover); }
/* device-picker chevron — slim split-button next to mic/camera */
.cb-chev {
  width: 18px; height: 40px; border-radius: var(--edge-md);
  background: transparent; color: var(--text-2);
  display: flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.cb-chev:hover:not(:disabled) { background: var(--hover); color: var(--text-strong); }
.cb-chev:disabled { opacity: .45; cursor: not-allowed; }
/* mic/cam + ▾ pair highlight: the split wrapper takes the hover bg so both
   halves light together (Discord behavior). Individual bg hovers inside the
   split go transparent; red .off / green .on states keep their own fills. */
.cb-split { position: relative; display: flex; align-items: center; gap: 2px; border-radius: var(--edge-lg); transition: background var(--dur-1) var(--ease-out); }
.cb-split:hover:has(.cb-b:not(:disabled)) { background: var(--hover); }
.cb-split .cb-b:hover:not(:disabled):not(.on):not(.off) { background: transparent; }
.cb-split.menuopen { background: var(--hover); }
.cb-leave {
  width: 56px; height: 44px; border-radius: var(--edge-xl); flex-shrink: 0;
  background: var(--danger); color: var(--text-on-danger);
  display: flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-out);
}
.cb-leave:hover { background: var(--danger-hover); color: var(--text-on-danger-hover); }

/* ── Touch sizing ──────────────────────────────────────────────────────────
   Measured on a phone, six of the seven call controls were under 44x44: the
   mic, camera, screen-share and More buttons at 40x40, and worse, the two
   device chevrons at 18x40. An 18px-wide target is not hittable with a thumb.

   Keyed to (pointer: coarse) rather than a width, because this is about
   fingers, not screens — a touchscreen laptop at 1200px has the same problem
   and the same fix.

   Not solved by growing the hit area with a transparent ::after: at these
   spacings a 44px box around the mic would overlap the box around its own
   chevron, and overlapping targets just move the mis-tap somewhere less
   predictable.

   The chevrons stay narrower than 44 deliberately. They are the secondary
   half of a split control, so the worst case of a mis-tap is hitting the mic
   instead of the mic device list — a forgiving failure, and the only
   alternative that fully complies is dropping device switching from a phone
   call entirely. 28x48 is a 2.3x bigger target than 18x40. */
@media (pointer: coarse) {
  /* 44 wide, not 48. The bar lives inside the stage wrapper, which is inset
     16px each side, so the real budget at 375px is 343 — not 375. At 48 the
     row measured 348 and wrapped Leave Call onto a second line, which reads
     as a mistake rather than a layout. 44 is the touch minimum anyway; the
     extra 4px was generosity the width could not pay for. Heights stay 48,
     which costs nothing horizontally and helps the thumb. */
  .cb-b     { width: 44px; height: 48px; border-radius: var(--edge-lg); }
  .cb-chev  { width: 24px; height: 48px; }
  .cb-leave { width: 52px; height: 48px; }
  /* Room between distinct controls, so the gap itself is a target buffer. */
  .cb-group { gap: 4px; padding: 5px; }
  /* Sized to fit 375px: at 64px leave and 28px chevrons the row measured
     380px wide and pushed Leave Call off the right edge, with Mute flush
     against the left at x=1. The inline padding keeps both ends off the
     bezel; wrap is a safety net for a narrower phone rather than a layout. */
  .cb-bar   { gap: 8px; padding-inline: 8px; flex-wrap: wrap; justify-content: center; row-gap: 8px; }
  /* The row is the closest thing to the bottom edge, so it owns the home
     indicator inset rather than letting the controls sit under it. */
  .cb-bar   { padding-bottom: env(safe-area-inset-bottom); }

  /* A floor under the stage on phones and tablets.
     .cb-stagewrap is `flex: 1 1 auto; min-height: 0`, so with no video it
     collapsed to whatever the avatars needed and several tiles ended up
     squeezed against each other in a strip barely taller than one row. On a
     desktop the chat column is tall enough that this never showed.
     The floor goes on the WRAPPER, not on the tiles: `.stage--spotlight
     .is-main` carries a deliberate `min-height: 0` because a fixed floor
     there makes a tile taller than the stage containing it. Giving the
     container the room instead is what that comment asks for. */
  .cb-stagewrap { min-height: 300px; }
}

/* Per-icon hover animations — each control has its own personality */

/* The chevron acknowledges its own menu.
   The "animation: none" on the open state is load-bearing, not tidiness: the
   hover pop above animates transform, and an animation beats a plain
   declaration for the same property — so without it, hovering an open
   chevron would snap back to 0deg for the length of the pop, then jump. */
.cb-chev svg      { transition: transform var(--dur-2) var(--ease-inout); }
.cb-chev.open svg { transform: rotate(180deg); animation: none; }
.cb-chev.open:hover:not(:disabled) svg { animation: none; }

/* The rotation is decoration — it says nothing the open menu does not already
   say — so it snaps for anyone who asked for less movement. */
@media (prefers-reduced-motion: reduce) {
  .cb-chev svg { transition:none; }
}

/* Ongoing (not joined) */
.cb-ongoing-label { font-size: 13px; color: var(--text-3); font-weight: 600; }
.cb-join-row { display: flex; align-items: center; gap: 10px; }
.cb-join {
  display: flex; align-items: center; gap: 8px;
  height: 40px; padding: 0 22px; border-radius: var(--edge-lg);
  background: var(--green); color: var(--text-on-green); font-size: 14px; font-weight: 700;
  transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
.cb-join:hover { background: var(--green-hover); transform: translateY(-1px); }
.cb-dismiss {
  width: 40px; height: 40px; border-radius: var(--edge-lg);
  background: var(--hover); color: var(--text-1);
  display: flex; align-items: center; justify-content: center; transition: background var(--dur-1) var(--ease-out);
}
.cb-dismiss:hover { background: var(--hover-strong); }

/* A touch phone (noPushToTalkKey, bound as .is-touch-phone): the two things a
   call you have not joined offers become thumb targets. 44px is the floor the
   phone call screen holds every control to, so the step from this row into the
   call does not change the size of a press. Join keeps its width from its
   label; the 12px between them is a buffer, so a Join that misses lands on
   nothing rather than on Dismiss. No lift on hover: on touch a hover sticks
   after the tap, and the bar would sit raised a pixel for no reason. */
.callbar.is-touch-phone .cb-join-row { gap: 12px; }
.callbar.is-touch-phone .cb-join { height: 44px; padding: 0 24px; font-size: 15px; }
.callbar.is-touch-phone .cb-join:hover { transform: none; }
.callbar.is-touch-phone .cb-dismiss { width: 44px; height: 44px; }
.callbar.is-touch-phone .cb-dismiss:active { background: var(--press-veil); }

/* Active camera / screen share — green like Discord */
/*
 * Listening is not the same kind of "on".
 *
 * `.cb-b.on` is the filled green the camera and screen share wear, and on
 * this bar green means "other people can perceive this". Music is private:
 * it changes nothing for anyone else in the call. So it takes the accent on
 * the icon instead of a filled pill — the same information, honestly
 * scaled, and the bar still answers "is music on" without being opened.
 */
.cb-b.listening { color: var(--accent-text); }
.cb-music { position: relative; }
/* Something is playing in this call and you are not hearing it. */
.cb-musicdot {
  position: absolute; top: 7px; right: 7px; width: 8px; height: 8px; border-radius: 50%;
  background: var(--accent); color: var(--text-on-accent);
  box-shadow: 0 0 0 2px var(--bg-input);
  animation: cb-musicbreathe 2.4s var(--ease-out) infinite;
}
@keyframes cb-musicbreathe { 0%, 100% { opacity: 1 } 50% { opacity: .45 } }
.cb-musicdot.still { animation: none; opacity: .45; }
@media (prefers-reduced-motion: reduce) { .cb-musicdot { animation: none; } }
.cb-b.listening:hover:not(:disabled) { color: var(--accent-text); }

.cb-b.on { background: var(--green-deep); color: var(--text-on-green-deep); }
.cb-b.on:hover:not(:disabled) { background: var(--green-deep-hover); }

/* When video is on the stage, let the call bar grow to fill the chat column.
   The stage lives in .cb-stagewrap (positioning context for the ⛶ overlay);
   growth applies to the wrapper, and the stage fills it. */
/* Growth: with video on the stage, in hide-chat, or fullscreen. Hide-chat MUST
   be here independently — the message list is gone, so if the bar didn't grow
   the column was left half empty (and the ⌄/⛶ buttons stranded up top). */
.callbar.has-video,
.callbar.is-expanded { flex: 1 1 auto; min-height: 0; }
/* The stage ALWAYS takes the space left above the control row — not only when
   there's video. Previously an audio call left the wrapper at content height,
   so the avatars sat pinned to the top and resizing the bar just added empty
   space underneath them instead of re-centring. */
.cb-stagewrap { position: relative; width: 100%; display: flex; flex: 1 1 auto; min-height: 0; }
.cb-callstage { width: 100%; flex: 1 1 auto; min-height: 0; }

/* Controls pinned to the BOTTOM of the bar. The stage takes whatever is left,
   so the control row lands in the same place at every bar height instead of
   drifting up as the call grows. */
.cb-bar { margin-top: auto; flex-shrink: 0; }


/* While a screen is shared, the controls fade out and come back on hover.
   A shared screen is the content — a permanent control row over it is a strip
   of someone else's desktop you cannot see. Hover-capable pointers only:
   touch has no hover, so phones keep the controls visible or they would be
   unreachable. */
@media (hover: hover) {
  .callbar.sharing .cb-bar {
    opacity: 0; transform: translateY(6px); pointer-events: none;
    transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out);
  }
  .callbar.sharing:hover .cb-bar,
  .callbar.sharing:focus-within .cb-bar {
    opacity: 1; transform: none; pointer-events: auto;
  }
}
@media (prefers-reduced-motion: reduce) {
  .callbar.sharing .cb-bar { transition: opacity var(--dur-2) var(--ease-out); transform: none; }
}
/* Vertical resize grip along the call bar's bottom edge */
.cb-resize {
  position: absolute; left: 0; right: 0; bottom: 0; height: 6px; z-index: 3;
  cursor: ns-resize; background: transparent; transition: background var(--dur-1) var(--ease-out);
  touch-action: none;   /* stop touch browsers hijacking the drag as a scroll */
}
.cb-resize:hover, .cb-resize.on { background: rgba(var(--accent-rgb), .55); }
/* Don't let a drag select text or fight the pointer across the app */
.callbar.is-dragging { user-select: none; }

/* Theater view: whole call surface fills the screen, letterboxed on black. */
.callbar.is-fs { background: var(--letterbox); border-bottom: none; justify-content: center; padding: 24px 24px 20px; }
</style>
