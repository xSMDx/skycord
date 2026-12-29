<script setup lang="ts">
import {
  ref, reactive, computed, nextTick, onMounted, onBeforeUnmount, watch, watchEffect } from 'vue'
import type { Directive } from 'vue'
// layout glides (owner-approved): the category fold (N-06) and the member list (N-07)
import { glideHeight, glideWidth, springAnimate, tweenAnimate, EASE_CONTENT, PALETTE, createSpring, type SpringHandle } from '@/motion'
import {
  Hash, Volume2, Plus, ChevronRight, ChevronLeft, Search, Users, ChevronDown, Mic, Headphones, Settings, Pin, BellOff, PanelLeft, Compass, MessageCircle, X, UserPlus, Check, Ellipsis, Pencil, UsersRound, Copy, Phone, Camera, PhoneOff, SmilePlus, Lock, Inbox, Moon, CameraOff, Music2, Upload, CheckCheck, ShieldCheck,
} from 'lucide-vue-next'

import { useAuth }                          from '@/composables/useAuth'
import { useViewport }                      from '@/composables/useViewport'
import { useMobileNav, type MobileTab }    from '@/composables/useMobileNav'
import { useEdgeSwipe }                     from '@/composables/useEdgeSwipe'
import { useMessages, resetMessages, type ConvKind } from '@/composables/useMessages'
import { createScrollMemory }               from '@/composables/scrollMemory'
import { createHistoryLoad }                from '@/composables/historyLoad'
import { typingIn }                         from '@/composables/dmTyping'
import { useApi, type ApiUser, type PendingRequest, type WireChannel, type WireServer , type WireCategory, type HistoryCursor, type HistoryPage, type SearchScope } from '@/composables/useApi'
import { avatarFor, colorForUsername } from '@/composables/useAvatar'
import { useUpdates } from '@/composables/useUpdates'
import { shouldPrompt } from '@/composables/updatePrompt'
import { appBridge } from '@/composables/desktopBridge'
import { backAction, overlayOpen, pressEscape, closeOverlays } from '@/composables/androidBack'
import { useAndroidChrome } from '@/composables/androidChrome'
import { alertsBelongToPage, declinedText, firstDecline } from '@/composables/androidNotify'
import { useSearch, type SearchHit } from '@/composables/useSearch'
import type { SuggestMember, SuggestChannel } from '@/composables/searchSuggest'
import SearchField        from '@/components/search/SearchField.vue'
import SearchFiltersModal from '@/components/search/SearchFiltersModal.vue'
import SearchResultsPanel from '@/components/search/SearchResultsPanel.vue'
import SearchScreen       from '@/components/search/SearchScreen.vue'
import { toClientMessage } from '@/composables/useMessageAdapter'
import { ownEcho } from '@/composables/ownEcho'
import { statusLabel, setChosenStatus, chosenStatus, startIdleWatch, stopIdleWatch, applyPresence, livePresence, resetPresenceMap, type ChosenStatus } from '@/composables/usePresence'
import { createBackgroundSocket, mergeCaughtUp } from '@/composables/backgroundSocket'
import { catchUp, catchUpAnchors } from '@/composables/catchUp'
import { createCountAsker, readElsewhere } from '@/composables/countAsker'
import { createConnectCatchUp, createLatestAnswer } from '@/composables/connectCatchUp'
import { mergeGroups } from '@/composables/groupMerge'
import { copyLine, noteLast, isGroupRow } from '@/composables/lastLine'
import { useSocket, dmConvId, forgetVoiceRoom, resetCalls, resetTyping, voiceStates, emitCallDecline, streamWatchers } from '@/composables/useSocket'
import { installVoiceSeatWatch } from '@/composables/voiceSeat'
import { installWatcherCue } from '@/composables/watcherCue'
import { useServers, resetServers, fallBackToInitials, serverIconFor } from '@/composables/useServers'
import { useServerRoles } from '@/composables/serverRoles'
import { pingableRoles } from '@/composables/roleMentions'
import { filterMembers } from '@/composables/memberFilter'
import { canActOnMemberUI } from '@/composables/permissionMeta'
import { hideTip, OPEN_DELAY as TIP_OPEN_DELAY } from '@/composables/useTooltip'

import SettingsModal       from '@/components/modals/SettingsModal.vue'
import UserProfileModal    from '@/components/profile/UserProfileModal.vue'
import EmojiPickerModal    from '@/components/modals/EmojiPickerModal.vue'
import PinnedMessagesModal from '@/components/modals/PinnedMessagesModal.vue'
import AddFriendModal      from '@/components/modals/AddFriendModal.vue'
import CreateServerModal   from '@/components/modals/CreateServerModal.vue'
import CreateChannelModal  from '@/components/modals/CreateChannelModal.vue'
import EditChannelModal    from '@/components/modals/EditChannelModal.vue'
import VoiceServersModal   from '@/components/modals/VoiceServersModal.vue'
import ServerSettingsModal from '@/components/modals/ServerSettingsModal.vue'
import ConfirmModal        from '@/components/modals/ConfirmModal.vue'
import KickMemberModal     from '@/components/modals/KickMemberModal.vue'
import BanMemberModal      from '@/components/modals/BanMemberModal.vue'
import { onSelfRemoved }   from '@/composables/selfRemoval'
import ServerNoticeView    from '@/components/chat/ServerNoticeView.vue'
import {
  noticeThreads, noticeConvId, serverOfConv, noticePreview, noticeAccount, applyFetchedNotices, receiveNotice, markNoticesRead, resetNotices,
  type NoticeThread, type ServerNotice,
} from '@/composables/serverNotices'
import { leavePrompt, answerLeave } from '@/composables/leavePrompt'
import EditFieldModal      from '@/components/modals/EditFieldModal.vue'
import QuickSwitcherModal  from '@/components/modals/QuickSwitcherModal.vue'
import NewDMModal          from '@/components/modals/NewDMModal.vue'
import EditGroupModal      from '@/components/modals/EditGroupModal.vue'
import InviteGroupModal    from '@/components/modals/InviteGroupModal.vue'
import InviteServerModal   from '@/components/modals/InviteServerModal.vue'
import { placeBefore, nudge } from '@/composables/sidebarOrder'
import ModalBase           from '@/components/modals/ModalBase.vue'

import MessageList   from '@/components/chat/MessageList.vue'
import MessageInput  from '@/components/chat/MessageInput.vue'
import { useAttachmentTray } from '@/composables/useAttachmentTray'
import { previewText } from '@/utils/attachments'
import ServerInviteCard from '@/components/chat/ServerInviteCard.vue'
import ReactionPickerModal  from '@/components/modals/ReactionPickerModal.vue'
import ReplyTreeModal       from '@/components/modals/ReplyTreeModal.vue'
import SkycordIcon          from '@/components/SkycordIcon.vue'
import CallBar               from '@/components/voice/CallBar.vue'
import MusicModal            from '@/components/music/MusicModal.vue'
import MiniPlayer            from '@/components/music/MiniPlayer.vue'
import { musicAvailable }    from '@/composables/useMusic'
import { useInstance }       from '@/composables/useInstance'
import CameraPreviewModal    from '@/components/voice/CameraPreviewModal.vue'
import Skeleton             from '@/components/ui/Skeleton.vue'
import InviteToVoice         from '@/components/voice/InviteToVoice.vue'
import type { InvitePerson } from '@/components/voice/InviteToVoice.vue'
import RtcDebugModal         from '@/components/voice/RtcDebugModal.vue'
import ConversationDetails    from '@/components/chat/ConversationDetails.vue'
import ProfilePopout       from '@/components/profile/ProfilePopout.vue'
import MicFlyout            from '@/components/voice/MicFlyout.vue'
import VoiceConnectedPanel   from '@/components/voice/VoiceConnectedPanel.vue'
import PhoneCallBar          from '@/components/voice/phone/PhoneCallBar.vue'
import PhoneCallChip         from '@/components/voice/phone/PhoneCallChip.vue'
import { callBarBottom, callPlace } from '@/composables/callBarPlace'
import { useBoxHeight }      from '@/composables/useBoxHeight'
import { callMicLock }       from '@/composables/callMicLock'
import { connInRows } from '@/composables/useConnectionStrip'
import { useKeptList } from '@/composables/useKeptList'
import { phoneCall, openPhoneCall, minimizePhoneCall, useCallKeepAwake, initSpeaker, callAudioActive } from '@/composables/phoneCall'
import { joinProgress, failedCallId, callConversation } from '@/composables/callStatus'
import { noPushToTalkKey, effectiveInputMode } from '@/composables/useVoiceSettings'
import { permits }           from '@/composables/voicePermits'
import IncomingCallModal     from '@/components/voice/IncomingCallModal.vue'
import { appearance, accentHex, chooseVariant, chooseStudio } from '@/composables/useAppearance'
import { familyOf, type DarkVariant, type LightVariant } from '@/composables/themeMode'
import { resolveAccentHex } from '@/composables/onAccent'
import { THEME_OPTS, STUDIO_OPTS, ALL_PRESETS, type ThemeOpt } from '@/composables/themePresets'
import { savedThemes, applySavedTheme, type SavedTheme } from '@/composables/useSavedThemes'
import { useVoice, isConnectedVoiceRoom, userPref, setUserPref, setStreamVolume, userVolumeMax, joinedStreams, joinStream, leaveStream, chosenStream, isDeafened } from '@/composables/useVoice'
import { endsMyCall } from '@/composables/voiceEviction'
import { saveEdit } from '@/composables/editSave'
import { channelAbilities } from '@/composables/channelAbilities'
import { buildMessageMenu } from '@/composables/contextMenus/messageMenu'
import { removePreviewsOf } from '@/composables/removePreviews'
import { receivePreviews } from '@/composables/linkPreviewSync'
import { answerPreviewAsk, resetPreviewAsks } from '@/composables/previewAsk'
import { followMove } from '@/composables/voiceMoveFollow'
import { MEMBER_DRAG_TYPE, canMoveInto, memberDropTarget, memberDragIsStale } from '@/composables/memberDrop'
import { useSelfAudio }      from '@/composables/useSelfAudio'
import { useVoiceMedia }     from '@/composables/useVoiceMedia'
import { whenJoined, type JoinWait } from '@/composables/whenJoined'
// The app-wide right-click menu. Aliased because the message-only ContextMenu
// above still owns its own surface until it's migrated onto this one.
import AppContextMenu        from '@/components/ui/ContextMenu.vue'
import ConnectionBanner      from '@/components/ui/ConnectionBanner.vue'
import { openMenu, closeMenu, menu } from '@/composables/useContextMenu'
import { useShortcuts } from '@/composables/useShortcuts'
import { startKeybinds, isCustomPress } from '@/composables/useKeybinds'
import { userMenu, type MenuUser } from '@/composables/contextMenus/userMenu'
import { memberRolesItems, canEditMemberRoles, nextRoleSet } from '@/composables/contextMenus/memberRolesMenu'
import { setMemberRolesOptimistic, memberRoleWritePending } from '@/composables/memberRoleWrites'
import { dmMenu, groupMenu }    from '@/composables/contextMenus/conversationMenu'
import { buildServerMenu, buildSidebarMenu, buildRailMenu } from '@/composables/contextMenus/serverMenu'
import { voiceOccupantMenu, voiceSelfMenu } from '@/composables/contextMenus/voiceOccupantMenu'
import { buildChannelMenu, type MenuChannel } from '@/composables/contextMenus/channelMenu'
import { buildCategoryMenu, type MenuCategory } from '@/composables/contextMenus/categoryMenu'
import { formatChannelName } from '@/utils/channelName'
// isMuted is aliased: this file already has its own `isMuted` ref for YOUR mic
// state (line ~243). Importing the conversation-mute helper under the same name
// shadowed it, so the template called a ref and threw on every render — which
// aborted ChatApp's update entirely, taking the sidebar and the incoming-call
// modal down with it.
import { convPref, isPinned, isMuted as isConvMuted, levelOf, hidesMuted, setAllConvPrefs, setConvPrefLocal, type ConvPref } from '@/composables/useConvPrefs'
import { decide, chime, classify, unreadCount, serverOfNotice, everyoneMuteKey, callChats, createRateGate, inCallChat, mentionsMe, type ConvRef, type Incoming, type RuleState } from '@/composables/notifyRules'
import { placeMuted, type LevelChoice } from '@/composables/notifyLevels'
import {
  notify, ringFor, setUnread, setCallTray, onNoticeActivated, onCallAction, onTrayCommand,
  alertedChannels, noteAlert, clearAlert, resetAlerts, desktopDelivers, windowInFront,
} from '@/composables/useNotifications'
import { soundMessage, soundNotification, soundRemoved, soundBanLifted } from '@/composables/useSounds'
import { homeUnread, countLabel, createChatReads, BADGE_CAP } from '@/composables/homeUnread'
import { createReadSync, type ReadKind } from '@/composables/readSync'
import { conversationOnScreen } from '@/composables/onScreen'
import { createSeenIds } from '@/composables/seenIds'
import { notificationPrefs } from '@/composables/notificationPrefs'
import { stripMarkers } from '@/utils/richText'

import type { DM, Server, Channel, Category, Message, ReplyGraph, Group, AvatarCrop } from '@/types'
import EditCategoryModal from '@/components/modals/EditCategoryModal.vue'
import StatusDot from '@/components/ui/StatusDot.vue'
import PhoneChatRow from '@/components/phone/PhoneChatRow.vue'
import PhoneTabBar from '@/components/phone/PhoneTabBar.vue'
import PhoneVoiceTab from '@/components/phone/PhoneVoiceTab.vue'
import PhoneLiveNow from '@/components/phone/PhoneLiveNow.vue'
import PhoneYouTab from '@/components/phone/PhoneYouTab.vue'
import PhoneRoomSheet from '@/components/phone/PhoneRoomSheet.vue'
import JoinInviteModal from '@/components/modals/JoinInviteModal.vue'
import { createJoinWait, joinable } from '@/composables/joinWait'
import { createRoomNames } from '@/composables/roomNames'
import PhoneChatsHeader from '@/components/phone/PhoneChatsHeader.vue'
import PhoneNoServers from '@/components/phone/PhoneNoServers.vue'
import PhoneLoadFailed from '@/components/phone/PhoneLoadFailed.vue'
import { tabBadges, listShown, viewFollows, tabForView, voiceRooms, serverBlocks, holdsCall, afterFailedOpen, serverToFollow, type VoiceRoomRow } from '@/composables/phoneTabs'
import { createPopWait } from '@/composables/popWait'
import {
  phoneRow, roomsByPerson, nextOpen, tapWhileOpen, rowStand, movedOn, minuteClock, type RowContext,
} from '@/composables/phoneRows'
import UnreadBadge from '@/components/ui/UnreadBadge.vue'
import SlashIcon from '@/components/ui/SlashIcon.vue'
import ToastStack from '@/components/ui/ToastStack.vue'
import { pushToast, dismissToast } from '@/composables/useToasts'
import VoiceAvatarGroup from '@/components/voice/VoiceAvatarGroup.vue'
import type { GroupOccupant } from '@/components/voice/VoiceAvatarGroup.vue'
import LiveStreamCard from '@/components/voice/LiveStreamCard.vue'
import { createHoverCard } from '@/composables/hoverCard'
import { railSummary } from '@/composables/railSummary'
import { createPreviewFetcher, isPreviewOff } from '@/composables/streamPreviewFetch'
import { createPendingWatch } from '@/composables/pendingWatch'
import { watchersFor } from '@/composables/streamWatchers'
import VoiceOccupantList from '@/components/voice/VoiceOccupantList.vue'
import { useDesktopTitleBar } from '@/composables/desktopTitleBar'

// A /join/<code> link opened while logged out is captured by App.vue before
// its auth check (see the comment on pendingJoinCode there) and handed down
// as a prop once ChatApp mounts — which only happens once authed. Copied
// into a local, mutable ref: the prop itself is readonly, and closing the
// modal this drives needs to null it out.
const props = defineProps<{ pendingJoinCode?: string | null }>()
const emit = defineEmits<{ joinCodeConsumed: [] }>()
// Copied into local state once, then handed back so App.vue can forget it.
// App.vue reads the code from the URL before the auth branch (so an invite
// opened while logged out survives the trip through AuthPage), and logging out
// remounts this component without reloading the page — so a code left sitting
// in App.vue would re-open this modal for an invite already joined or dismissed.
const joinPromptCode = ref<string | null>(props.pendingJoinCode ?? null)
if (joinPromptCode.value) emit('joinCodeConsumed')

// ── Auth ───────────────────────────────────────────────────────────────────
const { user: authUser, authFetch, updateUser, accessToken } = useAuth()

// ── Mobile ─────────────────────────────────────────────────────────────────
// The desktop shell can't fit a phone: the rail (68px) plus the sidebar (234px)
// take 302px of a 375px screen, leaving 73px for the conversation. Below the
// breakpoint the two become a stack — list is the root, a conversation pushes
// on top of it — driven entirely by CSS off `mobileProgress`, so none of the
// existing markup has to change.
const { isMobile, canOwnEdgeSwipe, keyboardOpen } = useViewport()
const mobileNav = useMobileNav()
const mobileProgress = mobileNav.progress
const shellRef = ref<HTMLElement | null>(null)

const edgeSwipe = useEdgeSwipe({
  enabled: () => canOwnEdgeSwipe.value && mobileNav.onConversation.value,
  width: () => shellRef.value?.offsetWidth || window.innerWidth,
  onDragStart: () => mobileNav.setDragging(true),
  onProgress: p => mobileNav.setProgress(p),
  onSettle: toConversation => { mobileNav.setDragging(false); mobileNav.settle(toConversation) },
})

watch(shellRef, (el, prev) => {
  if (prev) edgeSwipe.unbind(prev)
  if (el) edgeSwipe.bind(el)
})

// The shell is clipped, so it cannot scroll sideways on a current WebView. An
// older one still treats `overflow:hidden` as scrollable and slides the whole
// app left when focus lands off-screen (measured scrollLeft 158), so every
// screen change puts it back.
watch(() => mobileNav.screen.value, () => {
  const el = shellRef.value
  if (el && isMobile.value) { el.scrollLeft = 0; el.scrollTop = 0 }
})

// ── API ────────────────────────────────────────────────────────────────────
const api = useApi()
// The shared role store: opened servers load into it, socket events patch it.
const serverRoles = useServerRoles()
const {
  getFriends, getPending, acceptFriendRequest, declineFriendRequest,
  getDMMessages: fetchDMMessages, sendDMRest,
  createGroup, getMyGroups,
  getGroupMessages: fetchGroupMessages, sendGroupRest,
  leaveGroup,
  getChannelMessagesApi, sendChannelRest,
} = api

// ── Messages ───────────────────────────────────────────────────────────────
const {
  initDM, initChannel, initGroup,
  getDMMessages, getChannelMessages, getGroupMessages: getGroupMsgs,
  pushDMMessage, pushGroupMessage, pushChannelMessage,
  sendDM, sendGroup,
  toggleDMReaction, toggleChannelReaction,
  deleteMessage,
  windowOf, setWindow, prependOlder, appendNewer, holdIfAway,
  touchConversation, evict,
} = useMessages()

// ── Servers & channels ───────────────────────────────────────────────────
// The whole state layer, now that the mock `servers`/`channels` arrays and the
// mock `activeServer`/`activeChannel` consts are gone — nothing left in this
// file shadows these names. The one exception is `openServer`, which is also
// the name of the rail's click handler further down; the composable's version
// is the "enter this server" state transition that handler calls, so it comes
// in as `enterServer`.
//
// There is deliberately no flat all-text/all-voice pair here: the sidebar
// renders `groupedChannels`, which already splits each category's channels
// into text and voice, so a whole-server flat list would draw every channel a
// second time outside its group. `activeCategories` is the flat list that IS
// wanted — the Move to Category submenu needs the server's categories as
// categories, not as render groups.
const {
  servers, activeServerId, activeChannelId, unreadChannels, channelsByServer, membersByServer,
  activeServer, activeChannel, activeCategories, groupedChannels, collapsedCategories, collapsedVoice, activeMembers,
  voiceActivityByServer,
  selectLanding, openChannel, upsertServer, removeServer, upsertChannel, removeChannel, markUnread, serverUnread, unreadByServer,
  viewedVoiceId, viewVoiceChannel,
  upsertCategory, removeCategory, toggleCategory, toggleVoiceCollapsed,
  clearUnread, clearServerUnread, lastChannelIn, channelRows, loadChannelCounts,
  loadingServerDetail,
  upsertMember, removeMember,
  loadServers, loadServerDetail, loadServerMembers, openServer: enterServer, moveChannel,
  myAccessIn, canInServer, voiceRestrictionOf, applyVoiceRestriction, refreshServerAccess,
  reorderCategories,
  reorderChannels, applyMemberRoles, applyRolePositions,
  canInChannel, isPrivateChannel,
} = useServers()
/** Each server icon’s count, muted channels left out. */
const serverUnreads = computed(() => unreadByServer(channelMuted))

// ── Socket ─────────────────────────────────────────────────────────────────
const {
  connected: socketConnected,
  typingUsers,
  connect:          socketConnect,
  disconnect:       socketDisconnect,
  rest:             socketRest,
  sendDMSocket,
  sendReplySocket,
  sendEditSocket,
  sendDeleteSocket,
  sendPinSocket,
  sendReactSocket,
  sendGroupSocket,
  sendTypingStart,
  sendTypingStop,
  subscribeGroup,
  activeCalls,
  voiceRoomServers,
  on: socketOn,
} = useSocket()

const { voice, claimCall, connect: vConnect, leave: vLeave, leaveQuietly, voiceRoomName } = useVoice()
const { media, toggleCamera } = useVoiceMedia()
// While this page is in a call, the voice list must have it: see voiceSeat.ts.
onBeforeUnmount(installVoiceSeatWatch())
// A join that waits for its server: a tap elsewhere ends it (see joinRoom).
const joins = createJoinWait(claimCall)
watch([() => voice.connectingConvId, () => voice.activeConvId], () => joins.check())
// Someone starting to watch your stream chimes for you: see watcherCue.ts.
onBeforeUnmount(installWatcherCue())

// ── Incoming DM call ─────────────────────────────────────────────────────────
// Derived from call presence: a DM room (stable per friend-pair id) where the
// partner is present, I'm not, and I haven't dismissed it → ring.
const dismissedCallRooms = ref<Set<string>>(new Set())
// Rooms you've already accepted/joined this session. Suppresses the ring modal so
// a flaky LiveKit media drop (cleanup → connected=false) can't re-summon the
// incoming-call modal in a loop. Pruned when the call actually ends.
const engagedCallRooms = ref<Set<string>>(new Set())
// Rooms whose incoming-call MODAL has been handled this call — declined, seen in
// the open chat, or left. Suppresses ONLY the ring modal, never the in-chat
// CallBar (that's dismissedCallRooms). Pruned when the call actually ends, so a
// fresh call from the same room rings again.
const modalAckedRooms = ref<Set<string>>(new Set())
// The room the Android app has just asked this page to join (its Answer button).
// Set the moment the request arrives, before anything loads or awaits: the
// server's replay of the call's presence can land first and would ring a modal
// for the call being answered. It cannot be an engaged room, because that set
// is pruned against `activeCalls`, which may not hold the room yet. Cleared by
// endJoiningFromApp, whose safety timer starts when the call is made rather than
// here (see "Android: what the app asks of the page").
const joiningFromApp = ref<string | null>(null)
// Whether the window is in front — declared before anything that asks.
// The desktop app says (windowInFront): inside it the document reports focus
// and visibility as true even while hidden in the tray. In a browser the
// document is right. "Looking at a conversation" means it is open AND the
// window is in front: an open chat behind other windows, or in the tray, is
// not being looked at — its messages are unread and its calls must ring.
const domInFront = () => document.hasFocus() && document.visibilityState === 'visible'
const domFocused = ref(domInFront())
const syncFocus = () => { domFocused.value = domInFront() }
// Android only: the app says when it is in the background. Then its own service
// posts the notifications, so the page keeps quiet (no chimes, no ring, no
// incoming-call box) and is not looking at anything: what arrives meanwhile is
// unread. Nothing else ever sets this — Windows and a browser stay false.
const backgrounded = ref(false)
const stopBackground = appBridge()?.onBackground?.(b => { backgrounded.value = !!b })
onBeforeUnmount(() => stopBackground?.())
const pageAlerts = computed(() => alertsBelongToPage(appBridge()?.platform, backgrounded.value))
const appFocused = computed(() => !backgrounded.value && (windowInFront.value ?? domFocused.value))
/** The window in front, and on a phone the conversation pane showing: what is open there is being looked at. */
const inView = (): boolean => appFocused.value && (!isMobile.value || mobileNav.onConversation.value)
onMounted(() => {
  window.addEventListener('focus', syncFocus)
  window.addEventListener('blur', syncFocus)
  document.addEventListener('visibilitychange', syncFocus)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', syncFocus)
  window.removeEventListener('blur', syncFocus)
  document.removeEventListener('visibilitychange', syncFocus)
})

const incomingCall = computed<{ room: string; kind: 'dm' | 'group'; convId: string; name: string; avatar: string } | null>(() => {
  const myId = authUser.value?.id
  if (!myId || voice.connected || voice.connecting) return null
  // If you're already viewing the conversation, the in-chat CallBar shows the
  // call (with whoever's connected) — don't also ring with the modal.
  const openRoom = currentCall.value
    ? voiceRoomName(currentCall.value.kind, currentCall.value.id, myId)
    : null
  for (const [room, ids] of Object.entries(activeCalls.value)) {
    if (modalAckedRooms.value.has(room)) continue    // declined / seen in-chat / left
    if (engagedCallRooms.value.has(room)) continue   // already accepted/joined this call
    if (room === joiningFromApp.value) continue      // answered in the Android app, joining now
    // Viewing it → the CallBar shows it. Only while it can be seen: an open chat
    // in a hidden window, or behind a phone's list, is a call nobody would see.
    if (room === openRoom && inView()) continue
    if (ids.includes(myId) || ids.length === 0) continue   // I'm in it, or it's empty

    if (room.startsWith('dm:')) {
      const pair = room.slice(3).split('_')
      if (!pair.includes(myId)) continue
      const partnerId = pair[0] === myId ? pair[1] : pair[0]
      if (!ids.includes(partnerId)) continue
      if (isConvMuted(partnerId)) continue   // muted → no ring, no modal
      const f = apiFriends.value.find(x => x.id === partnerId)
      return {
        room, kind: 'dm', convId: partnerId,
        name:   f ? (f.displayName || f.username) : 'Someone',
        avatar: avatarFor(f?.username || '', f?.avatar ?? null),
      }
    }

    if (room.startsWith('group:')) {
      const groupId = room.slice(6)
      const g = groupsData.value.find(x => x.id === groupId)
      if (!g) continue   // not one of my groups (or not loaded yet)
      if (isConvMuted(groupId)) continue   // muted → no ring, no modal
      return {
        room, kind: 'group', convId: groupId,
        name:   groupDisplayName(g),
        avatar: g.avatar || avatarFor(groupDisplayName(g)),
      }
    }
  }
  return null
})
const acceptIncomingCall  = () => {
  const c = incomingCall.value; if (!c) return
  engagedCallRooms.value = new Set([...engagedCallRooms.value, c.room])  // don't re-ring if media flaps
  vConnect(c.convId, c.kind, c.name).catch(() => {})
}
// Decline only silences the ring modal (acked) — it must NOT hide the in-chat
// CallBar, so opening the conversation still shows "in a call / Join". It also
// tells the server, which tells the caller (a DM) and quiets this account's
// other devices — the phone stops ringing when the computer declines.
const declineIncomingCall = () => {
  const c = incomingCall.value; if (!c) return
  modalAckedRooms.value = new Set([...modalAckedRooms.value, c.room])
  emitCallDecline(c.room)
}
// Who has declined the call I am in, so "Sam declined" shows once however many
// times the server says it. Emptied when I leave the call.
const declinedShown = new Set<string>()
watch(() => voice.connected || voice.connecting, inCall => { if (!inCall) declinedShown.clear() })
/** Is `room` the call I am in, or joining? Only DM and group calls can be declined. */
const inCallRoom = (room: string): boolean => {
  const myId = authUser.value?.id, id = voice.activeConvId ?? voice.connectingConvId
  return !!myId && !!id && (room === voiceRoomName('dm', id, myId) || room === voiceRoomName('group', id, myId))
}
// Somebody declined. My own decline coming back — from this window or another
// device — only has to stop the ring here. Someone else's, in the call I am in
// or placing, is a toast.
const onCallDeclined = (p: { room: string; userId: string; name: string }) => {
  if (p.userId === authUser.value?.id) {
    // Only a call still going: an ack for a room that has emptied is pruned by
    // nobody, and would swallow that person's next call.
    if (activeCalls.value[p.room] && !modalAckedRooms.value.has(p.room)) {
      modalAckedRooms.value = new Set([...modalAckedRooms.value, p.room])
    }
    return
  }
  if (inCallRoom(p.room) && firstDecline(declinedShown, p.room, p.userId)) showToast(declinedText(p.name))
}
// Mark any room you connect to as engaged (covers joining via the CallBar's Join
// button too, not just accepting the ring) so a later media drop won't re-ring.
watch(() => [voice.connected, voice.activeConvId, voice.activeKind] as const, ([conn, cid, kind]) => {
  if (!conn || !cid || !kind) return
  const room = voiceRoomName(kind, cid, authUser.value?.id || '')
  if (!engagedCallRooms.value.has(room)) engagedCallRooms.value = new Set([...engagedCallRooms.value, room])
})
// Drop dismissals/engagements once the call actually ends, so a later call from
// the same person (same stable room id) rings again instead of being swallowed.
const pruneCallMarks = (cur: Record<string, string[]>) => {
  const active = new Set(Object.keys(cur))
  if (dismissedCallRooms.value.size) {
    const next = new Set([...dismissedCallRooms.value].filter(r => active.has(r)))
    if (next.size !== dismissedCallRooms.value.size) dismissedCallRooms.value = next
  }
  if (engagedCallRooms.value.size) {
    const next = new Set([...engagedCallRooms.value].filter(r => active.has(r)))
    if (next.size !== engagedCallRooms.value.size) engagedCallRooms.value = next
  }
  if (modalAckedRooms.value.size) {
    const next = new Set([...modalAckedRooms.value].filter(r => active.has(r)))
    if (next.size !== modalAckedRooms.value.size) modalAckedRooms.value = next
  }
}
// Not while the calls are being learned again after the Android socket's rest
// (forgetCallsForWake): every room is gone from `activeCalls` for a moment, and
// pruning then would forget that a call still going was declined or left.
let callsRelearning: ReturnType<typeof setTimeout> | null = null
watch(activeCalls, cur => { if (callsRelearning === null) pruneCallMarks(cur) }, { deep: true })
onBeforeUnmount(() => { if (callsRelearning !== null) clearTimeout(callsRelearning) })

// ── View state ─────────────────────────────────────────────────────────────
const view          = ref<'friends' | 'dm' | 'server' | 'group' | 'discover' | 'notices'>('friends')
/** The server whose own messages are on screen, while `view` is 'notices'. */
const noticeServerId = ref<string | null>(null)
/** Servers that just told you of a kick or a ban, until the removal itself arrives. */
const removalTold = new Set<string>()
// Home logo: accent + auto-spin in the "friend zone" (friends/DMs), neutral
// themed colour + hover-spin once you're inside a server channel.
const homeActive    = computed(() => view.value === 'friends' || view.value === 'dm' || view.value === 'notices')
const activeDM      = ref<DM | null>(null)
const activeGroup   = ref<Group | null>(null)
const showNewDM     = ref(false)
const showEditGroup = ref(false)
const showInviteGroup = ref(false)
const groupsData    = ref<Group[]>([])

// ── Search ──────────────────────────────────────────────────────────────────
// A permanent field in the header on desktop, a screen of its own on a phone,
// and the results in the right-hand column. The search itself lives in
// useSearch; this keeps its scope in step with the conversation and opens
// what it finds.
const { open: searchResultsOpen, setScope: setSearchScope, close: closeSearch } = useSearch()
const showSearchFilters = ref(false)
const showSearchScreen  = ref(false)

/** Every tap on a tab, and Back's way to Chats, go through this. */
const showTab = (t: MobileTab, asked = true): void => {
  if (t !== mobileNav.tab.value) joins.drop()
  const covered = mobileNav.onConversation.value
  mobileNav.selectTab(t)
  // With a conversation on its way off, the view waits for it (see followTab).
  if (!covered) followTab(asked)
}

/** The list beside the conversation, or under it on a phone. */
const shownList = computed(() => listShown(isMobile.value, mobileNav.tab.value, view.value))
// A phone's Chats and Voice lists stay made once shown, and are only hidden. Hidden,
// they hold their rows and no more, so that nothing else takes them for up.
const homeMade = useKeptList(isMobile, () => shownList.value === 'home')

// Android: the back button, offered to the page first (see androidBack.ts),
// and the system bars in the theme's colour.
const stopAndroidBack = appBridge()?.onBack?.(() => {
  // The search screen and the list/conversation split are phone layouts; on a
  // landscape phone or a tablet the panes sit side by side and those flags can be stale.
  const a = backAction({
    searchOpen: showSearchScreen.value && isMobile.value,
    overlayOpen: overlayOpen(),
    onConversation: mobileNav.onConversation.value && isMobile.value,
    onOtherTab: isMobile.value && mobileNav.tab.value !== 'chats',
    // connected covers channels, DMs and groups; connecting is a join or a reconnect, which is still a call
    // (Android silences the microphone of an app in the background once it is up).
    inCall: voice.connected || voice.connecting,
  })
  if (a === 'close-search') showSearchScreen.value = false
  else if (a === 'escape') pressEscape()
  else if (a === 'to-list') mobileNav.backToList()
  else if (a === 'to-chats') showTab('chats')
  else if (a === 'stay-in-call') showToast('Leave the call first — Android stops your microphone when Skycord is in the background')
  return a !== 'none'
})
onBeforeUnmount(() => stopAndroidBack?.())
useAndroidChrome()

/** The result opened last, marked in the panel so you can see where you were. */
const openedResultId    = ref<string | null>(null)

/** What a search here covers: the whole server, or this one DM or group. */
const searchScope = computed<SearchScope | null>(() =>
  view.value === 'server' && activeServerId.value ? { kind: 'server', id: activeServerId.value }
  : view.value === 'dm' && activeDM.value         ? { kind: 'dm', id: activeDM.value.id }
  : view.value === 'group' && activeGroup.value   ? { kind: 'group', id: activeGroup.value.id }
  : null)
watch(searchScope, (s, was) => {
  // Switching channels inside one server keeps the results; anything else drops them.
  if (was !== undefined && s?.kind === was?.kind && s?.id === was?.id) return
  setSearchScope(s)
  openedResultId.value = null
}, { immediate: true })

const searchPanelShown = computed(() => searchResultsOpen.value && !isMobile.value)

const searchPlaceholder = computed(() =>
  view.value === 'server' ? `Search ${activeServer.value?.name ?? ''}`.trim()
  : view.value === 'dm' && activeDM.value ? `Search @${activeDM.value.name}`
  : view.value === 'group' && activeGroup.value ? `Search ${groupDisplayName(activeGroup.value)}`
  : 'Search')

type SearchPerson = {
  id: string; username: string; displayName?: string | null
  avatar?: string | null; avatarCrop?: SuggestMember['crop']
}
const toSuggest = (m: SearchPerson): SuggestMember => ({
  id: m.id, name: m.displayName || m.username, username: m.username,
  avatar: m.avatar || avatarFor(m.username), crop: m.avatarCrop ?? null,
})
/** Who from: and mentions: can name — the people in this server or conversation. */
const searchMembers = computed<SuggestMember[]>(() => {
  if (view.value === 'server') return [...activeMembers.value.online, ...activeMembers.value.offline].map(toSuggest)
  if (view.value === 'group' && activeGroup.value) return activeGroup.value.members.map(toSuggest)
  if (view.value === 'dm' && activeDM.value) {
    const dm = activeDM.value, me = authUser.value
    return [
      { id: dm.id, name: dm.name, username: '', avatar: dm.avatar, crop: dm.avatarCrop ?? null },
      ...(me ? [{ id: me.id, name: me.displayName || me.username, username: me.username, avatar: myAvatar.value, crop: null }] : []),
    ]
  }
  return []
})

/** Text channels in sidebar order: the only ones a search can look in. */
const searchChannels = computed<SuggestChannel[]>(() =>
  view.value === 'server' ? groupedChannels.value.flatMap(g => g.text).map(c => ({ id: c.id, name: c.name })) : [])

/**
 * Open a result: go to its channel when it is elsewhere in the server — the
 * same move as clicking that channel in the sidebar — then jump to it, which
 * loads the history around it when it is not loaded.
 */
const openSearchResult = async (hit: SearchHit) => {
  const dbId = String(hit.message._id ?? hit.message.id ?? '')
  if (!dbId) return
  openedResultId.value = dbId
  showSearchScreen.value = false
  if (hit.channelId && (hit.channelId !== activeChannelId.value || voiceStageOpen.value)) {
    const ch = channelsByServer.value[activeServerId.value ?? '']?.find(c => c.id === hit.channelId)
    if (!ch) { showToast('That channel is no longer here'); return }
    await selectChannel(ch)
    await nextTick()
  }
  await jumpToMessage(dbId)
}

/** The member list and the results share a column: asking for the members brings them back. */
const membersShown = computed(() => membersOpen.value && !searchPanelShown.value)
const toggleMembers = () => {
  if (searchPanelShown.value) { closeSearch(); membersOpen.value = true; return }
  membersOpen.value = !membersOpen.value
}

// Member search: client-side (see memberFilter.ts). Cleared on server change —
// a filter left over from another server hides people with no visible cause.
const memberQuery = ref('')
const shownMembers = computed(() => filterMembers(activeMembers.value, memberQuery.value))
watch(activeServerId, () => { memberQuery.value = '' })

// Every toast goes into the one stack (owner-approved O-07, ToastStack).
const showToast = (msg: string) => { pushToast(msg) }

/*
 * "An update is ready" — the one prompt the app raises on its own.
 *
 * Not the toast above: that clears itself after three and a half seconds,
 * and an update that reached the disk and was never applied is exactly the
 * failure this is here to end. It waits for an answer, once per version, and
 * never while you are in a call — a prompt over a conversation is one people
 * learn to dismiss without reading.
 */
const { state: updateState, install: installUpdate } = useUpdates()
// On Android the button hands the update to Android's installer; there is no restart.
const onAndroid = appBridge()?.platform === 'android'
// A sticky toast in the same stack: it waits for an answer.
let updateToastId = ''
let promptedVersion = ''
// Watches the call too: an update that lands mid-call must still be offered
// once the call ends, and nothing about the update itself changes then.
watch([updateState, () => voice.connected], ([s, inCall]) => {
  if (!shouldPrompt(s, promptedVersion, inCall)) return
  promptedVersion = s.version
  if (updateToastId) dismissToast(updateToastId)
  updateToastId = pushToast(`Skycord ${s.version} is ready to install.`, { sticky: true, actions: [
    { label: onAndroid ? 'Install' : 'Restart now', primary: true, run: () => installUpdate() },
    { label: 'Later', run: () => dismissToast(updateToastId) },
  ] })
}, { immediate: true })

// Hidden conversations (Close/Hide) — persisted so they stay hidden across
// reloads but remain restorable via Find Conversation.
const HIDDEN_KEY = 'sykord_hidden'
const hiddenIds = ref<Set<string>>(new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]')))
const persistHidden = () => localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenIds.value]))

// Sidebar X menu: Hide vs Leave (group) / Close vs Delete (DM)
const hideConv = (id: string) => {
  hiddenIds.value = new Set(hiddenIds.value).add(id)
  persistHidden()
  if (activeDM.value?.id === id || activeGroup.value?.id === id
    || (view.value === 'notices' && noticeConvId(noticeServerId.value ?? '') === id)) {
    activeDM.value = null; activeGroup.value = null; view.value = 'friends'
  }
}
const unhideConv = (id: string) => {
  const s = new Set(hiddenIds.value); s.delete(id); hiddenIds.value = s; persistHidden()
}
/**
 * Someone writing to a chat you closed brings it back, unless you muted it.
 * A closed chat is not on the rail or in the sidebar, so a message that chimes
 * and counts with nowhere to click would be a badge you cannot clear.
 */
const unhideOnNews = (id: string) => {
  if (hiddenIds.value.has(id) && !isConvMuted(id)) unhideConv(id)
}
const deleteDM = (id: string) => { initDM(id, []); hideConv(id) }
const sidebarOpen   = ref(true)
const membersOpen   = ref(false)
// On a phone the member list is a sheet over the conversation. Going back to
// the list must not leave its scrim up over the channel list.
watch(() => mobileNav.onConversation.value, on => { if (!on && isMobile.value) membersOpen.value = false })
/**
 * The phone's members sheet is up. It is the same <aside> as the desktop column,
 * laid over the chat by the .shell.mobile rules.
 *
 * Android Back closes what is on top by sending it Escape, and finds it by role
 * (see androidBack.ts). A sheet that was not a dialog was invisible to it, so
 * Back left the channel with the sheet still showing. The marks are bound only
 * while it is open: on a phone a closed sheet is merely translated off the
 * bottom, still has boxes, and would count as an open overlay for ever.
 */
const membersSheetOpen = computed(() => isMobile.value && membersOpen.value && (view.value === 'server' || view.value === 'group'))
const membersSheetAttrs = computed(() =>
  membersSheetOpen.value ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Members' } : {},
)
const closeMembersSheet = () => { if (membersSheetOpen.value) membersOpen.value = false }
/*
 * Mute and deafen now live in useSelfAudio, shared. They used to be two refs
 * right here, which made them unreachable from any other component — the
 * Deafen row in MicFlyout could not touch them and called the LiveKit toggle
 * instead, which no-ops outside a call.
 */
const { muted: micOff, deafened: deafOff, toggleMute: onToggleMute, toggleDeafen: onToggleDeafen } = useSelfAudio()

// ── Voice call (header Phone button + presence) ──
/**
 * The voice CHANNEL the live call belongs to, resolved from the loaded channel
 * lists rather than from `voice.activeKind`.
 *
 * Why not the kind: during the join window `activeKind` is still null (useVoice
 * only stamps it on success) while `connectingConvId` is already set, so a
 * kind-based test can't recognise a channel until the call has landed — and the
 * call surface needs to exist from the first click, not a second later. Looking
 * the id up in `channelsByServer` answers "is this a voice channel, and whose
 * server is it?" in one step, for both phases of the join.
 */
/**
 * The server whose voice I am actually connected to, or null.
 *
 * Drives the two-state rail badge. Read from the LIVE call rather than from
 * anything the sidebar is merely displaying: you can be sitting in one
 * server's voice channel while reading a different server entirely, and the
 * badge has to follow the call, not the view.
 */
const myVoiceServerId = computed<string | null>(() => liveVoiceChannel.value?.serverId ?? null)
/** The switches of the phone's You tab that the server of this call holds off. */
const heldOff = computed(() => serverBlocks(holdsCall(voice), voiceRestrictionOf(myVoiceServerId.value ?? '', authUser.value?.id ?? '')))

const liveVoiceChannel = computed<Channel | null>(() => {
  // A join that has permanently failed (spent all its retries — a deleted
  // channel, a server you were removed from) must stop looking "live"
  // immediately. `connectingConvId` itself isn't cleared until `leave()` runs
  // at the end of the fail-hold (FAIL_HOLD_MS after `connectStage` flips to
  // 'failed'), so without this check the sidebar row would keep rendering
  // active and `voiceRoomOccupants` would keep the optimistic self-row for
  // that whole hold — you'd appear to be sitting in a channel you never
  // actually joined. `connectStage` is the one signal useVoice already
  // exposes for this, and it has to be read directly rather than inferred
  // from `activeConvId`: on the self-heal path (useVoice.ts's
  // RoomEvent.Disconnected handler keeps `activeConvId` set across the retry
  // so the reconnect knows what to rejoin), `activeConvId` can still be
  // non-null by the time `giveUp()` sets `connectStage` to 'failed'.
  if (voice.connectStage === 'failed') return null
  const id = voice.activeConvId ?? voice.connectingConvId
  if (!id) return null
  for (const list of Object.values(channelsByServer.value)) {
    const ch = list.find(c => c.id === id && c.type === 'voice')
    if (ch) return ch
  }
  return null
})

/** The conversation whose join has failed, while useVoice holds the failure on screen. */
const callFailedId = computed(() => failedCallId(voice))
/** The voice channel whose join has failed, for that hold. */
const failedVoiceChannel = computed<Channel | null>(() => {
  const id = callFailedId.value
  if (!id) return null
  for (const list of Object.values(channelsByServer.value)) {
    const ch = list.find(c => c.id === id && c.type === 'voice')
    if (ch) return ch
  }
  return null
})
/**
 * The voice channel the call surface belongs to: the live call's, and on a
 * touch phone a failed join's too, for its hold. There the phone call screen
 * is the only thing that says the join failed, and it lives in the channel's
 * CallBar, which needs the stage kept for it. Everything that shows where you
 * ARE — the sidebar row, the occupants, the rail badge — keeps reading
 * liveVoiceChannel, so those still retract the moment the join fails. On a
 * desktop the two are the same.
 */
const callVoiceChannel = computed(() => liveVoiceChannel.value ?? (noPushToTalkKey.value ? failedVoiceChannel.value : null))

/**
 * What the Voice Connected panel calls this channel.
 *
 * That panel names the CONVERSATION, and for a channel the name alone ("General")
 * is ambiguous — every server has one. Discord answers this the same way, with
 * the channel and its server on one line, so the label carries both.
 */
const voiceChannelLabel = (ch: Channel) => {
  const srv = servers.value.find(s => s.id === ch.serverId)
  return srv ? `${ch.name} / ${srv.name}` : ch.name
}

/**
 * The voice channel whose stage is currently OWNING the chat column, or null.
 *
 * Two conditions, and both matter. `viewedVoiceId` is the intent — the channel
 * you asked to look at (see its declaration in useServers for why that is not
 * `activeChannelId`). `callVoiceChannel` is the reality — the call that is
 * actually up, or joining. A stage with no call behind it is an empty pane, so
 * the moment the call stops being there this goes null and the column falls
 * back to the text channel underneath. What ends it depends on the device: on
 * a desktop, you leaving or the join spending its retries; on a touch phone,
 * you leaving or the red "Couldn't connect" hold running out, because the
 * phone call screen is what says the join failed, and it lives on the stage
 * (see `callVoiceChannel`). The server/`activeServerId` check keeps a call in
 * one server from taking over another server's column, exactly as
 * `currentCall` does below.
 *
 * Returning the channel rather than a boolean is deliberate: the header needs
 * its bare `name`, not `voiceChannelLabel`'s "Channel / Server" form — the
 * server is already named by the rail and the sidebar right next to it.
 */
const viewedVoiceChannel = computed<Channel | null>(() => {
  const vc = callVoiceChannel.value
  if (!vc || vc.id !== viewedVoiceId.value) return null
  if (view.value !== 'server' || vc.serverId !== activeServerId.value) return null
  return vc
})
/** Is the call stage the whole chat column right now? */
const voiceStageOpen = computed(() => !!viewedVoiceChannel.value)

/**
 * Raised while a call's stage is on its way. The server's text channel shows
 * for a moment on the way past, and reading it then would mark it read unseen,
 * so the stage counts as open already (onScreen). Not `viewedVoiceId`: that
 * stays set after a call ends, and the channel under it would never be read.
 */
const stageComing = ref(0)
const whileStageComes = async (work: () => Promise<unknown>): Promise<void> => {
  stageComing.value++
  try { await work() } finally { stageComing.value-- }
}

const currentCall = computed<{ id: string; kind: 'dm' | 'group' | 'channel'; name: string } | null>(() => {
  if (view.value === 'dm'    && activeDM.value)    return { id: activeDM.value.id,    kind: 'dm',    name: activeDM.value.name }
  if (view.value === 'group' && activeGroup.value) return { id: activeGroup.value.id, kind: 'group', name: groupDisplayName(activeGroup.value) }
  // In a server, the call "in view" is the voice channel you are IN — not the
  // text channel you are reading, which has no call of its own. Scoped to the
  // open server so a call in another server doesn't plant a call bar over an
  // unrelated conversation, and to a call you have actually joined: an ongoing
  // channel call you haven't joined belongs to the sidebar's occupant list,
  // which names it, rather than to a banner that couldn't say which channel.
  const vc = callVoiceChannel.value
  if (view.value === 'server' && vc && vc.serverId === activeServerId.value)
    return { id: vc.id, kind: 'channel', name: voiceChannelLabel(vc) }
  return null
})
const callActiveHere = computed(() => !!currentCall.value && voice.connected && voice.activeConvId === currentCall.value.id)

/**
 * Jump back to whichever conversation the live call belongs to.
 *
 * `currentCall` describes the conversation you're LOOKING at, not the one
 * you're talking in — those diverge the moment you navigate away, which is
 * exactly when the pill exists. So this resolves from the voice state instead.
 */
const returnToCall = () => {
  const id = voice.activeConvId || voice.connectingConvId
  if (!id) return
  // A voice channel's call surface lives inside its server, so "back to call"
  // means "go to that server" — and, since the thing you're returning TO is
  // the call itself, landing on its stage rather than on whatever text
  // channel happens to be selected underneath it (openServer's `selectLanding`
  // always picks a text channel and clears `viewedVoiceId`, so without this
  // "return to call" would land you next to the call instead of on it).
  const vc = callVoiceChannel.value
  if (vc) {
    const showStage = () => { if (!unmounted) viewVoiceChannel(vc.id) }
    // Already in the right server: no navigation needed, but the stage may
    // still be closed (you were reading a different channel), so re-assert it.
    if (activeServerId.value === vc.serverId && view.value === 'server') { showStage(); return }
    const srv = servers.value.find(s => s.id === vc.serverId)
    if (srv) void whileStageComes(() => openServer(srv).then(showStage))
    return
  }
  // A group or a DM. The kind is not asked for first: `activeKind` is set only
  // once a join has succeeded, so it is still null through "Connecting…",
  // "Trying again…" and the failed hold, which is exactly when the call bar
  // is the only way back (callConversation has the rule).
  const target = callConversation(id, voice.activeKind, groupsData.value, dmsData.value)
  if (target?.kind === 'group') openGroup(target.group)
  else if (target?.kind === 'dm') openDM(target.dm)
}
/** The computer's panel and the phone's bar: going back to the call is choosing it. */
const backToCall = () => {
  joins.drop()
  returnToCall()
}
const backFromBar = () => {
  joins.drop()
  showPhoneCall()
}
// ── The phone call screen ───────────────────────────────────────────────────
// On a touch phone (noPushToTalkKey: a small screen AND a finger — never the
// width alone, so a narrow desktop window keeps the desktop call) a call you
// are in or joining is a full-screen layer, or, minimised, a slim bar across
// the top of every screen. CallBar draws the screen; this decides when it is
// up (phoneCall.open), and draws the call bar.
//
// The screen only ever draws on the call's own conversation: CallBar is
// mounted only there. So it opens there, and minimises the moment the view
// moves anywhere else — never left "open" where nothing can draw it, with no
// call bar to get back by.

/** The call you are in or joining, whatever is on screen. */
const callConvId = computed(() => voice.activeConvId || voice.connectingConvId)
/**
 * The conversation on screen, as the call screen counts it: a DM, a group, or
 * a voice channel while its stage is open. A server's text channel is never a
 * call's conversation, but it is a move away from one.
 */
const viewedConvId = computed<string | null>(() => {
  if (view.value === 'dm') return activeDM.value?.id ?? null
  if (view.value === 'group') return activeGroup.value?.id ?? null
  if (view.value === 'server') return viewedVoiceChannel.value?.id ?? activeChannelId.value ?? null
  return null
})
/** The call's own conversation is on screen: where CallBar, and so the screen, can draw. */
const callInView = computed(() => callConvId.value !== null && viewedConvId.value === callConvId.value)

/**
 * The screen was asked for while its conversation was still on the way: a
 * server loading for a voice channel, or a conversation the Android app is
 * opening for a call answered there. It comes up when the conversation does.
 */
let phoneCallWanted = false

/** Bring the screen up, going to the call's conversation first if need be. */
/**
 * `comingUp`: a call that has only now started, answered from a ring or a
 * notification. The chat opened for it, a person's or a group's, is found under
 * Chats. Going back to a call by its bar keeps the tab.
 */
const showPhoneCall = (comingUp?: boolean) => {
  if (!callInView.value) {
    returnToCall()
    if (comingUp === true && callInView.value && (view.value === 'dm' || view.value === 'group')) mobileNav.setHome('chats')
  }
  if (!callInView.value) { phoneCallWanted = true; return }
  phoneCallWanted = false
  // The members sheet and its scrim sit above the call screen; nothing may be
  // left on top of it, unseen behind its own layer.
  closeMembersSheet()
  openPhoneCall()
}

/**
 * The call surface has something to show: a call up or joining, or a join
 * that has failed and whose failure useVoice is still holding. giveUp clears
 * connected and connecting at once, and the phone has no VoiceConnectedPanel
 * to say why the call went, so the screen (or the call bar) stays through
 * the hold, saying "Couldn't connect" (or the server's reason, when it refused
 * the call), until it is dismissed or the hold ends.
 */
const callSurfaceUp = computed(() => voice.connected || voice.connecting || callFailedId.value !== null)

/**
 * From Chats (Live now), Voice or You (Your music), a call's screen goes away onto that tab, not onto the server's text
 * channel under it, which would then be read. Only with the call's stage up:
 * a channel opened meanwhile (a notification) stays.
 */
const backToVoice = () => { if (isMobile.value && mobileNav.tab.value !== 'servers' && view.value === 'server' && viewedVoiceId.value) mobileNav.backToList() }
const onCallMinimize = () => {
  backToVoice()
  viewedVoiceId.value = null
  // Going back to a call by its bar opens its server under whatever list is up.
  followTab()
}
// Joining or connecting opens it; the call ending (left, or a failed join's
// hold over) puts it away.
watch(callSurfaceUp, (up, was) => {
  if (up && !was && noPushToTalkKey.value) showPhoneCall(true)
  if (!up) { phoneCallWanted = false; minimizePhoneCall() }
  // Not while another room is on its way: the call before it is left first.
  if (!up && !stageComing.value) backToVoice()
  if (!up && !stageComing.value) followTab()
})
// Opening the voice channel you are in: its stage is the screen on a phone.
watch(voiceStageOpen, open => { if (open && noPushToTalkKey.value) showPhoneCall() })
// Leaving the call's conversation minimises it (a notification tap, a link, the
// Friends button); arriving at one still being waited for brings it up.
watch(callInView, inView => {
  if (!inView) minimizePhoneCall()
  else if (phoneCallWanted) showPhoneCall()
})

/** The call bar: in a call (or its failed join) on a touch phone, whenever the screen is not up. */
const returnBarShown = computed(() => noPushToTalkKey.value && callSurfaceUp.value && !phoneCall.open)
/** Anyone in the call talking, for the call bar's dot. */
const callTalking = computed(() => voice.participants.some(p => p.speaking && !p.muted))
/** Why the call is not up, in the words the screen uses ("Couldn't connect", or the server's reason), during a failed join's hold. */
const callFailure = computed(() => (callFailedId.value !== null ? joinProgress(voice)?.label ?? null : null))

// ── The call at the bottom ──────────────────────────────────────────────────
// PhoneCallBar rests on the tabs or on the composer, and both keep its height
// free; with the keyboard up in a conversation the header's chip stands in.
const barPlace = computed(() => callPlace({ shown: returnBarShown.value, keyboard: keyboardOpen.value, onConversation: mobileNav.onConversation.value }))
const barHeight = ref(0)
const barRoom = computed(() => (barPlace.value === 'bar' ? barHeight.value : 0))
const tabsDockRef = ref<HTMLElement | null>(null)
const lockedRef = ref<HTMLElement | null>(null)
const tabsHeight = useBoxHeight(() => tabsDockRef.value)
const callLock = computed(() => callMicLock({
  serverMuted: voice.serverMuted, audioPermitted: permits.audio, pushToTalk: effectiveInputMode() === 'ptt', mic: voice.mic,
}))
/** The others in the call, for the bar's faces. */
const barPeople = computed(() => voice.participants.filter(p => !p.local).map(p => {
  const known = resolveVoiceUser(p.id)
  return { id: p.id, name: p.name, avatar: known.avatar, crop: known.avatarCrop }
}))
// On the root element, as --tabbar-h is: the toasts are teleported out of here.
watch(barRoom, px => {
  if (px) document.documentElement.style.setProperty('--call-bar-h', `${px}px`)
  else document.documentElement.style.removeProperty('--call-bar-h')
})
onBeforeUnmount(() => document.documentElement.style.removeProperty('--call-bar-h'))
const leaveFromBar = () => {
  joins.drop()
  void vLeave()
}

// What a touch phone needs while a call is up. Read live, not decided once:
// noPushToTalkKey is a width (768px) as well as a finger, and most phones are
// wider than that turned on their side.
// The display must not sleep mid-call: Android would background the app and silence the mic.
useCallKeepAwake(() => noPushToTalkKey.value && (voice.connected || voice.connecting))
// The app routes a call's audio while one is up (a no-op in builds without the
// route bridge), and gets the route back if this view goes first.
let callAudioOn = false
const setCallAudio = (on: boolean) => { if (on !== callAudioOn) { callAudioOn = on; callAudioActive(on) } }
watch(() => noPushToTalkKey.value && voice.connected, setCallAudio, { immediate: true })
onBeforeUnmount(() => setCallAudio(false))
// The speaker circle follows the app's audio route from the start.
let stopSpeaker: (() => void) | null = null
onMounted(() => { if (noPushToTalkKey.value) stopSpeaker = initSpeaker() })
onBeforeUnmount(() => stopSpeaker?.())
// The open flag is module state; it must not outlive this view (a sign-out
// mid-call) and greet the next one with a screen nobody asked for.
onBeforeUnmount(minimizePhoneCall)

const toggleCall = async () => {
  const c = currentCall.value; if (!c) return
  if (callActiveHere.value) { await vLeave(); return }
  try { await vConnect(c.id, c.kind, c.name) }
  catch { showToast('Couldn’t connect to voice') }
}
// Whether a conversation has an active call (server presence) — drives the green
// "in a call" badge on the DM/group list so you see calls you haven't joined.
const convHasCall = (kind: 'dm' | 'group', id: string) => {
  const room = voiceRoomName(kind, id, authUser.value?.id || '')
  return (activeCalls.value[room]?.length ?? 0) > 0
}
// ── Who is in a voice channel ───────────────────────────────────────────────
/**
 * Names and faces for the ids `call:state` reports.
 *
 * The server sends ids only, so rather than a second round trip through the
 * member list this is assembled from what the client already holds: you,
 * your friends, the members of any group DM you're in, and
 * the authors of messages already cached for this server's text channels — the
 * last of which is what covers the ordinary case of a fellow server member who
 * isn't your friend but has said something you've loaded.
 *
 * Anyone who resolves to none of those still gets a row, with the generated
 * default avatar. Dropping them would make a busy channel look empty, which is
 * a worse lie than an unnamed face.
 */
// `avatarCrop` rides along so an animated occupant avatar frames the same way
// it does everywhere else in the app — see `AvatarCrop` in `@/types`. `null`
// (not just omitted) for a static avatar or an unresolvable user: that is the
// value a static avatar already renders with everywhere else, so callers can
// pass it straight to `Avatar`'s `:crop` without an extra fallback.
type VoiceOccupant = { id: string; name: string; avatar: string; avatarCrop?: AvatarCrop | null }

/** authorId → display info, from the message history cached for the open
 *  server. Built once per change rather than scanned per occupant. */
const serverAuthorDirectory = computed<Record<string, VoiceOccupant>>(() => {
  const out: Record<string, VoiceOccupant> = {}
  const sid = activeServerId.value
  if (!sid) return out
  for (const ch of channelsByServer.value[sid] ?? []) {
    if (ch.type !== 'text') continue
    for (const m of getChannelMessages(ch.id)) {
      // System messages carry the actor's name in the body, not a real author.
      if (!m.authorId || m.kind === 'system') continue
      out[m.authorId] = { id: m.authorId, name: m.author, avatar: m.avatar || avatarFor(m.author), avatarCrop: m.avatarCrop ?? null }
    }
  }
  return out
})

const resolveVoiceUser = (id: string): VoiceOccupant => {
  if (id === authUser.value?.id)
    return {
      id, name: authUser.value?.displayName || authUser.value?.username || 'You', avatar: myAvatar.value,
      avatarCrop: (authUser.value as any)?.avatarCrop ?? null,
    }
  const f = apiFriends.value.find(x => x.id === id)
  if (f) return { id, name: f.displayName || f.username, avatar: avatarFor(f.username, f.avatar), avatarCrop: (f as any).avatarCrop ?? null }
  for (const g of groupsData.value) {
    const m = g.members?.find(mm => mm.id === id)
    if (m) return { id, name: m.displayName || m.username, avatar: m.avatar || avatarFor(m.username), avatarCrop: m.avatarCrop ?? null }
  }
  // The server member lists, before falling back to guessing from message
  // history. A member who has never posted has no entry in the author
  // directory below, so they used to resolve to "Unknown" while sitting in a
  // voice channel next to their own name in the member panel. Searching every
  // fetched server rather than only the open one, because the rail hover
  // preview shows occupants of servers you are not currently looking at.
  for (const list of Object.values(membersByServer.value)) {
    const m = list.find(x => x.id === id)
    if (m) return {
      id, name: m.displayName || m.username,
      avatar: m.avatar || avatarFor(m.username), avatarCrop: m.avatarCrop ?? null,
    }
  }
  const cached = serverAuthorDirectory.value[id]
  if (cached) return cached
  // Unresolvable — still present, still drawn. Seeded on the id so the same
  // stranger keeps the same face for as long as they're in the channel. No
  // crop info exists for a face we had to invent, so this is the one branch
  // where `null` isn't carried from anywhere — it's simply correct.
  return { id, name: 'Unknown', avatar: avatarFor(id), avatarCrop: null }
}

/**
 * Occupants per voice room, keyed by the room name the server broadcasts.
 *
 * Your own row is added the moment you click, rather than waiting for the
 * broadcast to come back — a join that shows nothing for a beat reads as a
 * click that missed.
 */
const voiceRoomOccupants = computed<Record<string, VoiceOccupant[]>>(() => {
  const out: Record<string, VoiceOccupant[]> = {}
  for (const [room, ids] of Object.entries(activeCalls.value)) {
    if (!room.startsWith('voice:')) continue   // dm:/group: rooms are the CallBar's business
    out[room] = ids.map(resolveVoiceUser)
  }
  const myId = authUser.value?.id || ''
  const vc   = liveVoiceChannel.value
  if (myId && vc) {
    const room = voiceRoomName('channel', vc.id, myId)
    const list = out[room] ? [...out[room]] : []
    if (!list.some(o => o.id === myId)) list.push(resolveVoiceUser(myId))
    out[room] = list
  }
  return out
})

/**
 * userId → speaking, for the ONE voice room you are actually connected to.
 *
 * `voice.participants` only ever holds people whose audio you are subscribed
 * to — the other occupants of YOUR call — so this map is empty the instant
 * you are not in a channel call, and it never contains an id from a channel
 * you haven't joined. That is what keeps the sidebar honest: an occupant of
 * a voice channel you're not in has no entry here, so the lookup below falls
 * through to `false` for them rather than to some invented "unknown" state.
 * Built once here (like `serverAuthorDirectory` above) so `voiceOccupants`,
 * which runs per row during render, does a plain O(1) key lookup instead of
 * scanning `participants` for every occupant of every channel.
 */
const liveSpeakingById = computed<Record<string, boolean>>(() => {
  const out: Record<string, boolean> = {}
  // `voice.connected` matters as much as the kind: teardownRoom() (useVoice's
  // self-heal path, run up to 14 times per reconnect plus the 10s fail hold)
  // deliberately preserves activeKind and participants across the drop so a
  // retry has something to rejoin, but it stops the speaking analyser without
  // a final "not speaking" update. Without this guard the sidebar rings would
  // freeze at whatever they last showed for the whole retry/fail-hold window —
  // CallStage doesn't have this problem because its stageTiles falls back to
  // an optimistic `speaking: false` instead of trusting stale participants.
  if (voice.activeKind !== 'channel' || !voice.connected) return out
  // Muted overrides a stale/lagging isSpeaking, same as the call bar's own
  // stage tiles (CallBar.vue's stageTiles) — a muted mic can't be live audio.
  for (const p of voice.participants) out[p.id] = p.speaking && !p.muted
  return out
})

/** The server a voice channel belongs to, across every fetched server. */
const serverOfChannel = (channelId: string): string | undefined =>
  Object.keys(channelsByServer.value).find(
    s => (channelsByServer.value[s] ?? []).some(c => c.id === channelId))

/** Sidebar helper: who is sitting in this voice channel right now. */
const voiceOccupants = (channelId: string):
    (VoiceOccupant & { speaking: boolean; muted: boolean; deafened: boolean; sharing: boolean; serverMuted: boolean; serverDeafened: boolean })[] => {
  const room = voiceRoomName('channel', channelId, authUser.value?.id || '')
  const list = voiceRoomOccupants.value[room] ?? []
  // Server-published, so it is known for every voice channel in the sidebar —
  // not only the one this client is connected to. See voiceStates.
  const states = voiceStates.value[room] ?? {}
  // liveSpeakingById is keyed by user id alone, with no room of its own — so
  // without this it would apply just as happily to a channel you're not even
  // in (a stale call:join whose call:leave never arrived, listing you twice).
  // Only the channel LiveKit actually has you connected to may show rings.
  const scoped = isConnectedVoiceRoom(channelId)
  const sid = serverOfChannel(channelId)
  return list.map(o => {
    // What the server imposed comes from its own list, not from their app (voiceMarks).
    const imposed = sid ? voiceRestrictionOf(sid, o.id) : null
    return {
      ...o,
      speaking: scoped && (liveSpeakingById.value[o.id] ?? false),
      muted:    !!states[o.id]?.muted,
      deafened: !!states[o.id]?.deafened,
      sharing:  !!states[o.id]?.sharing,
      serverMuted:    !!imposed?.mute,
      serverDeafened: !!imposed?.deafen,
    }
  })
}

/**
 * The voice cluster in the server sidebar's name header: the channel YOU are
 * in, and who is in it with you.
 *
 * Deliberately gated on `liveVoiceChannel`, not on `voiceActivityByServer` —
 * the header answers "you are in voice, here" and nothing else. The rail badge
 * next to it is the surface for "somebody else is in voice"; a header that lit
 * up for other people's calls would be saying the same thing twice, two
 * inches apart, and would then have to explain which of the server's voice
 * channels it meant.
 *
 * The server check is the same one `viewedVoiceChannel` makes, for the same
 * reason: sitting in one server's call while reading another server must not
 * put the call in the second server's header.
 *
 * Null rather than an empty cluster when there is nobody to draw — including
 * during a join that has not landed yet, where `voiceOccupants`'s optimistic
 * self-row normally means this is never empty in practice.
 */
const headerVoice = computed(() => {
  const vc = liveVoiceChannel.value
  if (!vc || vc.serverId !== activeServerId.value) return null
  const occupants = voiceOccupants(vc.id)
  if (!occupants.length) return null
  return { channel: vc, occupants }
})
/** Faces shown inline in the 48px header; the rest become a "+N". */
const HEADER_VOICE_FACES = 3

// ── Rail voice hover preview ────────────────────────────────────────────────
/**
 * Hovering a rail server that has voice activity shows a small panel naming
 * the server, its occupied voice channels, and who is in them.
 *
 * Its own floating element rather than a tooltip, because `v-tip` cannot carry
 * this. `showTip(el, text, placement)` in useTooltip takes a plain string and
 * TooltipLayer renders it as `{{ tip.text }}` — no slot, no VNode, no HTML.
 * Bending it into a rich panel would mean either a second `content` channel
 * that every other v-tip ignores, or smuggling markup through a string, and
 * the layer is `pointer-events:none`, `max-width:260px`, `text-align:center`
 * chrome built for one line of label. So: a separate panel, and the rail item
 * drops its `v-tip` exactly when this can appear (see the template) so a
 * single hover never produces two floating things.
 *
 * The same OPEN_DELAY the tooltip uses, imported rather than restated — a rail
 * where some items answer a hover in 400ms and others instantly reads as
 * broken, not as two features.
 */
type RailAnchor = { serverId: string; x: number; y: number; w: number; h: number }
const railPreviewAnchor = ref<RailAnchor | null>(null)
const railPreviewEl     = ref<HTMLElement | null>(null)
/** The rail item each hover is on, kept so the card can be measured when it opens. */
const railIcons = new Map<string, HTMLElement>()

/**
 * How long the card waits after the pointer leaves an icon before it closes,
 * so crossing the gap to the next icon moves the card instead of closing it
 * and making you wait the open delay again. Nothing inside the card takes the
 * pointer, so this is the only grace there is. (my pick)
 */
const RAIL_CLOSE_GRACE = 120

/**
 * When the card is open and for which server: the same controller as the LIVE
 * card, because resting on an icon, moving to the next one and leaving are the
 * same three moves. Not a menu, so nothing calls enterCard.
 */
const railCard = createHoverCard<string>({
  openDelay: TIP_OPEN_DELAY, closeGrace: RAIL_CLOSE_GRACE,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
  onChange: st => {
    const el = st.open && st.key ? railIcons.get(st.key) ?? null : null
    if (!el || !st.key) { railPreviewAnchor.value = null; railIcons.clear(); return }
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) { railCard.close(); return }   // scrolled out from under the pointer
    // Belt and braces for "one hover, one thing": a tooltip from whatever the
    // pointer crossed on the way in may still be up and warm.
    hideTip()
    railPreviewAnchor.value = { serverId: st.key, x: r.left, y: r.top, w: r.width, h: r.height }
  },
})
const onRailHover = (e: PointerEvent, serverId: string) => {
  // A finger does not hover. On mouse events this opened after every tap on a
  // phone, over the channels the tap had just opened (see vTip).
  if (e.pointerType === 'touch') return
  railIcons.set(serverId, e.currentTarget as HTMLElement)
  railCard.enterAnchor(serverId)
}

/** Who in these people is sharing, by the server-wide voice state (sent with call:state). */
const sharingIn = (channelId: string, userIds: string[]): string[] => {
  const states = voiceStates.value[`voice:${channelId}`]
  return states ? userIds.filter(id => states[id]?.sharing) : []
}
/** "4 in voice · 1 streaming" for a server; '' when nobody is in voice. */
const railSummaryOf = (serverId: string): string =>
  railSummary((voiceActivityByServer.value[serverId] ?? []).map(v => ({ userIds: v.userIds, sharing: sharingIn(v.channelId, v.userIds) })))
/** The rail item's accessible name: the server, and the same line the card shows. */
const railLabel = (srv: { id: string; name: string }): string => {
  const line = railSummaryOf(srv.id)
  return line ? `${srv.name} — ${line}` : srv.name
}

/** A face for the card: no audio state, which is not what it shows. */
const railFace = (o: VoiceOccupant): GroupOccupant => ({
  id: o.id, name: o.name, avatar: o.avatar, avatarCrop: o.avatarCrop,
  speaking: false, muted: false, deafened: false,
})

/**
 * What the panel draws, recomputed from live state rather than captured at
 * hover time — so the last person leaving a channel closes the panel under
 * the pointer instead of leaving a lie on screen.
 */
const railPreview = computed(() => {
  const a = railPreviewAnchor.value
  if (!a) return null
  const srv = servers.value.find(s => s.id === a.serverId)
  if (!srv) return null
  const activity = voiceActivityByServer.value[a.serverId] ?? []
  const summary = railSummaryOf(srv.id)
  return {
    anchor: a,
    serverId: srv.id,
    name:   srv.name,
    /**
     * The state line under the name, or null when there is nothing true to
     * say. Unread first, then that you are in voice, then who is. The
     * reference shows "Muted" here; this app has no server mute, so that
     * particular line is not available to be shown — inventing it would be a
     * label that lies. These are the states we actually hold.
     */
    sub: serverUnreads.value[srv.id]
      ? `${countLabel(serverUnreads.value[srv.id])} unread`
      : liveVoiceChannel.value?.serverId === srv.id
        ? 'You are in voice'
        : (summary || null),
    channels: activity.map(v => {
      const sharing = new Set(sharingIn(v.channelId, v.userIds))
      const occupants = v.userIds.map(resolveVoiceUser).map(railFace)
      return {
        id:   v.channelId,
        // null when we hold no channel list for this server — see
        // `voiceActivityByServer`. The template renders that case as a plain
        // "In a voice channel" rather than guessing at a name or dropping the
        // row, because we genuinely know someone is in voice and genuinely do
        // not know where.
        name: v.channelName,
        occupants,
        sharers: occupants.filter(o => sharing.has(o.id)),
      }
    }),
  }
})

// ── Where the card sits, and how it moves ───────────────────────────────────
// Right of the icon, centred on it, kept on screen — measured, because the
// height depends on how many are in the call. Moving to another icon glides
// `top` on the tooltip spring while the content swaps through a blur.
let railGlide: SpringHandle | null = null
let railTopNow = 0
const railTargetTop = (): number => {
  const p = railPreview.value
  const h = railPreviewEl.value?.offsetHeight ?? 0
  if (!p) return railTopNow
  return Math.max(8, Math.min(p.anchor.y + p.anchor.h / 2 - h / 2, window.innerHeight - h - 8))
}
/** top, and the origin it grows from: the icon's centre, which is not the card's when it is kept on screen. */
const putRailTop = (v: number | number[]) => {
  const top = v as number
  railTopNow = top
  const el = railPreviewEl.value
  const p = railPreview.value
  if (!el) return
  el.style.top = `${top}px`
  if (p) el.style.setProperty('--rvp-oy', `${p.anchor.y + p.anchor.h / 2 - top}px`)
}
const placeRail = () => {
  const top = railTargetTop()
  railGlide?.stop()
  railGlide = createSpring(PALETTE.tooltip, putRailTop, top)
  putRailTop(top)
}
const settleRail = () => { if (railGlide && railPreview.value) railGlide.to(railTargetTop()) }
const stopRailGlide = () => { railGlide?.stop(); railGlide = null }
watch(railPreview, () => { void nextTick(settleRail) })

// Another server's content takes the card's place through a short blur.
const railSwapOut = (node: Element, done: () => void) => {
  tweenAnimate(node, [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(4px)' }],
    { duration: 150, easing: 'cubic-bezier(0,0,.58,1)', fill: 'forwards' }).finished.then(done, done)
}
const railSwapIn = (node: Element, done: () => void) => {
  void nextTick(settleRail)
  tweenAnimate(node, [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0px)' }],
    { duration: 300, easing: EASE_CONTENT }).finished.then(done, done)
}

const railPreviewStyle = computed(() => ({
  left: `${(railPreview.value?.anchor.x ?? 0) + (railPreview.value?.anchor.w ?? 0) + 8}px`,
}))

/**
 * Join a voice channel AND look at it. Instant on desktop — no confirmation,
 * same as every other client — and reusing the one connect path DMs and groups
 * already use.
 *
 * Two separate things, on purpose. `vConnect` puts you in the call;
 * `viewVoiceChannel` puts its stage on screen. They are separate because
 * either can happen without the other: opening a text channel stops the
 * viewing without hanging up (`openChannel` clears `viewedVoiceId`), and
 * joining from somewhere other than this row — the CallBar's Join button —
 * connects without claiming the column.
 *
 * It still deliberately does NOT touch `activeChannelId`: voice and text are
 * independent, and people sit in voice while reading somewhere else. The text
 * channel stays selected underneath the stage, which is what gives "stop
 * looking at voice" somewhere to fall back to.
 *
 * Clicking the channel you are already in therefore just re-opens its stage:
 * the connect half is a no-op that useVoice's own `connect()` absorbs (it
 * returns early when `connectingConvId` or `activeConvId` + `activeKind`
 * already match the target), so there is no second guard here and no
 * reconnect.
 *
 * No `.catch` here on purpose: `connect()` fires `attemptConnect` with `void`
 * and that function swallows every error itself (retry loop, then
 * `connectStage = 'failed'`) — nothing downstream of its early returns can
 * ever reject. A `.catch` here would be dead code that reads as "errors are
 * handled", when the real (and only) failure signal is the `connectStage`
 * watch below.
 */
const joinVoiceChannel = (ch: Channel) => {
  if (ch.locked) { showToast(NO_ACCESS); return }
  joins.drop()
  // As in selectChannel: the stage draws only in the server view.
  if (isMobile.value && ch.serverId === activeServerId.value) view.value = 'server'
  // The stage lives in the .chat pane, which on a phone is the pushed screen.
  // Without this you joined the call — occupant row, connected panel, audio —
  // while the stage itself sat entirely off screen at x=375, the exact mirror
  // of the bug selectChannel had. A no-op on desktop.
  mobileNav.openConversation()
  viewVoiceChannel(ch.id)
  // Leaving the call before this one takes a moment, and no stage shows till then.
  void whileStageComes(() => vConnect(ch.id, 'channel', voiceChannelLabel(ch)))
}

// ── The LIVE card (spec, Part 3A) ────────────────────────────────────────────
// Rest the pointer on someone who is sharing, in an open voice channel's list
// or on their face in a folded one, and one card (LiveStreamCard) shows a still
// of what they share and a Watch button. createHoverCard decides when it is
// open; this holds who it is about, their picture, and what Watch does.
type LiveTarget = { channelId: string; o: GroupOccupant; anchor: HTMLElement }
const liveKeyOf = (channelId: string, userId: string) => `${channelId}:${userId}`
const liveCandidates = new Map<string, LiveTarget>()
/** Who the card is about. Kept after it closes: the card leaves with its content. */
const liveTarget = ref<LiveTarget | null>(null)
const liveOpen = ref(false)
const liveImage = ref<string | null>(null)
const liveLoading = ref(false)
let liveFetching: string | null = null

const previewFetcher = createPreviewFetcher({
  fetch: (input, init) => fetch(input, init),
  token: () => accessToken.value,
  url: api.streamPreviewUrl,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
  toUrl: b => URL.createObjectURL(b),
  revoke: u => URL.revokeObjectURL(u),
})

const liveCard = createHoverCard<string>({
  openDelay: TIP_OPEN_DELAY, closeGrace: 200,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
  onChange: s => {
    const t = s.open && s.key ? liveCandidates.get(s.key) ?? null : null
    if (t) {
      liveTarget.value = t
      liveOpen.value = true
      // A request goes out only for a card that opened, and a new one only for a new person.
      // Not at all for someone who has turned their preview off: the card shows
      // a plain placeholder and there is nothing to ask the server for.
      if (liveFetching !== s.key) {
        liveFetching = s.key
        liveImage.value = null
        liveLoading.value = !isPreviewOff(voiceStates.value, t.channelId, t.o.id)
        if (!isPreviewOff(voiceStates.value, t.channelId, t.o.id)) previewFetcher.open(t.channelId, t.o.id, url => { liveLoading.value = false; liveImage.value = url })
      }
    } else {
      liveOpen.value = false
      liveFetching = null
      liveCandidates.clear()
      previewFetcher.close()
      liveImage.value = null
      liveLoading.value = false
    }
  },
})
const closeLiveCard = () => liveCard.close()

/** The person the card is about has "Let others see a preview of my screen" off. */
const livePreviewOff = computed(() => {
  const t = liveTarget.value
  return !!t && isPreviewOff(voiceStates.value, t.channelId, t.o.id)
})
// The switch can change while the card is open: off lets go of the picture and
// stops asking for another; on starts asking again.
watch(livePreviewOff, off => {
  const t = liveTarget.value
  if (!t || !liveOpen.value) return
  if (off) {
    previewFetcher.close()
    liveImage.value = null
    liveLoading.value = false
  } else {
    liveLoading.value = true
    previewFetcher.open(t.channelId, t.o.id, url => { liveLoading.value = false; liveImage.value = url })
  }
})
const onLiveHover = (channelId: string, anchor: HTMLElement, o: GroupOccupant) => {
  if (o.id === authUser.value?.id) return          // your own row never opens one
  const key = liveKeyOf(channelId, o.id)
  liveCandidates.set(key, { channelId, o, anchor })
  liveCard.enterAnchor(key)
}

/**
 * The people on the stream, when you are in that call. The server tells nobody
 * else, and leaving a call does not clear its entry in streamWatchers, so the
 * guard is here: outside the call the line is absent, not stale.
 */
const liveWatchers = computed<GroupOccupant[]>(() => {
  const t = liveTarget.value
  if (!t || !liveOpen.value) return []
  if (!(voice.connected && voice.activeConvId === t.channelId)) return []
  const ids = watchersFor(streamWatchers.value, `voice:${t.channelId}`, t.o.id)
  const here = voiceOccupants(t.channelId)
  return ids.flatMap(id => { const o = here.find(x => x.id === id); return o ? [o] : [] })
})

// The card never stays up for a stream that has gone: the share ended or the
// person left. (The row unmounting with the channel's fold closes it too.)
watch(() => {
  const t = liveTarget.value
  if (!t || !liveOpen.value) return true
  return voiceOccupants(t.channelId).some(x => x.id === t.o.id && x.sharing)
}, still => {
  const t = liveTarget.value
  if (!still && t) liveCard.anchorGone(liveKeyOf(t.channelId, t.o.id))
})
watch(activeServerId, closeLiveCard)
// Folding a channel to faces (or opening it back) swaps the rows for faces under the pointer.
watch(collapsedVoice, closeLiveCard, { deep: true })

// Esc, or a press anywhere that is neither the card nor the row it belongs to.
const onLiveKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && liveOpen.value) liveCard.close() }
const onLiveDown = (e: PointerEvent) => {
  if (!liveOpen.value) return
  const n = e.target as Node
  if ((n as Element).closest?.('.lsc') || liveTarget.value?.anchor.contains(n)) return
  liveCard.close()
}
onMounted(() => {
  document.addEventListener('keydown', onLiveKey, true)
  document.addEventListener('pointerdown', onLiveDown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onLiveKey, true)
  document.removeEventListener('pointerdown', onLiveDown, true)
  liveCard.close()
})

/**
 * Watch stream / Go to stream. Bring the stage up first, then join: joining
 * brings the stream to the front of a stage that is already there (CallStage
 * follows chosenStream), so a stage that is not mounted yet gets it a tick
 * later, and a stream you already joined is joined again from the top.
 */
const goToStream = async (channelId: string, id: string) => {
  viewVoiceChannel(channelId)
  await nextTick()
  if (chosenStream.value === id) { chosenStream.value = null; await nextTick() }
  joinStream(id)
}
const voiceChannelById = (id: string): Channel | null => {
  for (const list of Object.values(channelsByServer.value)) {
    const ch = list.find(c => c.id === id && c.type === 'voice')
    if (ch) return ch
  }
  return null
}
// Not in their call yet: join the channel, then their stream once their share
// is in the room. Gives up quietly after 15 seconds (pendingWatch).
const pendingWatch = createPendingWatch(() => Date.now())
let pendingChannel: string | null = null
const onLiveWatch = () => {
  const t = liveTarget.value
  if (!t) return
  liveCard.close()
  if (voice.connected && voice.activeConvId === t.channelId) { joins.drop(); void goToStream(t.channelId, t.o.id); return }
  const ch = voiceChannelById(t.channelId)
  if (!ch) return
  pendingChannel = t.channelId
  pendingWatch.want(t.o.id)
  joinVoiceChannel(ch)
}
watch(() => [voice.connected, voice.activeConvId, [...media.streamsAvailable].join('\n')] as const, () => {
  if (!pendingChannel) return
  if (!voice.connected || voice.activeConvId !== pendingChannel) return
  const id = pendingWatch.check(media.streamsAvailable)
  if (!id) return
  const channelId = pendingChannel
  pendingChannel = null
  void goToStream(channelId, id)
})

/**
 * When the call you were watching ends, land somewhere real.
 *
 * The stage is the whole column, so the instant it has no call behind it the
 * user would be staring at an empty pane titled after a channel they are no
 * longer in. `selectLanding` is the same choice entering the server makes —
 * the channel you were last reading here, else the first text channel — and it
 * clears `viewedVoiceId` on the way, so this is one call rather than a manual
 * unset plus a navigation.
 *
 * Keyed on the LIVE call rather than on `voiceStageOpen` so it fires for every
 * way a call can stop being live — the Leave button, the bottom-left voice
 * panel, a join that spent all its retries — and not merely because you
 * navigated the stage off screen. `viewedVoiceId !== prev` covers the hop
 * straight from one voice channel to another: `viewVoiceChannel` has already
 * pointed at the new one by the time the old call tears down, so there is
 * nothing to rescue.
 *
 * The call SURFACE's channel (callVoiceChannel), so on a touch phone a failed
 * join keeps its stage, and the phone call screen on it saying so, until the
 * failure is dismissed or its hold ends. On a desktop it is the live call.
 */
watch(() => callVoiceChannel.value?.id ?? null, (id, prev) => {
  if (!prev || id === prev) return
  if (viewedVoiceId.value !== prev) return
  if (view.value !== 'server' || !activeServerId.value) return
  selectLanding(activeServerId.value)
})

/**
 * The one real join-failure signal, surfaced as a toast.
 *
 * `connect()`/`attemptConnect()` never reject — see `joinVoiceChannel` above
 * — so a failed join (all retries spent: a deleted channel, a server you were
 * removed from, ...) only ever shows up as `voice.connectStage` becoming
 * 'failed'. `liveVoiceChannel` above already stops treating that attempt as
 * live the instant this happens, so the sidebar row and the optimistic
 * occupant row retract; this is the toast that explains why, since
 * VoiceConnectedPanel's red "Couldn't connect" label is easy to miss once
 * you've looked away from it. Fires once per failed attempt, not on every
 * render while the fail-hold is showing.
 *
 * A call the server refused gives its own reason instead ("Channel not
 * found"), as the panel does: the same request would be refused again, and
 * "Couldn't connect" would send the person to check a network that is fine.
 *
 * Not on a touch phone: there the call screen's subtitle, or the call bar
 * when it is minimised, already says why for the whole hold, and the toast
 * landed on the call screen's own controls.
 */
watch(() => voice.connectStage, (stage, prev) => {
  if (stage === 'failed' && prev !== 'failed' && !noPushToTalkKey.value) showToast(voice.failReason ?? 'Couldn’t connect to voice')
})

// Presence userIds for the open conversation's call, resolved to display info
// (name + avatar) so the CallBar can show who's in the call before you join.
const callParticipantsHere = computed(() => {
  const c = currentCall.value
  if (!c) return [] as { id: string; name: string; avatar: string; local: boolean }[]
  const myId = authUser.value?.id || ''
  const room = voiceRoomName(c.kind, c.id, myId)
  const ids  = activeCalls.value[room] ?? []
  return ids.map(id => {
    if (id === myId) return { id, name: 'You', avatar: myAvatar.value, local: true }
    if (c.kind === 'channel') {
      const u = resolveVoiceUser(id)
      return { id, name: u.name, avatar: u.avatar, local: false }
    }
    if (c.kind === 'group') {
      const m = activeGroup.value?.members.find(mm => mm.id === id)
      return { id, name: m ? (m.displayName || m.username) : 'Member', avatar: m?.avatar || avatarFor(m?.username || ''), local: false }
    }
    const f = apiFriends.value.find(x => x.id === id)
    return {
      id,
      name:   f ? (f.displayName || f.username) : (activeDM.value?.name || 'User'),
      avatar: f ? avatarFor(f.username, f.avatar) : (activeDM.value?.avatar || avatarFor('')),
      local:  false,
    }
  })
})
// Has the open conversation's call been dismissed (banner hidden until it ends)?
const currentCallDismissed = computed(() => {
  const c = currentCall.value
  if (!c) return false
  return dismissedCallRooms.value.has(voiceRoomName(c.kind, c.id, authUser.value?.id || ''))
})
const dismissCurrentCall = () => {
  const c = currentCall.value
  if (!c) return
  const room = voiceRoomName(c.kind, c.id, authUser.value?.id || '')
  dismissedCallRooms.value = new Set([...dismissedCallRooms.value, room])
}
// Acknowledge the open conversation's call (the in-chat CallBar already shows it)
// so leaving and re-entering the chat doesn't re-trigger the ring modal. Modal
// only — the in-chat bar stays visible regardless.
//
// Only while it is in view: the bar is "seen" only if someone can see it.
// Acknowledging it in a window hidden in the tray swallowed the call — the
// person whose chat happened to be open could never ring you — and so did the
// chat you went back from on a phone. Coming back to the window, or opening the
// chat again, acknowledges it then, which also closes the call window.
watch([currentCall, activeCalls, inView], () => {
  const c = currentCall.value
  if (!c || !inView()) return
  const myId = authUser.value?.id || ''
  const room = voiceRoomName(c.kind, c.id, myId)
  const ids = activeCalls.value[room]
  if (ids && ids.length && !ids.includes(myId) && !modalAckedRooms.value.has(room)) {
    modalAckedRooms.value = new Set([...modalAckedRooms.value, room])
  }
}, { deep: true })
const newMessage    = ref('')
const friendsTab    = ref<'online' | 'all' | 'pending'>('online')
const friendSearch  = ref('')
/** An older page is in flight (MessageList asked from the top of the list). */
const loadingOlder  = ref(false)
/** A newer page is in flight, for a window that is back in history. */
const loadingNewer  = ref(false)
const sendingMsg    = ref(false)

// ── Real API data ──────────────────────────────────────────────────────────
const apiFriends  = ref<ApiUser[]>([])
const pendingReqs = ref<PendingRequest[]>([])
const dmsData     = ref<DM[]>([])
const apiLoading  = ref(false)
const acceptingId = ref<string | null>(null)
const decliningId = ref<string | null>(null)

// ── Modals ─────────────────────────────────────────────────────────────────
const showSettings      = ref(false)
// Which settings pane to open on. Reset to 'account' by the plain entry points
// so a deep-link from a menu doesn't stick for the next normal open.
const settingsPage      = ref<'account' | 'profile' | 'appearance' | 'voice'>('account')

// ── Profile popout ──────────────────────────────────────────────────────────
// One popout for your own card and other people's. The anchor comes from the
// click event rather than a template ref: several rows can open it, and a
// shared ref would be nulled by whichever element unmounts last on a view
// switch.
const profilePopout = ref<{
  id: string; anchor: HTMLElement; seed: Record<string, any> | null
  placement: 'above' | 'left'
  serverId?: string | null
} | null>(null)

const openProfilePopout = (
  e: MouseEvent, id: string,
  seed: Record<string, any> | null = null,
  placement: 'above' | 'left' = 'above',
  serverId: string | null = null,
) => {
  // Clicking the same row again closes it rather than re-opening in place.
  if (profilePopout.value?.id === id) { profilePopout.value = null; return }
  profilePopout.value = { id, anchor: e.currentTarget as HTMLElement, seed, placement, serverId }
}
const toggleSelfPopout = (e: MouseEvent) =>
  openProfilePopout(e, authUser.value?.id || '', authUser.value as any, 'above')
/**
 * Pick a status. Goes over the socket, which persists it AND fans it out to
 * friends in the same step — the old HTTP-only path wrote the database and
 * told nobody, so the change wasn't visible to anyone until they reconnected.
 * Falls back to HTTP when the socket is down, so it still saves offline.
 */
const setPresence = async (status: string, minutes?: number) => {
  profilePopout.value = null
  const s = status as ChosenStatus
  if (await setChosenStatus(s, minutes)) { if (!unmounted && authUser.value) updateUser({ ...authUser.value, status: s } as any); return }
  if (unmounted) return
  // The HTTP fallback has no duration support — a timed pick made while the
  // socket is down degrades to the plain status, which is the honest option:
  // a deadline nothing acknowledged would drift from what the picker showed.
  try {
    const res = await authFetch('/users/me', { method: 'PATCH', body: JSON.stringify({ status: s }) })
    if (res.ok) updateUser((await res.json()).user)
    else showToast('Couldn’t update your status')
  } catch { showToast('Couldn’t update your status') }
}
const showCameraPreview = ref(false)

/**
 * "Invite to Voice" — the row under a voice channel, and the modal behind
 * its "See more…".
 *
 * inviteVoiceChannel doubles as "is the inline list open", holding the
 * channel it belongs to rather than a boolean, because the sidebar can show
 * several voice channels and only one list may be open at a time.
 */
/** Fixed shapes; see the note on SK_GROUPS in MessageList. */
const SB_SKELETON = [
  { k: 0, label: 62, rows: ['58%', '74%', '43%'] },
  { k: 1, label: 84, rows: ['66%', '51%'] },
] as const

const inviteVoiceChannel = ref<Channel | null>(null)
/** The row the floating invite panel is pinned to. */
const inviteVoiceAnchor  = ref<HTMLElement | null>(null)
const toggleInviteVoice = (e: MouseEvent, ch: Channel) => {
  const open = inviteVoiceChannel.value?.id === ch.id
  inviteVoiceChannel.value = open ? null : ch
  inviteVoiceAnchor.value  = open ? null : (e.currentTarget as HTMLElement)
}
const inviteVoiceModal   = ref<Channel | null>(null)

/**
 * Invite people, from the phone call screen: a voice channel's invite (the
 * modal behind "See more…"), or a group's add-friends sheet. A DM has no such
 * row — a third person would make it a group, which is not the call screen's
 * to do — so it never asks. Both open over the screen, which stays up beneath.
 */
const inviteFromCall = () => {
  const vc = callVoiceChannel.value
  if (currentCall.value?.kind === 'channel' && vc) { inviteVoiceModal.value = vc; return }
  if (currentCall.value?.kind === 'group') showInviteGroup.value = true
}

/** Friends first for the inline peek — that is who you actually pull into a
 *  call. The modal widens to every member of the server. */
const inviteFriends = computed<InvitePerson[]>(() =>
  apiFriends.value.map(f => ({
    id: f.id, username: f.username, displayName: (f as any).displayName,
    avatar: f.avatar ?? null, avatarCrop: (f as any).avatarCrop ?? null,
  })))

const inviteMembers = computed<InvitePerson[]>(() => {
  const me = authUser.value?.id
  // Everyone but you — inviting yourself into the room you are standing in
  // is the one row that can never do anything.
  return [...activeMembers.value.online, ...activeMembers.value.offline]
    .filter(m => m.id !== me)
    .map(m => ({
      id: m.id, username: m.username, displayName: m.displayName,
      avatar: m.avatar ?? null, avatarCrop: (m as any).avatarCrop ?? null,
    }))
})

const inviteMe = computed(() => ({
  name: authUser.value?.displayName || authUser.value?.username || 'You',
  avatar: myAvatar.value,
}))
// Which user-panel device menu is open. Same flyouts as the call bar, but
// anchored upward — the panel is pinned to the bottom of the sidebar.
const upMenu = ref<'' | 'mic' | 'out'>('')
// RTC debug panel, opened from the connection popover.
const showRtcDebug = ref(false)
// Confirming the preview is what actually publishes the camera. Goes straight
// to the media singleton rather than through CallBar's exposed method: the
// camera can now be started from the voice panel while you're reading a
// different conversation, where no CallBar is mounted to forward the call.
/**
 * Why the preview was opened, which decides what confirming it does.
 *
 * 'camera'     — already in a call, just publish the camera (the old path).
 * 'video-call' — the header's video button: there may be no call yet, so
 *                confirming has to JOIN first and then publish.
 */
const cameraPreviewIntent = ref<'camera' | 'video-call'>('camera')

const openCameraPreview = (intent: 'camera' | 'video-call' = 'camera') => {
  cameraPreviewIntent.value = intent
  showCameraPreview.value = true
}

/**
 * A video call whose join is still on its way, waiting to turn the camera on
 * when it lands. One at most: two waits landing together would each switch
 * the camera, on and straight back off. Dropped with the view, because
 * unmounting it (signing out) does not end the call, and the camera must not
 * come on after that.
 */
let cameraAfterJoin: JoinWait | null = null
onBeforeUnmount(() => cameraAfterJoin?.cancel())

const onCameraConfirmed = async () => {
  showCameraPreview.value = false

  // Join first when the preview was opened to START a video call. toggleCamera
  // reaches for the room singleton, which does not exist until the join lands,
  // and connect() only starts the join: attemptConnect carries on by itself,
  // retries and all. So this waits for that call's join. Nothing to publish to
  // if it fails or is cancelled, and a failed join already says so itself
  // (the connectStage watcher's toast, or the phone's call screen).
  if (cameraPreviewIntent.value === 'video-call' && !callActiveHere.value) {
    const c = currentCall.value; if (!c) return
    try { await vConnect(c.id, c.kind, c.name) }
    catch { showToast('Couldn’t connect to voice'); return }
    cameraAfterJoin?.cancel()
    const wait = cameraAfterJoin = whenJoined(c.id)
    const landed = await wait.landed
    if (cameraAfterJoin === wait) cameraAfterJoin = null
    if (!landed) return
  }

  // Confirming means camera on. It can already be on, from a video call whose
  // join landed while this preview was open again, and toggling would turn it off.
  if (media.localCamOn) return
  const err = await toggleCamera()
  if (err) showToast(err)
}

/**
 * The header's video button — was a "coming soon" toast.
 *
 * Camera already live → turn it off. Hanging up stays with the phone button
 * next to it; a camera button that ended the call would be a trap.
 */
const startVideoCall = async () => {
  if (callActiveHere.value && media.localCamOn) {
    const err = await toggleCamera()
    if (err) showToast(err)
    return
  }
  openCameraPreview('video-call')
}
/**
 * Voice channels with somebody already in them, for the music room's rail.
 *
 * The rail is about the room, so outside a call the useful question is not
 * "what else could we show here" but "which rooms exist". You opened this
 * to play something for people; these are where the people are.
 *
 * Built from the presence the sidebar already has rather than fetched:
 * `voiceRoomOccupants` has resolved names and faces, `voiceRoomServers`
 * says which server each room belongs to, and nothing here is knowledge the
 * client did not already hold.
 */
const musicRoomChoices = computed(() => {
  const out: { channelId: string; name: string; serverName: string
               people: { id: string; name: string; avatar: string }[] }[] = []
  for (const [room, people] of Object.entries(voiceRoomOccupants.value)) {
    if (!people.length) continue
    const channelId = room.slice('voice:'.length)
    const serverId = voiceRoomServers.value[room]
    const channel = (channelsByServer.value[serverId] ?? []).find(c => c.id === channelId)
    const serverName = servers.value.find(sv => sv.id === serverId)?.name ?? ''
    // Channel lists are fetched per server when you open one, so a room in a
    // server you have not visited this session has no name here. Rather than
    // print a placeholder next to a real server name — "Voice channel / 26",
    // which says nothing twice — the server becomes the heading and the
    // second line says what kind of thing it is.
    out.push({
      channelId,
      name: channel?.name ?? serverName ?? 'Voice',
      serverName: channel?.name ? serverName : 'Voice channel',
      people: people.map(o => ({ id: o.id, name: o.name, avatar: o.avatar })),
    })
  }
  return out.sort((a, b) => b.people.length - a.people.length)
})

/**
 * Join a room of a server, from the music modal or the phone's Voice tab.
 *
 * Fetches the server first when its channels are not loaded. Presence
 * arrives for every server you belong to at connect, but channel lists are
 * fetched per server when you open one — so a room in a server you have
 * not visited this session is visible and, without this, unclickable. It
 * silently did nothing, which is the worst version of that bug.
 *
 * Both waits can take a while on a slow line, so each asks whether this is
 * still the call that was chosen last: another one may have been picked, and
 * joined, since.
 */
const joinRoom = async (serverId: string, channelId: string): Promise<void> => {
  if (joins.isWaiting(channelId)) return
  const stillWanted = claimCall()
  const done = joins.begin(channelId, stillWanted)
  try {
    const find = () => (channelsByServer.value[serverId] ?? []).find(c => c.id === channelId)
    let ch = find()
    if (!ch) {
      try { await loadServerDetail(serverId) } catch { /* reported below */ }
      if (unmounted || !stillWanted()) return
      ch = find()
    }
    if (!ch) { showToast('That channel could not be opened.'); return }

    musicModal.value = false
    // Enter the server first when you are not already in it. joinVoiceChannel
    // only points the stage at a channel and connects; it does not navigate,
    // so from the Friends view you joined the call for real and then watched
    // a screen with no call on it. Same two-step as "return to call".
    const srv = servers.value.find(sv => sv.id === serverId)
    // The join is inside the hold: between the two the landing channel would be read.
    if (srv && activeServerId.value !== serverId) {
      await whileStageComes(async () => {
        await openServer(srv)
        if (unmounted || !stillWanted()) return
        // Looked up again: deleted or locked during the wait means no join.
        const now = joinable(find(), failedOpen === serverId)
        if (now) joinVoiceChannel(now)
      })
    } else joinVoiceChannel(ch)
  } finally { done() }
}
const joinFromMusic = async (channelId: string): Promise<void> => {
  const serverId = voiceRoomServers.value[`voice:${channelId}`]
  if (serverId) await joinRoom(serverId, channelId)
}

/**
 * Fill in who is in those rooms.
 *
 * resolveVoiceUser searches the server member lists it has, and those are
 * fetched per server on open — so somebody sitting in a server you have not
 * visited resolves to "Unknown" with an invented face. On a rail whose
 * whole value is recognising people, that is worse than showing nothing.
 *
 * Only servers that actually have someone in voice, and only once each.
 */
const roomsResolved = new Set<string>()
const resolveRoomPeople = async (): Promise<void> => {
  for (const room of Object.keys(voiceRoomOccupants.value)) {
    const sid = voiceRoomServers.value[room]
    if (!sid || roomsResolved.has(sid)) continue
    roomsResolved.add(sid)
    try {
      await Promise.all([
        channelsByServer.value[sid] ? Promise.resolve() : loadServerDetail(sid),
        membersByServer.value[sid] ? Promise.resolve() : loadServerMembers(sid),
      ])
    } catch { /* a server we cannot read just keeps its fallback name */ }
  }
}

/**
 * Your library, as a room rather than a popover.
 *
 * Reachable from the user panel as well as from a call, because what you
 * own is yours whether or not anyone is listening — the call bar's flyout
 * is the in-call control, not the only door.
 */
const musicModal = ref(false)

/*
 * What this instance offers — music, chiefly — is in the instance profile,
 * and only screens that call useInstance fetch it. The sign-in page is one,
 * so signing in fresh set it; refreshing while signed in never shows that
 * page, so the music button vanished on every reload. The shell asks for
 * it itself now. Idempotent: one request per page load, shared.
 */
const { profile: instanceProfile } = useInstance()

// Resolving costs a request per server, so it waits until the room is
// actually opened rather than running for everyone on every page load.
watch(musicModal, (open) => { if (open) void resolveRoomPeople() })

// The element Settings grows out of (owner-approved O-03): the gear that was
// clicked. Opened any other way (a shortcut, a profile card) it has none and
// opens as before.
const settingsOrigin = ref<Element | null>(null)
const openSettings = (p: 'account' | 'profile' | 'appearance' | 'voice' = 'account', from: Element | null = null) => {
  settingsPage.value = p
  settingsOrigin.value = from
  showSettings.value = true
}
// Call "hide chat" mode — CallBar's expand button hands the whole chat column
// to the call by hiding the message list + composer (rails stay visible).
const callExpanded      = ref(false)
// Hide-chat only makes sense while a CallBar is on screen. Views without one
// (friends, home) unmount it, so never leave the message list hidden. Declared
// beside the ref so the callback can't outrun its initialisation.
watch(currentCall, (c) => { if (!c) callExpanded.value = false })
// Accepts any user-ish shape (ApiUser, Friend, Member, GroupMember) — the
// UserProfileModal normalises whatever fields are present.
const showUserProfile   = ref<string | null>(null)   // the user id on screen, or null
const showAddFriend     = ref(false)
const showCreateServer  = ref(false)
// Themed confirm modal, shared across every destructive action that needs a
// yes/no gate (leave/delete server today; channel delete lands here next).
// One state object rather than a flag per action, so a new call site is a
// call to openConfirm() rather than a new ref + new template block.
interface ConfirmState {
  title:         string
  message:       string
  confirmLabel?: string
  danger?:       boolean
  busy:          boolean
  action:        () => void | Promise<void>
}
const confirmState = ref<ConfirmState | null>(null)
// Modals themselves land in Tasks 2 and 4 — declared now so the server menu
// (Task 1) compiles against real refs rather than no-op stand-ins.
const showInvite         = ref(false)
const showCreateChannel  = ref(false)
/**
 * Which category the open Create Channel modal will file its channel under.
 * Set by whichever affordance opened the modal — a category header's `+` names
 * that category, the server menu's Create Channel names none — rather than
 * being asked for a second time inside the modal.
 */
const createChannelCategory = ref<string | null>(null)
const openCreateChannel = (category: string | null) => {
  createChannelCategory.value = category
  showCreateChannel.value     = true
}
/**
 * The name behind `createChannelCategory`, so the modal can say WHERE it is
 * about to create — the two entry points (a category header's `+` and the
 * server menu's Create Channel) are otherwise the same dialog and the user
 * has no way to tell which one they hit. Resolved here rather than inside the
 * modal because this file already has the group list; the modal would have to
 * reach back into useServers for a single string.
 *
 * Null while the id names a category this client hasn't got (a delete that
 * raced the open) — the modal then simply says nothing, and the POST's own
 * `category` is what the server validates.
 */
const createChannelCategoryName = computed(() =>
  groupedChannels.value.find(g => g.category?.id === createChannelCategory.value)?.category?.name ?? null)
const showQuickSwitcher = ref(false)
const showEmojiPicker   = ref(false)
const showPinned        = ref(false)
const emojiTargetMsgId  = ref<number | null>(null)   // null = input box

// Reaction picker modal (separate from emoji input picker)
const showReactionPicker    = ref(false)
const reactionTargetDbId    = ref<string | null>(null)

// Reply state
// Multi-parent replies: a reply can target several messages at once.
const replyTargets = ref<Message[]>([])
const replyTargetMeta = computed(() =>
  replyTargets.value.map(m => ({ id: (m as any).dbId || String(m.id), author: m.author }))
)

// ── Context menu ───────────────────────────────────────────────────────────
/**
 * The message the open context menu belongs to, or null for every other
 * menu in the app. Only drives the quick-reaction strip in the shared menu's
 * header slot — position, keyboard handling and dismissal all belong to
 * ContextMenu now.
 */
const ctxMsg = ref<Message | null>(null)

// The five that carried over from the bespoke menu, unchanged — these are
// muscle memory for anyone arriving from Discord.
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢'] as const

// ── Refs to child components ───────────────────────────────────────────────
const msgListRef = ref<InstanceType<typeof MessageList> | null>(null)

// ── Role colours ───────────────────────────────────────────────────────────

// Servers and channels come from useServers now. Server members do too —
// `activeMembers` (grouped by live presence) and `membersByServer` (the raw,
// fetch-once-per-server cache) — so there is no local placeholder left here.

// ── Helpers ────────────────────────────────────────────────────────────────
// avatarFor is imported from the shared composable (see top of file) so this
// view, AddFriendModal, QuickSwitcherModal, SettingsModal, and UserProfileModal
// all generate default avatars identically instead of four separate copies
// silently drifting apart.

const myAvatar = computed(() =>
  avatarFor(authUser.value?.username || 'me', authUser.value?.avatar)
)

// statusColor / statusLabel now live in usePresence, shared with every other
// surface that draws a status dot. The copies here had no 'invisible' case, so
// choosing Invisible showed a grey dot labelled with the literal word
// "invisible" — the fallback, not a real branch.

// ── Mobile chat header ──────────────────────────────────────────────────────
/**
 * Header subtitles name WHO the conversation is with, not how they're feeling.
 * Status lives on the avatar dot, which is glanceable and doesn't cost a line
 * of text that only has room for one thing.
 */
/** The other person's @username — falls back to nothing rather than guessing. */
const dmSubtitle = computed(() => {
  const id = activeDM.value?.id
  if (!id) return ''
  const f = apiFriends.value.find(x => x.id === id)
  return f?.username ? `@${f.username}` : ''
})

/** Everyone in the group, by username. When the group HAS a name the title
 *  shows that instead of the members, so this line is the only thing naming
 *  them; when it doesn't, the title is display names and this is the handles. */
const groupSubtitle = computed(() => {
  const ms = activeGroup.value?.members ?? []
  if (!ms.length) return ''
  const names = ms.map(m => m.username).filter(Boolean)
  if (names.length <= 3) return names.join(', ')
  return `${names.slice(0, 3).join(', ')} +${names.length - 3}`
})

/**
 * Unread across every OTHER conversation, for the badge on the back arrow.
 * Excludes the one you're reading — a count that includes the open chat tells
 * you to go back to something you're already looking at.
 */
const otherUnread = computed(() => {
  const openId = activeDM.value?.id ?? activeGroup.value?.id ?? null
  let n = 0
  for (const d of dmsData.value)    if (d.id !== openId && !hiddenIds.value.has(d.id)) n += d.unread ?? 0
  for (const g of groupsData.value) if (g.id !== openId && !hiddenIds.value.has(g.id)) n += g.unread ?? 0
  for (const t of noticeThreads.value) if (!(view.value === 'notices' && t.serverId === noticeServerId.value) && !hiddenIds.value.has(noticeConvId(t.serverId))) n += t.unread
  return n
})

// ── Conversation details ────────────────────────────────────────────────────
/** Which details screen is open on a phone, and which of its tabs. */
const showDetails = ref(false)
const detailsTab  = ref<'members' | 'media' | 'pins' | 'links' | 'files'>('members')

/**
 * Tapping the title opens the details screen on a phone. On desktop there's
 * no room grammar for a pushed screen and the panels already exist, so it
 * keeps the old behaviour: a DM opens the profile, a group opens its editor.
 */
/**
 * The header's search icon, which only a phone shows. The row there is a back
 * button, a two-line title and three actions, so search gets a screen of its
 * own; desktop has the field itself in the header.
 */
const onSearchTap = () => {
  showDetails.value = false
  showSearchScreen.value = true
}

const openConversationDetails = () => {
  if (isMobile.value && (view.value === 'dm' || view.value === 'group')) {
    detailsTab.value = 'members'
    showDetails.value = true
    return
  }
  if (view.value === 'dm' && activeDM.value) { showUserProfile.value = activeDM.value.id; return }
  if (view.value === 'group' && activeGroup.value) showEditGroup.value = true
}

/** A DM has no member list of its own — synthesise the two people in it. */
const detailsMembers = computed(() => {
  if (view.value === 'group' && activeGroup.value) return activeGroup.value.members
  if (view.value === 'dm' && activeDM.value) {
    const me = authUser.value
    const f = apiFriends.value.find(x => x.id === activeDM.value!.id)
    return [
      { id: activeDM.value.id, username: f?.username ?? activeDM.value.name,
        displayName: activeDM.value.name, avatar: activeDM.value.avatar, status: activeDM.value.status },
      { id: me?.id ?? 'me', username: me?.username ?? 'you',
        displayName: me?.displayName || me?.username, avatar: myAvatar.value, status: chosenStatus.value },
    ]
  }
  return []
})

// Leaving the conversation must not strand you on the details of a chat you
// are no longer in.
// By id: a group's row is a new object every time the list is loaded again.
watch([() => activeDM.value?.id, () => activeGroup.value?.id], () => { showDetails.value = false })

// ── Computed ───────────────────────────────────────────────────────────────
// groupedChannels / activeChannel / activeServer are all computeds off
// useServers now (destructured at the top of this file); the four local copies
// that filtered the mock arrays are gone.

/**
 * `groupedChannels` with the one thing the state layer has no business
 * knowing about folded in: whether each category is folded shut on THIS
 * device.
 *
 * Every row is handed to the template whatever the fold says, because the
 * fold is an ANIMATION now (see `.ch-fold` in this file's stylesheet) and a
 * row that is not rendered cannot be animated away. `rowFolded` below is what
 * decides which of them collapse to zero height; this computed only decides
 * which groups exist and whether each one is shut.
 *
 * The leading uncategorised group is dropped when it has no channels: it
 * renders no header (an "Uncategorised" label over every server's #general
 * would be noise), so with no rows there is nothing left but a hover target
 * and 4px of margin. It comes back for the duration of a drag, where it is
 * the only visible thing saying "you can put this outside every category" —
 * see `dragChannelId`. Every *category* group survives empty regardless — an
 * empty category still has to be visible to be renamed, deleted, or filled.
 */
/** useServers keys its collapse map `${serverId}:${categoryId}`. Spelling that
 *  format out once here keeps the two readers below from drifting from each
 *  other, and from `toggleCategory`, which is handed the same two ids to
 *  write it back. */
const isCategoryCollapsed = (serverId: string, categoryId: string) =>
  !!collapsedCategories.value[`${serverId}:${categoryId}`]

interface SidebarGroup {
  /** v-for key. Categories are keyed by id; the headerless group is a
   *  constant, and cannot collide — Mongo ids are hex. */
  key:       string
  category:  Category | null
  collapsed: boolean
  text:      Channel[]
  voice:     Channel[]
}
const sidebarGroups = computed<SidebarGroup[]>(() =>
  groupedChannels.value
    .map(g => ({
      key:       g.category?.id ?? 'uncategorised',
      category:  g.category,
      collapsed: !!g.category && isCategoryCollapsed(g.category.serverId, g.category.id),
      text:      g.text,
      voice:     g.voice,
    }))
    .filter(g =>
      g.category !== null || g.text.length > 0 || g.voice.length > 0 || !!dragChannelId.value)
)

/**
 * Which rows a shut category folds away, and which it keeps.
 *
 * A collapsed category is not emptied. It keeps showing the channel you are
 * currently reading and anything with an unread badge, which is what Discord
 * does and for two concrete reasons: hiding the channel on screen leaves the
 * sidebar with nothing highlighted while its messages are right there, and
 * hiding an unread one throws away the only notice that it has traffic — the
 * badge exists to be seen, and folding a category is a request for less
 * clutter, not for less news.
 *
 * Phrased as "is this one folded" rather than "does this one survive" because
 * that is the direction the class binding needs, and inverting it at the call
 * site is how a `v-if` and a class drift apart.
 */
const rowFolded = (g: SidebarGroup, c: Channel) =>
  c.id !== activeChannelId.value && (
    (g.collapsed && !shownUnread(c))
    // Hide Muted Channels, on the server menu. The open channel stays.
    || (hidesMuted(c.serverId) && channelMuted(c)))

/** A channel's unread as the sidebar shows it: none while muted. */
const shownUnread = (c: Channel): number => (channelMuted(c) ? 0 : unreadChannels.value[c.id] ?? 0)

/** Fold/unfold from a category header. A no-op on the headerless
 *  uncategorised group, which has nothing to fold and no header to click. */
const toggleGroup = (g: SidebarGroup) => {
  if (g.category) toggleCategory(g.category.serverId, g.category.id)
}

/**
 * v-fold: a row glides shut or open when its folded state changes, instead of
 * jumping (owner-approved N-06). Runs after the class has flipped, so it
 * measures the row's content rather than the row. First render never animates.
 */
const vFold: Directive<HTMLElement, boolean> = {
  updated(el, b) {
    if (b.value === b.oldValue) return
    const inner = el.firstElementChild as HTMLElement | null
    const h = inner?.scrollHeight ?? 0
    // Toggled again mid-glide: carry on from the height it has now, before the
    // running glide is cancelled, rather than jumping back to the start.
    const now = el.getBoundingClientRect().height
    const running = el.getAnimations().length > 0
    el.getAnimations().forEach(a => a.cancel())
    inner?.getAnimations().forEach(a => a.cancel())
    // layout glide: category fold (owner-approved N-06)
    glideHeight(el, running ? now : (b.value ? h : 0), b.value ? 0 : h, { duration: 350, easing: EASE_CONTENT })
    if (inner) tweenAnimate(inner, b.value
      ? [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(2px)' }]
      : [{ opacity: 0, filter: 'blur(2px)' }, { opacity: 1, filter: 'blur(0px)' }],
    { duration: 350, easing: EASE_CONTENT, fill: b.value ? 'forwards' : 'none' })
  },
}

/**
 * A voice channel folded down to faces. The people in a channel are rows by
 * default (the owner, 2026-12-07: "like the old times"); the chevron on the
 * row folds them into the avatar group, remembered per channel on this device.
 */
const voiceFolded = (cid: string): boolean => !!collapsedVoice.value[cid]

/**
 * The faces (and the room's LIVE) arriving on a voice row as its list folds
 * away: the slide spring a newcomer joins the group on (N-08), so the people
 * read as moving up into the row. Opening fades them in 140ms while the list
 * unfolds below.
 */
const facesIn = (el: Element, done: () => void) => {
  // Let go once it lands, as VoiceOccupantList's rows do.
  const a = springAnimate(el, [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.slide)
  a.finished.then(() => { a.cancel(); done() }, done)
}
const facesOut = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}

/**
 * v-drawer-glide: the chat column eases narrower as the member list slides in,
 * and wider as it leaves (owner-approved N-07). CSS moves the panel itself
 * (transform and shadow on --dur-drawer / --ease-drawer); this animates only
 * the width it takes from the chat, on the same curves. Measures only when the
 * open state changes, so ordinary re-renders of the view cost nothing. The
 * phone sheet keeps its own slide.
 */
const DRAWER_IN = { duration: 400, easing: 'cubic-bezier(.34, 1.2, .64, 1)' }
const DRAWER_OUT = { duration: 160, easing: 'cubic-bezier(.4, 0, 1, 1)' }
const drawerFrom = new WeakMap<HTMLElement, number>()
const drawerGlide = new WeakMap<HTMLElement, Animation>()
const vDrawerGlide: Directive<HTMLElement, boolean> = {
  beforeUpdate(el, b) {
    if (b.value !== b.oldValue) drawerFrom.set(el, el.getBoundingClientRect().width)
  },
  updated(el, b) {
    if (b.value === b.oldValue || el.closest('.shell.mobile')) return
    drawerGlide.get(el)?.cancel()
    const to = el.getBoundingClientRect().width
    const from = drawerFrom.get(el) ?? (b.value ? 0 : to)
    if (from === to) return
    // layout glide: member list (owner-approved N-07)
    drawerGlide.set(el, glideWidth(el, from, to, b.value ? DRAWER_IN : DRAWER_OUT))
  },
}

/**
 * Dragging a channel between categories.
 *
 * HTML5 drag-and-drop, not a library and not a bespoke pointer-event rig:
 * this list needs "pick a row up, drop it on a header", which the platform
 * already does, including the drag image and the Escape-to-cancel that a
 * hand-rolled version would have to reinvent.
 *
 * Two refs rather than one, because "a drag is happening" and "where it would
 * land" answer different questions: the first decides whether the drop strip
 * exists at all, the second which group is lit. `dropCategory` is `null` for
 * the uncategorised group, the same spelling `moveChannel` takes, so nothing
 * has to translate between them.
 *
 * `dragChannelId` is deliberately the source of truth for WHAT is moving,
 * never the id on the dataTransfer: that payload exists only because Firefox
 * refuses to start a drag without one, and reading it back would let a drop
 * from another window move a channel in this one.
 */
const dragChannelId = ref<string | null>(null)
const dropCategory  = ref<string | null>(null)
/**
 * Where in the destination list the row would land — the id it should sit
 * BEFORE, or null for the end of that list.
 *
 * An id rather than an index, because the list can be re-sorted between the
 * dragover that set it and the drop that reads it: an index would then name a
 * different row, and the channel would land somewhere nobody pointed at.
 */
const dropBeforeId = ref<string | null>(null)

/** May this viewer rearrange the sidebar here? */
const canManageChannels = computed(() => canInServer(activeServerId.value, 'ManageChannels'))

const onChannelDragStart = (e: DragEvent, ch: Channel) => {
  // ManageChannels, not ownership. This used to be an ownership check because
  // channel edits were owner-only; they are a permission now, and leaving the
  // fence on ownership would deny the drag to every moderator who can rename
  // the very same channel from its context menu.
  if (!canManageChannels.value) { e.preventDefault(); return }
  dragChannelId.value = ch.id
  // Start lit on the group it is already in, so the indicator says something
  // true from the first frame rather than flashing "uncategorised" until the
  // first dragover lands.
  dropCategory.value  = ch.category ?? null
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', ch.id)
  }
}

const endChannelDrag = () => { dragChannelId.value = null; dropBeforeId.value = null }

/*
 * Dragging a PERSON onto a voice channel (desktop; a phone uses Move To).
 *
 * Kept apart from the channel drag above: a person drag never sets
 * `dragChannelId` and carries MEMBER_DRAG_TYPE only, so the channel handlers
 * ignore it, and the handlers below ignore a channel drag. Who is being dragged
 * lives in a ref because a browser hides drag data during dragover.
 */
const dragMember = ref<{ userId: string; name: string; fromChannelId: string } | null>(null)
const memberDropOn = ref<string | null>(null)

/** Draggable only when you may move them, and never on a phone. */
const canDragMember = (channelId: string, o: { id: string }): boolean => {
  if (noPushToTalkKey.value || o.id === authUser.value?.id) return false
  const sid = serverOfChannel(channelId)
  return !!sid && canInChannel(sid, channelId, 'MoveMembers') && !!voiceModerationFor(sid, o.id)?.canMove
}
const onMemberDragStart = (e: DragEvent, channelId: string, o: { id: string; name: string }) => {
  dragMember.value = { userId: o.id, name: o.name, fromChannelId: channelId }
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(MEMBER_DRAG_TYPE, o.id)
  }
}
const endMemberDrag = () => { dragMember.value = null; memberDropOn.value = null }

const memberDrop = (e: DragEvent, ch: Channel): string | null => {
  const sid = serverOfChannel(ch.id)
  if (!sid || !canMoveInto(ch, perm => canInChannel(sid, ch.id, perm))) return null
  return memberDropTarget(Array.from(e.dataTransfer?.types ?? []), { channelId: ch.id, type: ch.type }, dragMember.value)
}

/** True when this dragover belongs to a person drag, valid here or not. */
const onMemberDragOver = (e: DragEvent, ch: Channel): boolean => {
  if (memberDragIsStale(Array.from(e.dataTransfer?.types ?? []), dragMember.value)) endMemberDrag()
  if (!dragMember.value) return false
  if (memberDrop(e, ch)) {
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    memberDropOn.value = ch.id
  }
  return true
}
/** Leaving for something inside the same target is not leaving it. */
const onMemberDragLeave = (e: DragEvent, ch: Channel) => {
  if (memberDropOn.value !== ch.id) return
  if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return
  memberDropOn.value = null
}
const onMemberDrop = (e: DragEvent, ch: Channel) => {
  const dest = memberDrop(e, ch)
  const dragged = dragMember.value
  if (!dest || !dragged) return
  e.preventDefault()
  e.stopPropagation()
  endMemberDrag()
  const sid = serverOfChannel(ch.id)
  if (sid) void moveVoiceMember(sid, { id: dragged.userId, name: dragged.name }, dest)
}

/**
 * Dragging over a ROW rather than over the group as a whole.
 *
 * The half of the row the pointer is in decides whether the dragged channel
 * lands before or after it — the convention every list-reordering UI uses, and
 * the reason a drop near a boundary feels predictable instead of arbitrary.
 * Stops propagation so the group handler underneath does not immediately
 * overwrite the insertion point with "somewhere in this category".
 */
const onChannelRowDragOver = (e: DragEvent, row: Channel, group: string | null) => {
  const draggedId = dragChannelId.value
  if (!draggedId) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropCategory.value = group

  // Text and voice are separate lists that never interleave, so a text channel
  // held over a voice row has no insertion point there. Falling through would
  // draw a line in a list the drop cannot use, and the drop would then append
  // somewhere else — a marker that lies about where the row will land.
  const dragged = channelsByServer.value[activeServerId.value ?? '']?.find(c => c.id === draggedId)
  if (!dragged || dragged.type !== row.type) { dropBeforeId.value = null; return }

  // A row cannot be dropped relative to itself; leaving the previous marker up
  // would draw an insertion line the drop would then ignore.
  if (row.id === draggedId) { dropBeforeId.value = null; return }
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  dropBeforeId.value = (e.clientY - box.top) < box.height / 2 ? row.id : nextRowIdAfter(row, group)
}

/** The row following `row` in its own bucket, or null when it is the last. */
const nextRowIdAfter = (row: Channel, group: string | null): string | null => {
  const bucket = (channelsByServer.value[activeServerId.value ?? ''] ?? [])
    .filter(c => (c.category ?? null) === group && c.type === row.type)
  const i = bucket.findIndex(c => c.id === row.id)
  return i >= 0 && i + 1 < bucket.length ? bucket[i + 1].id : null
}

/** `category` is the group under the pointer — `null` for "outside every
 *  category", which `.sb-body` supplies for anything not over a group. */
const onChannelDragOver = (e: DragEvent, category: string | null) => {
  // Not our drag. Leaving preventDefault uncalled is what tells the browser
  // this is not a drop target, so a file dragged over the sidebar still gets
  // the browser's own refusal rather than being silently swallowed.
  if (!dragChannelId.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropCategory.value = category
}

const onChannelDrop = async (e: DragEvent, category: string | null) => {
  const cid = dragChannelId.value
  if (!cid) return
  e.preventDefault()
  const sid = activeServerId.value
  const before = dropBeforeId.value
  // Cleared before the request, not after: the row is going to move
  // optimistically anyway, and leaving the drag state up would keep a drop
  // strip and a lit group on screen until the server answered.
  endChannelDrag()
  if (!sid || !canManageChannels.value) return

  const channel = channelsByServer.value[sid]?.find(c => c.id === cid)
  if (!channel) return
  const movedCategory = (channel.category ?? null) !== category

  try {
    /*
     * Category first, order second, and they are two requests on purpose.
     *
     * The reorder endpoint validates the destination list against the channels
     * that are actually IN it, so it can only place the dragged channel once
     * the move has put it there. Doing them the other way round would send an
     * order naming a channel the destination does not yet contain, and the
     * server would rightly refuse it as stale.
     */
    if (movedCategory) await moveChannel(sid, cid, category)
    if (unmounted) return

    // No insertion point means the drop landed on the group's empty space
    // rather than on a row. A cross-category move already appends, so there is
    // nothing left to say; within one category it means "leave it alone".
    if (before === null && !movedCategory) return

    const bucket = (channelsByServer.value[sid] ?? [])
      .filter(c => (c.category ?? null) === category && c.type === channel.type)
      .map(c => c.id)
    // placeBefore appends when the marker names a row that has since gone —
    // where a drop with no target lands anyway.
    await reorderChannels(sid, category, channel.type as 'text' | 'voice', placeBefore(bucket, cid, before))
  } catch (err: any) {
    console.error('[onChannelDrop]', err)
    // moveChannel and reorderChannels each roll their own change back; this is
    // the only thing that says why. Same message source as the context menu's
    // Move to Category, so "That category does not belong to this server"
    // reads identically however the move was started.
    showToast(err?.message || 'Couldn’t move that channel')
  }
}

/**
 * Dragging a category header to reorder the categories.
 *
 * The same platform drag channels use (see dragChannelId). "Above or below
 * this one" is the half of the category's group the pointer is over, so a
 * drop low on a tall category puts the dragged one after it.
 *
 * Nothing reflows while one is held. Folding every category to its header,
 * the way Discord does, was tried and measured: with the list reflowing under
 * a held drag, Chromium ended it without ever firing `drop`, so the drop line
 * showed and letting go did nothing. A still list is also simply a better
 * target — nothing moves out from under the pointer.
 *
 * `categoryDropBefore` is the category it would land above, `null` for after
 * the last one, and `undefined` while there is nowhere useful to drop — over
 * its own slot, say, where the order would not change and no line is drawn.
 * An id rather than an index for the same reason as dropBeforeId.
 */
const dragCategoryId     = ref<string | null>(null)
const categoryDropBefore = ref<string | null | undefined>(undefined)

/** The active server's categories in sidebar order — activeCategories is already position-sorted. */
const categoryIds = () => activeCategories.value.map(c => c.id)

const onCategoryDragStart = (e: DragEvent, category: Category) => {
  if (!canManageChannels.value) { e.preventDefault(); return }
  dragCategoryId.value = category.id
  categoryDropBefore.value = undefined
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    // Firefox starts no drag without a payload. Never read back, for the
    // reason given at dragChannelId.
    e.dataTransfer.setData('text/plain', category.id)
  }
}

const endCategoryDrag = () => { dragCategoryId.value = null; categoryDropBefore.value = undefined }

/** Where the drop would land, or undefined when it would change nothing. */
const usefulCategoryDrop = (before: string | null): string | null | undefined => {
  const ids = categoryIds()
  const next = placeBefore(ids, dragCategoryId.value!, before)
  return next.some((id, i) => id !== ids[i]) ? before : undefined
}

const onCategoryDragOver = (e: DragEvent, group: SidebarGroup) => {
  if (!dragCategoryId.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  const ids = categoryIds()
  let before: string | null
  // The headerless group always renders above every category, so anything
  // dropped on it goes first.
  if (!group.category) before = ids[0] ?? null
  else {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const i = ids.indexOf(group.category.id)
    before = (e.clientY - box.top) < box.height / 2 ? group.category.id : (ids[i + 1] ?? null)
  }
  categoryDropBefore.value = usefulCategoryDrop(before)
}

/**
 * The sidebar body, outside every group: the end of the list, but only below
 * the last group. The gaps between groups reach here too, and treating those
 * as "the end" would flash the marker to the bottom as the pointer crossed
 * from one header to the next — so there the last answer is kept.
 */
const onCategoryDragOverBody = (e: DragEvent) => {
  if (!dragCategoryId.value) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  const groups = (e.currentTarget as HTMLElement).querySelectorAll('.ch-group')
  const last = groups[groups.length - 1] as HTMLElement | undefined
  if (last && e.clientY < last.getBoundingClientRect().bottom) return
  categoryDropBefore.value = usefulCategoryDrop(null)
}

const onCategoryDrop = async (e: DragEvent) => {
  const moved = dragCategoryId.value
  if (!moved) return
  e.preventDefault()
  const before = categoryDropBefore.value
  // Cleared before the request: the order changes optimistically anyway.
  endCategoryDrag()
  const sid = activeServerId.value
  if (!sid || before === undefined || !canManageChannels.value) return
  await saveCategoryOrder(sid, placeBefore(categoryIds(), moved, before))
}

/** The category menu's Move Up / Move Down — the keyboard and touch path. */
const moveCategoryBy = (category: { id: string }, dir: -1 | 1) => {
  const sid = activeServerId.value
  if (sid) saveCategoryOrder(sid, nudge(categoryIds(), category.id, dir))
}

const saveCategoryOrder = async (sid: string, order: string[]) => {
  try { await reorderCategories(sid, order) }
  catch (err: any) {
    console.error('[reorderCategories]', err)
    // reorderCategories has already put the old order back; this says why.
    showToast(err?.message || 'Couldn’t move that category')
  }
}

const activeNow       = computed(() => apiFriends.value.filter(f => f.status === 'online' || f.status === 'idle'))
const filteredFriends = computed(() => {
  const q = friendSearch.value.trim().toLowerCase()
  return q
    ? apiFriends.value.filter(f =>
        (f.displayName || '').toLowerCase().includes(q) ||
        f.username.toLowerCase().includes(q)
      )
    : apiFriends.value
})
/**
 * The rows the Friends tab actually draws.
 *
 * The tab filter used to live inline in the `v-for`, with the empty state
 * guarding on `filteredFriends` instead — two expressions that had to agree
 * and did not. Friends who were all offline left the guard false and the
 * Online tab rendered nothing, with no empty state. One source, so the list
 * and the "is it empty" question can never disagree again.
 */
const shownFriends = computed(() =>
  friendsTab.value === 'online'
    ? filteredFriends.value.filter(f => f.status !== 'offline')
    : filteredFriends.value)

// Unified Direct Messages list — 1:1 DMs and group DMs share one list, sorted
// by most recent activity (Discord-style). Groups are not a separate section.
type Convo =
  | { kind: 'dm';    id: string; ts: number; dm: DM }
  | { kind: 'group'; id: string; ts: number; group: Group }
  /** A server's own messages to you (serverNotices.ts). */
  | { kind: 'server'; id: string; ts: number; thread: NoticeThread }
const conversations = computed<Convo[]>(() => {
  const items: Convo[] = [
    ...dmsData.value.map(dm => ({ kind: 'dm' as const, id: dm.id, ts: dm.lastActiveAt ?? 0, dm })),
    ...groupsData.value.map(group => ({ kind: 'group' as const, id: group.id, ts: new Date(group.lastMessageAt).getTime() || 0, group })),
    ...noticeThreads.value.map(thread => ({ kind: 'server' as const, id: noticeConvId(thread.serverId), ts: thread.ts, thread })),
  ].filter(c => !hiddenIds.value.has(c.id))
  // Pinned float to the top; recency still orders within each group, so a
  // pinned conversation that just got a message rises among the pinned ones.
  return items.sort((a, b) =>
    (Number(isPinned(b.id)) - Number(isPinned(a.id))) || (b.ts - a.ts))
})

// ── Unread DMs, group chats and channels ────────────────────────────────────
// A count is only worth showing if it is still there after a reload, so "read"
// is a marker the server keeps (readSync.ts) and the counts come back with the
// lists (loadFriends, loadMyGroups, loadChannelCounts).
/** An answer can arrive after sign-out, and must not act for whoever signed in next. */
let unmounted = false
onBeforeUnmount(() => { unmounted = true })
const readSync = createReadSync((kind, id) => (
  kind === 'dm' ? api.markDMRead(id) : kind === 'group' ? api.markGroupRead(id) : api.markChannelRead(id)))
/** So a list asked for before a reading cannot bring the count back. */
const chatReads = createChatReads()
/** One message, one sound and one count, however often the wire hands it over. */
const firstSight = createSeenIds()
/**
 * The only way a DM or group chat becomes read. Every place that used to clear
 * the count by hand (opening it, the window coming back to it, "Mark as read"
 * on a notice) comes through here, so none of them can forget the server.
 */
const readConversation = (kind: 'dm' | 'group', id: string): void => {
  const row = kind === 'dm' ? dmsData.value.find(x => x.id === id) : groupsData.value.find(x => x.id === id)
  if (row) row.unread = undefined
  if (row && isGroupRow(row)) row.mentions = undefined
  chatReads.read(id)
  readSync.now(kind, id)
}
/** The only way a channel becomes read, for the same reason. */
const readChannel = (cid: string): void => {
  clearUnread(cid)
  clearAlert(cid)
  readSync.now('channel', cid)
}
/** Whether that conversation is on screen with the window in front: nothing arriving there is news. */
const lookingAt = (kind: ReadKind, id: string): boolean => {
  const c = onScreen()
  return appFocused.value && c?.kind === kind && c.id === id
}

/**
 * What the rail lists under the Skycord logo: the unread chats the sidebar
 * lists (a closed one stays closed), muted ones left out, newest first.
 */
const homeUnreadView = computed(() => homeUnread(
  conversations.value.map(c => c.kind === 'dm'
    ? { kind: 'dm' as const, id: c.id, ts: c.ts, unread: c.dm.unread, name: c.dm.name, avatar: c.dm.avatar, crop: c.dm.avatarCrop ?? null }
    : c.kind === 'server'
    ? { kind: 'server' as const, id: c.id, ts: c.ts, unread: c.thread.unread, name: c.thread.name, avatar: serverIconFor(c.thread.name, c.thread.icon), crop: c.thread.crop }
    : { kind: 'group' as const, id: c.id, ts: c.ts, unread: c.group.unread, name: groupDisplayName(c.group), avatar: c.group.avatar, crop: null }),
  isConvMuted,
))
const openHomeUnread = (u: { kind: 'dm' | 'group' | 'server'; id: string }): void => {
  joins.drop()
  if (u.kind === 'server') { openNotices(serverOfConv(u.id)); return }
  if (u.kind === 'dm') { const dm = dmsData.value.find(d => d.id === u.id); if (dm) void openDM(dm) }
  else { const g = groupsData.value.find(x => x.id === u.id); if (g) void openGroup(g) }
}
// The badge's own motion (UnreadBadge): a flat pop on 520/46, a quicker shrink
// out. Reduced motion drops the scale and keeps the fade (motion/dom.ts).
const onHomeUnreadEnter = (el: Element, done: () => void) => {
  springAnimate(el, [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.badge)
    .finished.then(done, done)
}
const onHomeUnreadLeave = (el: Element, done: () => void) => {
  tweenAnimate(el, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.5)', opacity: 0 }],
    { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.then(done, done)
}

/**
 * The message list currently on screen — the single answer to "which list?".
 *
 * There used to be three: this computed, `getMsgList()` next to the message
 * actions, and `liveList()` inside setupSocket. They had already drifted on
 * which channel id they trusted, so a socket edit and a local edit could land
 * in two different arrays. One function now, wrapped in one computed for the
 * template; every other caller calls the function.
 *
 * `activeChannelId` is nullable where the old mock ref was always a string, so
 * the server branch returns an empty list rather than reading `null`.
 */
const getMsgList = (): Message[] => {
  if (view.value === 'dm'     && activeDM.value)        return getDMMessages(activeDM.value.id)
  if (view.value === 'group'  && activeGroup.value)     return getGroupMsgs(activeGroup.value.id)
  if (view.value === 'server' && activeChannelId.value) return getChannelMessages(activeChannelId.value)
  return []
}

const currentMessages = computed<Message[]>(() => getMsgList())

// Members of the current chat — drives the @mention autocomplete in the composer.
const chatMembers = computed<{ id: string; name: string; username?: string; avatar?: string }[]>(() => {
  if (view.value === 'group' && activeGroup.value)
    return activeGroup.value.members.map(m => ({ id: m.id, name: m.displayName || m.username, username: m.username, avatar: m.avatar || avatarFor(m.username) }))
  if (view.value === 'dm' && activeDM.value)
    return [{ id: activeDM.value.id, name: activeDM.value.name, avatar: activeDM.value.avatar }]
  if (view.value === 'server')
    return [...activeMembers.value.online, ...activeMembers.value.offline]
      .map(m => ({ id: m.id, name: m.displayName || m.username, username: m.username, avatar: m.avatar || avatarFor(m.username) }))
  return []
})

// The roles the composer's @ list may offer: a server channel only (a DM or a
// group has no roles), those that allow mentions, or all of them for someone
// holding Mention @everyone. Presentation only: the server decides who is pinged.
const composerRoles = computed(() => {
  if (view.value !== 'server' || !activeServerId.value) return undefined
  return pingableRoles(
    serverRoles.rolesByServer.value[activeServerId.value],
    canInServer(activeServerId.value, 'MentionEveryone'),
  ).map(r => ({ name: r.name, color: r.color }))
})

// Who's typing in the current DM: the person it is with, or nobody
const currentTypers = computed(() => {
  if (view.value !== 'dm' || !activeDM.value) return []
  const name = typingIn(typingUsers.value, activeDM.value.id)
  return name === null ? [] : [name]
})

// ── API loaders ────────────────────────────────────────────────────────────
/**
 * Fold a batch of DM rows into the sidebar list. Strictly additive: nothing
 * here ever removes a conversation, which is the whole point. The list used to
 * be *rebuilt* from friends on every load, so unfriending someone deleted the
 * conversation from view while every message sat untouched in the database.
 * A DM leaves the sidebar only when the user hides it (`hiddenIds`).
 *
 * Two sources feed this — message history and the friends list — and they
 * arrive in either order, so a row already carrying a real last message must
 * not be flattened by the blank one a friend row supplies.
 *
 * `asked` comes with the message history only: what the rows showed when it was
 * asked for, to weigh its counts and lines against what has happened since.
 */
const mergeDMs = (incoming: DM[], asked?: {
  count: (id: string, now: number, server: number) => number
  activeAt: Map<string, number | undefined>
}) => {
  const byId = new Map(dmsData.value.map(d => [d.id, d]))
  for (const next of incoming) {
    let cur = byId.get(next.id)
    if (!cur) {
      dmsData.value.push(next)
      cur = dmsData.value[dmsData.value.length - 1]!
      byId.set(next.id, cur)
    } else {
      cur.name   = next.name
      cur.avatar = next.avatar
      cur.status = next.status
      // A friend row says nothing about a line. A line that landed here while the
      // list was on its way is newer than the list's; otherwise the list's is taken
      // whole, so its time never sits on an older text. (The server's list leaves
      // call lines out: "Call ended" shows until a reload.)
      if (asked && cur.lastActiveAt === asked.activeAt.get(next.id)) {
        copyLine(cur, next)
        cur.lastActiveAt = next.lastActiveAt
      }
    }
    // A friend row says nothing about counts, and must not clear one.
    if (!asked) continue
    const looking = lookingAt('dm', next.id)
    cur.unread = (looking ? 0 : asked.count(next.id, cur.unread ?? 0, next.unread ?? 0)) || undefined
    // The server still counts what is on screen: tell it, or a reload brings the count back.
    if (looking && next.unread) readConversation('dm', next.id)
  }
}

// Both lists are loaded again after a reconnect, so two requests can be out at once.
const friendsAnswer = createLatestAnswer()
const dmsAnswer = createLatestAnswer()
const groupsAnswer = createLatestAnswer()

/** `quiet` is for loading again behind a list that is already there. */
const loadFriends = async (quiet = false) => {
  if (!quiet) apiLoading.value = true
  const latest = friendsAnswer()
  try {
    // Prefs ride along with the boot fetch so the sidebar can order itself
    // without visibly reshuffling after first paint — but they are NOT allowed
    // to break it. Bundling this into the Promise.all made a failed prefs call
    // reject the whole thing, which wiped the friends list and with it every DM
    // (the DM list is rebuilt from friends). Pin/mute are a nicety; the
    // conversation list is the app. Worst case here is an unsorted sidebar.
    const [fr, pnd] = await Promise.all([getFriends(), getPending()])
    if (unmounted || !latest()) return
    api.getConvPrefs()
      .then(cp => { if (!unmounted) setAllConvPrefs(cp.prefs || {}) })
      .catch(e => console.warn('[prefs] pin/mute unavailable — sidebar unsorted', e))
    apiFriends.value = fr.friends.map((f: any) => ({
      id:            f._id?.toString() || f.id,
      username:      f.username,
      displayName:   f.displayName,
      discriminator: f.discriminator,
      avatar:        f.avatar,
      status:        f.status || 'offline',
    }))
    // Conversations you've actually had, whoever you're friends with now.
    // Detached like prefs above: if this fails you lose history-only DMs for
    // the session, not the whole sidebar.
    const asked = {
      count: chatReads.asked(dmsData.value),
      activeAt: new Map(dmsData.value.map(d => [d.id, d.lastActiveAt])),
    }
    const latestDMs = dmsAnswer()
    api.getMyDMs()
      .then(({ dms }) => {
        if (unmounted || !latestDMs()) return
        mergeDMs(dms.map(d => ({
          id:       d.id,
          name:     d.displayName || d.username,
          avatar:   avatarFor(d.username, d.avatar),
          status:   d.status as any,
          lastMsg:  previewText({ content: d.lastMessage, summary: d.lastAttachments }),
          lastAuthorId: d.lastAuthorId ?? null,
          lastActiveAt: d.lastMessageAt ? +new Date(d.lastMessageAt) : 0,
          unread:   d.unread && d.unread > 0 ? d.unread : undefined,
        })), asked)
      })
      .catch(e => console.warn('[dms] history unavailable — showing friends only', e))

    // Friends get a row too, so you can start a conversation that doesn't
    // exist yet. Additive only — never a source of removal.
    mergeDMs(apiFriends.value.map(f => ({
      id:      f.id,
      name:    f.displayName || f.username,
      avatar:  avatarFor(f.username, f.avatar),
      status:  f.status as any,
      lastMsg: '',
    })))
    pendingReqs.value = pnd.requests
  } catch (e) {
    console.error('[loadFriends]', e)
  } finally {
    if (!quiet) apiLoading.value = false
  }
}

/*
 * A conversation's newest page, and opening one (load, then keep the store
 * inside its memory limit). One sequence for DMs, groups and channels: see
 * historyLoad.ts. Reply previews arrive resolved from the server, so nothing
 * is patched up here after a load.
 */
const fetchHistory = (c: { kind: ConvKind; id: string }, cursor: HistoryCursor): Promise<HistoryPage> =>
  c.kind === 'dm'      ? fetchDMMessages(c.id, cursor)
  : c.kind === 'group' ? fetchGroupMessages(c.id, cursor)
  : getChannelMessagesApi(activeServerId.value!, c.id, cursor)
const toClient = (p: HistoryPage) => p.messages.map(m => toClientMessage(m, authUser.value?.id))

// Where each conversation was left scrolled up. Here rather than in MessageList,
// which is gone while Friends or Discover is on screen; gone at sign-out.
const scrollMemory = createScrollMemory()
/** A conversation's name in that memory. */
const convId = (c: { kind: ConvKind; id: string }) => `${c.kind}:${c.id}`
const history = createHistoryLoad({
  fetchNewest: async (c) => {
    const page = await fetchHistory(c, {})
    return { messages: toClient(page), hasOlder: !!page.hasOlder }
  },
  fetchAround: async (c, id) => {
    const page = await fetchHistory(c, { around: id })
    return { messages: toClient(page), hasOlder: !!page.hasOlder, hasNewer: !!page.hasNewer }
  },
  spotOf: c => scrollMemory.spotOf(convId(c))?.id ?? null,
  forgetSpot: c => scrollMemory.leave(convId(c), null),
  setWindow,
  clear: c => (c.kind === 'dm' ? initDM : c.kind === 'group' ? initGroup : initChannel)(c.id, []),
  touch: touchConversation,
  evict,
  scrollToBottom: () => { msgListRef.value?.scrollToBottom() },
  // Read when a load lands, by which time activeConv (declared below) exists.
  onScreen: () => activeConv.value,
})
const loadingMsgs = history.loading

// ── Group helpers ──────────────────────────────────────────────────────────
const groupDisplayName = (g: Group) =>
  g.name ?? g.members.map(m => m.displayName || m.username).slice(0, 3).join(', ')

// Normalize a raw API/socket group payload into the client Group shape.
const toGroup = (g: any): Group => ({
  id:            g.id,
  name:          g.name ?? null,
  avatar:        g.avatar ?? null,
  owner:         g.owner,
  memberCount:   g.memberCount,
  members:       g.members || [],
  lastMessageAt: g.lastMessageAt || new Date().toISOString(),
})

const loadMyGroups = async () => {
  const count = chatReads.asked(groupsData.value)
  const before = groupsData.value.map(g => ({ id: g.id, lastMessageAt: g.lastMessageAt }))
  const mentioned = chatReads.asked(groupsData.value.map(g => ({ id: g.id, unread: g.mentions })))
  const latest = groupsAnswer()
  try {
    const data = await getMyGroups()
    if (unmounted || !latest()) return
    // The counts and the last line are added here and not in toGroup: a
    // group:updated goes through toGroup too, and it carries neither, so it
    // must not be able to erase them.
    const listed: Group[] = data.groups.map(g => ({
      ...toGroup(g),
      lastMsg: previewText({ content: g.lastMessage, summary: g.lastAttachments }),
      lastAuthorId: g.lastAuthorId ?? null,
      lastAuthorName: g.lastAuthorName ?? null,
      lastSystem: g.lastSystem ?? null,
      unread: g.unread,
      mentions: g.mentions,
    }))
    groupsData.value = mergeGroups(before, groupsData.value, listed,
      (id, now, server) => lookingAt('group', id) ? 0 : count(id, now, server), mentioned)
    // The open group's header reads its own copy of the row.
    const open = groupsData.value.find(g => g.id === activeGroup.value?.id)
    if (open) activeGroup.value = open
    // The server still counts what is on screen: tell it, or a reload brings the count back.
    for (const g of data.groups) if (g.unread && lookingAt('group', g.id)) readConversation('group', g.id)
  } catch (e) { console.error('[loadMyGroups]', e) }
}

// Declared here (a sibling of the other loaders) rather than beside the socket
// handlers below that call it: setupSocket() only runs on mount, by which
// point this const is long since defined, but a definition placed after the
// call site would read as forward-referencing something that isn't hoisted.
// A channel's history is read through its server, so there is none without one.
const loadChannelHistory = async (channelId: string) => {
  if (!activeServerId.value) return
  await history.load({ kind: 'channel', id: channelId })
}

/** The conversation on screen, as the message store and the history API name it. */
const activeConv = computed<{ kind: ConvKind; id: string } | null>(() => {
  if (view.value === 'dm'     && activeDM.value)        return { kind: 'dm',      id: activeDM.value.id }
  if (view.value === 'group'  && activeGroup.value)     return { kind: 'group',   id: activeGroup.value.id }
  if (view.value === 'server' && activeChannelId.value) return { kind: 'channel', id: activeChannelId.value }
  return null
})
/** Where the on-screen window sits in its history — MessageList's edges and bar. */
const activeWindow = computed(() =>
  activeConv.value ? windowOf(activeConv.value.kind, activeConv.value.id) : null)
const sameConv = (c: { kind: ConvKind; id: string }) =>
  activeConv.value?.kind === c.kind && activeConv.value.id === c.id

/** The next older page, above what is on screen. MessageList asks near the top. */
const loadOlderMessages = async () => {
  const c = activeConv.value
  if (!c || loadingOlder.value || !windowOf(c.kind, c.id).hasOlder) return
  const first = getMsgList().find(m => m.dbId)
  if (!first?.dbId) return
  loadingOlder.value = true
  try {
    const page = await fetchHistory(c, { before: first.dbId })
    // The view may have moved on while the page was in flight, or left and come
    // back to a list loaded afresh, which this page would not join.
    if (!unmounted && sameConv(c) && getMsgList().find(m => m.dbId)?.dbId === first.dbId) prependOlder(c.kind, c.id, toClient(page), page.hasOlder)
  } catch (e) { console.error('[loadOlderMessages]', e) }
  finally { loadingOlder.value = false }
}

/** The next newer page, below a window that is back in history. */
const loadNewerMessages = async () => {
  const c = activeConv.value
  if (!c || loadingNewer.value || windowOf(c.kind, c.id).live) return
  const last = [...getMsgList()].reverse().find(m => m.dbId)
  if (!last?.dbId) return
  loadingNewer.value = true
  try {
    const page = await fetchHistory(c, { after: last.dbId })
    // As for an older page: only onto the list it was asked for.
    if (!unmounted && sameConv(c) && [...getMsgList()].reverse().find(m => m.dbId)?.dbId === last.dbId) appendNewer(c.kind, c.id, toClient(page), page.hasNewer)
  } catch (e) { console.error('[loadNewerMessages]', e) }
  finally { loadingNewer.value = false }
}

/**
 * After the connection was lost, or let go in the background, and is back: pull
 * in what a conversation missed, merged into what is already on screen
 * (mergeCaughtUp keeps the order). Gentler than jumpToPresent — no skeleton, no
 * jump to the bottom for someone reading up the page.
 *
 * `anchors` is catchUpAnchors' answer, taken before anything can arrive over
 * the new socket: read after, it could be a message that came live, and
 * everything between would be skipped.
 */
const catchUpConversation = (c: { kind: ConvKind; id: string }, anchors: readonly string[]) => catchUp(anchors, {
  onScreen: () => !unmounted && sameConv(c),
  loading: () => history.loading.value,
  has: id => getMsgList().some(m => m.dbId === id),
  live: () => windowOf(c.kind, c.id).live,
  fetchAfter: async after => {
    const page = await fetchHistory(c, { after })
    return { messages: toClient(page), hasNewer: !!page.hasNewer }
  },
  // The list is read again here: a message may have come over the new socket meanwhile.
  merge: page => setWindow(c.kind, c.id, mergeCaughtUp(getMsgList(), page.messages),
    { hasOlder: windowOf(c.kind, c.id).hasOlder, hasNewer: page.hasNewer }),
  jumpToPresent,
})

/** Back to the newest messages: reload the conversation, whatever spot was left in it. */
const jumpToPresent = async () => {
  const c = activeConv.value
  if (c) await history.load(c, { latest: true })
}

const openGroup = async (group: Group) => {
  joins.drop()
  if (!groupsData.value.find(g => g.id === group.id)) groupsData.value.unshift(group)
  activeGroup.value = group
  activeDM.value    = null
  view.value        = 'group'
  mobileNav.openConversation()   // no-op on desktop; pushes the screen on a phone
  // Members shown by default on desktop, where it's a side panel sitting next
  // to the chat like Discord's. NOT on mobile: the same flag renders a sheet
  // over the conversation, so defaulting it open meant every group you opened
  // greeted you with the member list and an "Invite to Group DM" button
  // covering the messages you came to read.
  membersOpen.value = !isMobile.value
  await history.open({ kind: 'group', id: group.id })
}

/**
 * Open a text channel from the sidebar. Voice channels go through
 * `joinVoiceChannel` instead — they are a place you talk, not a place the
 * message pane can point at — so this stays text-only and the guard below
 * keeps a voice channel harmless if one ever reaches it (the create-channel
 * flow calls straight in here with whatever was just made).
 */
const NO_ACCESS = "You don't have access to that channel"
const selectChannel = async (ch: Channel) => {
  if (ch.type !== 'text') return
  if (ch.locked) { showToast(NO_ACCESS); return }
  joins.drop()
  // A phone's server list can be tapped before the view has followed it.
  if (isMobile.value) view.value = 'server'
  // Push to the conversation screen, same as openDM/openGroup/openFriends.
  // A no-op on desktop. This was missing because until the rail came back a
  // channel could not be tapped on a phone at all, so opening one loaded the
  // messages behind a list screen that never got out of the way.
  mobileNav.openConversation()
  openChannel(ch.id)
  if (activeServerId.value) await history.open({ kind: 'channel', id: ch.id })
}

// CreateChannelModal's `created` emit — select the channel the user just
// made instead of leaving them staring at the sidebar. upsertChannel has
// already put it in state (the modal calls it before emitting), so this is
// purely local: no request, and selectChannel's own text-only guard keeps a
// freshly created voice channel a harmless no-op here. That's UNLIKE clicking
// a voice channel's own sidebar row, which goes through `joinVoiceChannel`
// and actually joins the call — this code path only ever reaches
// `selectChannel`, never `joinVoiceChannel`, for a channel just created here.
const handleChannelCreated = (channel: WireChannel) => {
  // Unfold the category it landed in, if the `+` that opened the modal
  // belonged to a folded one. A collapsed group keeps showing its active and
  // unread rows, and selectChannel below makes a new TEXT channel active — but
  // a new voice channel is neither, so without this the owner clicks `+`,
  // names a voice channel, and watches the sidebar not change.
  if (channel.category && isCategoryCollapsed(channel.server, channel.category)) {
    toggleCategory(channel.server, channel.category)
  }
  selectChannel({ id: channel.id, name: channel.name, type: channel.type, serverId: channel.server, position: channel.position, category: channel.category })
}

const handleNewDMCreate = async (ids: string[]) => {
  showNewDM.value = false
  if (ids.length === 1) {
    const f = apiFriends.value.find(x => x.id === ids[0])
    if (f) openDM({ id: f.id, name: f.displayName || f.username, avatar: avatarFor(f.username, f.avatar), status: f.status as any, lastMsg: '' })
    return
  }
  try {
    const res = await createGroup(ids)
    const group = toGroup(res.group)
    await openGroup(group)
    subscribeGroup(group.id)
  } catch (e) { console.error('[handleNewDMCreate]', e) }
}

// Modal callbacks — Edit Group (rename/avatar) and Invite (add members) both
// return the freshly-shaped group; merge it into local state.
const handleGroupUpdated = (raw: any) => {
  const group = toGroup(raw)
  const idx = groupsData.value.findIndex(g => g.id === group.id)
  if (idx !== -1) groupsData.value[idx] = { ...groupsData.value[idx], ...group }
  else groupsData.value.unshift(group)
  if (activeGroup.value?.id === group.id) activeGroup.value = group
}

const handleGroupJoined = async (rawGroup: any) => {
  const group = toGroup(rawGroup)
  if (!groupsData.value.find(g => g.id === group.id)) groupsData.value.unshift(group)
  subscribeGroup(group.id)
  await openGroup(group)
}

// Fires from either ServerInviteCard: the one embedded in a message
// (@serverJoined, routed through MessageList) or the one shown in the modal
// below for a directly-opened /join/<code> link. Either way the card already
// folded the response into state via receiveDetail, so this is exactly
// onServerCreated's path — enterServer finds the server cached and makes no
// second request.
const handleServerJoined = async (
  server: any, channel?: { id: string; name: string } | null,
) => {
  joins.drop()   // before this takes its own claim
  joinPromptCode.value = null   // close the direct-link modal, if that's how we got here
  if (!channel) { await onServerCreated(server.id); return }
  const stillWanted = claimCall()
  const done = joins.begin(channel.id, stillWanted)
  // Bound for a room, the text channel shown on the way in is only passed by.
  await whileStageComes(async () => {
    await onServerCreated(server.id)
    if (unmounted || !stillWanted()) return
    // An invite to a voice channel does not merely deliver you to the server —
    // it delivers you to the room. Resolved against the freshly-cached channel
    // list rather than trusting the id blind: joinVoiceChannel needs the whole
    // Channel object, and the list has just been written by receiveDetail.
    const ch = channelsByServer.value[server.id]?.find(c => c.id === channel.id)
    // Gone between the preview and now, or somehow not in the payload. The join
    // itself succeeded, so this stays silent rather than throwing an error at
    // someone who did land where the link's primary promise said.
    if (ch) joinVoiceChannel(ch)
  }).finally(done)
}

const doLeaveGroup = async (groupId: string) => {
  try {
    await leaveGroup(groupId)
    groupsData.value = groupsData.value.filter(g => g.id !== groupId)
    if (activeGroup.value?.id === groupId) { activeGroup.value = null; view.value = 'friends' }
  } catch (e) { console.error('[doLeaveGroup]', e) }
}

// Leave/Delete Server — both destructive, both go through a confirm step.
// That step used to be the browser's native confirm() dialog: unstyled OS
// chrome that can't follow the app's theme and blocks the main thread while
// it's up. ConfirmModal replaces it — see openConfirm/runConfirm below.
const openConfirm = (opts: Omit<ConfirmState, 'busy'>) => {
  confirmState.value = { ...opts, busy: false }
}
const runConfirm = async () => {
  const c = confirmState.value
  if (!c) return
  c.busy = true
  try {
    await c.action()
  } finally {
    // Only close the dialog that's still on screen — the user may have
    // dismissed this one (or it may have been superseded on Escape) and
    // opened a confirm on a different action while this one was still in
    // flight. Same closure-outliving-the-view hazard the rename flow guards
    // against for its own data writes.
    if (confirmState.value === c) confirmState.value = null
  }
}

const doLeaveServer = (sid: string) => {
  const s = servers.value.find(x => x.id === sid)
  openConfirm({
    title: 'Leave Server',
    message: `Leave ${s?.name ?? 'this server'}?`,
    confirmLabel: 'Leave',
    danger: true,
    action: async () => {
      try {
        await api.leaveServerApi(sid, authUser.value?.id || '')
        if (unmounted) return
        // onServerMemberLeft (server:memberLeft) only syncs the member count
        // for everyone else's departure — it doesn't remove the server from
        // your own sidebar or navigate you away when it's YOUR membership
        // that ended, so that cleanup happens here, mirroring onServerDeleted
        // below.
        const wasHere = activeServerId.value === sid
        removeServer(sid)
        if (wasHere) leaveLostServer()
      } catch (e) { console.error('[doLeaveServer]', e); showToast('Couldn’t leave the server') }
    },
  })
}

const doDeleteServer = (sid: string) => {
  const s = servers.value.find(x => x.id === sid)
  openConfirm({
    title: 'Delete Server',
    message: `Delete ${s?.name ?? 'this server'}? This cannot be undone.`,
    confirmLabel: 'Delete',
    danger: true,
    action: async () => {
      try {
        await api.deleteServerApi(sid)
        // No local cleanup needed here: the server broadcasts server:deleted
        // to every member including the owner, and the existing
        // onServerDeleted handler already calls removeServer + openFriends()
        // for whoever was looking at it.
      } catch (e) { console.error('[doDeleteServer]', e); showToast('Couldn’t delete the server') }
    },
  })
}

// ── Socket handlers ────────────────────────────────────────────────────────
const setupSocket = () => {
  // Incoming DM from another user
  socketOn('onMessage', (payload: any) => {
    // The same message twice (a replay, an echo through a second room) must not
    // count or sound twice.
    if (!firstSight(payload._id ?? payload.id)) return
    // A call line ("Call ended") is written into the thread but is not a message
    // someone sent: it is never unread and never chimes. The server's own count
    // leaves it out too, which is what keeps a reload showing the same badge.
    const system = payload.kind === 'system'
    // Find partner: the side that is NOT us
    const parts = (payload.conversationId as string).split('_')
    const partnerId = parts.find(p => p !== authUser.value?.id) || payload.authorId

    // A DM sent over REST is announced to the sender's own sockets too (a phone
    // answering a notification, a voice invite). Mine and already drawn: nothing
    // to do. Mine from somewhere else: show it, but it is not news — never an
    // unread, never a new sidebar row built from my own name and avatar.
    const echo = ownEcho(payload, authUser.value?.id, getDMMessages(partnerId))
    if (echo === 'seen') return

    const msg: Message = toClientMessage(payload, authUser.value?.id)

    if (echo === 'fresh') {
      // Back in history, hold it off the screen as any live message is — but
      // without feeding the "jump to present" count, which is for what others said.
      if (windowOf('dm', partnerId).live) pushDMMessage(partnerId, msg)
      const mine = dmsData.value.find(d => d.id === partnerId)
      if (mine) noteLast(mine, payload)
      return
    }

    // Back in history, a live message is counted for the bar, not appended
    // below messages it does not follow.
    if (!holdIfAway('dm', partnerId)) pushDMMessage(partnerId, msg)

    // Update sidebar
    if (!system) unhideOnNews(partnerId)
    const dm = dmsData.value.find(d => d.id === partnerId)
    if (dm) {
      noteLast(dm, payload)
      if (!system) {
        // Away: it is news. Reading it as it lands: it is not, and the server's
        // marker follows it, or a reload would bring it back as unread.
        if (!lookingAt('dm', partnerId)) dm.unread = (dm.unread || 0) + 1
        else { chatReads.read(partnerId); readSync.soon('dm', partnerId) }
      }
    } else {
      // New person messaged us — add to DM list
      const row: DM = {
        id:      partnerId,
        name:    payload.authorName,
        avatar:  payload.authorAvatar || avatarFor(payload.authorName),
        avatarCrop: payload.authorAvatarCrop ?? null,
        status:  'online' as any,
        lastMsg: '',
        unread:  system ? undefined : 1,
      }
      noteLast(row, payload)
      dmsData.value.unshift(row)
    }
    if (!system) consider({
      type: 'dm', messageId: String(payload._id ?? payload.id ?? ''), partnerId,
      authorId: payload.authorId, authorName: payload.authorName ?? 'Someone', content: previewText(payload),
    }, payload.authorAvatar || avatarFor(payload.authorName ?? ''))
  })

  // Presence update
  socketOn('onPresence', (p: any) => {
    // One write, and every surface that asks gets it. This used to reach
    // into the friends array and the DM array by hand — which is why group
    // members, who are in neither, never updated at all.
    applyPresence(p.userId, p.status)

    // The two arrays are still patched, because both are also read in places
    // that sort and filter on `status` rather than rendering it (the online
    // count, Active Now). Those want the same value, and leaving them stale
    // would trade a visible bug for a subtler one.
    const f = apiFriends.value.find(x => x.id === p.userId)
    if (f) f.status = p.status
    const dm = dmsData.value.find(d => d.id === p.userId)
    if (dm) dm.status = p.status
  })

  // Incoming friend request — live
  socketOn('onFriendRequest', (payload: any) => {
    pendingReqs.value.unshift(payload)
    // Show badge on pending tab
    if (view.value === 'friends') friendsTab.value = 'pending'
    const r = payload.requester ?? {}
    consider({ type: 'friend', userId: r.id ?? payload._id, name: r.displayName || r.username || 'Someone', accepted: false },
      r.avatar ?? avatarFor(r.username ?? ''))
  })

  // Friend accepted — reload list so they appear
  socketOn('onFriendAccepted', async (p: any) => {
    await loadFriends()
    const f = apiFriends.value.find(x => x.id === p?.friendId)
    consider({ type: 'friend', userId: p?.friendId ?? '', name: f ? (f.displayName || f.username) : 'Someone', accepted: true },
      f ? avatarFor(f.username, f.avatar ?? null) : null)
  })

  // Group created (someone added us or we just created it)
  socketOn('onGroupCreated', (g: any) => {
    const group = toGroup(g)
    if (!groupsData.value.find(x => x.id === group.id)) { groupsData.value.unshift(group); subscribeGroup(group.id) }
  })

  // Group updated (renamed, avatar changed, member joined/left, etc.)
  socketOn('onGroupUpdated', (g: any) => {
    const idx   = groupsData.value.findIndex(x => x.id === g.id)
    const group = toGroup(g)
    if (idx !== -1) groupsData.value[idx] = { ...groupsData.value[idx], ...group }
    else { groupsData.value.unshift(group); subscribeGroup(group.id) }
    // Keep the open group's header/panel in sync with the live update.
    if (activeGroup.value?.id === group.id) activeGroup.value = group
    // We were removed — close group view
    if (activeGroup.value?.id === g.id && !g.members.some((m: any) => m.id === authUser.value?.id)) {
      activeGroup.value = null; view.value = 'friends'
    }
  })

  // @everyone ping — a toast. Its sound comes with the message (consider).
  // Not from a muted conversation, and not while Do Not Disturb: the toast
  // is a notification like any other.
  socketOn('onMentionEveryone', (p: any) => {
    if (chosenStatus.value === 'dnd' || isConvMuted(everyoneMuteKey(String(p.conversationId ?? ''), authUser.value?.id ?? ''))) return
    showToast(`${p.authorName || 'Someone'} mentioned @everyone`)
  })

  // Incoming group message
  socketOn('onGroupMessage', (payload: any) => {
    const groupId = payload.conversationId
    // Defense against echoes/reconnect replays — if we already have this DB id
    // (e.g. our own optimistic message that got stamped via the send ack), skip.
    if (payload._id && getGroupMsgs(groupId).some(m => (m as any).dbId === payload._id)) return
    if (!firstSight(payload._id)) return
    // A rename, an add or a call line is not a message: never unread, never a chime.
    const system = payload.kind === 'system'
    const msg: Message = toClientMessage(payload, authUser.value?.id)
    // A REST group send is announced to every member, the sender included (a
    // phone answering a notification). Having got this far it is mine from
    // somewhere else: show it, but it is not unread and not away-count news.
    const mine = ownEcho(payload, authUser.value?.id, getGroupMsgs(groupId)) !== null
    if (mine) { if (windowOf('group', groupId).live) pushGroupMessage(groupId, msg) }
    else if (!holdIfAway('group', groupId)) pushGroupMessage(groupId, msg)
    if (!mine && !system) unhideOnNews(groupId)
    const g = groupsData.value.find(x => x.id === groupId)
    if (g) {
      noteLast(g, payload)
      if (!mine && !system) {
        if (!lookingAt('group', groupId)) {
          g.unread = (g.unread || 0) + 1
          // The message does not say whom it mentions, so read it as notifications
          // do. Not @everyone: the server stores none in a group, and a reload would
          // take it away again.
          if (mentionsMe(payload.content, noticeMe())) g.mentions = (g.mentions || 0) + 1
        }
        else { chatReads.read(groupId); readSync.soon('group', groupId) }
      }
    }
    if (!system) consider({
      type: 'group', messageId: String(payload._id ?? ''), groupId,
      groupName: g ? groupDisplayName(g) : 'a group',
      authorId: payload.authorId, authorName: payload.authorName ?? 'Someone', content: previewText(payload),
    }, payload.authorAvatar || avatarFor(payload.authorName ?? ''))
  })

  // ── Servers & channels ────────────────────────────────────────────────────
  socketOn('onChannelMessage', (payload: any) => {
    const channelId = payload.conversationId
    // Reconnect can replay, and our own send already stamped its dbId from the
    // 201 response. Either way, having the id means we have the message.
    if (payload._id && getChannelMessages(channelId).some(m => m.dbId === payload._id)) return
    if (!holdIfAway('channel', channelId)) pushChannelMessage(channelId, toClientMessage(payload, authUser.value?.id))
    const looking = lookingAt('channel', channelId)
    const event = (home: ReturnType<typeof channelHome>): Incoming => {
      const serverId = home?.srv.id ?? payload.serverId ?? ''
      return {
        type: 'channel', messageId: String(payload._id ?? ''), channelId,
        channelName: home?.ch.name ?? 'a channel',
        categoryId: home ? (home.ch.category ?? null) : (payload.categoryId ?? null), serverId,
        serverName: home?.srv.name ?? servers.value.find(s => s.id === serverId)?.name ?? 'a server',
        authorId: payload.authorId, authorName: payload.authorName ?? 'Someone', content: previewText(payload),
        mentionsEveryone: !!payload.mentionsEveryone,
        mentionIds: Array.isArray(payload.mentionIds) ? payload.mentionIds : undefined,
      }
    }
    let home = channelHome(channelId)
    // For you at this channel's level: a mention, or anything in a channel
    // set to All Messages. That is what the badge counts.
    const kind = classify(event(home), ruleState())
    // A server's icon finds a channel through its list or its row: a count for
    // one with neither would show nowhere. Asked before it is counted below,
    // so the answer is weighed against that count.
    if (!home && !channelRows.value[channelId]) countAsker.unknown(channelId)
    // Read as it lands, or counted: muted or not, with mentions kept apart too.
    if (looking) {
      clearUnread(channelId)
      readSync.soon('channel', channelId)
    } else markUnread(channelId, kind === 'mention')
    const alerts = kind !== null
    if (!looking && alerts) noteAlert(channelId)
    void (async () => {
      // A server not opened this session has no channel list loaded. Fetch
      // it — only for a message that would notify — so the notice can say
      // where it is and a click can open it.
      if (!home && alerts && payload.serverId) {
        try { await loadServerDetail(payload.serverId) } catch { /* named generically below */ }
        if (unmounted) return
        home = channelHome(channelId)
      }
      consider(event(home), payload.authorAvatar || avatarFor(payload.authorName ?? ''))
    })()
  })

  socketOn('onChannelCreated', (p: any) => upsertChannel(p.channel))
  // `channel:updated` carries `category`, so moving a channel between
  // categories is already an update of the channel — it needs nothing here
  // beyond what a rename needs. upsertChannel replaces the entry in
  // channelsByServer, which is what groupedChannels reads, so the sidebar
  // re-buckets it into its new group rather than re-rendering it under the
  // old one.
  socketOn('onChannelUpdated', (p: any) => upsertChannel(p.channel))
  socketOn('onChannelDeleted', (p: any) => {
    // Captured before removeChannel touches it. If the deleted channel is the
    // one whose stage is up, removeChannel's own guard nulls viewedVoiceId —
    // in that case there is nothing to restore below. But if it's some OTHER
    // (text) channel that got deleted while you were on a call's stage, that
    // guard never fires and viewedVoiceId survives, and this recovery block
    // must not be the thing that collapses it: you're still in the call.
    const wasViewingVoice = viewedVoiceId.value
    removeChannel(p.serverId, p.channelId)
    // Occupancy for a channel that no longer exists can never be closed by the
    // server: it empties chan:<id> as part of the delete, so the "room is
    // empty" broadcast that would normally follow the last occupant out is
    // addressed to nobody. Drop it here or the rail badge stays lit forever.
    forgetVoiceRoom(p.channelId)
    // removeChannel clears activeChannelId when the deleted channel was the one
    // on screen. Land somewhere real rather than on an empty pane.
    // activeServerId isn't cleared on navigating away to a DM or Friends, so
    // without the view check this recovery would still fire there: silently
    // clearing an unread badge, throwing a loading spinner over whatever the
    // user is actually reading, and yanking its scroll position.
    if (view.value === 'server' && !activeChannelId.value && activeServerId.value === p.serverId) {
      selectLanding(p.serverId)   // unconditionally nulls viewedVoiceId
      const stageSurvives = !!wasViewingVoice && liveVoiceChannel.value?.id === wasViewingVoice
      if (stageSurvives) viewedVoiceId.value = wasViewingVoice
      if (activeChannelId.value) {
        loadChannelHistory(activeChannelId.value)
      }
    }
  })

  socketOn('onCategoryCreated', (p: any) => upsertCategory(p.category))
  socketOn('onCategoryUpdated', (p: any) => upsertCategory(p.category))
  // Ids only, by design — the server reparented this category's channels to
  // uncategorised before deleting it and does not send them back. removeCategory
  // does the same locally, so the channels move up into the headerless group
  // instead of disappearing with their category. Doing that reparent here
  // instead would be a second copy of a rule that already lives in useServers.
  socketOn('onCategoryDeleted', (p: any) => removeCategory(p.serverId, p.categoryId))

  socketOn('onServerUpdated', (p: any) => upsertServer(p.server))

  // The reordered rows are upserted rather than the order being replayed from
  // the id list: upsertChannel re-sorts by position, so folding in the server's
  // own numbers puts every client on exactly the values it stored — including
  // the client that just dragged, whose optimistic guess is corrected here if
  // it differed.
  socketOn('onChannelsReordered', (p: any) => {
    for (const w of p.channels ?? []) upsertChannel(w)
  })
  socketOn('onCategoriesReordered', (p: any) => {
    for (const w of p.categories ?? []) upsertCategory(w)
  })

  // Somebody's roles changed. The server has emitted this since roles shipped
  // and nothing listened, so an assignment made in one tab reached no other —
  // including the voice moderation rows, which gate on the rank this carries.
  socketOn('onMemberRoles', (p: any) => {
    // Our own write's echo arrives before its answer; while writes for this
    // member are queued the optimistic set is the truth, and the chain applies
    // the confirmed one when it drains.
    if (memberRoleWritePending(p.serverId, p.userId)) return
    applyMemberRoles(p.serverId, p.userId, p.roles ?? [], p.highestPosition ?? -1)
  })

  // A role was made, edited or deleted — into the shared role store, which
  // the Roles page draws from. Emitted since roles shipped; nothing listened.
  socketOn('onRoleCreated', (p: any) => serverRoles.applyRole(p.serverId, p.role))
  socketOn('onRoleUpdated', (p: any) => serverRoles.applyRole(p.serverId, p.role))
  // A deleted role moves the rank of everyone who held it; their remaining
  // roles and new rank ride in the deletion itself.
  socketOn('onRoleDeleted', (p: any) => {
    serverRoles.removeRole(p.serverId, p.roleId)
    for (const h of p.holders ?? []) applyMemberRoles(p.serverId, h.userId, h.roles, h.highestPosition)
  })
  // Roles moved — a new one slotted in, or the list was reordered. Positions
  // into the role store, ranks into the member list. This client's own rank
  // arrives separately, as a server:accessChanged refetch.
  socketOn('onRolesReordered', (p: any) => {
    serverRoles.applyPositions(p.serverId, p.positions ?? {})
    applyRolePositions(p.serverId, p.positions ?? {})
  })

  // Who may see or do what here changed for this user — a channel locked or
  // opened, a role granted or taken. The server has already moved this
  // socket's rooms; this redraws the sidebar and every permission gate from a
  // fresh detail. Coalesced per server: a role's permissions save toggle by
  // toggle, and each save sends one of these.
  const accessRefresh = new Map<string, ReturnType<typeof setTimeout>>()
  socketOn('onServerAccessChanged', (p: any) => {
    const sid: string | undefined = p?.serverId
    if (!sid) return
    clearTimeout(accessRefresh.get(sid))
    accessRefresh.set(sid, setTimeout(async () => {
      accessRefresh.delete(sid)
      const before = activeChannelId.value
      const couldRead = abilities.value.readHistory
      try { await refreshServerAccess(sid) }
      catch (e) { console.error('[onServerAccessChanged]', e); return }
      void refreshChannelCounts()
      // The store has landed them on another channel (the same recovery as a
      // deleted one), or their right to read this one's history has changed.
      if (view.value === 'server' && activeServerId.value === sid && activeChannelId.value
          && (activeChannelId.value !== before || abilities.value.readHistory !== couldRead)) {
        loadChannelHistory(activeChannelId.value)
      }
    }, 150))
  })

  // Fanned to every member, not just the person restricted: the sidebar badges
  // a muted occupant for everyone, and the occupant menu reads the same state
  // to decide whether its row says mute or unmute.
  socketOn('onVoiceModeration', (p: any) => {
    applyVoiceRestriction(p.serverId, p.userId, !!p.mute, !!p.deafen)
    if (p.userId === authUser.value?.id) {
      // Being told about yourself is the case that needs saying out loud: the
      // microphone button is about to stop working and nothing else explains it.
      if (p.mute || p.deafen) {
        showToast(p.deafen ? 'You were server deafened' : 'You were server muted')
      } else {
        showToast('A moderator lifted your restriction')
      }
    }
  })

  socketOn('onCallDeclined', onCallDeclined)

  socketOn('onVoiceDisconnected', (p: any) => {
    // Only the person removed has a call to tear down. Everyone else's view is
    // corrected by the occupancy broadcast the server already sent.
    if (p.userId !== authUser.value?.id) return
    // Kicked or banned from the whole server: onServerMemberLeft, sent first,
    // has ended the call and the server's message says why. One notice, not two.
    if (!servers.value.some(s => s.id === p.serverId)) return
    const mine = {
      id: authUser.value?.id,
      kind: voice.activeKind, convId: voice.activeConvId, joiningId: voice.connectingConvId,
    }
    if (endsMyCall(p, mine)) {
      void vLeave()
      showToast('You were disconnected from voice')
    }
  })

  // A moderator sent this person elsewhere: the call follows, the view does
  // not, unless it was showing the channel they were moved out of.
  socketOn('onVoiceMoved', (p: any) => {
    const here = voice.activeKind === 'channel' ? voice.activeConvId : voice.connectingConvId
    const { switchTo } = followMove(p, { myId: authUser.value?.id ?? '', inChannelId: here })
    if (!switchTo) return
    const dest = Object.values(channelsByServer.value).flat().find(c => c.id === switchTo && c.type === 'voice')
    if (!dest) return
    const watching = viewedVoiceId.value === p.fromChannelId
    if (watching) viewVoiceChannel(dest.id)
    const move = () => vConnect(dest.id, 'channel', voiceChannelLabel(dest))
    // Leaving the old room takes a moment, and the stage you were on is gone till then.
    if (watching) void whileStageComes(move)
    else void move()
    showToast(`You were moved to ${dest.name}`)
  })

  socketOn('onServerDeleted', (p: any) => {
    const wasHere = activeServerId.value === p.serverId
    removeServer(p.serverId)
    if (wasHere) leaveLostServer()
  })

  // Neither event carries a memberCount field (confirmed again here — see
  // invitesController.ts's `server:memberJoined` emit and serversController.ts's
  // `server:memberLeft` emit), so the panel's count is never read off
  // `Server.memberCount`; it's derived from membersByServer itself (see
  // `activeMembers`), which these two keep honest directly.
  socketOn('onServerMemberJoined', (p: any) => upsertMember(p.serverId, p.member))
  socketOn('onServerMemberLeft',   (p: any) => {
    removeMember(p.serverId, p.userId)
    // When it is YOU (kicked or banned; a voluntary leave cleans up in
    // doLeaveServer first, and everything here is then a no-op).
    const act = onSelfRemoved(p, {
      myId: authUser.value?.id ?? '',
      viewingServerId: view.value === 'server' ? activeServerId.value : null,
      callServerId: myVoiceServerId.value,
    })
    // The server's own message arrives before this event, so it is already here
    // when this was a kick or a ban: its sound replaces the call's, and it is
    // where you land instead of Friends. Not "is there an unread one": that
    // could be about a kick you have since come back from.
    const told = removalTold.delete(p.serverId)
    if (act.leaveVoice) void (told ? leaveQuietly() : vLeave())
    if (act.removeServer) {
      removeServer(p.serverId)
      if (serverSettingsFor.value === p.serverId) serverSettingsFor.value = null
    }
    if (act.openFriends) { if (told) openNotices(p.serverId); else leaveLostServer() }
    // Same server's dialog open on a person who is now gone (or on us). A ban
    // stays: it works on someone who has left, and that may be why they left.
    const m = modAction.value
    if (m && m.sid === p.serverId && (act.removeServer || (m.kind === 'kick' && m.id === p.userId))) modAction.value = null
  })

  // A server telling you, and only you, that you were kicked or banned, or that
  // a ban was lifted. Before `onServerMemberLeft` for the first two.
  socketOn('onServerNotice', (n: ServerNotice) => {
    // Before the check below: a reconnect's fetch may have brought it already,
    // and the removal this announces is still on its way.
    if (n.kind !== 'unban') removalTold.add(n.serverId)
    if (!receiveNotice(n)) return
    unhideConv(noticeConvId(n.serverId))
    consider({
      type: 'server', noticeId: n.id, serverId: n.serverId, serverName: n.serverName,
      content: noticePreview(n), good: n.kind === 'unban',
    }, serverIconFor(n.serverName, n.serverIcon))
    if (inView() && view.value === 'notices' && noticeServerId.value === n.serverId) readNotices(n.serverId)
  })

  // ── Live message updates from partner / group ──────────────────────────────
  // These used to resolve the on-screen list through a local `liveList()` that
  // had drifted from the two other copies of the same idea. They all call
  // getMsgList now, so a remote edit and a local edit cannot target different
  // arrays.

  socketOn('onEdited', (p: any) => {
    const m = getMsgList().find(m => m.dbId === p.messageId)
    if (m) { m.content = p.content; m.edited = true }
  })

  socketOn('onDeleted', (p: any) => {
    const list = getMsgList()
    const i = list.findIndex(m => m.dbId === p.messageId)
    if (i !== -1) list.splice(i, 1)
  })

  socketOn('onPinned', (p: any) => {
    const m = getMsgList().find(m => m.dbId === p.messageId)
    if (m) m.pinned = p.pinned
  })

  socketOn('onPreviews', receivePreviews)
  socketOn('onPreviewAsk', answerPreviewAsk)
  socketOn('onReacted', (p: any) => {
    const m = getMsgList().find(m => m.dbId === p.messageId)
    if (!m) return
    m.reactions = p.reactions.map((r: any) => ({
      emoji:   r.emoji,
      count:   r.count,
      reacted: r.userIds?.includes(authUser.value?.id) || false,
    }))
  })
}

// ── Typing debounce ────────────────────────────────────────────────────────
let _typingTimer: ReturnType<typeof setTimeout> | null = null
const handleTyping = () => {
  if (view.value !== 'dm' || !activeDM.value) return
  sendTypingStart(activeDM.value.id)
  if (_typingTimer) clearTimeout(_typingTimer)
  _typingTimer = setTimeout(() => {
    if (activeDM.value) sendTypingStop(activeDM.value.id)
  }, 2000)
}

// ── Navigation ─────────────────────────────────────────────────────────────
const openDM = async (dm: DM) => {
  joins.drop()
  // Make sure DM is in the list
  if (!dmsData.value.find(d => d.id === dm.id)) dmsData.value.unshift(dm)
  activeDM.value = dm
  view.value = 'dm'
  mobileNav.openConversation()   // no-op on desktop; pushes the screen on a phone
  await history.open({ kind: 'dm', id: dm.id })
}

const openThread = computed(() =>
  view.value === 'notices' ? noticeThreads.value.find(t => t.serverId === noticeServerId.value) ?? null : null)
const readNotices = (sid: string): void => {
  if (markNoticesRead(sid)) api.markServerNoticesRead(sid).catch(e => console.warn('[notices] not marked read', e))
}
const openNotices = (sid: string): void => {
  noticeServerId.value = sid
  view.value = 'notices'
  activeDM.value = null
  mobileNav.openConversation()   // no-op on desktop; pushes the screen on a phone
  // You can land here from a kick with the window in the background. Then it is
  // still news, and coming back to the window reads it, as it does a DM.
  if (inView()) readNotices(sid)
}
/**
 * What servers have told you, fetched on every connect: at boot, and after a
 * drop, when a kick may have come and gone unheard. In that case the server is
 * still on the rail, so any server that has ever told you something and is
 * there is checked against your real list. Any, not only one with an unread
 * removal: it may have been read on your phone, or followed by an unban, and
 * you may equally have rejoined.
 */
const syncNotices = async (): Promise<void> => {
  removalTold.clear()   // whatever followed those messages was lost with the old connection
  const asked = noticeAccount()
  if (!applyFetchedNotices((await api.getServerNotices()).notices, asked)) return
  for (const t of noticeThreads.value) if (t.unread > 0) unhideConv(noticeConvId(t.serverId))
  if (inView() && openThread.value) readNotices(openThread.value.serverId)
  const doubtful = noticeThreads.value.filter(t => servers.value.some(s => s.id === t.serverId))
  if (!doubtful.length) return
  const list = (await api.getMyServers()).servers
  if (asked !== noticeAccount()) return
  const mine = new Set(list.map(s => s.id))
  for (const t of doubtful) {
    if (mine.has(t.serverId)) continue
    const wasHere = view.value === 'server' && activeServerId.value === t.serverId
    if (myVoiceServerId.value === t.serverId) void leaveQuietly()
    removeServer(t.serverId)
    if (serverSettingsFor.value === t.serverId) serverSettingsFor.value = null
    if (wasHere) openNotices(t.serverId)
  }
}
watch(socketConnected, on => { if (on) void syncNotices().catch(e => console.warn('[notices] unavailable', e)) }, { immediate: true })

// ── Catching up ─────────────────────────────────────────────────────────────
/**
 * The answer can be late enough to bring a count to the channel on screen, so
 * that one is read again. A channel it has with nothing unread was read on
 * another device: its alert goes too.
 */
const loadAndReadCounts = async (): Promise<boolean> => {
  const answered = await loadChannelCounts()
  if (unmounted) return false
  if (answered) {
    readElsewhere(alertedChannels, channelRows.value, unreadChannels.value).forEach(clearAlert)
  }
  const c = appFocused.value ? onScreen() : null
  if (c?.kind === 'channel') readChannel(c.id)
  return answered
}
/** The only way the list of channel counts is asked for. */
const countAsker = createCountAsker({
  load: loadAndReadCounts,
  listed: id => !!channelHome(id) || !!channelRows.value[id],
  first: id => connectCatchUp.firstAskAbout(id),
})
const refreshChannelCounts = countAsker.ask
const connectCatchUp = createConnectCatchUp({
  catchUp: first => {
    void refreshChannelCounts()
    // Sign-in loads the chat lists itself; only a lost connection leaves them behind.
    if (first) return
    void loadFriends(true)
    void loadMyGroups()
    // And the rooms that did not come, while their tab is up.
    if (voiceUp.value) retryRooms()
  },
})
watch(socketConnected, on => { if (on) connectCatchUp.connected() }, { immediate: true })
onBeforeUnmount(connectCatchUp.stop)
// The open conversation is topped up too, without the lists' wait: somebody is
// looking at it. The drop can be any, a rest of the page's own included.
let lostConnection = false
watch(socketConnected, up => {
  if (!up) { lostConnection = true; return }
  if (!lostConnection) return
  lostConnection = false
  const c = activeConv.value
  // A window back in history pages for itself and has its own "Jump to present".
  if (!c || !windowOf(c.kind, c.id).live) return
  void catchUpConversation(c, catchUpAnchors(getMsgList(), authUser.value?.id))
}, { flush: 'sync' })

// ── Context menus ───────────────────────────────────────────────────────────
// One handler set feeds every surface that shows a person, so the menu can't
// drift between the friends list, Active Now and the members panel.
const userMenuHandlers = {
  openProfile: (u: MenuUser) => { showUserProfile.value = u.id },
  openDM: (u: MenuUser) => openDM({
    id:      u.id,
    name:    u.displayName || u.username || 'Unknown',
    avatar:  avatarFor(u.username || '', u.avatar),
    status:  (u.status as any) || 'offline',
    lastMsg: '',
  }),
  // Calling from a list means opening the conversation first — toggleCall acts
  // on whatever DM is currently open.
  startCall: async (u: MenuUser) => {
    await userMenuHandlers.openDM(u)
    if (!unmounted && !callActiveHere.value) await toggleCall()
  },
  copyId: (id: string) => {
    navigator.clipboard.writeText(id)
      .then(() => showToast('User ID copied'))
      .catch(() => showToast('Couldn’t copy the ID'))
  },
}
// isSelf defaults from the account, so no call site has to remember it: the
// member list used to offer Message and Call on your own row.
const openUserMenu = (e: MouseEvent, u: MenuUser, ctx: { isSelf?: boolean; isCurrentDM?: boolean } = {}) =>
  openMenu(e, userMenu(u, userMenuHandlers, { isSelf: u.id === authUser.value?.id, ...ctx }))

/**
 * The Roles ▸ rows for one member of the active server, or null when the
 * viewer may not edit them. A builder, read live: the ticks, the viewer's own
 * rank and the member's roles are all current each time the menu re-runs.
 *
 * Each tick builds its next set from the member's roles AT CLICK TIME, never
 * from what the menu was drawn with, so two quick ticks keep both roles.
 */
const memberRolesFor = (sid: string, uid: string) => {
  const live = () => membersByServer.value[sid]?.find(x => x.id === uid)
  const member = live()
  if (!member || !canEditMemberRoles(myAccessIn(sid), member)) return null
  return () => memberRolesItems({
    roles:  serverRoles.rolesByServer.value[sid] ?? [],
    held:   live()?.roles ?? [],
    viewer: myAccessIn(sid),
    onToggle: (roleId, on) => {
      const cur = live()
      if (!cur) return
      setMemberRolesOptimistic(sid, uid, nextRoleSet(cur.roles, roleId, on))
        .catch((err: any) => showToast(err?.message || 'That change did not save'))
    },
  })
}

/**
 * A server's member list row: the person menu plus Roles ▸, Kick and Ban where
 * allowed. A builder, so Kick and Ban follow live access and rank.
 */
const openMemberMenu = (e: MouseEvent, u: MenuUser) => {
  const sid = activeServerId.value
  if (!sid) { openUserMenu(e, u); return }
  const isSelf = u.id === authUser.value?.id
  const roles = memberRolesFor(sid, u.id)
  openMenu(e, () => {
    const mod = isSelf ? null : voiceModerationFor(sid, u.id)
    return userMenu(u, {
      ...userMenuHandlers,
      ...(roles ? { roles } : {}),
      kick: t => askKick(sid, t),
      ban:  t => askBan(sid, t),
    }, {
      isSelf,
      roles: !!roles,
      moderation: mod ? { canKick: mod.canKick, canBan: mod.canBan } : undefined,
    })
  })
}

/**
 * Right-clicking a voice-channel occupant in the sidebar.
 *
 * Builders, not arrays: these carry live state — the mute checkmark, the
 * volume readout — and an array is a snapshot that can never update while
 * the menu is open. Same reason CallBar passes builders for its tiles.
 */
const openVoiceOccupantMenu = (e: MouseEvent, channelId: string, o: { id: string; name: string; avatar: string }) => {
  const u: MenuUser = { id: o.id, displayName: o.name, avatar: o.avatar }
  const isMe = o.id === authUser.value?.id
  const handlers = {
    openProfile: userMenuHandlers.openProfile,
    openDM:      userMenuHandlers.openDM,
    startCall:   userMenuHandlers.startCall,
    inviteToServer: () => { showInvite.value = true },
    // Only offered to a non-friend (the builder gates on isFriend), so the
    // request can never be a duplicate of an existing friendship.
    addFriend: async (target: MenuUser) => {
      try {
        await api.sendFriendRequest(target.id)
        showToast(`Friend request sent to ${target.displayName || target.username}`)
      } catch (e: any) {
        showToast(e?.message || 'Could not send that friend request')
      }
    },
    copy:        copyText,
    setUserVolume:   (id: string, v: number) => setUserPref(id, { volume: v }),
    setStreamVolume: (id: string, v: number) => setStreamVolume(id, v),
    toggleUserMute:  (id: string) => setUserPref(id, { muted: !userPref(id).muted }),
    toggleUserVideo: (id: string) => setUserPref(id, { videoOff: !userPref(id).videoOff }),
    joinStream:      (id: string) => joinStream(id),
    leaveStream:     (id: string) => leaveStream(id),
    toggleMute:   onToggleMute,
    toggleDeafen: onToggleDeafen,
    openVoiceSettings: () => openSettings('voice'),
    setServerMute:   (t: MenuUser, next: boolean) => moderateVoice(channelId, t, { mute: next }),
    setServerDeafen: (t: MenuUser, next: boolean) => moderateVoice(channelId, t, { deafen: next }),
    disconnectFromVoice: (t: MenuUser) => disconnectFromVoice(channelId, t),
    move: (t: MenuUser, toChannelId: string) => {
      const sid = serverOfChannel(channelId)
      if (sid) return moveVoiceMember(sid, { id: t.id, name: nameOf(t) }, toChannelId)
    },
    kick: (t: MenuUser) => { const sid = serverOfChannel(channelId); if (sid) askKick(sid, t) },
    ban:  (t: MenuUser) => { const sid = serverOfChannel(channelId); if (sid) askBan(sid, t) },
  }
  if (isMe) {
    openMenu(e, () => voiceSelfMenu(u, {
      channelId,
      selfMuted: voice.localMuted,
      selfDeafened: voice.localDeafened,
    }, handlers))
    return
  }
  openMenu(e, () => {
    const pref = userPref(o.id)
    // The server this channel belongs to — moderation is a guild power, and
    // the occupant list can be showing a channel from a server other than the
    // one currently open (the rail hover preview does exactly that).
    const sid = serverOfChannel(channelId)
    const mod = sid ? voiceModerationFor(sid, o.id) : null
    return voiceOccupantMenu(u, {
      channelId,
      volume: pref.volume, muted: pref.muted, videoOff: pref.videoOff,
      userVolumeMax: userVolumeMax(),
      // The slider shows only while they share a screen with sound, and only
      // in the call with them, which inCallWithThem below decides.
      streamVolume: pref.streamVolume, sharesScreenAudio: media.streamsWithAudio.has(o.id),
      // Join stream / Leave stream while they share a screen, likewise in the call only.
      sharing: media.streamsAvailable.has(o.id), joinedStream: joinedStreams.has(o.id),
      isFriend: apiFriends.value.some(f => f.id === o.id),
      // Volume and local mute act on an audio element that only exists
      // while you share a room; from a channel you are merely looking at
      // there is nothing behind them.
      inCallWithThem: liveVoiceChannel.value?.id === channelId,
      moveTargets: sid ? voiceMoveTargets(sid) : [],
      ...(mod ?? {}),
      // The channel they are in can take Move Members away.
      ...(sid && mod ? { canMove: mod.canMove && canInChannel(sid, channelId, 'MoveMembers') } : {}),
    }, handlers)
  })
}

/**
 * What this viewer may do TO that member in that server, plus what is already
 * imposed on them.
 *
 * Returns the five fields the occupant menu reads, or null when the server's
 * detail has not been fetched — which reads as no powers, so an unfetched
 * server hides the rows rather than offering ones that would 403.
 */
/**
 * Impose or lift a voice restriction.
 *
 * Not optimistic, unlike pin and mute elsewhere in this file. Those are the
 * viewer's own preferences and are theirs to be wrong about for a frame; this
 * is a claim about somebody ELSE being silenced, and showing it as done before
 * the server agrees is the one direction that must not be guessed. The server's
 * broadcast is what updates every client including this one.
 */
const moderateVoice = async (
  channelId: string,
  target: { id: string; name?: string },
  change: { mute?: boolean; deafen?: boolean },
) => {
  const sid = serverOfChannel(channelId)
  if (!sid) return
  try {
    const res = await api.setMemberVoiceApi(sid, target.id, change)
    if (unmounted) return
    applyVoiceRestriction(sid, target.id, res.mute, res.deafen)
    const what = change.mute !== undefined ? 'muted' : 'deafened'
    const on = change.mute ?? change.deafen
    // 'absent' is a success: they are not in a call, and the restriction is
    // waiting in the token they will be handed when they join one.
    showToast(
      on ? `Server ${what} ${target.name ?? 'that member'}`
         : `Lifted the server ${what === 'muted' ? 'mute' : 'deafen'}`,
    )
  } catch (e: any) {
    showToast(e?.message || 'Could not change that')
  }
}

const disconnectFromVoice = async (channelId: string, target: { id: string; name?: string }) => {
  const sid = serverOfChannel(channelId)
  if (!sid) return
  try {
    await api.disconnectMemberVoice(sid, target.id)
    showToast(`Disconnected ${target.name ?? 'that member'}`)
  } catch (e: any) {
    showToast(e?.message || 'Could not disconnect them')
  }
}

/**
 * Move a person to another voice channel of their server.
 *
 * Not optimistic: it is a claim about somebody else's call, and the occupancy
 * broadcast is what moves their row. A refusal shows the server's own reason.
 */
const moveVoiceMember = async (sid: string, target: { id: string; name?: string }, channelId: string) => {
  try {
    await api.moveMemberVoiceApi(sid, target.id, channelId)
    const dest = (channelsByServer.value[sid] ?? []).find(c => c.id === channelId)
    showToast(`Moved ${target.name ?? 'that member'} to ${dest?.name ?? 'that channel'}`)
  } catch (e: any) {
    showToast(e?.message || 'Could not move them')
  }
}

/** The server's voice channels, in the sidebar's order where it is the one shown. */
const voiceMoveTargets = (sid: string): { id: string; name: string }[] => {
  // groupedChannels covers only the open server; the rail's hover preview can
  // show another server's call.
  const channels = sid === activeServerId.value
    ? groupedChannels.value.flatMap(g => g.voice)
    : (channelsByServer.value[sid] ?? []).filter(c => c.type === 'voice')
  return channels
    .filter(c => canMoveInto(c, perm => canInChannel(sid, c.id, perm)))
    .map(c => ({ id: c.id, name: c.name }))
}

const voiceModerationFor = (sid: string, uid: string) => {
  const me = myAccessIn(sid)
  if (!me) return null
  const target = (membersByServer.value[sid] ?? []).find(m => m.id === uid)
  // Someone in a voice channel whose member row has not loaded. Treated as
  // unrankable rather than as rank -1: assuming they are junior would draw
  // moderation rows over somebody who might outrank the viewer.
  if (!target) return null
  const t = { isOwner: target.isOwner, highestPosition: target.highestPosition }
  const { mute, deafen } = voiceRestrictionOf(sid, uid)
  return {
    serverMuted: mute,
    serverDeafened: deafen,
    canServerMute:   canActOnMemberUI(me, t, 'MuteMembers'),
    canServerDeafen: canActOnMemberUI(me, t, 'DeafenMembers'),
    canDisconnect:   canActOnMemberUI(me, t, 'MoveMembers'),
    canMove:         canActOnMemberUI(me, t, 'MoveMembers'),
    canKick:         canActOnMemberUI(me, t, 'KickMembers'),
    canBan:          canActOnMemberUI(me, t, 'BanMembers'),
  }
}

/**
 * Kick and Ban. A menu row only opens a dialog; the request is made from the
 * dialog's confirm, so nothing here acts on a misclick. One state for both:
 * only one dialog can be open, and each carries the server it was opened for
 * (the voice rail can show a channel of a server other than the open one).
 */
const modAction = ref<{ kind: 'kick' | 'ban'; sid: string; id: string; name: string } | null>(null)
const modBusy = ref(false)
const nameOf = (u: MenuUser) => u.displayName || u.username || 'Unknown'
const askKick = (sid: string, u: MenuUser) => { modError.value = ''; modAction.value = { kind: 'kick', sid, id: u.id, name: nameOf(u) } }
const askBan  = (sid: string, u: MenuUser) => { modError.value = ''; modAction.value = { kind: 'ban',  sid, id: u.id, name: nameOf(u) } }
/**
 * What went wrong, said inside the dialog, which stays with what was typed: a
 * dropped connection must not cost someone the reason they just wrote.
 */
const modError = ref('')
let modDismissed = false
const closeMod = () => { if (modBusy.value) modDismissed = true; else modAction.value = null }
const runMod = async (send: (a: { sid: string; id: string }) => Promise<unknown>, done: string, failed: string) => {
  const a = modAction.value
  if (!a || modBusy.value) return
  modBusy.value = true; modError.value = ''; modDismissed = false
  try {
    await send(a)
    showToast(`${a.name} was ${done}`)
    if (modAction.value === a) modAction.value = null
  } catch (e: any) {
    const said = e?.message || failed
    // Dismissed while it was working, or closed from outside: nothing is on
    // screen to say it in, and nothing must stay open behind the scenes.
    if (modDismissed || modAction.value !== a) {
      showToast(said)
      if (modAction.value === a) modAction.value = null
    } else modError.value = said
  } finally {
    modBusy.value = false
  }
}
const runKick = (p: { reason: string }) =>
  runMod(a => api.removeServerMember(a.sid, a.id, p.reason), 'kicked', 'Could not kick them')
const runBan = (p: { reason: string; deleteMessageSeconds: number }) =>
  runMod(a => api.banServerMember(a.sid, a.id, p), 'banned', 'Could not ban them')

const copyText = (text: string, what: string) => {
  navigator.clipboard.writeText(text)
    .then(() => showToast(`${what} copied`))
    .catch(() => showToast(`Couldn’t copy the ${what}`))
}

// Pin/mute write through optimistically so the sidebar reorders on the same
// frame as the click; the server's echo is authoritative and corrects it if the
// write failed.
// Mute, Notification Settings and Hide Muted Channels for servers, categories
// and channels. Optimistic, like pin and mute below, and put back on failure.
// The Android app keeps its own copy of mutes and levels for notifying in the
// background; it re-reads them when told one was written. Guarded, so a
// throwing bridge cannot turn a saved write into a rolled-back one.
const prefWritten = () => { try { appBridge()?.prefsChanged?.() } catch { /* the app's to report */ } }
const writeNotifyPref = async (
  id: string, local: Partial<ConvPref>, body: Parameters<typeof api.setConvPref>[1], what: string,
) => {
  const prev = convPref(id)
  setConvPrefLocal(id, { ...prev, ...local })
  try { const r = await api.setConvPref(id, body); if (!unmounted) setConvPrefLocal(id, r.pref); prefWritten() }
  catch { if (!unmounted) setConvPrefLocal(id, prev); showToast(`Couldn’t update ${what}`) }
}
const notifyActions = {
  setMute: (id: string, mute: string | null) => writeNotifyPref(id,
    { muted: mute !== null, mutedUntil: mute === 'forever' || mute === null ? null : mute }, { mute }, 'mute'),
  setLevel: (id: string, level: LevelChoice) => writeNotifyPref(id, { level }, { level }, 'notification settings'),
  setHideMuted: (id: string, on: boolean) => writeNotifyPref(id, { hideMuted: on }, { hideMuted: on }, 'hidden channels'),
}

const convActions = {
  /** Open that conversation, then show its pinned messages. */
  openPins: (convId: string) => {
    const dm = dmsData.value.find(d => d.id === convId)
    if (dm) openDM(dm)
    else { const g = groupsData.value.find(x => x.id === convId); if (g) openGroup(g) }
    showPinned.value = true
  },
  setPinned: async (convId: string, pinned: boolean) => {
    const prev = convPref(convId)
    setConvPrefLocal(convId, { ...prev, pinned })
    try { const r = await api.setConvPref(convId, { pinned }); if (!unmounted) setConvPrefLocal(convId, r.pref); prefWritten() }
    catch { if (!unmounted) setConvPrefLocal(convId, prev); showToast('Couldn’t update pin') }
  },
  setMute: async (convId: string, mute: string | null) => {
    const prev = convPref(convId)
    setConvPrefLocal(convId, {
      ...prev, muted: mute !== null, mutedUntil: mute === 'forever' || mute === null ? null : mute,
    })
    try { const r = await api.setConvPref(convId, { mute }); if (!unmounted) setConvPrefLocal(convId, r.pref); prefWritten() }
    catch { if (!unmounted) setConvPrefLocal(convId, prev); showToast('Couldn’t update mute') }
  },
  copy: copyText,
}

// Right-click AND the row's ⋯ button both land here, so the two can no longer
// offer different things (the old bespoke convMenu only opened from the button).
const openConversationMenu = (e: MouseEvent, c: any) => {
  if (c.kind === 'server') {
    openMenu(e, [
      ...(c.thread.unread ? [{ label: 'Mark as Read', icon: CheckCheck, onSelect: () => readNotices(c.thread.serverId) }] : []),
      // Closing it unread is dismissing it. Left unread, it would be back on the
      // next connect.
      { label: 'Close', icon: X, onSelect: () => { readNotices(c.thread.serverId); hideConv(c.id) } },
    ])
    return
  }
  // A swipe can mark a chat read, so its menu must too. The computer's is as it was.
  const markRead = (kind: 'dm' | 'group', id: string, unread?: number) => isMobile.value && unread
    ? [{ label: 'Mark as Read', icon: CheckCheck, onSelect: () => readByHand(kind, id) }] : []
  if (c.kind === 'dm') {
    openMenu(e, [...markRead('dm', c.dm.id, c.dm.unread), ...dmMenu(
      {
        id: c.dm.id,
        channelId: dmConvId(authUser?.value?.id || '', c.dm.id),
        user: { id: c.dm.id, displayName: c.dm.name, avatar: c.dm.avatar, status: c.dm.status },
      },
      {
        ...convActions,
        openProfile: (u) => { showUserProfile.value = u.id },
        startCall:   userMenuHandlers.startCall,
        closeDM:     hideConv,
        deleteDM,
      })])
  } else {
    openMenu(e, [...markRead('group', c.group.id, c.group.unread), ...groupMenu({ id: c.group.id }, {
      ...convActions,
      // Both modals read `activeGroup`, so the group has to be opened first or
      // they'd act on whichever group happened to be selected.
      openInvites: () => { openGroup(c.group); showInviteGroup.value = true },
      editGroup:   () => { openGroup(c.group); showEditGroup.value = true },
      hideGroup:   hideConv,
      leaveGroup:  (id) => doLeaveGroup(id),
    })])
  }
}

// ── The chat list on a phone ───────────────────────────────────────────────
// Swipeable rows in place of the computer's (PhoneChatRow), fed by phoneRows.
/** What the rows' times are written against: "14:05" has to turn into "Yesterday". */
const rowNow = ref(Date.now())
const rowClock = minuteClock(() => { rowNow.value = Date.now() })
watch([isMobile, appFocused, shownList], () => rowClock(isMobile.value && shownList.value === 'home'), { immediate: true })
onBeforeUnmount(() => rowClock(false))

const personRooms = computed(() => roomsByPerson(voiceActivityByServer.value))
/** The voice room a person is in, when it is one you can see and its server is loaded. */
const roomOf = (userId: string): string | null => personRooms.value.get(userId) ?? null

const phoneChats = computed<{ c: Convo; row: ReturnType<typeof phoneRow> }[]>(was => {
  if (!isMobile.value) return []
  // Hidden under another tab, the rows stay as drawn: loading forty servers' rooms
  // must not work them out again each time.
  if (shownList.value !== 'home') return was ?? []
  const ctx: RowContext = {
    me: authUser.value?.id ?? '', now: rowNow.value,
    // On a phone no chat is open while the list is up, though the view still names one.
    activeId: !mobileNav.onConversation.value ? null
      : view.value === 'dm' ? activeDM.value?.id ?? null
      : view.value === 'group' ? activeGroup.value?.id ?? null
      : view.value === 'notices' && noticeServerId.value ? noticeConvId(noticeServerId.value) : null,
    muted: isConvMuted, pinned: isPinned, inCall: convHasCall,
    typing: typingUsers.value, roomOf, groupName: groupDisplayName,
    presence: livePresence, serverIcon: serverIconFor,
  }
  return conversations.value.map(c => ({ c, row: phoneRow(c, ctx) }))
})

/** The tab bar's counts. Apart from the rows: who is typing and the time are nothing to it. */
const phoneTabBadges = computed(() => tabBadges({
  chats: conversations.value.map(c => ({
    id: c.id,
    unread: c.kind === 'dm' ? c.dm.unread : c.kind === 'group' ? c.group.unread : c.thread.unread,
  })),
  isMuted: isConvMuted,
  servers: servers.value,
  // The rail's own count, which leaves muted channels and servers out.
  serverUnread: id => serverUnreads.value[id] ?? 0,
  voice: voiceActivityByServer.value,
}))

/** The chat whose swipe buttons show. One at a time. */
const openRow = ref<string | null>(null)
const setRowOpen = (id: string, open: boolean) => { openRow.value = nextOpen(openRow.value, id, open) }
const onRowTap = (e: MouseEvent) => {
  const at = e.target as Element
  const tap = tapWhileOpen(at.closest('.pc-row')?.getAttribute('data-chat') === openRow.value ? 'row'
    : at.closest('.sidebar') ? 'list' : 'outside')
  if (tap.close) openRow.value = null
  if (tap.swallow) { e.preventDefault(); e.stopPropagation() }
}
// Android Back sends Escape to what carries data-overlay (androidBack.ts).
const onRowKey = (e: KeyboardEvent) => { if (e.key === 'Escape') openRow.value = null }
/** Only while a row is open, and in the capture phase: before a row, or the rail, hears the tap. */
const listenForRow = (on: boolean) => {
  if (on) {
    document.addEventListener('click', onRowTap, true)
    document.addEventListener('keydown', onRowKey)
  } else {
    document.removeEventListener('click', onRowTap, true)
    document.removeEventListener('keydown', onRowKey)
  }
}
watch(() => openRow.value !== null, listenForRow)
onBeforeUnmount(() => listenForRow(false))
watch([view, () => mobileNav.tab.value, () => mobileNav.onConversation.value, isMobile], () => { openRow.value = null })
watch(() => rowStand(openRow.value, () => phoneChats.value), (now, before) => {
  if (movedOn(before, now)) openRow.value = null
})

const openChat = (c: Convo) => {
  joins.drop()
  openRow.value = null
  if (c.kind === 'dm') void openDM(c.dm)
  else if (c.kind === 'group') void openGroup(c.group)
  else openNotices(c.thread.serverId)
}
const openRowMenu = (e: MouseEvent, c: Convo) => {
  openRow.value = null
  openConversationMenu(e, c)
}
// A swipe, a button or the menu, chosen by hand: read whether or not the chat is on screen.
const readByHand = (kind: 'dm' | 'group', id: string): void => {
  readConversation(kind, id)
  // Never on screen, so the app has not been told to take its notification away.
  try { appBridge()?.seen?.({ kind, id }) } catch { /* the app's to report */ }
}
const readChat = (c: Convo): void => c.kind === 'server' ? readNotices(c.thread.serverId) : readByHand(c.kind, c.id)
const toggleRowMute = (id: string) => void convActions.setMute(id, isConvMuted(id) ? null : 'forever')
const toggleRowPin = (id: string) => void convActions.setPinned(id, !isPinned(id))

// The sidebar header's chevron — the home for server-level actions (invite,
// channel management, leave/delete) that had nowhere to live before. Also the
// keyboard activation target: Invite People / Leave / Delete Server exist
// nowhere else in the UI, so Enter/Space here has to work, not just a click.
/**
 * Right-click on empty sidebar space — Discord puts the add-actions here and
 * it is where people reach for them, rather than travelling to the header
 * chevron for the thing you do most in a young server.
 *
 * Rows come from the same builder the header menu uses, so the two can never
 * drift apart. Someone who may add nothing gets an empty list and no menu at
 * all: an empty box that appears and does nothing is worse than nothing.
 */
const openSidebarMenu = (e: MouseEvent) => {
  const s = activeServer.value
  if (!s) return
  const items = buildSidebarMenu(s, serverMenuHandlers(), serverMenuAccess(s.id))
  if (!items.length) return
  openMenu(e, items)
}

// Shared by the header chevron and the sidebar background so both menus act
// through exactly the same handlers.
const serverMenuHandlers = () => ({
  ...notifyActions,
  // By the id the menu names: the rail's menu can be opened on a server
  // that is not the one open.
  markRead:      (sid: string) => {
    clearServerUnread(sid).forEach(clearAlert)
    // No later request marks a whole server again, so a failure leaves a trace.
    api.markServerRead(sid).catch(e => console.warn('[servers] not marked read', e))
  },
  invitePeople:  () => { showInvite.value = true },
  createChannel: () => { openCreateChannel(null) },
  createCategory: openCreateCategory,
  leaveServer:   doLeaveServer,
  deleteServer:  doDeleteServer,
  voiceServers:  () => { showVoiceServers.value = true },
  serverSettings: (sid: string) => { serverSettingsFor.value = sid },
  copy:          copyText,
})

/** What the server menus may offer here — each row's own permission, which
 *  the owner holds every one of. */
const serverMenuAccess = (sid: string) => ({
  invite:         canInServer(sid, 'CreateInvite'),
  manageChannels: canInServer(sid, 'ManageChannels'),
  manageServer:   canInServer(sid, 'ManageServer'),
})

// Manage Server, and gated on the row that opens it rather than re-checked
// here: buildServerMenu omits Voice Servers for anyone without it, and every
// endpoint the modal writes through 403s them server-side.
const showVoiceServers = ref(false)
// The server id whose settings are open, or null. Not a boolean + activeServer:
// the menu can be opened on a server you are not currently viewing.
const serverSettingsFor = ref<string | null>(null)

/** Right-click on a server's icon in the rail. */
const openRailMenu = (e: MouseEvent, srv: Server) => {
  const hasUnread = serverUnread(srv.id) > 0
  openMenu(e, () => buildRailMenu(srv, serverMenuHandlers(), hasUnread))
}

const openServerMenu = (e: MouseEvent | KeyboardEvent) => {
  const s = activeServer.value
  if (!s) return
  // Computed here rather than inside the menu builder because unread state
  // belongs to the sidebar, not to the menu's shape.
  const hasUnread = serverUnread(s.id) > 0

  // Same handlers the sidebar-background menu uses — see serverMenuHandlers.
  const items = () => buildServerMenu(s, authUser.value?.id, serverMenuHandlers(), serverMenuAccess(s.id), hasUnread)
  if (e instanceof MouseEvent) { openMenu(e, items); return }
  // A keyboard activation carries no pointer position — anchor the menu to
  // the header itself rather than guessing at coordinates.
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  openMenu({
    clientX: r.left,
    clientY: r.bottom,
    preventDefault:  () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  }, items)
}

// What may be done in the conversation on screen. A direct message and a group
// have no roles; in a server it is the channel's own answer. Nothing here reads
// ownership: the owner simply holds everything.
const abilities = computed(() => channelAbilities(
  view.value === 'server'
    ? perm => canInChannel(activeServerId.value, activeChannelId.value, perm)
    : null))

// The note takes the composer's place only once their access is known: a
// server still loading is not a refusal.
const composerLocked = computed(() =>
  view.value === 'server' && !!activeServerId.value && !!myAccessIn(activeServerId.value)
    && !abilities.value.send)

// ── Slowmode ────────────────────────────────────────────────────────────────
/** The active channel's setting, in seconds. Only channels have one. */
const slowmodeSeconds = computed(() =>
  view.value === 'server' ? (activeChannel.value?.slowmode ?? 0) : 0)

/** The API exempts whoever may manage messages here; the composer says so rather
 *  than leaving them to wonder why the timer never appears for them. */
const slowmodeExempt = computed(() => abilities.value.slowmodeExempt)

/**
 * When this person may next post, per channel, as epoch ms.
 *
 * Keyed by channel because the limit is: switching to a channel you have not
 * posted in must not inherit the countdown from the one you just left. Held
 * only for this session — the server is the authority and will answer 429 with
 * the real remaining time, so nothing is lost by forgetting on reload.
 */
const slowmodeUntil = ref<Record<string, number>>({})
const activeCooldownUntil = computed(() => {
  if (view.value !== 'server' || slowmodeExempt.value) return 0
  const cid = activeChannelId.value
  return cid ? (slowmodeUntil.value[cid] ?? 0) : 0
})
const noteSlowmode = (cid: string, seconds: number) => {
  if (seconds <= 0) return
  slowmodeUntil.value = { ...slowmodeUntil.value, [cid]: Date.now() + seconds * 1000 }
}

const openChannelMenu = (e: MouseEvent, ch: Channel) => {
  // Passed as a BUILDER, not a snapshot array: `activeCategories` and the
  // channel's own `category` are both live, and a category created or deleted
  // (by anyone, over a socket) while this menu is open must change what the
  // submenu offers rather than leaving a row that moves the channel into a
  // category that no longer exists.
  openMenu(e, () => buildChannelMenu(
    // Re-read from state rather than closing over the `ch` the click handed
    // us: after a move, `upsertChannel` replaces the object in the list, and
    // the stale one would keep the check mark on the old category.
    channelsByServer.value[ch.serverId]?.find(c => c.id === ch.id) ?? ch,
    canManageChannels.value,
    {
      ...notifyActions,
      rename: openRenameChannel,
      remove: doDeleteChannel,
      move:   doMoveChannel,
      copy:   copyText,
    },
    activeCategories.value,
  ))
}

// Move a channel between categories (or out of all of them). Manage Channels,
// like every other channel and category mutation — the row only exists for a
// viewer who holds it (see openChannelMenu above).
const doMoveChannel = async (ch: MenuChannel, categoryId: string | null) => {
  try {
    // `category` alone, no `name`: updateChannel takes the two fields
    // independently, so this cannot disturb a rename that is in flight.
    const { channel } = await api.updateChannelApi(ch.serverId, ch.id, { category: categoryId })
    // Folded in here rather than waiting for the `channel:updated` echo, same
    // as submitRenameChannel — the echo is harmless because upsertChannel
    // updates in place by id.
    if (!unmounted) upsertChannel(channel)
  } catch (e: any) {
    console.error('[doMoveChannel]', e)
    // Surface the server's own message — this is how "That category does not
    // belong to this server" (a category deleted out from under an open menu)
    // reaches the user instead of the move silently doing nothing.
    showToast(e?.message || 'Couldn’t move that channel')
  }
}

// Rename a channel — reuses the app's existing single-field edit modal
// (EditFieldModal) rather than a bespoke dialog, same as SettingsModal's
// username/email/displayName fields.
const renameChannelTarget = ref<MenuChannel | null>(null)
const renameChannelVal    = ref('')
const renameChannelBusy   = ref(false)
const renameChannelErr    = ref('')
/**
 * "Edit Channel" opens the settings dialog, which owns renaming among
 * everything else — a separate rename prompt beside a dialog with a name field
 * is two ways to do one thing, and they would drift.
 *
 * The menu hands back a MenuChannel (id, name, type), so the full record is
 * looked up here: the dialog needs topic/slowmode/userLimit/bitrate, and
 * seeding it from the narrow type would show defaults for a channel that has
 * values and then save those defaults back over them.
 */
const editChannelTarget = ref<Channel | null>(null)
const openRenameChannel = (ch: MenuChannel) => {
  const full = (channelsByServer.value[activeServerId.value ?? ''] ?? [])
    .find(c => c.id === ch.id)
  if (full) editChannelTarget.value = full
}
const submitRenameChannel = async () => {
  const target = renameChannelTarget.value
  if (!target) return
  const n = formatChannelName(renameChannelVal.value, target.type)
  if (!n || renameChannelBusy.value) return
  renameChannelBusy.value = true
  renameChannelErr.value  = ''
  try {
    const { channel } = await api.updateChannelApi(target.serverId, target.id, { name: n })
    // Fold it in here rather than waiting for the channel:updated echo, same
    // reasoning as CreateChannelModal — the echo is harmless since
    // upsertChannel updates in place by id.
    if (!unmounted) upsertChannel(channel)
    // Only close the dialog that's still on screen — the user may have
    // dismissed this one and opened rename on a different channel while the
    // PATCH was in flight (same closure-outliving-the-view hazard
    // CreateChannelModal's `gone` flag guards against).
    if (renameChannelTarget.value === target) renameChannelTarget.value = null
  } catch (e: any) {
    if (renameChannelTarget.value === target) renameChannelErr.value = e?.message || 'Could not rename that channel'
  } finally {
    // Unconditional: this is a plain busy mutex, not per-target state. The
    // guard above on submitRenameChannel's own entry (renameChannelBusy.value)
    // means only one request can ever be in flight at a time, so whichever
    // finally runs always belongs to the request that set this flag — there
    // is no stale-response race here. Gating this reset on `renameChannelTarget
    // .value === target` (like the data writes above, which genuinely do need
    // it) was the bug: once a rename closed the dialog on success, the target
    // was already null, so the busy flag could never be cleared again and
    // every later Edit Channel opened permanently stuck in the saving state.
    renameChannelBusy.value = false
  }
}

const doDeleteChannel = (ch: MenuChannel) => {
  openConfirm({
    title: 'Delete Channel',
    message: `Delete #${ch.name}? This cannot be undone — the channel will be gone for everyone in this server.`,
    confirmLabel: 'Delete',
    danger: true,
    action: async () => {
      try {
        await api.deleteChannelApi(ch.serverId, ch.id)
        // No local removeChannel call here: channel:deleted is broadcast to
        // every member including the owner, and the existing onChannelDeleted
        // handler already removes it from state and lands somewhere sensible
        // if it was the one on screen — mirroring doDeleteServer above.
      } catch (e: any) {
        console.error('[doDeleteChannel]', e)
        // Surface the server's own message rather than a generic fallback —
        // this is how "You cannot delete the last text channel" reaches the
        // user instead of being swallowed.
        showToast(e?.message || 'Couldn’t delete the channel')
      }
    },
  })
}

// ── Categories ─────────────────────────────────────────────────────────────
// createCategory/updateCategory/deleteCategory all need Manage Channels
// (server/controllers/categoriesController.ts), so every entry point below is
// gated on it — buildCategoryMenu for the menu, the header's `+`, and
// buildServerMenu for Create Category.
const openCategoryMenu = (e: MouseEvent, category: Category) => {
  const ids = categoryIds()
  const i = ids.indexOf(category.id)
  const inIt = () => (channelsByServer.value[category.serverId] ?? []).filter(c => (c.category ?? null) === category.id)
  openMenu(e, () => buildCategoryMenu(category, canManageChannels.value, {
    ...notifyActions,
    // Only what the server will take: it refuses voice and locked channels.
    markRead: () => inIt().filter(c => c.type === 'text' && !c.locked).forEach(c => readChannel(c.id)),
    // The header's `+` and this row are the same action; both name the
    // category so the channel lands in the group the user pointed at.
    createChannel: (c) => openCreateChannel(c.id),
    rename:        openRenameCategory,
    remove:        doDeleteCategory,
    copy:          copyText,
    moveUp:        (c) => moveCategoryBy(c, -1),
    moveDown:      (c) => moveCategoryBy(c, 1),
  }, { first: i <= 0, last: i === -1 || i === ids.length - 1 }, inIt().some(c => !!unreadChannels.value[c.id])))
}

// Create and rename both reuse EditFieldModal, exactly as channel rename does
// above — a category is one field, and a bespoke dialog for it would be a
// third thing to keep in visual sync with the other two.
//
// The target server is captured when the dialog opens rather than read from
// activeServer at submit time: the POST can outlive a rail click, and creating
// a category in whichever server the user happened to switch to would be
// silent and wrong.
const createCategoryServer = ref<string | null>(null)
const createCategoryVal    = ref('')
const createCategoryBusy   = ref(false)
const createCategoryErr    = ref('')
const openCreateCategory = (sid: string) => {
  createCategoryServer.value = sid
  createCategoryVal.value    = ''
  createCategoryErr.value    = ''
}
const submitCreateCategory = async () => {
  const sid = createCategoryServer.value
  if (!sid) return
  const name = createCategoryVal.value.trim()
  if (!name || createCategoryBusy.value) return
  createCategoryBusy.value = true
  createCategoryErr.value  = ''
  try {
    const { category } = await api.createCategoryApi(sid, name)
    // Fold it in here rather than waiting for the category:created echo, same
    // reasoning as the channel paths — the echo is harmless since
    // upsertCategory updates in place by id.
    if (!unmounted) upsertCategory(category)
    if (createCategoryServer.value === sid) createCategoryServer.value = null
  } catch (e: any) {
    // The server's own message is what carries the category cap
    // ("A server can have at most N categories") — a generic fallback would
    // swallow the one thing the user needs to know.
    if (createCategoryServer.value === sid) createCategoryErr.value = e?.message || 'Could not create that category'
  } finally {
    // Unconditional, like submitRenameChannel's: a plain busy mutex, not
    // per-target state, and gating it on the target being unchanged is what
    // left the channel rename dialog stuck in its saving state.
    createCategoryBusy.value = false
  }
}

/*
 * Opens the full settings modal, not a rename box.
 *
 * The menu item still says Edit, and Overview still renames — but a category
 * now also decides who can see every channel under it, and that does not
 * belong behind a single text field.
 */
const editCategoryTarget = ref<Category | null>(null)
const openRenameCategory = (c: MenuCategory) => {
  // The menu row is a light shape; the stored one carries the overwrites the
  // Permissions tab reads.
  editCategoryTarget.value =
    activeCategories.value.find(x => x.id === c.id)
    ?? { id: c.id, serverId: activeServer.value?.id ?? '', name: c.name, overwrites: [] }
}
const onCategorySaved = (cat: WireCategory) => {
  // Straight through the same path a socket update takes, so the sidebar and
  // this modal cannot disagree about the name.
  upsertCategory(cat)
  editCategoryTarget.value = activeCategories.value.find(x => x.id === cat.id) ?? null
}

/**
 * Deleting a category does NOT delete its channels — deleteCategory reparents
 * them to uncategorised first and only then removes the category (see the
 * comment on that controller). The confirmation has to say so in those words:
 * an owner who reads "Delete POSTS?" next to a red button assumes the four
 * channels inside go with it, and never clicks it again.
 *
 * The count is read from `groupedChannels`, which is the same grouping the
 * sidebar renders — so the number in the message is the number of rows the
 * user can see under that header, not an estimate. `groupedChannels` covers
 * the ACTIVE server only, which is exactly the scope this can be opened from
 * (a header in the current server's sidebar).
 */
const doDeleteCategory = (cat: MenuCategory) => {
  const group = groupedChannels.value.find(g => g.category?.id === cat.id)
  const count = group ? group.text.length + group.voice.length : 0
  const message = count === 0
    ? `Delete ${cat.name}? It has no channels in it, so nothing else changes.`
    : `Delete ${cat.name}? Its ${count} channel${count === 1 ? '' : 's'} will move out of ` +
      `the category and stay in the server — ${count === 1 ? 'it won’t' : 'they won’t'} be deleted.`
  openConfirm({
    title: 'Delete Category',
    message,
    confirmLabel: 'Delete',
    danger: true,
    action: async () => {
      try {
        await api.deleteCategoryApi(cat.serverId, cat.id)
        // No local removeCategory call: category:deleted is broadcast to every
        // member including the owner, and onCategoryDeleted already drops the
        // category and reparents its channels — mirroring doDeleteChannel.
      } catch (e: any) {
        console.error('[doDeleteCategory]', e)
        showToast(e?.message || 'Couldn’t delete the category')
      }
    },
  })
}

// Open a DM straight from a profile card. Uses the user the modal already
// loaded rather than the friends list, so this works for someone you've met
// through a mutual friend and aren't friends with yet.
const openDMFromUser = (u: Record<string, any>) => {
  showUserProfile.value = null
  void openDM({
    id: u.id, name: u.displayName || u.username,
    avatar: avatarFor(u.username, u.avatar ?? null),
    status: (u.status || 'offline') as any, lastMsg: '',
  })
}

const openFriends = () => {
  joins.drop()
  view.value = 'friends'
  // On a phone the root screen is the conversation list, and Friends is
  // reached FROM it — so this pushes, exactly like opening a conversation.
  // Boot lands on view==='friends' with the stack unpushed, which is why the
  // list is what you see first rather than this.
  mobileNav.openConversation()
  activeDM.value = null
}

/** A server that was on screen and is gone. */
const leaveLostServer = (): void => {
  if (!isMobile.value) { openFriends(); return }
  if (view.value !== 'server') return
  if (mobileNav.onConversation.value || mobileNav.tab.value === 'servers') showTab('servers', false)
  else view.value = 'friends'
}

// ── What a phone's tab does to the view ─────────────────────────────────────
// Its lists are drawn by the tab alone; the view follows once one is up. Called
// from showTab and from the way back, never from a watch on the view: that
// changes while a notification is still opening its channel.
/**
 * Nothing here pushes a screen or reads anything: a list is up. `asked`: by a
 * tap. A follow that runs by itself does not try a failed server again.
 */
const followTab = (asked = false): void => {
  // Also a tap the slide has still to follow.
  if (asked && mobileNav.tab.value === 'servers') failedOpen = null
  if (unmounted || !isMobile.value || mobileNav.onConversation.value || pop.leaving()) return
  // Without its channels a server did not open, and is opened again.
  const serverUp = !!activeServer.value && !!channelsByServer.value[activeServer.value.id]
  const to = viewFollows(mobileNav.tab.value, view.value, serverUp)
  if (to === 'friends') { view.value = 'friends'; activeDM.value = null; return }
  const next = to === 'server' ? serverToFollow(servers.value, activeServer.value, failedOpen, id => opening.has(id)) : null
  if (next && !next.open) view.value = 'server'
  else if (next) void openServer(next.server)
  // None left to be on: a window widened from here must not draw an empty server.
  else if (to === 'server' && noServers.value) { view.value = 'friends'; activeDM.value = null }
}
/** The pop's length (--dur-4). Changing the view sooner changes what the leaving screen shows. */
const POP_MS = 340
const pop = createPopWait(followTab, POP_MS)
// At once, so that a server removed in the same breath finds the wait running.
watch(() => mobileNav.onConversation.value, pop.changed, { flush: 'sync' })
onBeforeUnmount(pop.stop)
// The server under a phone's Servers tab has gone, or the first has arrived.
watch([() => !!activeServer.value, () => servers.value.length], () => {
  if (!isMobile.value || mobileNav.tab.value !== 'servers' || activeServer.value) return
  // A conversation on its way off: the pop's own wait follows.
  if (pop.leaving()) return
  const first = servers.value[0]
  if (!mobileNav.onConversation.value) followTab()
  // Behind a message the list still has to be right: select one, leave the view.
  else if (first && view.value !== 'server') void enterServer(first.id).catch(e => console.warn('[servers] none opened under the message', e))
})
// A window made narrow: the tab comes from what the computer had up.
watch(isMobile, phone => {
  if (!phone) return
  if (mobileNav.tab.value === 'chats' || mobileNav.tab.value === 'servers') mobileNav.setHome(tabForView(view.value))
  followTab()
})

/** Whether the rail's list has arrived: until then, none is not "no servers". */
const serversLoaded = ref(false)
const noServers = computed(() => serversLoaded.value && servers.value.length === 0)
/** The list of servers was asked for and did not come. */
const serversFailed = ref(false)
const serversLost = computed(() => serversFailed.value && servers.value.length === 0)
const loadRail = () => loadServers()
  .then(() => {
    // After a failure the Voice tab is waiting for rooms anew.
    if (serversFailed.value) names.again(voiceUp.value)
    serversLoaded.value = true
    serversFailed.value = false
  })
  .catch(e => { console.warn('[servers] rail unavailable', e); serversFailed.value = true })
const retryingServers = ref(false)
const retryServers = async () => {
  if (retryingServers.value) return
  retryingServers.value = true
  await loadRail()
  if (unmounted) return
  retryingServers.value = false
}

// ── The phone's Voice tab and the sheet of a room ──────────────────────────
const voiceUp = computed(() => isMobile.value && mobileNav.tab.value === 'voice')
/** Its list stays made once shown, as the chats' does (see homeMade). */
const voiceMade = useKeptList(isMobile, () => voiceUp.value)
/** The chats' tab is up, where Live now stands. */
const chatsUp = computed(() => isMobile.value && mobileNav.tab.value === 'chats')
/** Somebody is in a room there and no member list has come: their names and faces would be guesses. */
const facesMissing = (sid: string): boolean => (voiceUp.value || chatsUp.value) && !!voiceActivityByServer.value[sid] && !membersByServer.value[sid]
const names = createRoomNames({
  needs: sid => !channelsByServer.value[sid] || facesMissing(sid),
  load: sid => Promise.all([
    channelsByServer.value[sid] ? null : loadServerDetail(sid),
    facesMissing(sid) ? loadServerMembers(sid) : null,
  ]),
})
onBeforeUnmount(() => names.stop())
// The badge counts only rooms with a name, and a room has none until its server is loaded.
watch(() => !isMobile.value ? '' : servers.value
  .filter(s => voiceActivityByServer.value[s.id]?.some(r => r.channelName === null)).map(s => s.id).join(),
ids => names.want(ids ? ids.split(',') : []))
// The tab loads the rest, and members wherever somebody is in a room.
watch([voiceUp, () => servers.value.map(s => (voiceActivityByServer.value[s.id] ? `${s.id}+` : s.id)).join()], ([up], [was]) => {
  if (!up) return
  if (!was) names.open()
  names.want(servers.value.map(s => s.id))
}, { immediate: true })
// Live now, over the chats: it asks for the servers that have somebody in a
// room, and no other.
watch(() => (chatsUp.value ? servers.value.filter(s => voiceActivityByServer.value[s.id]).map(s => s.id).join() : ''),
  ids => names.want(ids ? ids.split(',') : []), { immediate: true })
// One more try for what did not load, on coming back to Chats or reconnecting
// there: its rooms would be missing until Voice was opened.
watch([chatsUp, socketConnected], ([up, on], [was, wasOn]) => {
  if (!up || !on || (was && wasOn)) return
  const ids = servers.value.filter(s => voiceActivityByServer.value[s.id]).map(s => s.id)
  names.retry(ids)
  names.want(ids)
})
/** The room whose sheet is up. */
const sheetId = ref<string | null>(null)
const rooms = (): VoiceRoomRow[] => voiceRooms({
  servers: servers.value,
  channelsByServer: channelsByServer.value,
  locked: c => !!c.locked,
  peopleIn: id => (voiceRoomOccupants.value[voiceRoomName('channel', id, authUser.value?.id || '')] ?? [])
    .map(o => ({ id: o.id, name: o.name, avatar: o.avatar, crop: o.avatarCrop })),
})
const voiceRows = computed<VoiceRoomRow[]>(() => !isMobile.value || !(voiceUp.value || sheetId.value) ? [] : rooms())
const liveRows = computed<VoiceRoomRow[]>(() => (chatsUp.value ? rooms() : []))
const roomServers = () => serversLoaded.value ? servers.value.map(s => s.id) : null
// Another try counts: its servers are drawn before it is over. With no room
// drawn it is loading until everything has answered, so none is not "no rooms".
const voiceLoading = computed(() => retryingServers.value || names.waiting(roomServers())
  || (!voiceRows.value.length && names.answer(roomServers()) === 'loading'))
watch([voiceUp, voiceLoading], ([up, loading]) => { if (up && !loading) names.settle() })
/** No room, and not because there is none: a server did not come. */
const roomsFailed = computed(() => !voiceRows.value.length && serversLoaded.value && names.answer(roomServers()) === 'failed')
const retryRooms = () => names.retry(servers.value.map(s => s.id))
const liveRoomId = computed(() => liveVoiceChannel.value?.id ?? null)
const sheetRoom = computed(() => voiceRows.value.find(r => r.id === sheetId.value) ?? null)
// A room that is gone must not bring its sheet back when it returns.
watch(sheetRoom, room => { if (!room) sheetId.value = null })
watch([() => mobileNav.tab.value, () => mobileNav.onConversation.value, isMobile], () => { sheetId.value = null })

const joinFromVoice = (channelId: string) => {
  // Found before the sheet closes: without the tab up, the rows go with it.
  const room = voiceRows.value.find(r => r.id === channelId) ?? liveRows.value.find(r => r.id === channelId)
  sheetId.value = null
  if (room) void joinRoom(room.serverId, channelId)
}
const returnFromVoice = () => {
  joins.drop()
  if (noPushToTalkKey.value) { showPhoneCall(); return }
  // A narrow window with a mouse has no call screen: the stage is the pushed one.
  returnToCall()
  mobileNav.openConversation()
}
const openRoomPerson = (userId: string) => {
  const room = sheetRoom.value
  const person = room?.people.find(p => p.id === userId)
  sheetId.value = null
  // The row that was tapped leaves with the sheet: the card stands on the tab bar.
  const anchor = shellRef.value?.querySelector<HTMLElement>('.tabs-dock')
  if (!room || !person || !anchor) return
  profilePopout.value = {
    id: userId, anchor, placement: 'above', serverId: room.serverId,
    seed: { id: userId, username: person.name, displayName: person.name, avatar: person.avatar },
  }
}

const showJoinInvite = ref(false)
/** Closed first: the invite card it hands over to stands lower. */
const openInviteCode = (code: string) => {
  showJoinInvite.value = false
  joinPromptCode.value = code
}

/* ── Discover ──────────────────────────────────────────────────────────────
   A directory of servers whose owners published them. Nothing appears here
   that an owner did not deliberately list — see `isPublic` in the Server
   model. Fetched on open rather than cached: it changes when other people
   publish, not when this client does anything. */
/**
 * Discover has two directories: servers on this instance, and themes.
 *
 * The theme list is the same data Settings shows — imported rather than
 * repeated, so a palette added in one place cannot go missing in the other.
 */
const discoverTab = ref<'servers' | 'themes'>('servers')

/** Studio presets carry their accent; the built-ins leave it alone. */
const pickPreset = (t: ThemeOpt) =>
  familyOf(t.id) ? chooseVariant(t.id as LightVariant | DarkVariant) : chooseStudio(t.id, t.accent ? { accent: t.accent } : {})

/** A saved theme's swatch shows the surface and accent it would restore.
 *  Resolved against the SNAPSHOT's own theme, not the live one — a saved
 *  'auto' means "that theme's Sky", which can differ from whatever theme is
 *  on screen right now while browsing the list. */
const savedSwatch = (t: SavedTheme) => {
  const opt = ALL_PRESETS.find(o => o.id === t.theme.theme)
  return {
    background: opt?.preview.background || '#313338',
    boxShadow: `inset 0 -7px 0 ${resolveAccentHex(t.theme.accent, t.theme.theme)}`,
  }
}

const discoverServers = ref<WireServer[]>([])
const discoverLoading = ref(false)
const discoverError   = ref('')
const joiningServerId = ref<string | null>(null)

const openDiscover = async () => {
  joins.drop()
  view.value = 'discover'
  mobileNav.openConversation()
  activeDM.value = null

  discoverLoading.value = true
  discoverError.value = ''
  try {
    const { servers } = await api.getDiscoverServers()
    discoverServers.value = servers
  } catch (e: any) {
    discoverError.value = e?.message || 'Could not load Discover'
  } finally {
    discoverLoading.value = false
  }
}

const joinFromDiscover = async (srv: WireServer) => {
  joins.drop()
  if (joiningServerId.value) return
  joiningServerId.value = srv.id
  try {
    await api.joinPublicServer(srv.id)
    void refreshChannelCounts()
    // Re-read the rail from the server rather than pushing the row in by hand:
    // loadServers is what every other join path uses, and it keeps the rail's
    // ordering and unread state consistent with the backend.
    await loadServers()
    if (unmounted) return
    // Drop it from the directory immediately — it is in the rail now, and the
    // endpoint would exclude it on the next fetch anyway.
    discoverServers.value = discoverServers.value.filter(s => s.id !== srv.id)
    const joined = servers.value.find(s => s.id === srv.id)
    if (joined) {
      toServerList()
      await openServer(joined)
    }
  } catch (e: any) {
    discoverError.value = e?.message || 'Could not join that server'
  } finally {
    joiningServerId.value = null
  }
}

/** The server the last openServer could not open. */
let failedOpen: string | null = null
/** Servers whose channels are on their way. */
const opening = reactive(new Set<string>())
/** A phone's selected server whose channels are not there and not coming: its list says so. */
const serverMissing = computed(() => isMobile.value && !!activeServer.value
  && !channelsByServer.value[activeServer.value.id] && !opening.has(activeServer.value.id) && !loadingServerDetail.value)
/** A server picked in the rail. */
const pickServer = (srv: Server): void => {
  joins.drop()
  void openServer(srv)
}
const openServer = async (srv: Server) => {
  failedOpen = null
  view.value = 'server'
  // A modal opened against the server you're leaving must not outlive it.
  // InviteServerModal is additionally keyed on activeServer.id (belt and
  // braces against a switch that races its own onMounted load), but
  // CreateChannelModal has no such key, so this reset is the only guard it
  // gets.
  showInvite.value = false
  showCreateChannel.value = false
  // Same reasoning for the category dialogs: both hold a server id captured
  // when they opened, so leaving one open across a rail click would either
  // write into the server you just left or sit there describing a category
  // that isn't on screen any more.
  createCategoryServer.value = null
  editCategoryTarget.value = null
  try {
    // enterServer is useServers' openServer: sets activeServerId, fetches the
    // channel list the first time, and picks the landing channel.
    opening.add(srv.id)
    try { await enterServer(srv.id) }
    finally { opening.delete(srv.id) }
  } catch (e) {
    if (unmounted) return
    console.error('[openServer]', e)
    failedOpen = srv.id
    showToast('Could not open that server')
    // enterServer already set activeServerId before the throw, but never
    // reached selectLanding — activeChannelId is left pointing at whatever
    // channel was active in the PREVIOUS server. Clear it and leave via
    // Friends rather than stranding the user on a server view with someone
    // else's channel selected underneath it.
    if (!isMobile.value) {
      activeChannelId.value = null
      openFriends()
      return
    }
    // A phone stays on its Servers tab with the message, and nothing is pushed.
    // The person may have opened something else meanwhile, which stays.
    const left = afterFailedOpen({ failed: srv.id, selected: activeServerId.value, view: view.value })
    if (left.clear) activeChannelId.value = null
    if (left.pop) mobileNav.backToList()
    return
  }
  if (unmounted) return
  // Members follow the same fetch-once-per-server rule as channels/categories
  // above, but a failure here degrades quietly (empty panel, logged) rather
  // than bouncing the user back to Friends — same treatment as
  // loadChannelHistory below: the channel view they came here for already
  // loaded fine, and losing the member sidebar is not worth losing that too.
  // Roles ride along with members (the role submenu, profile chips and @role
  // mentions read them from the shared store) and load beside them, not after
  // them. Each catches its own failure, so one cannot block the other or the
  // history.
  const membersLoad = membersByServer.value[srv.id]
    ? undefined
    : loadServerMembers(srv.id).catch(e => console.error('[openServer members]', e))
  const rolesLoad = serverRoles.rolesByServer.value[srv.id]
    ? undefined
    : serverRoles.loadServerRoles(srv.id).catch(e => console.error('[openServer roles]', e))
  await Promise.all([membersLoad, rolesLoad])
  if (activeChannelId.value) await loadChannelHistory(activeChannelId.value)
}

/**
 * A server just made or joined is shown in the phone's Servers tab. Before the
 * view changes, so that the conversation that was up is off the screen and
 * nothing is read on the way. Not showTab: its followTab would open the server
 * that was up, under the one about to be.
 */
const toServerList = (): void => {
  if (!isMobile.value) return
  mobileNav.setHome('servers')
  mobileNav.backToList()
}

const onServerCreated = async (serverId: string) => {
  // The modal already folded the new server and its two default channels
  // into state via receiveDetail, so enterServer finds them cached and
  // makes no second request. Members are not part of that payload, though —
  // CreateServerModal never populates membersByServer — so the guarded fetch
  // below always runs once for a just-created server.
  toServerList()
  view.value = 'server'
  showInvite.value = false
  showCreateChannel.value = false
  // A server's starting point is made when the list is first asked for: without
  // this, what is written before the next start would count as read.
  void refreshChannelCounts()
  await enterServer(serverId)
  const membersLoad = membersByServer.value[serverId]
    ? undefined
    : loadServerMembers(serverId).catch(e => console.error('[onServerCreated members]', e))
  const rolesLoad = serverRoles.rolesByServer.value[serverId]
    ? undefined
    : serverRoles.loadServerRoles(serverId).catch(e => console.error('[onServerCreated roles]', e))
  await Promise.all([membersLoad, rolesLoad])
  if (activeChannelId.value) await loadChannelHistory(activeChannelId.value)
}

// ── Send message ───────────────────────────────────────────────────────────
// ── Attachments in the composer ─────────────────────────────────────────────
// The tray belongs to the conversation it was filled in (see useAttachmentTray);
// these say which conversation that is, whether files may go there, and how big.
const tray = useAttachmentTray()
const composerRef = ref<InstanceType<typeof MessageInput> | null>(null)
/** What the call bar rests on in a conversation (see the call at the bottom). */
const composerHeight = useBoxHeight(() => (composerRef.value?.$el as HTMLElement | undefined) ?? lockedRef.value)
// Over the details page and the pinned messages it rests at the bottom edge,
// and they end above it.
const barPageUp = computed(() => (showPinned.value && mobileNav.onConversation.value) || (showDetails.value && isMobile.value && (view.value === 'dm' || view.value === 'group')))
const barBottom = computed(() => (barPageUp.value ? 0 : callBarBottom(mobileProgress.value, tabsHeight.value, composerHeight.value)))
const convKey = computed(() =>
  view.value === 'dm' && activeDM.value ? `dm:${activeDM.value.id}`
  : view.value === 'group' && activeGroup.value ? `group:${activeGroup.value.id}`
  : view.value === 'server' && activeChannelId.value ? `chan:${activeChannelId.value}`
  : 'none')
/** Presentation only — the send is checked again on the server. */
const canAttach = computed(() => abilities.value.attach)
const attachLimits = computed(() => instanceProfile.value?.attachments ?? { maxBytes: 25 * 1024 * 1024, maxFiles: 10 })
const dropTarget = computed(() =>
  view.value === 'dm' && activeDM.value ? `@${activeDM.value.name}`
  : view.value === 'group' && activeGroup.value ? groupDisplayName(activeGroup.value)
  : `#${activeChannel.value?.name ?? ''}`)

// Dropping files anywhere on the conversation. dragenter/dragleave fire for
// every child crossed, so a depth count — not a boolean — says when the
// pointer has really left.
const dragDepth = ref(0)
const draggingFiles = computed(() => dragDepth.value > 0)
const carriesFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
const onDragEnter = (e: DragEvent) => { if (carriesFiles(e)) { e.preventDefault(); dragDepth.value++ } }
const onDragOver = (e: DragEvent) => {
  if (!carriesFiles(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = canAttach.value ? 'copy' : 'none'
}
const onDragLeave = (e: DragEvent) => { if (carriesFiles(e)) dragDepth.value = Math.max(0, dragDepth.value - 1) }
const onDrop = (e: DragEvent) => {
  if (!carriesFiles(e)) return
  e.preventDefault()
  dragDepth.value = 0
  composerRef.value?.addFiles([...(e.dataTransfer?.files ?? [])])
}

const doSend = async () => {
  if (unmounted) return
  const text = newMessage.value.trim()
  const conv = convKey.value
  // Null while a file is still going up or cannot go; the composer holds
  // Send then too, so this only guards a stray Enter.
  const ready = tray.ready(conv)
  if (sendingMsg.value || ready === null) return
  if (!text && ready.length === 0) return
  const keys = ready.map(a => a.key)

  // A sent message goes on the newest end, which is not what is on screen while
  // you are back in history — so go there first, then send.
  const here = activeConv.value
  if (here && !windowOf(here.kind, here.id).live) await jumpToPresent()
  if (unmounted) return

  const name   = authUser.value?.displayName || authUser.value?.username || 'You'
  const userId = authUser.value?.id || 'me'

  if (view.value === 'dm' && activeDM.value) {
    sendingMsg.value = true
    newMessage.value = ''
    const taken = tray.take(conv)
    if (_typingTimer) clearTimeout(_typingTimer)
    sendTypingStop(activeDM.value.id)

    // Capture and clear reply set before async
    const replies   = replyTargetMeta.value
    const replyIds  = replies.map(r => r.id)
    replyTargets.value = []

    // Optimistic add
    const optimistic = sendDM(
      activeDM.value.id, name, userId, myAvatar.value, text,
      replies.map(r => ({ id: r.id, author: r.author, content: '' })),
      ready,
    )
    const dm = dmsData.value.find(d => d.id === activeDM.value!.id)
    if (dm) noteLast(dm, { content: text, attachments: ready, authorId: userId, authorName: name })

    await nextTick(); msgListRef.value?.scrollToBottom()
    if (unmounted) return

    try {
      if (socketConnected.value) {
        const ack = replyIds.length
          ? await sendReplySocket(activeDM.value.id, text, replyIds, name, myAvatar.value, keys)
          : await sendDMSocket(activeDM.value.id, text, name, myAvatar.value, [], keys)
        if (unmounted) return
        if (!ack.ok) throw new Error(ack.error)
        // Stamp dbId + resolved reply previews so socket ops work + pills show authors
        if (ack.message?._id) {
          const msgs = getDMMessages(activeDM.value.id)
          const m = msgs.find(m => m.id === optimistic.id)
          if (m) { (m as any).dbId = ack.message._id; if (ack.message.replyTo) m.replyTo = ack.message.replyTo }
        }
      } else {
        // Stamp from the 201 as the socket branch does from its ack, so the
        // echo the server now sends back to our own sockets finds it and stops.
        const res = await sendDMRest(activeDM.value.id, text, name, myAvatar.value, replyIds, keys)
        if (unmounted) return
        const msgs = getDMMessages(activeDM.value.id)
        const m = msgs.find(m => m.id === optimistic.id)
        if (m && res.message?._id) { (m as any).dbId = res.message._id; if (res.message.replyTo) m.replyTo = res.message.replyTo as any }
      }
    } catch (e) {
      if (unmounted) return
      console.error('[doSend]', e)
      const msgs = getDMMessages(activeDM.value.id)
      const m = msgs.find(m => m.id === optimistic.id)
      if (m) (m as any).failed = true
      // The files were never claimed: give them back to send again.
      tray.restore(conv, taken)
    } finally {
      sendingMsg.value = false
    }
  } else if (view.value === 'group' && activeGroup.value) {
    sendingMsg.value = true
    newMessage.value = ''
    const taken = tray.take(conv)
    if (_typingTimer) clearTimeout(_typingTimer)

    const replies  = replyTargetMeta.value
    const replyIds = replies.map(r => r.id)
    replyTargets.value = []

    const optimistic = sendGroup(
      activeGroup.value.id, name, userId, myAvatar.value, text,
      replies.map(r => ({ id: r.id, author: r.author, content: '' })),
      ready,
    )
    const gEntry = groupsData.value.find(d => d.id === activeGroup.value!.id)
    if (gEntry) noteLast(gEntry, { content: text, attachments: ready, authorId: userId, authorName: name })

    await nextTick(); msgListRef.value?.scrollToBottom()
    if (unmounted) return

    try {
      if (socketConnected.value) {
        const ack = await sendGroupSocket(activeGroup.value.id, text, name, replyIds, keys)
        if (unmounted) return
        if (!ack.ok) throw new Error(ack.error)
        if (ack.message?._id) {
          const msgs = getGroupMsgs(activeGroup.value.id)
          const m = msgs.find(m => m.id === optimistic.id)
          if (m) { (m as any).dbId = ack.message._id; if (ack.message.replyTo) m.replyTo = ack.message.replyTo }
        }
      } else {
        // Socket down — persist over REST so the message survives a reload.
        const res = await sendGroupRest(activeGroup.value.id, text, name, replyIds, keys)
        if (unmounted) return
        const msgs = getGroupMsgs(activeGroup.value.id)
        const m = msgs.find(m => m.id === optimistic.id)
        if (m && res.message?._id) { (m as any).dbId = res.message._id; if (res.message.replyTo) m.replyTo = res.message.replyTo as any }
      }
    } catch (e) {
      if (unmounted) return
      console.error('[doSend group]', e)
      const msgs = getGroupMsgs(activeGroup.value.id)
      const m = msgs.find(m => m.id === optimistic.id)
      if (m) (m as any).failed = true
      tray.restore(conv, taken)
    } finally {
      sendingMsg.value = false
    }
  } else if (view.value === 'server') {
    sendingMsg.value = true
    const sid = activeServerId.value, cid = activeChannelId.value
    if (!sid || !cid) { sendingMsg.value = false; return }

    // `replyIds` in the DM and group branches is scoped inside each of those
    // blocks, so it is not in scope here — recompute it from the same source
    // and clear the targets the same way they do.
    const replies   = replyTargets.value
    const replyIds  = replyTargetMeta.value.map(r => r.id)
    replyTargets.value = []

    newMessage.value = ''
    const taken = tray.take(conv)
    // No optimistic insert: the POST returns the real message and the round
    // trip is local. An optimistic copy would need reconciling against both
    // the 201 and the channel:receive echo.
    try {
      const { message } = await sendChannelRest(sid, cid, text, replyIds, keys)
      if (!unmounted) pushChannelMessage(cid, toClientMessage(message, authUser.value?.id))
      // Started from the send that succeeded, not from the click: a failed
      // send must not lock the composer.
      if (!slowmodeExempt.value) noteSlowmode(cid, slowmodeSeconds.value)
    } catch (e: any) {
      if (unmounted) return
      newMessage.value = text     // give the text back rather than losing it
      replyTargets.value = replies // ...and the reply targets it was attached to
      tray.restore(conv, taken)    // ...and the files, which were never claimed
      // Slowmode is not an error. The composer already explains itself with a
      // countdown, and a red toast on top of it would read as a fault. The
      // server's remaining time wins over anything counted locally — a reload,
      // a second tab, or a clock that drifted all end up here.
      if (e?.status === 429 && typeof e.retryAfter === 'number') {
        noteSlowmode(cid, e.retryAfter)
      } else {
        console.error('[doSend channel]', e)
        showToast(e?.message || 'Message failed to send')
      }
    } finally {
      sendingMsg.value = false
    }
    await nextTick(); msgListRef.value?.scrollToBottom()
  }
}

// ── Accept friend request ──────────────────────────────────────────────────
// Declining used to be a pure client-side splice — the row vanished and the
// request was still sitting on the server, so it came back on the next load and
// the sender never learned anything had happened. `declineFriendRequest` had
// existed in useApi the whole time and was simply never called.
const doDecline = async (req: PendingRequest) => {
  decliningId.value = req._id
  try {
    await declineFriendRequest(req._id)
    pendingReqs.value = pendingReqs.value.filter(r => r._id !== req._id)
  } catch (e) { console.error('[doDecline]', e) }
  finally { decliningId.value = null }
}

const doAccept = async (req: PendingRequest) => {
  acceptingId.value = req._id
  try {
    await acceptFriendRequest(req._id)
    // Remove from pending, reload friends
    pendingReqs.value = pendingReqs.value.filter(r => r._id !== req._id)
    await loadFriends()
  } catch (e) { console.error('[doAccept]', e) }
  finally { acceptingId.value = null }
}

// ── Message actions ────────────────────────────────────────────────────────
// getMsgList lives up beside currentMessages — see the comment there.

// Edit — shown at once, sent to the server, and taken back if it refuses
const handleEditSave = async (msg: Message) => {
  const dbId = (msg as any).dbId
  const refused = await saveEdit(getMsgList(), msg, dbId && socketConnected.value
    ? () => sendEditSocket(dbId, msg.content)
    : null)
  if (refused) showToast(refused)
}
// Context menu version: msg there is a snapshot, re-fetch live message to edit in place
const handleCtxEdit = (msg: Message) => {
  const live = getMsgList().find(m => m.id === msg.id)
  if (live) msgListRef.value?.startEditExternal?.(live)
}

// React — socket-backed wherever the message has a dbId (DMs, groups, channels),
// local-only fallback otherwise
const handleReact = async (msgId: number, emoji: string) => {
  const list = getMsgList()
  const msg  = list.find(m => m.id === msgId)
  if (!msg) return
  if ((msg as any).dbId && socketConnected.value) {
    const ack = await sendReactSocket((msg as any).dbId, emoji)
    if (ack.ok && ack.reactions) {
      msg.reactions = ack.reactions.map((r: any) => ({
        emoji:   r.emoji,
        count:   r.count,
        reacted: r.userIds?.includes(authUser.value?.id) || false,
      }))
    }
  } else {
    if (view.value === 'dm' && activeDM.value) toggleDMReaction(activeDM.value.id, msgId, emoji)
    else if (view.value === 'server' && activeChannelId.value) toggleChannelReaction(activeChannelId.value, msgId, emoji)
  }
}
// Context menu version: takes (msg, emoji) instead of (msgId, emoji)
const handleCtxReact = (msg: Message, emoji: string) => handleReact(msg.id, emoji)

// Pin — update local + broadcast
const handlePinById = async (msgId: number) => {
  const list = getMsgList()
  const msg  = list.find(m => m.id === msgId)
  if (!msg) return
  const newPinned = !msg.pinned
  msg.pinned = newPinned
  if ((msg as any).dbId && socketConnected.value) {
    await sendPinSocket((msg as any).dbId, newPinned)
  }
}
const handlePin = (msg: Message) => handlePinById(msg.id)

// Delete — remove local + broadcast
/**
 * Deleting a message asks first.
 *
 * It used to go straight through — the only destructive action in the app
 * without a guard, while leaving a server, deleting a server, deleting a
 * channel and deleting a category all had one. It is also the destructive
 * action people take most often, by a wide margin, and the one most likely to
 * be a misclick: the row sits at the bottom of a menu whose other rows are
 * all harmless, and there is no undo behind it.
 *
 * The preview is deliberately part of the question. "Delete this message?"
 * asks you to trust that the app and you agree on which one; showing the text
 * lets you check.
 */
const DELETE_PREVIEW_MAX = 120

const handleDeleteById = (msgId: number) => {
  const list = getMsgList()
  const msg  = list.find(m => m.id === msgId)
  if (!msg) return

  const body = stripMarkers(previewText(msg)).replace(/\s+/g, " ").trim()
  const preview = body.length > DELETE_PREVIEW_MAX
    ? body.slice(0, DELETE_PREVIEW_MAX) + "…"
    : body

  openConfirm({
    title: "Delete Message",
    message: preview
      ? `Delete this message? This cannot be undone.

“${preview}”`
      : "Delete this message? This cannot be undone.",
    confirmLabel: "Delete",
    danger: true,
    action: async () => {
      // Re-read rather than closing over the row: the confirm is open across
      // an await, and the message can be deleted by its author on another
      // client while the dialog sits there.
      const live = getMsgList()
      const still = live.find(m => m.id === msgId)
      if (!still) return
      const dbId = (still as any).dbId
      deleteMessage(live, msgId)
      if (dbId && socketConnected.value) await sendDeleteSocket(dbId)
    },
  })
}
const handleDelete = (msg: Message) => handleDeleteById(msg.id)

const handleCopy   = (msg: Message) => navigator.clipboard.writeText(msg.content).catch(() => {})
const handleCopyId = (msg: Message) => navigator.clipboard.writeText((msg as any).dbId || String(msg.id)).catch(() => {})

// Reply — toggle a message in the reply set (multi-parent). Clicking reply on a
// new message adds it; clicking it again removes it.
const handleReply = (msg: Message) => {
  const key = (m: Message) => (m as any).dbId || String(m.id)
  const k = key(msg)
  const idx = replyTargets.value.findIndex(m => key(m) === k)
  if (idx === -1) replyTargets.value = [...replyTargets.value, msg]
  else            replyTargets.value = replyTargets.value.filter((_, i) => i !== idx)
  closeCtx()
  nextTick(() => {
    document.querySelector<HTMLInputElement>('.msg-input')?.focus()
  })
}
const clearReplyTarget = (id: string) => {
  replyTargets.value = replyTargets.value.filter(m => ((m as any).dbId || String(m.id)) !== id)
}

// ── Reaction picker (full modal, not float) ────────────────────────────────
const openReactionPickerById = (msgId: number) => {
  const list = getMsgList()
  const msg  = list.find(m => m.id === msgId)
  if (!msg) return
  reactionTargetDbId.value = (msg as any).dbId || null
  emojiTargetMsgId.value   = msgId
  showReactionPicker.value  = true
}
const openReactionPicker = (msg: Message) => openReactionPickerById(msg.id)

const handleReactionPickerSelect = async (emoji: string) => {
  showReactionPicker.value = false
  if (emojiTargetMsgId.value !== null) {
    await handleReact(emojiTargetMsgId.value, emoji)
  }
  reactionTargetDbId.value = null
  emojiTargetMsgId.value   = null
}

// ══ Reply tree — full branching family tree, not just one lineage ══════════
// A message can be replied to by several different messages (variants), and
// each of those can branch further. This finds the root of the whole thread
// and builds every branch stemming from it, not just the path back from the
// one message you held on.

const showReplyTree    = ref(false)
const replyTreeData     = ref<ReplyGraph | null>(null)
const replyTreeLoading = ref(false)

// Build the connected reply graph around the held message: walk its parents
// (via replyTo[]) and any loaded message that replies to a node, collecting a
// DAG of { nodes, edges }. Multi-parent replies make this a graph, not a tree —
// each node appears once, with an edge per parent→child link. Parents that
// aren't loaded locally become lightweight stub cards from their preview.
const keyOf = (m: Message) => (m as any).dbId || String(m.id)

const stubFromPreview = (p: { id: string; author: string; content: string }): Message => ({
  id: parseInt(p.id.slice(-8), 16) || Date.now(),
  dbId: p.id, author: p.author, authorId: '', content: p.content,
  time: '', timestamp: 0, avatar: avatarFor(p.author), reactions: [],
} as Message)

const buildReplyGraph = (held: Message): ReplyGraph => {
  const list = getMsgList()
  const byKey = new Map<string, Message>()
  list.forEach(m => byKey.set(keyOf(m), m))

  const nodes = new Map<string, Message>()
  const edges: { from: string; to: string }[] = []
  const seen  = new Set<string>()
  const queue: Message[] = [held]

  while (queue.length) {
    const m = queue.shift()!
    const k = keyOf(m)
    if (seen.has(k)) continue
    seen.add(k); nodes.set(k, m)

    // Parents this message replied to
    for (const p of (m.replyTo || [])) {
      edges.push({ from: p.id, to: k })
      const pm = byKey.get(p.id)
      if (pm) { if (!seen.has(p.id)) queue.push(pm) }
      else if (!nodes.has(p.id)) { nodes.set(p.id, stubFromPreview(p)); seen.add(p.id) }
    }
    // Loaded messages that replied to this one
    for (const c of list) {
      if ((c.replyTo || []).some(p => p.id === k)) {
        edges.push({ from: k, to: keyOf(c) })
        if (!seen.has(keyOf(c))) queue.push(c)
      }
    }
  }

  const uniqEdges = [...new Map(edges.map(e => [`${e.from}->${e.to}`, e])).values()]
  return { nodes: [...nodes.values()], edges: uniqEdges, targetId: keyOf(held) }
}

const openReplyTree = (msg: Message) => {
  showReplyTree.value    = true
  replyTreeLoading.value = false
  replyTreeData.value    = buildReplyGraph(msg)
}
const closeReplyTree = () => { showReplyTree.value = false; replyTreeData.value = null }

/**
 * Scroll to and briefly highlight a message by its dbId, loading the history
 * around it first when it is not in the window. It used to give up silently
 * on anything not already loaded, which was every reply quote older than the
 * newest fifty messages. The one entry point for reply quotes, pinned
 * messages, and search results once they have switched to the channel.
 */
const jumpToMessage = async (dbId: string) => {
  if (await msgListRef.value?.revealMessage(dbId)) return
  const c = activeConv.value
  if (!c) return
  try {
    const page = await fetchHistory(c, { around: dbId })
    if (unmounted || !sameConv(c)) return
    setWindow(c.kind, c.id, toClient(page), page)
  } catch (e: any) {
    showToast(e?.message || 'Couldn’t find that message')
    return
  }
  await msgListRef.value?.revealMessage(dbId)
}

// ── Emoji picker for input box (float, unchanged) ──────────────────────────
const emojiPickerTab    = ref<'emojis' | 'gifs' | 'stickers'>('emojis')
const openEmojiForInput = ()               => { emojiTargetMsgId.value = null;  emojiPickerTab.value = 'emojis'; showEmojiPicker.value = true }
// The composer's GIF button was inert — no handler at all. It opens the same
// picker as the emoji button, just landing on the GIF tab, rather than adding a
// second modal that would need its own search, loading and error states.
const openGifForInput   = ()               => { emojiTargetMsgId.value = null;  emojiPickerTab.value = 'gifs';   showEmojiPicker.value = true }
const handleEmojiSelect = (emoji: string)  => {
  if (emojiTargetMsgId.value !== null) handleReact(emojiTargetMsgId.value, emoji)
  else newMessage.value += emoji
  showEmojiPicker.value = false
}

// GIFs send immediately as their own message, same as every real chat app —
// they don't get appended into whatever you were typing. Only valid from the
// main input (emojiTargetMsgId === null); reacting to a message with a GIF
// isn't a supported concept here, same as Discord's own reaction picker only
// accepting emoji.
const handleGifSelect = (url: string) => {
  if (emojiTargetMsgId.value !== null) { showEmojiPicker.value = false; return }
  newMessage.value = url
  doSend()
  showEmojiPicker.value = false
}

// ── Context menu ───────────────────────────────────────────────────────────
const openCtx = (e: MouseEvent, msg: Message) => {
  e.preventDefault(); e.stopPropagation()
  // System logs (call started/ended, renames, joins) aren't authored messages:
  // Reply, Edit, Pin and Delete are all meaningless on them. They get their own
  // short menu, built on the shared primitive rather than the older bespoke one.
  if (msg.kind === 'system') {
    openMenu(e, [
      { label: 'Copy Text', icon: Copy, onSelect: () => copyText(msg.content, 'Text') },
      ...(msg.dbId
        ? [{ label: 'Copy Message ID', icon: Copy, onSelect: () => copyText(msg.dbId!, 'Message ID') }]
        : []),
    ])
    return
  }
  const isOwn = msg.authorId === (authUser.value?.id || "me")
  ctxMsg.value = msg
  openMenu(e, buildMessageMenu(
    { isOwn, hasReplyChain: !!msg.replyTo, pinned: !!msg.pinned, previews: msg.previews?.length ?? 0, can: abilities.value },
    {
      addReaction: () => openReactionPicker(msg),
      reply:       () => handleReply(msg),
      replyChain:  () => openReplyTree(msg),
      edit:        () => handleCtxEdit(msg),
      copyText:    () => handleCopy(msg),
      pin:         () => handlePin(msg),
      copyId:      () => handleCopyId(msg),
      remove:      () => handleDelete(msg),
      removePreviews: () => removePreviewsOf(msg),
    },
  ))
}
const closeCtx = () => closeMenu()

// Cleared after the menu has finished leaving, not the moment it closes:
// clearing synchronously would pull the quick-reaction strip out from under
// the exit transition while the rest of the menu is still fading.
watch(() => menu.open, (open) => {
  if (!open) setTimeout(() => { if (!menu.open) ctxMsg.value = null }, 160)
})

// ── Global key / click handlers ────────────────────────────────────────────
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') {
    // An open context menu owns this press: ContextMenu's own handler closes
    // the flyout first, then the menu, and marks the press handled. This
    // listener is on `document`, so it runs before every window listener; if
    // it closed the menu itself the press would reach the layer under it
    // (Server Settings) looking unhandled, and that would close too.
    if (menu.open) return
    showSettings.value = showAddFriend.value = showQuickSwitcher.value =
    showEmojiPicker.value = showPinned.value = showReactionPicker.value =
    showNewDM.value = showEditGroup.value = showInviteGroup.value =
    showCreateServer.value = showInvite.value = showCreateChannel.value = false
    // Never dismiss a confirm that's mid-action — ConfirmModal already
    // disables its own Cancel button while busy (see :disabled="busy"), and
    // this document-level handler must honour the same rule. Otherwise
    // Escape-ing a slow confirm lets a second one open before the first
    // settles, and runConfirm's finally would null out the wrong one.
    if (!confirmState.value?.busy) confirmState.value = null
    replyTargets.value = []
    showUserProfile.value = null
    closeCtx()
  }
}
const onClick = () => { closeCtx(); showEmojiPicker.value = false }

// Target of the skip link. Queried rather than ref-forwarded through
// MessageInput because the composer only exists on some views, and a ref
// that is null half the time invites callers to stop checking.
const focusComposer = () => {
  const el = document.querySelector<HTMLTextAreaElement>('.msg-input')
  el?.focus()
}

// ── Keyboard shortcuts ─────────────────────────────────────────────────────
// Discord's bindings, deliberately — see useShortcuts for why they are not
// ours to redesign.
useShortcuts({
  quickSwitcher: () => { showQuickSwitcher.value = true },
  toggleMute:    () => onToggleMute(),
  toggleDeafen:  () => onToggleDeafen(),
  isCustomBound: isCustomPress,

  // Walks the flattened text channels in the order the sidebar draws them,
  // so Alt+Down goes to what is visually next rather than to whatever the
  // unordered channel map happens to yield.
  cycleChannel: (dir) => {
    const flat = sidebarGroups.value.flatMap(g => g.text).filter(c => !c.locked)
    if (flat.length < 2) return
    const at = flat.findIndex(c => c.id === activeChannelId.value)
    const next = flat[(Math.max(0, at) + dir + flat.length) % flat.length]
    if (next) void selectChannel(next)
  },

  // A modal owns the keyboard while it is up. confirmState is included
  // because a destructive dialog is exactly where a stray chord does damage.
  isBlocked: () =>
    showSettings.value || showAddFriend.value || showQuickSwitcher.value ||
    showEmojiPicker.value || showPinned.value || showReactionPicker.value ||
    showNewDM.value || showEditGroup.value || showInviteGroup.value ||
    showCreateServer.value || showInvite.value || showCreateChannel.value ||
    !!confirmState.value || !!modAction.value || !!showUserProfile.value,
})

// ── Lifecycle ──────────────────────────────────────────────────────────────
/** The friends, DMs and groups have loaded: what a tap from the Android app needs to find its conversation. */
const booted = ref(false)
const whenBooted = (): Promise<void> => booted.value ? Promise.resolve() : new Promise(resolve => {
  const stop = watch(booted, v => { if (v) { stop(); resolve() } })
})
onMounted(async () => {
  socketConnect()
  setupSocket()
  // Watch for inactivity so auto-idle can kick in. Only ever downgrades a
  // chosen status of 'online' — see server/state/presence.ts.
  startIdleWatch()
  if (authUser.value?.status) chosenStatus.value = authUser.value.status as any

  // Detached, like the prefs and DM-history fetches inside loadFriends, and
  // fired before them so the rail paints without waiting on the friends list.
  // The rail is the app's spine — an empty one reads as "you have no servers"
  // rather than "this failed", so a failure is worth a console warning even
  // though it must not block the rest of boot.
  void loadRail()

  await loadFriends()
  await loadMyGroups()
  if (unmounted) return
  booted.value = true

  document.addEventListener('keydown', onKey)
  document.addEventListener('click',   onClick)
})
onBeforeUnmount(() => {
  stopIdleWatch()
  socketDisconnect()
  history.stop()
  // Server state lives at module scope, and this component unmounts exactly
  // once — on logout, when App.vue swaps in AuthPage without reloading the
  // page. Logging back in as someone else in the same tab would otherwise
  // still show the previous account's servers in the rail, and clicking one
  // would find its channels already cached and skip the fetch entirely.
  resetServers()
  resetNotices()
  // Same reason as resetServers directly above: the shell is swapped without a
  // page reload, so a call this account could see must not be inherited by the
  // next one to log in on this device.
  resetCalls()
  // And the files waiting in the composer.
  tray.reset()
  // Same reason: a second account on this device must not inherit the first
  // one's status dots while its own presence events are still arriving.
  resetPresenceMap()
  // And the phone's tab: the next account starts on its chats.
  mobileNav.selectTab('chats')
  // And what this one's chats left: the channels that alerted, who was typing,
  // the messages themselves, and which chats are muted and pinned.
  resetAlerts()
  resetTyping()
  resetMessages()
  setAllConvPrefs({})
  resetPreviewAsks()
  if (_typingTimer) clearTimeout(_typingTimer)
  // A hover in flight when the component goes away — logging out with the
  // pointer resting on a rail server — would otherwise fire its timer into a
  // dead component and leave a teleported panel over the auth page.
  railCard.close()
  document.removeEventListener('keydown', onKey)
  document.removeEventListener('click',   onClick)
})

// The Windows app's own title bar: this page's title, back and forward through
// the places visited, and the theme's colours. In a browser it does nothing.
useDesktopTitleBar({
  place: computed(() => ({
    view: view.value,
    serverId: view.value === 'server' ? activeServerId.value ?? null : view.value === 'notices' ? noticeServerId.value : null,
    channelId: view.value === 'server' ? activeChannelId.value ?? null : null,
    dmId: view.value === 'dm' ? activeDM.value?.id ?? null : null,
    groupId: view.value === 'group' ? activeGroup.value?.id ?? null : null,
  })),
  server: computed(() => (view.value === 'server' ? activeServer.value ?? null : null)),
  channel: computed(() => (view.value === 'server' ? activeChannel.value ?? null : null)),
  go: async (p) => {
    joins.drop()
    if (p.view === 'friends') { openFriends(); return true }
    if (p.view === 'discover') { await openDiscover(); return true }
    if (p.view === 'notices') {
      if (!noticeThreads.value.some(t => t.serverId === p.serverId)) return false
      openNotices(p.serverId!); return true
    }
    if (p.view === 'server') {
      const srv = servers.value.find(x => x.id === p.serverId)
      if (!srv) return false
      // Land on the channel asked for: the server's last one would be read,
      // and kept as read, without anyone having looked at it.
      if (p.channelId) lastChannelIn.value[srv.id] = p.channelId
      await openServer(srv)
      const ch = p.channelId ? channelsByServer.value[srv.id]?.find(c => c.id === p.channelId) : null
      if (ch && !unmounted) await selectChannel(ch)
      return true
    }
    if (p.view === 'dm') {
      const dm = dmsData.value.find(d => d.id === p.dmId)
      if (!dm) return false
      await openDM(dm)
      return true
    }
    if (p.view === 'group') {
      const g = groupsData.value.find(x => x.id === p.groupId)
      if (!g) return false
      await openGroup(g)
      return true
    }
    return false
  },
})

// ── notifications ───────────────────────────────────────────────────────────
// Placed last: the watchers below run at once, and read state declared above.
// See docs/superpowers/specs/2026-10-04-tray-and-notifications-design.md.


function noticeMe() {
  return {
    id: authUser.value?.id ?? '',
    displayName: authUser.value?.displayName ?? '',
    username: authUser.value?.username ?? '',
  }
}
/**
 * The conversation whose text is on screen, by the one rule (onScreen.ts). The
 * channel is one the open server really has: while another server loads,
 * activeChannelId still names a channel of the last one.
 */
function onScreen(): ConvRef | null {
  return conversationOnScreen({
    view: view.value,
    isMobile: isMobile.value,
    onConversation: mobileNav.onConversation.value,
    voiceStageOpen: voiceStageOpen.value || stageComing.value > 0,
    dmId: activeDM.value?.id ?? null,
    groupId: activeGroup.value?.id ?? null,
    channelId: activeChannel.value?.id ?? null,
  })
}
const ruleState = (): RuleState => ({
  me: noticeMe(),
  status: chosenStatus.value,
  focused: !backgrounded.value && (windowInFront.value ?? domInFront()),
  previews: notificationPrefs.previews,
  isMuted: isConvMuted,
  levelOf,
  open: onScreen(),
  sounds: { messages: notificationPrefs.messageSound, reading: notificationPrefs.readingSound },
  // The call's chat chimes wherever you are looking. In a DM call the call's id
  // is the partner's id, which is how onScreen() names that DM too.
  call: voice.connected ? {
    chats: callChats({
      kind: voice.activeKind,
      convId: voice.activeConvId,
      viewServerId: view.value === 'server' ? activeServerId.value : null,
      voiceServerId: liveVoiceChannel.value?.serverId ?? null,
      activeChannelId: activeChannelId.value,
    }),
    deafened: isDeafened(),
    sound: notificationPrefs.callChatSound,
  } : null,
})
/** The call's chat chimes at most once a second: a burst of messages is one ding. */
const callChatGate = createRateGate(1000)
/**
 * Any two chimes start at least 300 ms apart. One chime peaks near 0.33 after the
 * master gain, so two started within a few hundred ms of each other stack past
 * full scale and clip: a burst of messages is one ding, not a stack of them.
 */
const chimeGate = createRateGate(300)
/** Everything that might notify comes through here: its sound, then its notice. */
function consider(e: Incoming, iconSrc: string | null): void {
  // In the Android app's background its service has the sound and the notice.
  if (!pageAlerts.value) return
  const s = ruleState()
  // The gate is asked only when a chime would play, so a silent message (your
  // own, DND) never uses up the second.
  const chimed = chime(e, s)
  // Only the call chat's own chime is held to the second; with its switch off
  // a message there is an ordinary one.
  let sound = chimed && s.call?.sound && inCallChat(e, s) && !callChatGate() ? null : chimed
  if (sound && !chimeGate()) sound = null
  if (sound === 'message') soundMessage()
  else if (sound === 'notification') soundNotification()
  else if (sound === 'removed') soundRemoved()
  else if (sound === 'lifted') soundBanLifted()
  void notify(decide(e, s), iconSrc)
}

/** A channel is muted when it, its category or its server is. */
function channelMuted(ch: { id: string; category?: string | null; serverId: string }): boolean {
  return placeMuted({ channelId: ch.id, categoryId: ch.category ?? null, serverId: ch.serverId }, { isMuted: isConvMuted, levelOf })
}
/** The same, by id alone, for a channel that may not be loaded. */
function channelMutedById(cid: string): boolean {
  const home = channelHome(cid)
  return home ? channelMuted({ ...home.ch, serverId: home.srv.id }) : isConvMuted(cid)
}

/** A channel's server and names, from what is loaded. */
function channelHome(cid: string) {
  for (const srv of servers.value) {
    const ch = channelsByServer.value[srv.id]?.find(c => c.id === cid)
    if (ch) return { srv, ch }
  }
  return null
}

/** Open any conversation a notice names — the same moves as clicking it in the sidebar. */
const openConversationRef = async (c: ConvRef): Promise<boolean> => {
  if (unmounted) return false
  joins.drop()
  if (c.kind === 'dm') {
    const dm = dmsData.value.find(d => d.id === c.id)
    if (!dm) return false
    mobileNav.openConversation('chats')
    await openDM(dm); return true
  }
  if (c.kind === 'group') {
    const g = groupsData.value.find(x => x.id === c.id)
    if (!g) return false
    mobileNav.openConversation('chats')
    await openGroup(g); return true
  }
  const home = channelHome(c.id)
  if (!home) return false
  // As in `go`: land there, not on the server's last channel.
  lastChannelIn.value[home.srv.id] = home.ch.id
  await openServer(home.srv)
  if (unmounted) return false
  // Refused on a phone: it stayed on a list, and selectChannel would push.
  if (isMobile.value && !channelsByServer.value[home.srv.id]) return false
  // It has switched, or refused, by the time it returns; only the history is
  // waited for. Named after that wait, the home tab would pull the conversation
  // up again for somebody who had gone back.
  const shown = selectChannel(home.ch)
  if (activeChannelId.value === home.ch.id) mobileNav.openConversation('servers')
  await shown
  // It refuses a locked channel and leaves another on screen. A reply from a
  // notification must not be sent there.
  return activeChannelId.value === home.ch.id
}

const markConversationRead = (c: ConvRef | null): void => {
  if (!c) return
  if (c.kind === 'dm' || c.kind === 'group') readConversation(c.kind, c.id)
  else readChannel(c.id)
}

const stopNotices = onNoticeActivated(async a => {
  const c = a.notice.conversation
  const fromServer = serverOfNotice(a.notice.id)
  if (fromServer) {
    if (a.type === 'read') readNotices(fromServer)
    else if (noticeThreads.value.some(t => t.serverId === fromServer)) {
      joins.drop()
      openNotices(fromServer)
      mobileNav.openConversation('chats')
    }
    return
  }
  if (a.type === 'read') { markConversationRead(c); return }
  const opened = c ? await openConversationRef(c) : false
  // Through the chat box's own send path: a reply fails exactly as a typed
  // message does, visibly, in the conversation.
  if (a.type === 'reply' && opened && a.reply?.trim()) {
    newMessage.value = a.reply.trim()
    await doSend()
  }
})
// The call the window was opened for. Answering acts on it even if the page
// has since stopped listing it — coming to the front marks a call in the open
// chat as seen, which takes it out of incomingCall.
let rangFor: NonNullable<typeof incomingCall.value> | null = null
const stopCallActions = onCallAction(a => {
  const c = incomingCall.value ?? rangFor
  rangFor = null
  if (!c) return
  if (a === 'accept') {
    engagedCallRooms.value = new Set([...engagedCallRooms.value, c.room])
    vConnect(c.convId, c.kind, c.name).catch(() => {})
  } else {
    modalAckedRooms.value = new Set([...modalAckedRooms.value, c.room])
    emitCallDecline(c.room)   // as the box's Decline does: tell the caller, quiet the other devices
  }
})
const stopTray = onTrayCommand(cmd => { if (cmd === 'mute') onToggleMute(); else onToggleDeafen() })
// The keys the person chose, which in the desktop app work from anywhere. The
// same calls the buttons make.
const stopKeybinds = startKeybinds({
  toggleMute:   () => onToggleMute(),
  toggleDeafen: () => onToggleDeafen(),
})
onBeforeUnmount(() => { stopNotices(); stopCallActions(); stopTray(); stopKeybinds() })

// ── Android: what the app asks of the page ──────────────────────────────────
// Tapping a notification opens its conversation; Answer on a call joins it; and
// the page tells the app which conversation is on screen. All through optional
// bridge members, so Windows and a browser never get here.

/** What a tap on a notification says when what it points at is not in the lists. */
const CONVERSATION_GONE = 'That conversation is no longer here'

/**
 * Open a conversation the app names, once what it points at has loaded, and say
 * whether it was there. A missing one is toasted, unless the caller `quiet`s it
 * because it has its own answer to give.
 */
const openFromApp = async (c: ConvRef, opts: { quiet?: boolean } = {}): Promise<boolean> => {
  await whenBooted()
  joins.drop()
  showSearchScreen.value = false   // a phone's search screen covers the conversation
  // On a phone Settings, the quick switcher, pins and profiles fill the screen:
  // a conversation opened beneath one changes nothing the person can see. Close
  // what is open, topmost first — the back button's own Escape — waiting for each
  // box to be gone before the next, and a bounded number of times at most, so a
  // box that will not close cannot hold this up.
  await closeOverlays()
  // A channel in a server not opened this session: fetch the server first, as a notice does.
  if (c.kind === 'channel' && !channelHome(c.id) && c.serverId) {
    try { await loadServerDetail(c.serverId) } catch { /* not found, said below */ }
  }
  const opened = await openConversationRef(c)
  // A locked channel is still there, and has said why it did not open.
  const locked = c.kind === 'channel' && !!channelHome(c.id)?.ch.locked
  if (!opened && !opts.quiet && !locked && !unmounted) showToast(CONVERSATION_GONE)
  return opened
}
const stopOpenFromApp = appBridge()?.onOpenConversation?.(c => { void openFromApp(c) })

/** Who a call is with, as the ring names them. */
const callNameFor = (kind: 'dm' | 'group', convId: string): string => {
  if (kind === 'group') {
    const g = groupsData.value.find(x => x.id === convId)
    return g ? groupDisplayName(g) : 'Group call'
  }
  const f = apiFriends.value.find(x => x.id === convId)
  return f ? (f.displayName || f.username) : dmsData.value.find(d => d.id === convId)?.name ?? 'Someone'
}

// Answering in the Android app. `joiningFromApp` keeps the ring modal away from
// the very call being answered until the voice state itself takes over: the
// guard comes down when the call is up (the engaged set takes over from there),
// when the attempt ends without one, if the join throws, or after a safety
// timeout. The name is cosmetic and never holds the guard up.
//
// The timeout runs from the moment the call is made, not from the request: the
// page may still be booting when the request arrives, and a slow boot would use
// the guard up before anything had begun to connect.
const JOINING_FROM_APP_MS = 15_000
let joiningTimer: ReturnType<typeof setTimeout> | null = null
let joiningSawConnecting = false
const endJoiningFromApp = () => {
  if (joiningTimer) { clearTimeout(joiningTimer); joiningTimer = null }
  joiningFromApp.value = null
  joiningSawConnecting = false
}
const armJoiningTimer = () => {
  if (joiningTimer) clearTimeout(joiningTimer)
  joiningTimer = setTimeout(endJoiningFromApp, JOINING_FROM_APP_MS)
}
watch(() => [voice.connecting, voice.connected] as const, ([connecting, connected]) => {
  if (joiningFromApp.value === null) return
  if (connected) endJoiningFromApp()
  else if (connecting) joiningSawConnecting = true
  else if (joiningSawConnecting) endJoiningFromApp()   // gave up: let the call ring again
})
const joinFromApp = async (c: { kind: 'dm' | 'group'; convId: string }) => {
  await whenBooted()
  armJoiningTimer()
  let failed = false
  vConnect(c.convId, c.kind, callNameFor(c.kind, c.convId)).catch(() => { failed = true; endJoiningFromApp() })
  // The call with the app on screen: the conversation it belongs to, opened. A DM
  // that is not in the list can still be joined, so while the join stands a
  // conversation that is not here is no cause for a toast; a join that has
  // already failed, with nothing to show for it, still says so.
  const opened = await openFromApp({ kind: c.kind, id: c.convId }, { quiet: true })
  if (!opened && failed) showToast(CONVERSATION_GONE)
}
const stopJoinFromApp = appBridge()?.onJoinCall?.(c => {
  const myId = authUser.value?.id
  // Synchronously, ahead of the awaits in joinFromApp (see joiningFromApp). The
  // safety timer is not started here: joinFromApp starts it with the call.
  if (myId) {
    joiningFromApp.value = voiceRoomName(c.kind, c.convId, myId)
    joiningSawConnecting = false
    if (joiningTimer) { clearTimeout(joiningTimer); joiningTimer = null }
  }
  void joinFromApp(c)
})
onBeforeUnmount(() => { stopOpenFromApp?.(); stopJoinFromApp?.(); if (joiningTimer) clearTimeout(joiningTimer) })

// Android only: with the app in the background the page lets its own socket go
// after a short grace (backgroundSocket.ts). The service keeps the phone's
// connection for notifications and tells the server it is a background one, so
// the person does not look online from a pocket and there is no second socket
// and live renderer drawing battery. Not while in or joining a call: that rides
// the socket (and a join answered from the notification arrives, then the
// guard holds it until the voice state takes over). Windows and a browser never
// rest, whatever they report.
//
// A deliberate rest does not touch the connection strip (useSocket.rest), so
// coming back shows no "Reconnecting…". What the socket missed is made up on the
// next connect, as after any lost connection (see "Catching up").

// What the page believes about calls is only as fresh as the socket that told
// it. `call:state` says what changed, and the server's catch-up on connect skips
// an empty room, so a call that ended while the socket rested was never heard to
// end: it stayed in `activeCalls`, rang on return (Accept joined an empty room)
// and kept its occupants in the voice channel list. So the calls are forgotten
// before the new socket exists, and the catch-up, which names every room still
// occupied, fills them in again. `resetCalls` clears the voice states and room
// attribution along with the occupancy.
//
// The declined / left / joined marks outlive that for CALL_RELEARN_MS, so a call
// that is still going and was turned down does not ring again from the catch-up;
// then they are pruned against what came back, as the watch above does on every
// change, and a call that really ended no longer swallows the next one.
const CALL_RELEARN_MS = 20_000
const forgetCallsForWake = () => {
  // Armed before the reset, so the watch on activeCalls already finds it held.
  if (callsRelearning !== null) clearTimeout(callsRelearning)
  callsRelearning = setTimeout(() => {
    callsRelearning = null
    pruneCallMarks(activeCalls.value)
  }, CALL_RELEARN_MS)
  resetCalls()
}
const backgroundSocket = createBackgroundSocket({
  platform: appBridge()?.platform,
  rest: socketRest,
  wake: () => {
    // Never in a call of mine: the socket does not rest in one (shouldRestSocket),
    // so this only guards a call begun in the meantime, whose state is live and
    // not the page's to forget.
    if (!voice.connected && !voice.connecting) forgetCallsForWake()
    connectCatchUp.woke()
    socketConnect()
  },
})
const socketNeededForCall = computed(() => voice.connected || voice.connecting || joiningFromApp.value !== null)
// Synchronously: an answer from the notification must have its socket back
// before the join's first emit, not a tick later.
watch([backgrounded, socketNeededForCall], ([bg, inCall]) => backgroundSocket.sync(bg, inCall), { flush: 'sync' })
onBeforeUnmount(() => backgroundSocket.stop())

// The conversation on screen while the window is in front. Looking is what reads
// it, and this is the only place that reads by looking, so one opening is one
// request. The app is told too, to clear its notification and start a fresh
// burst. Fires when the open conversation changes in front, and when the app
// comes back to the front with one open — and, on a phone, when it is pushed
// over the list again, even if it is the same one. Keyed by a string so a
// re-assigned but unchanged conversation says nothing.
const onScreenInFront = (): string | null => {
  const c = appFocused.value ? onScreen() : null
  return c ? `${c.kind}:${c.id}` : null
}
const refOf = (key: string) => {
  const i = key.indexOf(':')
  return [key.slice(0, i) as ConvRef['kind'], key.slice(i + 1)] as const
}
watch(onScreenInFront, (key, left) => {
  // A read still waiting for the one that left goes now: sent later, it would
  // take in what arrived after you left.
  if (left) readSync.flush(...refOf(left))
  if (!key) return
  const [kind, id] = refOf(key)
  if (kind === 'channel') readChannel(id)
  else readConversation(kind, id)
  try { appBridge()?.seen?.({ kind, id }) } catch { /* the app's to report */ }
}, { immediate: true })

// The badge and the tray dot: conversations holding something that would notify.
// A chat you closed is on no list, so it is not counted here either.
watchEffect(() => setUnread(unreadCount(
  dmsData.value.filter(d => !hiddenIds.value.has(d.id)),
  groupsData.value.filter(g => !hiddenIds.value.has(g.id)),
  alertedChannels, isConvMuted, channelMutedById,
) + noticeThreads.value.filter(t => t.unread > 0 && !hiddenIds.value.has(noticeConvId(t.serverId))).length))
// The tray menu's Mute and Deafen, only while in a call.
watchEffect(() => setCallTray({ inCall: voice.connected, muted: !!micOff.value, deafened: !!deafOff.value }))

// A server's notices are not a conversation, so the watcher above does not see
// them. Coming back to the window reads the ones left open: they arrived while
// nobody was looking.
watch(appFocused, inFront => {
  if (inFront && inView() && openThread.value) readNotices(openThread.value.serverId)
})

// Calls: the desktop app's call window, or a notification in a browser. Only
// while the window is not in front — in front, the in-app ring already shows.
watch([incomingCall, appFocused, () => notificationPrefs.enabled, chosenStatus, pageAlerts], ([c]) => {
  // Not while the Android app is in the background: its service rings.
  if (!c || !pageAlerts.value) { void ringFor(null); return }
  const n = decide({ type: 'call', room: c.room, kind: c.kind, convId: c.convId, muteKey: c.convId, name: c.name }, ruleState())
  // The call window is a box too: notifications off, the in-app ring only.
  if (!n || !notificationPrefs.enabled) { void ringFor(null); return }
  if (desktopDelivers) { rangFor = c; void ringFor({ name: c.name, icon: c.avatar, group: c.kind === 'group' }) }
  else void notify(n, c.avatar)
})


// ── The connection strip on a phone ─────────────────────────────────────────
// It is a row under each head. These surfaces cover every head and step down
// by --conn-h, so over one of them it is the strip at the top again.
const fullScreenUp = computed(() =>
  showSettings.value || !!serverSettingsFor.value
  || (showSearchScreen.value && !!searchScope.value) || (phoneCall.open && callSurfaceUp.value))
watchEffect(() => { connInRows.value = isMobile.value && !fullScreenUp.value })
onBeforeUnmount(() => { connInRows.value = false })
</script>

<template>
  <div class="app" :class="{ 'has-call-bar': barRoom > 0 }" @click="onClick">

    <!--
      Skip to the composer. It sits 42 tab stops into the page — the rail,
      the channel list, the message actions and the member panel all come
      first, and making the rail keyboard-reachable (correctly) pushed it
      further out still. Typing is the reason the app is open; it should not
      be the last thing a keyboard reaches.

      Off-screen until focused rather than display:none, because a hidden
      element is not focusable, and a skip link nobody can focus is
      decoration.
    -->
    <button class="skip-link" @click="focusComposer">Skip to message box</button>

    <!-- Incoming DM call — ringing modal (accept joins, decline dismisses).
         It rings from mounting, so keeping it away keeps the Android app's
         background ring from doubling up. -->
    <IncomingCallModal
      v-if="incomingCall && pageAlerts"
      :name="incomingCall.name"
      :avatar="incomingCall.avatar"
      @accept="acceptIncomingCall"
      @decline="declineIncomingCall"
    />

    <!-- ══ MODALS ══════════════════════════════════════════════════════════ -->
    <NewDMModal
      v-if="showNewDM"
      :friends="apiFriends.map(f => ({ id: f.id, name: f.displayName||f.username, username: f.username, avatar: avatarFor(f.username,f.avatar), status: f.status as any }))"
      @close="showNewDM = false"
      @create="handleNewDMCreate"
    />
    <EditGroupModal
      v-if="showEditGroup && activeGroup"
      :group="activeGroup"
      @close="showEditGroup = false"
      @updated="handleGroupUpdated"
    />
    <InviteGroupModal
      v-if="showInviteGroup && activeGroup"
      :group="activeGroup"
      :friends="apiFriends.map(f => ({ id: f.id, name: f.displayName||f.username, username: f.username, avatar: avatarFor(f.username,f.avatar), status: f.status as any }))"
      @close="showInviteGroup = false"
      @added="handleGroupUpdated"
    />
    <SettingsModal    v-if="showSettings"      :initial-page="settingsPage" :origin="settingsOrigin" @close="showSettings = false" />
    <CameraPreviewModal v-if="showCameraPreview" @close="showCameraPreview = false" @confirm="onCameraConfirmed" />
    <InviteToVoice
      v-if="inviteVoiceModal"
      mode="modal"
      :server-id="activeServerId || ''"
      :server-name="activeServer?.name || ''"
      :channel="{ id: inviteVoiceModal.id, name: inviteVoiceModal.name }"
      :people="inviteMembers"
      :me="inviteMe"
      @close="inviteVoiceModal = null"
      @toast="showToast"
    />
    <RtcDebugModal v-if="showRtcDebug" @close="showRtcDebug = false" @toast="showToast" />
    <ConversationDetails
      v-if="showDetails && isMobile && (view === 'dm' || view === 'group')"
      :kind="view === 'group' ? 'group' : 'dm'"
      :title="view === 'group' && activeGroup ? groupDisplayName(activeGroup) : (activeDM?.name ?? '')"
      :subtitle="view === 'group' ? groupSubtitle : dmSubtitle"
      :avatar="view === 'group' ? (activeGroup?.avatar ?? null) : (activeDM?.avatar ?? null)"
      :members="detailsMembers"
      :member-count="view === 'group' ? activeGroup?.memberCount : 2"
      :max-members="view === 'group' ? 10 : undefined"
      :owner-id="activeGroup?.owner"
      v-model:tab="detailsTab"
      @close="showDetails = false"
      @add-members="showInviteGroup = true"
      @open-member="id => { showDetails = false; showUserProfile = id }"
      @open-settings="showEditGroup = true"
      @search="onSearchTap"
      @mute="showDetails = false"
    />
    <SearchFiltersModal
      v-if="showSearchFilters" :members="searchMembers" :channels="searchChannels"
      @close="showSearchFilters = false"
    />
    <SearchScreen
      v-if="showSearchScreen && isMobile && searchScope" :placeholder="searchPlaceholder"
      :members="searchMembers" :channels="searchChannels" :active-id="openedResultId"
      @close="showSearchScreen = false" @open="openSearchResult" @more-filters="showSearchFilters = true"
    />

    <ProfilePopout
      v-if="profilePopout"
      :key="profilePopout.id"
      :user-id="profilePopout.id"
      :anchor="profilePopout.anchor"
      :seed="profilePopout.seed"
      :placement="profilePopout.placement"
      :server-id="profilePopout.serverId"
      @close="profilePopout = null"
      @edit-profile="profilePopout = null; openSettings('profile')"
      @set-status="profilePopout = null; openSettings('profile')"
      @set-presence="setPresence"
      @message="(u) => { profilePopout = null; openDMFromUser(u) }"
      @view-full="(id) => { profilePopout = null; showUserProfile = id }"
      @toast="showToast"
    />
    <AddFriendModal   v-if="showAddFriend"     @close="showAddFriend = false" />
    <CreateServerModal v-if="showCreateServer" @close="showCreateServer = false" @created="joins.drop(); onServerCreated($event)" />
    <CreateChannelModal
      v-if="showCreateChannel && activeServer"
      :server-id="activeServer.id"
      :category="createChannelCategory"
      :category-name="createChannelCategoryName"
      @close="showCreateChannel = false"
      @created="handleChannelCreated"
    />
    <VoiceServersModal
      v-if="showVoiceServers && activeServer"
      :key="activeServer.id"
      :server-id="activeServer.id"
      @close="showVoiceServers = false"
    />

    <ServerSettingsModal
      v-if="serverSettingsFor"
      :key="serverSettingsFor"
      :server-id="serverSettingsFor"
      @close="serverSettingsFor = null"
      @toast="showToast"
      @kick="m => serverSettingsFor && askKick(serverSettingsFor, m)"
      @ban="m => serverSettingsFor && askBan(serverSettingsFor, m)"
    />

    <EditChannelModal
      v-if="editChannelTarget && activeServer"
      :key="editChannelTarget.id"
      :server-id="activeServer.id"
      :channel="editChannelTarget"
      @close="editChannelTarget = null"
    />
    <EditFieldModal
      v-if="renameChannelTarget"
      title="Edit Channel"
      :saving="renameChannelBusy"
      done-label="Save"
      :done-disabled="!renameChannelVal.trim()"
      @close="renameChannelTarget = null"
      @done="submitRenameChannel"
    >
      <div>
        <label class="efm-field-label" for="rename-channel">Channel Name</label>
        <input id="rename-channel" class="efm-input" v-model="renameChannelVal" autofocus @keydown.enter="submitRenameChannel" />
      </div>
      <p v-if="renameChannelErr" class="efm-err">{{ renameChannelErr }}</p>
    </EditFieldModal>
    <!-- Create / rename a category. Same modal as Edit Channel above, and
         deliberately not a channel-style slugified field: a category name is
         stored verbatim, so what you type is what the header shows. -->
    <EditFieldModal
      v-if="createCategoryServer"
      title="Create Category"
      description="Categories group channels together. Everyone in the server can see it."
      :saving="createCategoryBusy"
      done-label="Create Category"
      :done-disabled="!createCategoryVal.trim()"
      @close="createCategoryServer = null"
      @done="submitCreateCategory"
    >
      <div>
        <label class="efm-field-label" for="create-category">Category Name</label>
        <input class="efm-input" v-model="createCategoryVal" maxlength="100" placeholder="New Category"
          autofocus @keydown.enter="submitCreateCategory" />
      </div>
      <p v-if="createCategoryErr" class="efm-err">{{ createCategoryErr }}</p>
    </EditFieldModal>
    <EditCategoryModal
      v-if="editCategoryTarget && activeServer"
      :key="editCategoryTarget.id"
      :server-id="activeServer.id"
      :category="editCategoryTarget"
      @saved="onCategorySaved"
      @close="editCategoryTarget = null"
    />
    <InviteServerModal v-if="showInvite && activeServer"
      :key="activeServer.id"
      :server-id="activeServer.id"
      :server-name="activeServer.name"
      :can-manage="canInServer(activeServer.id, 'ManageServer')"
      @close="showInvite = false" />
    <!-- A directly-opened /join/<code> link — same card the message-embedded
         version renders, in a modal shell since there's no message here to
         embed it under. -->
    <ModalBase v-if="joinPromptCode" width="380px" @close="joinPromptCode = null">
      <ServerInviteCard :code="joinPromptCode" @joined="handleServerJoined" />
    </ModalBase>
    <ConfirmModal
      v-if="confirmState"
      :title="confirmState.title"
      :message="confirmState.message"
      :confirm-label="confirmState.confirmLabel"
      :danger="confirmState.danger"
      :busy="confirmState.busy"
      @confirm="runConfirm"
      @close="confirmState = null"
    />

    <KickMemberModal
      v-if="modAction?.kind === 'kick'"
      :name="modAction.name"
      :server-name="servers.find(x => x.id === modAction!.sid)?.name ?? 'this server'"
      :busy="modBusy" :error="modError"
      @confirm="runKick"
      @close="closeMod"
    />
    <BanMemberModal
      v-if="modAction?.kind === 'ban'"
      :name="modAction.name"
      :server-name="servers.find(x => x.id === modAction!.sid)?.name ?? 'this server'"
      :busy="modBusy" :error="modError"
      @confirm="runBan"
      @close="closeMod"
    />
    <!-- Asked by the music room before playing something just for you would
         take you out of the channel you are tuned into. It always opens after
         the room has, and both teleport to body, so it draws on top. -->
    <ConfirmModal
      v-if="leavePrompt.open"
      :title="`Leave ${leavePrompt.channel}?`"
      :message="`You're listening to ${leavePrompt.channel} with the call. Playing “${leavePrompt.what}” just for you takes you out of it — the music keeps going for everyone else.`"
      confirm-label="Leave and play"
      cancel-label="Stay"
      @confirm="answerLeave(true)"
      @close="answerLeave(false)"
    />
    <QuickSwitcherModal
      v-if="showQuickSwitcher"
      :dms="dmsData"
      :groups="groupsData"
      @close="showQuickSwitcher = false"
      @openDM="(dm) => { showQuickSwitcher = false; unhideConv(dm.id); openDM(dm) }"
      @openGroup="(g) => { showQuickSwitcher = false; unhideConv(g.id); openGroup(g) }"
    />

    <!-- Toasts, and the update notice as a sticky one (owner-approved O-07). -->
    <Teleport to="body">
      <ToastStack />
    </Teleport>

    <!--
      Rail voice hover preview. Teleported for the same reason TooltipLayer is:
      the rail is 68px wide and scrolls, so anything anchored inside it gets
      clipped the moment it is wider than the strip it grew out of.

      `pointer-events:none` is a decision, not an oversight — this is a preview,
      not a menu. Letting the pointer enter it would mean keeping it open while
      the pointer is inside, which is a hover intent problem this does not need
      to have; as it stands the panel simply cannot be aimed at, and leaving the
      rail item closes it.
    -->
    <LiveStreamCard
      :anchor="liveOpen ? liveTarget?.anchor ?? null : null"
      :person-id="liveTarget?.o.id ?? ''"
      :name="liveTarget?.o.name ?? ''"
      :avatar="liveTarget?.o.avatar ?? ''"
      :color="colorForUsername(liveTarget?.o.name ?? '')"
      :image="liveImage" :loading="liveLoading" :preview-off="livePreviewOff"
      :watchers="liveWatchers"
      :watching="!!liveTarget && joinedStreams.has(liveTarget.o.id)"
      @watch="onLiveWatch"
      @enter="liveCard.enterCard()" @leave="liveCard.leaveCard()"
    />
    <Teleport to="body">
      <Transition name="rvp" @enter="placeRail" @after-leave="stopRailGlide">
        <div v-if="railPreview" ref="railPreviewEl" class="rvp blurs" :style="railPreviewStyle">
          <Transition :css="false" mode="out-in" @enter="railSwapIn" @leave="railSwapOut">
            <div :key="railPreview.serverId" class="rvp-body">
              <div class="rvp-name">{{ railPreview.name }}</div>
              <div v-if="railPreview.sub" class="rvp-sub">{{ railPreview.sub }}</div>
              <div v-for="ch in railPreview.channels" :key="ch.id" class="rvp-ch">
                <div class="rvp-ch-head">
                  <Volume2 :size="14" :stroke-width="2.25" class="rvp-ch-ic"/>
                  <!--
                    A server whose channel list we have never fetched gives us
                    occupancy without a name (see `voiceActivityByServer`). Saying
                    so is the honest option: an invented name would be wrong and an
                    empty row would throw away the fact that someone IS in there.
                  -->
                  <span v-if="ch.name" class="rvp-ch-name">{{ ch.name }}</span>
                  <span v-else class="rvp-ch-name unnamed">In a voice channel</span>
                </div>
                <!-- Faces, not a row per person: the card cannot be hovered, so names would
                     be a list nobody can act on. The sidebar has them once the server is open. -->
                <VoiceAvatarGroup
                  :occupants="ch.occupants" :max="6" :tabbable="false"
                  class="rvp-faces" />
                <div v-if="ch.sharers.length" class="rvp-live">
                  <span class="rvp-live-pill">LIVE</span>
                  <VoiceAvatarGroup :occupants="ch.sharers" :max="6" :tabbable="false" class="rvp-faces" />
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </Transition>
    </Teleport>

    <UserProfileModal
      v-if="showUserProfile"
      :user-id="showUserProfile"
      @close="showUserProfile = null"
      @toast="showToast"
      @message="openDMFromUser"
      @edit-profile="showUserProfile = null; openSettings('profile')"
    />
    <!-- Reaction picker modal (full center modal) -->
    <ReactionPickerModal
      v-if="showReactionPicker"
      @select="handleReactionPickerSelect"
      @close="showReactionPicker = false"
    />

    <!-- Emoji picker float (for input box) -->
    <Teleport to="body">
      <!-- Scrim exists on phones only, where the picker is a bottom sheet. A
           document-click handler already closes the picker, but a sheet that
           covers most of the screen needs something to dim behind it and an
           obvious place to tap. -->
      <Transition name="pf-scrim">
        <div v-if="showEmojiPicker" class="emoji-scrim" @click="showEmojiPicker = false" />
      </Transition>
      <Transition name="pf">
        <div v-if="showEmojiPicker" class="emoji-float" @click.stop>
          <EmojiPickerModal :initialTab="emojiPickerTab" @select="handleEmojiSelect" @selectGif="handleGifSelect" @close="showEmojiPicker = false" />
        </div>
      </Transition>
    </Teleport>

    <!-- Context menu -->

    <!-- Reply tree — branching family tree of every reply variant -->
    <ReplyTreeModal
      v-if="showReplyTree"
      :graph="replyTreeData"
      :loading="replyTreeLoading"
      :myId="authUser?.id || 'me'"
      :can-send="abilities.send"
      @close="closeReplyTree"
      @jumpTo="(dbId) => { closeReplyTree(); jumpToMessage(dbId) }"
      @edit="(msg) => { closeReplyTree(); msgListRef?.startEditExternal?.(msg) }"
    />

    <!-- App-wide right-click menu — mounted once, driven by openMenu() -->
    <AppContextMenu>
      <!-- Quick reactions. The only part of the old message menu that was not
           expressible as menu data — a horizontal strip of targets rather than
           a list of rows — so it rides the header slot the shared menu already
           provides for one-off content. -->
      <template #header>
        <div v-if="ctxMsg && abilities.react" class="qr-strip">
          <button
            v-for="e in QUICK_REACTIONS" :key="e"
            class="qr"
            :aria-label="`React with ${e}`"
            @click="handleCtxReact(ctxMsg!, e); closeCtx()"
          >{{ e }}</button>
          <button
            class="qr qr-more"
            v-tip="'More reactions'"
            aria-label="More reactions"
            @click="openReactionPicker(ctxMsg!); closeCtx()"
          ><SmilePlus :size="16" :stroke-width="1.75" /></button>
        </div>
      </template>
    </AppContextMenu>

    <!-- Connection status. Mounted at app level rather than inside a pane so it
         survives navigation and can't be covered by a modal. On a phone the
         rows under the heads draw it, and this one follows the connection. -->
    <ConnectionBanner />
    <!-- The way back into a minimised call on a touch phone. At app level, so
         that it is on every screen; what is under it keeps its height free. -->
    <PhoneCallBar
      :shown="returnBarShown" :keyboard="returnBarShown && barPlace !== 'bar'" :bottom="barBottom"
      :conversation="mobileNav.onConversation.value" :dragging="mobileNav.dragging.value"
      :name="voice.activeName" :talking="callTalking" :started-at="voice.connectedAt" :failure="callFailure"
      :people="barPeople" :muted="micOff" :mic-locked="callLock !== null" :mic-reason="callLock ?? ''"
      @open="backFromBar" @mic="onToggleMute" @leave="leaveFromBar" @height="barHeight = $event"
    />
    <!-- ══ SHELL ════════════════════════════════════════════════════════════ -->
    <!-- `--m` is the 0..1 pane position. The CSS below reads it, so a drag can
         sit anywhere between the two screens instead of only at the ends.
         `m-drag` kills the transition while a finger is driving it, so the pane
         tracks 1:1 rather than lagging behind by the transition duration. -->
    <div
      class="shell"
      ref="shellRef"
      :class="{ mobile: isMobile, 'has-tabs': isMobile && !keyboardOpen, 'm-chat': mobileNav.onConversation.value, 'm-drag': mobileNav.dragging.value }"
      :style="isMobile ? { '--m': mobileProgress } : undefined"
    >

      <!-- Server Rail -->
      <!-- On a phone the rail belongs to the Servers tab alone, without the logo
           and the unread chats: those are the Chats tab. -->
      <nav class="rail" v-show="!isMobile || (shownList === 'server' && !noServers && !serversLost)">
        <!-- Home -->
        <div v-if="!isMobile" class="ri home" :class="{ active: homeActive }" v-tip:right="'Home'"
          role="button" tabindex="0" aria-label="Home"
          :aria-current="homeActive ? 'page' : undefined"
          @keydown.self.enter.prevent="openFriends" @keydown.self.space.prevent="openFriends"
          @click.stop="openFriends">
          <div class="ri-pip" />
          <div class="ri-icon home-icon">
            <SkycordIcon mode="lucky" :color="homeActive ? accentHex : 'currentColor'" :size="26" />
          </div>
        </div>
        <!--
          Unread DMs and group chats, directly under the logo: one round avatar
          each, newest first, with the same red count badge a server gets. A
          click opens the chat, and it leaves the rail as soon as it is read.
          Past a handful the rest fold into one "+N" that goes Home, so a flood
          cannot push the servers off the rail. A TransitionGroup with no tag
          renders no wrapper, so these stay plain children of the flex rail.
        -->
        <TransitionGroup :css="false" @enter="onHomeUnreadEnter" @leave="onHomeUnreadLeave" v-if="!isMobile">
          <div v-for="u in homeUnreadView.shown" :key="u.kind + ':' + u.id" class="ri ri-dm"
            role="button" tabindex="0"
            :aria-label="`${u.name}, ${countLabel(u.unread ?? 0)} unread`"
            v-tip:right="u.name"
            @keydown.self.enter.prevent="openHomeUnread(u)" @keydown.self.space.prevent="openHomeUnread(u)"
            @click.stop="openHomeUnread(u)">
            <div class="ri-pip" />
            <div class="ri-icon" :class="{ 'grp-av': u.kind === 'group' && !u.avatar, 'srv-av': u.kind === 'server' }">
              <Avatar v-if="u.avatar" :src="u.avatar" :alt="u.name" :crop="u.crop" :square="u.kind === 'server'" />
              <UsersRound v-else :size="20" :stroke-width="2" />
            </div>
            <UnreadBadge class="ri-badge-pos" :count="u.unread ?? 0" :cap="BADGE_CAP" ring="var(--bg-floor)" />
          </div>
          <div v-if="homeUnreadView.more" key="more" class="ri ri-more"
            role="button" tabindex="0"
            :aria-label="`${homeUnreadView.more} more unread chats`"
            v-tip:right="'More unread chats'"
            @keydown.self.enter.prevent="openFriends" @keydown.self.space.prevent="openFriends"
            @click.stop="openFriends">
            <div class="ri-icon">+{{ homeUnreadView.more }}</div>
          </div>
        </TransitionGroup>
        <div v-if="!isMobile" class="ri-divider" />
        <!-- Servers -->
        <!--
          One hover, one thing. A server with voice activity gets the rich
          preview panel (see `railPreview`) and NO tooltip — an empty string is
          how `showTip` is told to stay down; every other server keeps the
          plain name tooltip it has always had. `aria-label` is spelled out
          rather than left to the directive, which only mirrors text it was
          actually given: without it, the servers that gained a preview would
          be the ones that lost their accessible name.
        -->
        <!-- role + tabindex, not just aria-label: this was a plain div with a
             label, so a screen reader could name it and a keyboard could never
             reach it. A Tab walk started at "Add server" and never touched a
             single server the user belongs to. -->
        <div v-for="srv in servers" :key="srv.id"
          class="ri" :class="{ active: shownList==='server' && activeServerId===srv.id }"
          role="button" tabindex="0"
          :aria-label="railLabel(srv)"
          :aria-current="shownList==='server' && activeServerId===srv.id ? 'page' : undefined"
          @keydown.self.enter.prevent="pickServer(srv)"
          @keydown.self.space.prevent="pickServer(srv)"
          @pointerenter="onRailHover($event, srv.id)"
          @pointerleave="railCard.leaveAnchor()"
          @pointerdown="railCard.close()"
          @contextmenu.prevent.stop="openRailMenu($event, srv)"
          @click.stop="pickServer(srv)">
          <div class="ri-pip" />
          <div class="ri-icon"><img :src="srv.img" :alt="srv.name" @error="fallBackToInitials($event, srv.name)" /></div>
          <!--
            Lower-LEFT, deliberately: the unread badge (.ri-badge-pos) already owns the
            lower-right of every rail icon, and the two must never stack. They
            are told apart by three things at once so a glance is enough —
            side, colour (voice green vs unread red) and content (a glyph vs a
            number). No count here for the same reason: two numeric badges on
            one 44px circle is a puzzle, and the number lives in the hover
            preview where there is room to say who.
          -->
          <span v-if="voiceActivityByServer[srv.id]" class="ri-voice"
            :class="{ mine: myVoiceServerId === srv.id }" aria-hidden="true">
            <Volume2 :size="11" :stroke-width="2.75"/>
          </span>
          <UnreadBadge class="ri-badge-pos" :count="serverUnreads[srv.id] ?? 0" :cap="BADGE_CAP" ring="var(--bg-floor)" />
        </div>
        <div class="ri-divider" />
        <button class="ri add"     v-tip:right="'Add server'" @click.stop="showCreateServer = true">  <div class="ri-pip"/><div class="ri-icon add-icon"><Plus :size="20" :stroke-width="1.5"/></div></button>
        <button class="ri explore" :class="{ active: view==='discover' }" v-tip:right="'Explore'"
          :aria-current="view==='discover' ? 'page' : undefined"
          @click.stop="openDiscover"><div class="ri-pip"/><div class="ri-icon exp-icon"><Compass :size="20" :stroke-width="1.5"/></div></button>
        <!--
          Your music, beside Explore rather than in the user panel.
          That panel had grown to an avatar, a name, mic, its chevron,
          headphones, its chevron, music and settings in one 220px row —
          the music note was the eighth thing and the row read as a tray.
          The rail is where "places in the app" already live.
        -->
        <button v-if="musicAvailable" class="ri music" v-tip:right="'Your music'"
          :class="{ active: musicModal }" aria-label="Your music"
          @click.stop="musicModal = true"><div class="ri-pip"/><div class="ri-icon music-icon"><Music2 :size="20" :stroke-width="1.5"/></div></button>
      </nav>

      <!-- ── Left sidebar ──────────────────────────────────────────────── -->

      <!-- Friends / DM / Group sidebar -->
      <!-- Which list: see listShown. A phone's is the screen you swipe back to,
           whatever is on top of it. -->
      <aside v-if="homeMade" v-show="shownList==='home'" class="sidebar" :class="{ 'phone-wide': isMobile }">
        <template v-if="shownList==='home'">
          <PhoneChatsHeader v-if="isMobile" :requests="pendingReqs.length"
            @friends="openFriends" @new-message="showNewDM = true" @search="showQuickSwitcher = true" />
          <div v-else class="sb-search">
            <button class="sb-search-btn" @click.stop="showQuickSwitcher = true">
              <Search :size="14" :stroke-width="1.5" />
              <span>Find or start a conversation</span>
            </button>
          </div>
          <ConnectionBanner row />
        </template>
        <div class="sb-body" @scroll.passive="openRow = null"
          @dragover="onChannelDragOver($event, null)"
          @drop="onChannelDrop($event, null)">
          <PhoneLiveNow v-if="isMobile" :away="!chatsUp" :rooms="liveRows" :live-id="liveRoomId" :joining-id="joins.roomId.value"
            @join="joinFromVoice" @people="sheetId = $event" />
          <div class="sb-nav" v-if="!isMobile">
            <button class="sb-nav-item" :class="{ active: view==='friends' }" @click="openFriends">
              <Users :size="18" :stroke-width="1.5" /> Friends
            </button>
          </div>
          <div class="sb-section-label" v-if="!isMobile">
            Direct Messages
            <button class="sb-add-btn" @click.stop="showNewDM = true" v-tip="'New Message'">
              <Pencil :size="14" :stroke-width="1.5" />
            </button>
          </div>
          <!-- Unified conversation list: 1:1 DMs and group DMs together -->
          <template v-if="isMobile">
            <PhoneChatRow
              v-for="{ c, row } in phoneChats" :key="c.id" v-memo="[c, row, openRow === c.id]"
              v-bind="row"
              :open="openRow === c.id" :data-overlay="openRow === c.id ? '' : undefined"
              @open="setRowOpen(c.id, $event)" @select="openChat(c)" @menu="openRowMenu($event, c)"
              @mute="toggleRowMute(c.id)" @pin="toggleRowPin(c.id)" @read="readChat(c)"
            />
          </template>
          <template v-else>
            <template v-for="c in conversations" :key="c.id">
              <!-- 1:1 DM -->
              <div
                v-if="c.kind === 'dm'"
                class="dm-item" :class="{ active: view==='dm' && activeDM?.id===c.dm.id }"
                @click.stop="openDM(c.dm)"
                @contextmenu="openConversationMenu($event, c)"
              >
                <div class="dm-av">
                  <Avatar :src="c.dm.avatar" :alt="c.dm.name" :crop="(c.dm as any).avatarCrop" />
                  <StatusDot class="dm-dot" :status="livePresence(c.dm.id, c.dm.status)" />
                </div>
                <div class="dm-info">
                  <span class="dm-name">{{ c.dm.name }}</span>
                  <span class="dm-last">{{ c.dm.lastMsg }}</span>
                </div>
                <span v-if="isPinned(c.dm.id)" class="dm-pin" v-tip="'Pinned'"><Pin :size="11" :stroke-width="2.25"/></span>
                <span v-if="isConvMuted(c.dm.id)" class="dm-muted" v-tip="'Muted'"><BellOff :size="12" :stroke-width="2.25"/></span>
                <span v-if="convHasCall('dm', c.dm.id)" class="dm-call" v-tip="'In a call'"><Phone :size="12" :stroke-width="2.25"/></span>
                <UnreadBadge :count="c.dm.unread ?? 0" :cap="BADGE_CAP" :muted="isConvMuted(c.dm.id)" />
                <button class="dm-x" aria-label="Conversation options" @click.stop="openConversationMenu($event, c)">
                  <X :size="14" :stroke-width="1.5" />
                </button>
              </div>
              <!-- A server's own messages: kicked, banned, a ban lifted -->
              <div
                v-else-if="c.kind === 'server'"
                class="dm-item" :class="{ active: view==='notices' && noticeServerId===c.thread.serverId }"
                role="button" tabindex="0"
                @keydown.self.enter.prevent="joins.drop(); openNotices(c.thread.serverId)"
                @keydown.self.space.prevent="joins.drop(); openNotices(c.thread.serverId)"
                @click.stop="joins.drop(); openNotices(c.thread.serverId)"
                @contextmenu="openConversationMenu($event, c)"
              >
                <div class="dm-av srv-av">
                  <Avatar :src="serverIconFor(c.thread.name, c.thread.icon)" :alt="c.thread.name" :crop="c.thread.crop" square />
                </div>
                <div class="dm-info">
                  <span class="dm-name dm-name-srv"><span class="dm-srv-name">{{ c.thread.name }}</span> <ShieldCheck class="dm-srv-mark" :size="13" :stroke-width="2.25" role="img" aria-label="Server" /></span>
                  <span class="dm-last">{{ c.thread.preview }}</span>
                </div>
                <UnreadBadge :count="c.thread.unread" :cap="BADGE_CAP" />
                <button class="dm-x" aria-label="Conversation options" @click.stop="openConversationMenu($event, c)">
                  <X :size="14" :stroke-width="1.5" />
                </button>
              </div>
              <!-- Group DM -->
              <div
                v-else
                class="dm-item" :class="{ active: view==='group' && activeGroup?.id===c.group.id }"
                @click.stop="openGroup(c.group)"
                @contextmenu="openConversationMenu($event, c)"
              >
                <div class="grp-av">
                  <Avatar v-if="c.group.avatar" :src="c.group.avatar" :alt="groupDisplayName(c.group)" />
                  <UsersRound v-else :size="16" :stroke-width="2.25" />
                </div>
                <div class="dm-info">
                  <span class="dm-name">{{ groupDisplayName(c.group) }}</span>
                  <span class="dm-last">{{ c.group.lastMsg || `${c.group.memberCount} Members` }}</span>
                </div>
                <span v-if="isPinned(c.group.id)" class="dm-pin" v-tip="'Pinned'"><Pin :size="11" :stroke-width="2.25"/></span>
                <span v-if="isConvMuted(c.group.id)" class="dm-muted" v-tip="'Muted'"><BellOff :size="12" :stroke-width="2.25"/></span>
                <span v-if="convHasCall('group', c.group.id)" class="dm-call" v-tip="'In a call'"><Phone :size="12" :stroke-width="2.25"/></span>
                <UnreadBadge :count="c.group.unread ?? 0" :cap="BADGE_CAP" :muted="isConvMuted(c.group.id)" />
                <button class="dm-x" aria-label="Conversation options" @click.stop="openConversationMenu($event, c)">
                  <X :size="14" :stroke-width="1.5" />
                </button>
              </div>
            </template>
          </template>
        </div>
        <template v-if="shownList==='home'">
          <!-- What is playing, above the voice strip: the music outlives the
               modal, so something on screen has to say so. -->
          <MiniPlayer @open="musicModal = true" />
          <!-- Voice connected strip + user panel -->
          <!-- Not on a touch phone: the call bar stands in for it there, and
               its screen share cannot work on a phone. -->
          <VoiceConnectedPanel
            v-if="!noPushToTalkKey"
            @return-to-call="backToCall"
            @preview-camera="openCameraPreview('camera')"
            @open-debug="showRtcDebug = true"
            @toast="showToast"
          />
        </template>
        <div class="user-panel" v-if="!isMobile">
          <div class="up-left" @click.stop="toggleSelfPopout($event)">
            <div class="up-av"><div class="up-av-img"><Avatar :src="myAvatar" alt="me" :crop="(authUser as any)?.avatarCrop" /></div><StatusDot class="up-status-dot" :status="chosenStatus" v-tip="statusLabel(chosenStatus)" /></div>
            <div class="up-info">
              <span class="up-name">{{ authUser?.displayName || authUser?.username || 'You' }}</span>
              <span class="up-tag">#{{ authUser?.discriminator || '0000' }}</span>
            </div>
          </div>
          <div class="up-btns">
            <div class="up-split">
              <button v-press="{ depth: 0.94, spring: PALETTE.expressive }" class="up-btn btn-mic" :class="{ danger: micOff }" @click.stop="onToggleMute" @contextmenu.prevent.stop="upMenu = 'mic'" v-tip="micOff ? 'Unmute' : 'Mute'">
                <SlashIcon :icon="Mic" :off="micOff" />
              </button>
              <button class="up-chev" :class="{ open: upMenu === 'mic' }" v-tip="'Input device'" @click.stop="upMenu = upMenu === 'mic' ? '' : 'mic'" @contextmenu.prevent.stop="upMenu = 'mic'"><ChevronDown :size="9" :stroke-width="2.25" class="up-chev-ic"/></button>
              <MicFlyout v-if="upMenu === 'mic'" mode="input" dir="up" @close="upMenu = ''" @open-settings="upMenu = ''; openSettings('voice')" />
            </div>
            <div class="up-split">
              <button v-press="{ depth: 0.94, spring: PALETTE.expressive }" class="up-btn btn-headphones" :class="{ danger: deafOff }" @click.stop="onToggleDeafen" @contextmenu.prevent.stop="upMenu = 'out'" v-tip="deafOff ? 'Undeafen' : 'Deafen'">
                <SlashIcon :icon="Headphones" :off="deafOff" />
              </button>
              <button class="up-chev" :class="{ open: upMenu === 'out' }" v-tip="'Output device'" @click.stop="upMenu = upMenu === 'out' ? '' : 'out'" @contextmenu.prevent.stop="upMenu = 'out'"><ChevronDown :size="9" :stroke-width="2.25" class="up-chev-ic"/></button>
              <MicFlyout v-if="upMenu === 'out'" mode="output" dir="up" @close="upMenu = ''" @open-settings="upMenu = ''; openSettings('voice')" />
            </div>
            <button v-press="0.94" class="up-btn btn-settings" @click.stop="openSettings('account', $event.currentTarget as Element)" v-tip="'User Settings'">
              <Settings :size="16" :stroke-width="1.5"/>
            </button>
          </div>
        </div>
      </aside>

      <!-- Channel sidebar (server view) -->
      <!-- A phone's Servers tab with no server to show. -->
      <aside v-if="isMobile && shownList==='server' && (noServers || serversLost)" class="sidebar phone-wide">
        <PhoneNoServers @create="showCreateServer = true" @explore="openDiscover" @join="showJoinInvite = true"
          :failed="serversLost" :retrying="retryingServers" @retry="retryServers" />
      </aside>

      <!-- v-else-if, not a bare v-else: Discover has no sidebar of its own on a
           computer, and takes the full width. -->
      <aside v-else-if="shownList==='server'" class="sidebar" :class="{ collapsed: !sidebarOpen }">
        <div class="sb-header" role="button" tabindex="0"
          @click.stop="openServerMenu($event)"
          @keydown.enter.prevent="openServerMenu($event)"
          @keydown.space.prevent="openServerMenu($event)">
          <!--
            `.sb-header-name` is what lets the cluster exist at all: the header
            is `space-between` with `white-space:nowrap`, so before this a long
            server name simply grew past the padding and pushed the chevron out
            of the bar. The name is now the only thing that flexes, and the only
            thing that ellipses; the voice cluster and the chevron never shrink.
          -->
          <span class="sb-header-name">{{ activeServer?.name }}</span>
          <!--
            Only ever your own call (see `headerVoice`). The tip names the
            channel because the cluster deliberately does not — at 48px there
            is room for the faces or the channel name, not both, and the faces
            are the part you cannot get anywhere else at a glance.
          -->
          <span v-if="headerVoice" class="sb-hvoice" v-tip="'In voice — ' + headerVoice.channel.name">
            <Volume2 class="sb-hvoice-ic" :size="14" :stroke-width="2.25"/>
            <span class="sb-hvoice-avs">
              <span v-for="o in headerVoice.occupants.slice(0, HEADER_VOICE_FACES)" :key="o.id"
                class="sb-hvoice-av" :class="{ speaking: o.speaking }">
                <Avatar :src="o.avatar" :alt="o.name" :crop="o.avatarCrop" />
              </span>
            </span>
            <span v-if="headerVoice.occupants.length > HEADER_VOICE_FACES" class="sb-hvoice-more">
              +{{ headerVoice.occupants.length - HEADER_VOICE_FACES }}
            </span>
          </span>
          <ChevronDown :size="14" :stroke-width="1.5"/>
        </div>
        <ConnectionBanner row />
        <!-- Right-click anywhere the channel rows are not. Rows and category
             headers stop propagation on their own contextmenu, so this only
             ever fires on empty space. -->
        <div class="sb-body" @scroll.passive="closeLiveCard" @contextmenu.prevent="openSidebarMenu($event)"
          @dragover="onCategoryDragOverBody" @drop="onCategoryDrop">
          <!-- The sidebar rendered nothing at all while a server's channel
               list was in flight, so opening an uncached server looked like an
               empty server. Shaped like a category with channels under it, at
               the same row rhythm, so the real list replaces it without
               moving anything. -->
          <div v-if="loadingServerDetail" class="sb-sk" role="status" aria-label="Loading channels">
            <div v-for="grp in SB_SKELETON" :key="grp.k" class="sb-sk-group">
              <Skeleton :w="grp.label" :h="9" :dim="0.55" />
              <div v-for="(row, i) in grp.rows" :key="i" class="sb-sk-row">
                <Skeleton :w="14" :h="14" :dim="0.5" />
                <Skeleton :w="row" :h="12" :dim="0.8" />
              </div>
            </div>
          </div>

          <div v-if="serverMissing" class="sb-lost">
            <PhoneLoadFailed title="Could not load this server" @retry="pickServer(activeServer!)" />
          </div>

          <!-- One group per category, uncategorised first and deliberately
               headerless (see `sidebarGroups`).
               Every row here is a plain container holding TWO real buttons —
               the label and `.ch-more` — rather than a div with role="button"
               wrapping one. The old shape was ARIA children-presentational: a
               role="button" element hides its descendants from the
               accessibility tree, so `.ch-more` was announced as nothing at
               all and one row reported one control where there are two. Real
               buttons also bring Enter/Space for free, which is why the
               hand-rolled `.self` key handlers are gone. -->
          <div v-for="group in sidebarGroups" :key="group.key" class="ch-group"
            :class="{ 'drop-target': dragChannelId && dropCategory === (group.category?.id ?? null) }"
            @dragover.stop="onChannelDragOver($event, group.category?.id ?? null); onCategoryDragOver($event, group)"
            @drop.stop="onChannelDrop($event, group.category?.id ?? null); onCategoryDrop($event)">
            <!-- Where a dragged category would land: above this one. -->
            <div v-if="group.category && dragCategoryId && categoryDropBefore === group.category.id"
              class="ch-drop-line cat" aria-hidden="true" />
            <!-- Headerless for the uncategorised group. Same shape as the rows
                 below it: the fold is a real button, so a header is reachable
                 without a mouse and the `+` beside it stays its own control
                 rather than being swallowed by the header's activation.
                 Draggable for anyone who may reorder; Move Up / Move Down in
                 its menu are the keyboard and touch way to do the same. -->
            <div v-if="group.category" class="ch-group-label"
              :class="{ dragging: dragCategoryId === group.category.id }"
              :draggable="canManageChannels"
              @dragstart="onCategoryDragStart($event, group.category)"
              @dragend="endCategoryDrag"
              @contextmenu.prevent.stop="openCategoryMenu($event, group.category)">
              <!-- The fold control is the label itself, for the same reason as
                   the channel rows: role="button" on this div made the `+` and
                   `More` buttons inside it presentational, so neither reached a
                   screen reader. `aria-expanded` says which way it will go,
                   which the chevron only conveys visually. -->
              <button class="ch-group-toggle" type="button"
                :aria-expanded="!group.collapsed"
                @click="toggleGroup(group)">
                <span>{{ group.category.name }}</span>
                <!-- Chevron AFTER the name, so the label starts flush with the
                     channel names below it instead of being indented past a
                     glyph. `span { flex: 1 }` does the pushing; the chevron then
                     sits with the row's other controls at the right edge. -->
                <ChevronRight class="ch-group-chev" :class="{ open: !group.collapsed }" :size="10" :stroke-width="2.25"/>
              </button>
              <button v-if="canManageChannels" class="ch-add-btn" v-tip="'Create Channel'"
                @click.stop="openCreateChannel(group.category.id)"><Plus :size="14" :stroke-width="1.5"/></button>
              <!-- Shown to everyone, not just the owner: a non-owner's menu is
                   Copy Category ID, which is a real (and only here) action.
                   Right-click on the header does the same thing — this is the
                   discoverable half, the same pairing every channel row has. -->
              <button class="ch-add-btn" v-tip="'More'"
                @click.stop="openCategoryMenu($event, group.category)"><Ellipsis :size="14" :stroke-width="1.5"/></button>
            </div>
            <div v-for="ch in group.text" :key="ch.id" class="ch-fold" :class="{ folded: rowFolded(group, ch) }" v-fold="rowFolded(group, ch)">
            <div class="ch-fold-in">
            <!-- The insertion line. A sibling rather than a border on the row so
                 it sits BETWEEN two rows visually, and so showing it never
                 changes their height and nudges the list under the pointer. -->
            <div v-if="dragChannelId && dropBeforeId === ch.id" class="ch-drop-line" aria-hidden="true" />
            <div
              class="ch-item" :class="{ active: activeChannelId===ch.id && !voiceStageOpen && (!isMobile || mobileNav.onConversation.value), unread: !!shownUnread(ch), muted: channelMuted(ch), dragging: dragChannelId===ch.id, 'no-access': ch.locked }"
              :draggable="canManageChannels"
              @dragstart="onChannelDragStart($event, ch)"
              @dragend="endChannelDrag"
              @dragover="onChannelRowDragOver($event, ch, group.category?.id ?? null)"
              @contextmenu.prevent.stop="openChannelMenu($event, ch)">
              <!-- The row is a plain container and the LABEL is the button.
                   It used to be the other way round — role="button" on the row
                   with a real <button> nested inside — which is ARIA
                   children-presentational: the nested button stops being
                   exposed at all, so a screen reader announced one control
                   where there are two and "More" was unreachable. -->
              <button
                class="ch-open" type="button"
                :tabindex="rowFolded(group, ch) ? -1 : 0"
                :aria-current="activeChannelId===ch.id && !voiceStageOpen ? 'page' : undefined"
                @click="selectChannel(ch)">
                <Lock v-if="ch.locked" class="ch-icon" :size="16" :stroke-width="1.5"/>
                <Hash v-else class="ch-icon" :size="16" :stroke-width="1.5"/>
                <span class="ch-name">{{ ch.name }}</span>
                <span v-if="ch.locked" class="sr-only">(no access)</span>
                <template v-else-if="isPrivateChannel(ch.serverId, ch.id)">
                  <Lock class="ch-private" :size="11" :stroke-width="2.5" v-tip="'Private channel'" aria-hidden="true"/>
                  <span class="sr-only">(private)</span>
                </template>
              </button>
              <!-- Outside the button: a count is a description of the row, not
                   part of the name of the control that opens it. -->
              <UnreadBadge :count="shownUnread(ch)" :cap="BADGE_CAP" :label="`${countLabel(shownUnread(ch))} unread`" />
              <span v-if="!shownUnread(ch) && channelMuted(ch)" class="ch-muted" v-tip="'Muted'" aria-label="Muted"><BellOff :size="12" :stroke-width="2.25"/></span>
              <button class="ch-more" type="button" :tabindex="rowFolded(group, ch) ? -1 : 0"
                @click.stop="openChannelMenu($event, ch)" v-tip="'More'"
                :aria-label="`More options for ${ch.name}`">
                <Ellipsis :size="14" :stroke-width="1.5"/>
              </button>
            </div>
            </div>
            </div>
            <!-- Clicking connects straight away — no confirmation, the way every
                 other client does it. `.active` here means "you are in this
                 voice channel", NOT "this is the channel you are reading":
                 voice and text are independent and joining never moves
                 `activeChannelId`. Occupants render as sibling rows rather than
                 children so the indent is the only thing nesting them — a
                 wrapper would have to re-create the row's hover and focus
                 behaviour to stay clickable.

                 This same condition doubles as "the stage for this channel is
                 what's on screen right now": a stage can only be up for a
                 channel you're connected to (see `viewedVoiceChannel`), so
                 whenever the text row above has just given up `active` because
                 the stage owns the pane (`&& !voiceStageOpen`), this row is
                 already the one lit — no second selected-look needed. -->
            <template v-for="ch in group.voice" :key="ch.id">
              <div class="ch-fold" :class="{ folded: rowFolded(group, ch) }" v-fold="rowFolded(group, ch)">
              <div class="ch-fold-in">
              <div v-if="dragChannelId && dropBeforeId === ch.id" class="ch-drop-line" aria-hidden="true" />
              <div class="ch-item voice" :class="{ active: liveVoiceChannel?.id === ch.id, dragging: dragChannelId===ch.id, 'member-drop': memberDropOn === ch.id, 'no-access': ch.locked }"
                :draggable="canManageChannels"
                @dragstart="onChannelDragStart($event, ch)"
                @dragend="endChannelDrag"
                @dragover="onMemberDragOver($event, ch) || onChannelRowDragOver($event, ch, group.category?.id ?? null)"
                @dragleave="onMemberDragLeave($event, ch)"
                @drop="onMemberDrop($event, ch)"
                @contextmenu.prevent.stop="openChannelMenu($event, ch)">
                <!-- Same shape as the text row above: the label is the button,
                     `.ch-more` is its sibling. See the comment there. -->
                <button
                  class="ch-open" type="button"
                  :tabindex="rowFolded(group, ch) ? -1 : 0"
                  :aria-current="liveVoiceChannel?.id === ch.id ? 'true' : undefined"
                  @click="joinVoiceChannel(ch)">
                  <Lock v-if="ch.locked" class="ch-icon" :size="16" :stroke-width="1.5"/>
                  <Volume2 v-else class="ch-icon" :class="{ occupied: voiceOccupants(ch.id).length > 0 }" :size="16" :stroke-width="1.5"/>
                  <span class="ch-name">{{ ch.name }}</span>
                  <span v-if="ch.locked" class="sr-only">(no access)</span>
                  <template v-else-if="isPrivateChannel(ch.serverId, ch.id)">
                    <Lock class="ch-private" :size="11" :stroke-width="2.5" v-tip="'Private channel'" aria-hidden="true"/>
                    <span class="sr-only">(private)</span>
                  </template>
                </button>
                <!-- A folded channel shows who is in it as faces on the row itself
                     (owner-approved N-08). Siblings of the label, not inside it:
                     each face is its own button. LIVE stays a word, once per room;
                     who is sharing is in that face's tooltip. An open channel
                     lists everyone below instead, each row with its own LIVE. -->
                <Transition :css="false" @enter="facesIn" @leave="facesOut">
                  <span v-if="voiceFolded(ch.id) && voiceOccupants(ch.id).length" class="vc-faces">
                    <span v-if="voiceOccupants(ch.id).some(o => o.sharing)" class="vc-live" v-tip="'Someone is sharing their screen'">LIVE</span>
                    <VoiceAvatarGroup
                      :occupants="voiceOccupants(ch.id)"
                      :tabbable="!rowFolded(group, ch)"
                      live-card
                      @open-profile="(e, o) => openProfilePopout(e, o.id, { id: o.id, displayName: o.name, avatar: o.avatar }, 'above', activeServerId)"
                      @context="(e, o) => openVoiceOccupantMenu(e, ch.id, o)"
                      @live-hover="(anchor, o) => onLiveHover(ch.id, anchor, o)"
                      @live-leave="liveCard.leaveAnchor()"
                    />
                  </span>
                </Transition>
                <!-- Folds this channel's people into the faces, or opens them
                     back into a list (owner's pick, 2026-12-07). Only when
                     someone is in; shown with the row like "…", always on a
                     phone. Points down while the list is open, like a category. -->
                <button v-if="voiceOccupants(ch.id).length" v-press="0.94" class="vc-fold-btn" type="button"
                  :tabindex="rowFolded(group, ch) ? -1 : 0"
                  :aria-expanded="!voiceFolded(ch.id)"
                  :aria-label="voiceFolded(ch.id) ? `Show everyone in ${ch.name}` : `Fold ${ch.name} to faces`"
                  v-tip="voiceFolded(ch.id) ? 'Show as list' : 'Fold to faces'"
                  @click.stop="toggleVoiceCollapsed(ch.id)">
                  <ChevronRight class="vc-fold-chev" :class="{ open: !voiceFolded(ch.id) }" :size="14" :stroke-width="2"/>
                </button>
                <button class="ch-more" type="button" :tabindex="rowFolded(group, ch) ? -1 : 0"
                  @click.stop="openChannelMenu($event, ch)" v-tip="'More'"
                  :aria-label="`More options for ${ch.name}`">
                  <Ellipsis :size="14" :stroke-width="1.5"/>
                </button>
              </div>
              </div>
              </div>
              <div class="ch-fold" :class="{ folded: rowFolded(group, ch) }" v-fold="rowFolded(group, ch)">
              <div class="ch-fold-in">
              <!-- The people in the room, one row each (the owner, 2026-12-07).
                   Their own fold, inside the category's, so folding the channel
                   to faces glides the list shut the way a category does. -->
              <div class="ch-fold vc-fold" :class="{ folded: voiceFolded(ch.id) }" v-fold="voiceFolded(ch.id)">
              <!-- Dropping among a channel's people means the same as on its name. -->
              <div class="ch-fold-in"
                @dragover="onMemberDragOver($event, ch)"
                @dragleave="onMemberDragLeave($event, ch)"
                @drop="onMemberDrop($event, ch)">
                <VoiceOccupantList
                  :occupants="voiceOccupants(ch.id)"
                  :can-drag="o => canDragMember(ch.id, o)"
                  @drag-start="(e, o) => onMemberDragStart(e, ch.id, o)"
                  @drag-end="endMemberDrag"
                  :tabbable="!rowFolded(group, ch) && !voiceFolded(ch.id)"
                  @open-profile="(e, o) => openProfilePopout(e, o.id, { id: o.id, displayName: o.name, avatar: o.avatar }, 'above', activeServerId)"
                  @context="(e, o) => openVoiceOccupantMenu(e, ch.id, o)"
                  @live-hover="(anchor, o) => onLiveHover(ch.id, anchor, o)"
                  @live-leave="liveCard.leaveAnchor()"
                />
              </div>
              </div>
              <!-- Only for the channel you are actually in: an invite to a
                   room you are not sitting in is a link to an empty room,
                   and Discord scopes it the same way. Inside the occupant
                   fold so a collapsed category folds it away too. -->
              <template v-if="liveVoiceChannel?.id === ch.id">
                <button class="vc-invite" @click.stop="toggleInviteVoice($event, ch)">
                  <UserPlus :size="14" :stroke-width="2" />
                  <span>Invite to Voice</span>
                </button>
                <InviteToVoice
                  v-if="inviteVoiceChannel?.id === ch.id"
                  mode="inline"
                  :server-id="activeServerId || ''"
                  :server-name="activeServer?.name || ''"
                  :channel="{ id: ch.id, name: ch.name }"
                  :people="inviteFriends"
                  :me="inviteMe"
                  :anchor="inviteVoiceAnchor"
                  @see-more="inviteVoiceModal = ch; inviteVoiceChannel = null"
                  @close="inviteVoiceChannel = null"
                  @toast="showToast"
                />
              </template>
              </div>
              </div>
            </template>
          </div>
          <!-- A dragged category held below the last one lands at the end. -->
          <div v-if="dragCategoryId && categoryDropBefore === null" class="ch-drop-line cat" aria-hidden="true" />
        </div>
        <MiniPlayer @open="musicModal = true" />
        <!-- Not on a touch phone: the call bar stands in for it there, and
             its screen share cannot work on a phone. -->
        <VoiceConnectedPanel
          v-if="!noPushToTalkKey"
          @return-to-call="backToCall"
          @preview-camera="openCameraPreview('camera')"
          @open-debug="showRtcDebug = true"
          @toast="showToast"
        />
        <div class="user-panel" v-if="!isMobile">
          <div class="up-left" @click.stop="toggleSelfPopout($event)">
            <div class="up-av"><div class="up-av-img"><Avatar :src="myAvatar" alt="me" :crop="(authUser as any)?.avatarCrop" /></div><StatusDot class="up-status-dot" :status="chosenStatus" v-tip="statusLabel(chosenStatus)" /></div>
            <div class="up-info">
              <span class="up-name">{{ authUser?.displayName || authUser?.username || 'You' }}</span>
              <span class="up-tag">#{{ authUser?.discriminator||'0000' }}</span>
            </div>
          </div>
          <div class="up-btns">
            <div class="up-split">
              <button v-press="{ depth: 0.94, spring: PALETTE.expressive }" class="up-btn btn-mic" :class="{ danger: micOff }" @click.stop="onToggleMute" @contextmenu.prevent.stop="upMenu = 'mic'" v-tip="micOff ? 'Unmute' : 'Mute'">
                <SlashIcon :icon="Mic" :off="micOff" />
              </button>
              <button class="up-chev" :class="{ open: upMenu === 'mic' }" v-tip="'Input device'" @click.stop="upMenu = upMenu === 'mic' ? '' : 'mic'" @contextmenu.prevent.stop="upMenu = 'mic'"><ChevronDown :size="9" :stroke-width="2.25" class="up-chev-ic"/></button>
              <MicFlyout v-if="upMenu === 'mic'" mode="input" dir="up" @close="upMenu = ''" @open-settings="upMenu = ''; openSettings('voice')" />
            </div>
            <div class="up-split">
              <button v-press="{ depth: 0.94, spring: PALETTE.expressive }" class="up-btn btn-headphones" :class="{ danger: deafOff }" @click.stop="onToggleDeafen" @contextmenu.prevent.stop="upMenu = 'out'" v-tip="deafOff ? 'Undeafen' : 'Deafen'">
                <SlashIcon :icon="Headphones" :off="deafOff" />
              </button>
              <button class="up-chev" :class="{ open: upMenu === 'out' }" v-tip="'Output device'" @click.stop="upMenu = upMenu === 'out' ? '' : 'out'" @contextmenu.prevent.stop="upMenu = 'out'"><ChevronDown :size="9" :stroke-width="2.25" class="up-chev-ic"/></button>
              <MicFlyout v-if="upMenu === 'out'" mode="output" dir="up" @close="upMenu = ''" @open-settings="upMenu = ''; openSettings('voice')" />
            </div>
            <button v-press="0.94" class="up-btn btn-settings" @click.stop="openSettings('account', $event.currentTarget as Element)" v-tip="'User Settings'">
              <Settings :size="16" :stroke-width="1.5"/>
            </button>
          </div>
        </div>
      </aside>

      <!-- A phone's Voice and You tabs. -->
      <aside v-if="voiceMade" v-show="voiceUp" class="sidebar phone-wide">
        <PhoneVoiceTab :away="!voiceUp"
          :rooms="voiceRows" :joining-id="joins.roomId.value" :loading="voiceLoading" :live-id="liveRoomId" :self-id="authUser?.id || ''"
          @join="joinFromVoice" @people="sheetId = $event" @return="returnFromVoice" @invite="showJoinInvite = true"
          :failed="serversLost" :retrying="retryingServers" @retry="retryServers"
          :rooms-failed="roomsFailed" :rooms-retrying="names.retrying()" @retry-rooms="retryRooms" />
      </aside>
      <aside v-if="isMobile && mobileNav.tab.value === 'you'" class="sidebar phone-wide">
        <PhoneYouTab
          :name="authUser?.displayName || authUser?.username || 'You'" :tag="'#' + (authUser?.discriminator || '0000')"
          :avatar="myAvatar" :crop="(authUser as any)?.avatarCrop" :status="chosenStatus"
          :mic-on="!micOff" :sound-on="!deafOff" :music="musicAvailable"
          :server-muted="heldOff.mic" :server-deafened="heldOff.sound"
          @profile="toggleSelfPopout($event)" @mic="onToggleMute" @sound="onToggleDeafen"
          @settings="openSettings('account')" @music="musicModal = true" />
      </aside>

      <!-- ══ MAIN ═════════════════════════════════════════════════════════ -->

      <!-- Friends view -->
      <div v-if="view==='friends'" class="main-content">
        <div class="friends-header">
          <!-- Friends is a pushed screen on mobile, so it needs its own way back. -->
          <button v-press="0.94" v-if="isMobile" class="icon-btn m-back" aria-label="Back to conversations" @click.stop="mobileNav.backToList()">
            <ChevronLeft :size="20" :stroke-width="2.25"/>
          </button>
          <Users :size="20" :stroke-width="1.5" class="fh-icon"/>
          <span class="fh-title">Friends</span>
          <Transition name="pcc-fade">
            <PhoneCallChip v-if="barPlace === 'chip'" :started-at="voice.connectedAt" :muted="micOff || callLock !== null" :failure="callFailure" @open="backFromBar" />
          </Transition>
          <div class="fh-tabs">
            <button class="ftab" :class="{active:friendsTab==='online'}"  @click="friendsTab='online'">Online</button>
            <button class="ftab" :class="{active:friendsTab==='all'}"     @click="friendsTab='all'">All</button>
            <button class="ftab pend-tab" :class="{active:friendsTab==='pending'}" @click="friendsTab='pending'">
              Pending
              <span v-if="pendingReqs.length" class="pend-badge">{{ pendingReqs.length }}</span>
            </button>
          </div>
          <button class="add-friend-btn" aria-label="Add Friend" @click.stop="showAddFriend=true">
            <UserPlus :size="16" :stroke-width="1.5"/><span class="afb-label">Add Friend</span>
          </button>
        </div>
        <ConnectionBanner row />

        <div class="friends-body">
          <div class="friends-list">
            <!-- Loading -->
            <div v-if="apiLoading" class="f-loading">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2.5" class="spin"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
              Loading…
            </div>

            <template v-else-if="friendsTab!=='pending'">
              <div class="f-search">
                <Search :size="14" :stroke-width="1.5"/>
                <input v-model="friendSearch" type="text" aria-label="Search friends" placeholder="Search"/>
              </div>
              <div class="f-section-label">
                {{ friendsTab==='online'
                  ? `Online — ${shownFriends.length}`
                  : `All Friends — ${shownFriends.length}` }}
              </div>
              <!--
                Empty state.

                Guarded on the rows THIS tab renders, not on the friend list.
                It used to read `filteredFriends.length === 0`, so having
                friends who were all offline left the guard false and the
                Online tab drew nothing at all: a blank pane under a lone
                "Online — 0". That also made "Nobody is online" unreachable —
                it could only fire when there were no friends to be online.
              -->
              <div v-if="shownFriends.length===0" class="empty-pane f-empty">
                <div class="empty-pane-icon"><UsersRound :size="40" :stroke-width="1.5"/></div>
                <p class="empty-pane-title">{{ friendSearch ? 'No matches' : friendsTab === 'online' ? 'Nobody is online' : 'No friends yet' }}</p>
                <span v-if="friendSearch">Try a different name.</span>
                <span v-else-if="friendsTab === 'online' && filteredFriends.length">They'll show up here when they come online.</span>
                <span v-else>Click <strong>Add Friend</strong> to find people on Skycord</span>
                <button class="f-empty-btn" @click.stop="showAddFriend=true">
                  <UserPlus :size="16" :stroke-width="1.5"/> Add Friend
                </button>
              </div>
              <!-- Friend rows -->
              <div
                v-for="f in shownFriends"
                :key="f.id" class="f-row"
                @click.stop="showUserProfile = f.id"
                @contextmenu="openUserMenu($event, f)"
              >
                <div class="f-av">
                  <Avatar :src="avatarFor(f.username,f.avatar)" :alt="f.displayName" :crop="(f as any).avatarCrop" />
                  <StatusDot class="f-dot" :status="livePresence(f.id, f.status)" :named="false" />
                </div>
                <div class="f-info">
                  <span class="f-name">{{ f.displayName||f.username }}</span>
                  <span class="f-sub">{{ statusLabel(livePresence(f.id, f.status)) }}</span>
                </div>
                <div class="f-actions" @click.stop>
                  <button class="f-btn" v-tip="'Message'" @click.stop="openDM({ id:f.id, name:f.displayName||f.username, avatar:avatarFor(f.username,f.avatar), status:f.status as any, lastMsg:'' })">
                    <MessageCircle :size="18" :stroke-width="1.5"/>
                  </button>
                  <button class="f-btn" v-tip="'More'" @click.stop="openUserMenu($event, f)"><Ellipsis :size="18" :stroke-width="1.5"/></button>
                </div>
              </div>
            </template>

            <!-- Pending tab -->
            <template v-else>
              <div class="f-section-label">Incoming — {{ pendingReqs.length }}</div>
              <div v-if="pendingReqs.length===0" class="empty-pane f-empty">
                <div class="empty-pane-icon"><Inbox :size="40" :stroke-width="1.5"/></div>
                <p class="empty-pane-title">No pending requests</p>
              </div>
              <div v-for="req in pendingReqs" :key="req._id" class="f-row"
                   @contextmenu="openUserMenu($event, req.requester)">
                <div class="f-av">
                  <Avatar :src="avatarFor(req.requester.username,req.requester.avatar)" :alt="req.requester.displayName" :crop="(req.requester as any).avatarCrop" />
                  <StatusDot class="f-dot" :status="livePresence(req.requester.id, req.requester.status)" />
                </div>
                <div class="f-info">
                  <span class="f-name">{{ req.requester.displayName||req.requester.username }}</span>
                  <span class="f-sub">Incoming Friend Request</span>
                </div>
                <div class="f-actions" @click.stop>
                  <button class="f-btn accept" aria-label="Accept friend request" :disabled="acceptingId===req._id" @click.stop="doAccept(req)">
                    <svg v-if="acceptingId===req._id" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" class="spin"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
                    <Check v-else :size="18" :stroke-width="1.5"/>
                  </button>
                  <button class="f-btn decline" aria-label="Decline friend request" :disabled="decliningId===req._id" @click.stop="doDecline(req)">
                    <X :size="18" :stroke-width="1.5"/>
                  </button>
                </div>
              </div>
            </template>
          </div>

          <!-- Active Now -->
          <div class="active-now">
            <div class="an-title">Active Now</div>
            <div v-if="!activeNow.length" class="empty-pane an-empty">
              <div class="empty-pane-icon"><Moon :size="28" :stroke-width="1.5"/></div>
              <div class="empty-pane-note">It's quiet for now…</div>
              <button class="an-add-btn" @click.stop="showAddFriend=true">Add friends</button>
            </div>
            <div v-for="f in activeNow" :key="f.id" class="an-item" @click.stop="showUserProfile=f.id"
                 @contextmenu="openUserMenu($event, f)">
              <div class="an-av"><Avatar :src="avatarFor(f.username,f.avatar)" :alt="f.displayName" :crop="(f as any).avatarCrop" /><StatusDot class="an-dot" :status="livePresence(f.id, f.status)" :named="false" /></div>
              <div class="an-info">
                <span class="an-name">{{ f.displayName||f.username }}</span>
                <span class="an-sub">{{ statusLabel(livePresence(f.id, f.status)) }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- A server's own messages to you -->
      <ServerNoticeView
        v-else-if="openThread" :key="openThread.serverId"
        :thread="openThread" :is-mobile="isMobile" :other-unread="otherUnread"
        @back="mobileNav.backToList()"
      />

      <!-- Discover: the public server directory.
           Only servers an owner published appear here; there is no ranking or
           suggestion step that could surface a private one. -->
      <div v-else-if="view==='discover'" class="main-content dsc">
        <div class="friends-header">
          <button v-press="0.94" v-if="isMobile" class="icon-btn m-back" aria-label="Back to conversations" @click.stop="mobileNav.backToList()">
            <ChevronLeft :size="20" :stroke-width="2.25"/>
          </button>
          <Compass :size="20" :stroke-width="1.5" class="fh-icon"/>
          <span class="fh-title">Discover</span>
          <!-- Discover holds two directories, not one. Tabs rather than a
               second rail: there are two of them, and a rail for two items
               costs more room than it earns. -->
          <nav class="dsc-tabs" aria-label="Discover sections">
            <button
              class="dsc-tab" :class="{ on: discoverTab === 'servers' }"
              :aria-current="discoverTab === 'servers' ? 'page' : undefined"
              @click="discoverTab = 'servers'"
            >Servers</button>
            <button
              class="dsc-tab" :class="{ on: discoverTab === 'themes' }"
              :aria-current="discoverTab === 'themes' ? 'page' : undefined"
              @click="discoverTab = 'themes'"
            >Themes</button>
          </nav>
        </div>
        <ConnectionBanner row />

        <div v-if="discoverTab === 'servers'" class="dsc-body">
          <div class="dsc-hero">
            <h1 class="dsc-h1">Find a place to talk</h1>
            <p class="dsc-sub">Servers on this instance whose owners chose to list them publicly.</p>
          </div>

          <p v-if="discoverError" class="dsc-msg dsc-err">{{ discoverError }}</p>

          <div v-if="discoverLoading" class="dsc-grid">
            <div v-for="n in 3" :key="n" class="dsc-card dsc-skel">
              <div class="dsc-skel-bar" style="width:60%"></div>
              <div class="dsc-skel-bar" style="width:90%"></div>
              <div class="dsc-skel-bar" style="width:35%"></div>
            </div>
          </div>

          <!-- An empty directory is the expected state on a new instance, not
               an error, so it says what would fill it rather than apologising. -->
          <div v-else-if="!discoverServers.length && !discoverError" class="empty-pane dsc-empty">
            <Compass :size="40" :stroke-width="1.25" class="empty-pane-icon"/>
            <p class="empty-pane-title">Nothing listed yet</p>
            <!-- Names the one page that is missing rather than the whole
                 surface. Server Settings exists now; Access — where a server
                 would be published — does not. The endpoint behind it is
                 already written and tested, so this is a UI gap, not a
                 capability the server lacks. -->
            <p class="dsc-empty-s">
              Publishing a server happens under Server Settings → Access, which
              isn’t built yet. Once it is, owners can list a server here.
            </p>
          </div>

          <div v-else class="dsc-grid">
            <article v-for="srv in discoverServers" :key="srv.id" class="dsc-card">
              <div class="dsc-banner" :style="{ background: srv.bannerColor || 'var(--bg-panel)' }"></div>
              <div class="dsc-ic"><Avatar :src="srv.icon || avatarFor(srv.name, null)" :alt="srv.name" :crop="srv.iconCrop" /></div>
              <div class="dsc-name">{{ srv.name }}</div>
              <p class="dsc-desc">{{ srv.description || 'No description yet.' }}</p>
              <div class="dsc-foot">
                <span class="dsc-count">{{ srv.memberCount }} {{ srv.memberCount === 1 ? 'member' : 'members' }}</span>
                <button class="dsc-join" :disabled="joiningServerId === srv.id" @click.stop="joinFromDiscover(srv)">
                  {{ joiningServerId === srv.id ? 'Joining…' : 'Join' }}
                </button>
              </div>
            </article>
          </div>
        </div>

        <!-- Themes. Applying one is instant and reversible, so a card IS the
             apply button — a gallery where every tile needs a second click to
             do the obvious thing is a gallery you stop browsing. -->
        <div v-else class="dsc-body">
          <div class="dsc-hero">
            <h1 class="dsc-h1">Make it yours</h1>
            <p class="dsc-sub">Pick a look. Everything here applies straight away, and nothing is permanent.</p>
          </div>

          <h2 class="dsc-sec">Default themes</h2>
          <div class="dsc-themes">
            <button
              v-for="t in THEME_OPTS" :key="t.id"
              class="dsc-theme" :class="{ on: appearance.theme === t.id }"
              @click="pickPreset(t)"
            >
              <span class="dsc-theme-sw" :style="t.preview" />
              <span class="dsc-theme-name">{{ t.label }}</span>
            </button>
          </div>

          <h2 class="dsc-sec">Studio</h2>
          <p class="dsc-secsub">Palettes borrowed from apps you already know. Each brings its own accent.</p>
          <div class="dsc-themes">
            <button
              v-for="t in STUDIO_OPTS" :key="t.id"
              class="dsc-theme" :class="{ on: appearance.theme === t.id }"
              @click="pickPreset(t)"
            >
              <span class="dsc-theme-sw" :style="t.preview" />
              <span class="dsc-theme-name">{{ t.label }}</span>
            </button>
          </div>

          <h2 class="dsc-sec">Your themes</h2>
          <div v-if="savedThemes.length" class="dsc-themes">
            <button
              v-for="t in savedThemes" :key="t.id"
              class="dsc-theme"
              @click="applySavedTheme(t)"
            >
              <span class="dsc-theme-sw" :style="savedSwatch(t)" />
              <span class="dsc-theme-name">{{ t.name }}</span>
            </button>
          </div>
          <p v-else class="dsc-secsub">
            Nothing saved yet — build a look in Settings → Appearance and save it
            under a name of your own.
          </p>
        </div>
      </div>

      <!-- Chat view (DM, group, or server) -->
      <template v-else>
        <!-- `call-expanded` is the ONE hide-chat mechanism (see the CSS at the
             bottom of this file). For a DM or group it is a toggle the user
             opts into via the CallBar; for a voice channel there is no text
             conversation to go back to, so viewing the stage simply IS the
             expanded state and the toggle does not exist. -->
        <section class="chat" :class="{ 'call-expanded': callExpanded || voiceStageOpen }"
          @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
          <!-- Files dragged over the conversation. Says where they will go, or
               why they cannot, before anything is dropped. -->
          <Transition name="drop-veil">
            <div v-if="draggingFiles" class="drop-veil" :class="{ refused: !canAttach }" aria-hidden="true">
              <div class="drop-card">
                <Upload :size="28" :stroke-width="1.75" />
                <strong>{{ canAttach ? `Drop to send to ${dropTarget}` : 'You can’t attach files here' }}</strong>
                <span v-if="canAttach">Up to {{ attachLimits.maxFiles }} files, {{ Math.round(attachLimits.maxBytes / 1048576) }} MB each</span>
              </div>
            </div>
          </Transition>
          <!-- Chat header -->
          <div class="chat-header" :class="{ 'has-chip': barPlace === 'chip' }">
            <div class="chat-header-left">
              <!-- Always present on mobile, not just as a fallback: the edge
                   swipe only activates when installed as a PWA (in a browser
                   tab the OS owns that edge), so in a tab this is the only way
                   back. It's also the platform-conventional affordance — a
                   gesture with no visible control is undiscoverable. -->
              <button v-press="0.94" v-if="isMobile" class="icon-btn m-back" :aria-label="otherUnread ? `Back to conversations, ${otherUnread} unread` : 'Back to conversations'" @click.stop="mobileNav.backToList()">
                <span v-if="otherUnread" class="m-back-badge">{{ otherUnread > 99 ? '99+' : otherUnread }}</span>
                <ChevronLeft :size="20" :stroke-width="2.25"/>
              </button>
              <button v-press="0.94" v-if="view==='server'" class="icon-btn icon-btn-sidebar" :aria-label="sidebarOpen ? 'Hide member list' : 'Show member list'" @click.stop="sidebarOpen=!sidebarOpen">
                <PanelLeft :size="18" :stroke-width="1.5"/>
              </button>
              <template v-if="view==='dm' && activeDM">
                <div class="dm-header-av" @click.stop="showUserProfile = activeDM?.id || null">
                  <Avatar :src="activeDM.avatar" :alt="activeDM.name" :crop="(activeDM as any).avatarCrop" />
                  <StatusDot class="dm-header-dot" :status="livePresence(activeDM.id, activeDM.status)" />
                </div>
                <!-- `display: contents` on desktop, so the row below is laid out
                     exactly as it was; a flex column on mobile, where the title
                     and its subtitle stack. Wrapping rather than duplicating
                     keeps one source of truth for the header's content. -->
                <button class="ch-ident" @click.stop="openConversationDetails">
                  <span class="ch-ident-row">
                    <h2 class="chat-title">{{ activeDM.name }}</h2>
                    <ChevronRight class="ch-chev" :size="16" :stroke-width="2.25"/>
                  </span>
                  <div class="ch-topic-sep"/>
                  <span class="ch-topic">{{ dmSubtitle }}</span>
                </button>
              </template>
              <template v-else-if="view==='group' && activeGroup">
                <div class="grp-header-av">
                  <Avatar v-if="activeGroup.avatar" :src="activeGroup.avatar" :alt="groupDisplayName(activeGroup)" />
                  <UsersRound v-else :size="16" :stroke-width="2.25"/>
                </div>
                <button class="ch-ident" @click.stop="openConversationDetails">
                  <span class="ch-ident-row">
                    <h2 class="chat-title">{{ groupDisplayName(activeGroup) }}</h2>
                    <ChevronRight class="ch-chev" :size="16" :stroke-width="2.25"/>
                  </span>
                  <div class="ch-topic-sep"/>
                  <span class="ch-topic">{{ groupSubtitle }}</span>
                </button>
                <button class="ch-edit-btn" v-tip="'Edit Group'" @click.stop="showEditGroup = true">
                  <Pencil :size="16" :stroke-width="1.5"/>
                </button>
              </template>
              <!-- The stage owns the column, so the header names the VOICE
                   channel, not the text channel still selected underneath it.
                   Bare `name`, not `voiceChannelLabel`: the rail and the
                   sidebar already say which server this is. No topic line —
                   a voice channel has nothing to say there, and inventing one
                   would be filler. -->
              <template v-else-if="viewedVoiceChannel">
                <Volume2 class="ch-hash" :size="18" :stroke-width="1.5"/>
                <div class="ch-ident ch-ident-static">
                  <span class="ch-ident-row">
                    <h2 class="chat-title">{{ viewedVoiceChannel.name }}</h2>
                  </span>
                </div>
              </template>
              <template v-else>
                <Hash class="ch-hash" :size="18" :stroke-width="1.5"/>
                <div class="ch-ident ch-ident-static">
                  <span class="ch-ident-row">
                    <h2 class="chat-title">{{ activeChannel?.name }}</h2>
                  </span>
                  <!-- The channel's own topic, from Edit Channel, and nothing
                       when it has none: a placeholder here read as the topic
                       of every channel in every server. One line, ellipsised;
                       the tip carries the whole of it. -->
                  <template v-if="activeChannel?.topic">
                    <div class="ch-topic-sep"/>
                    <span class="ch-topic" v-tip:bottom="activeChannel.topic">{{ activeChannel.topic }}</span>
                  </template>
                </div>
              </template>
            </div>
            <div class="chat-header-right">
              <Transition name="pcc-fade">
                <PhoneCallChip v-if="barPlace === 'chip'" :started-at="voice.connectedAt" :muted="micOff || callLock !== null" :failure="callFailure" @open="backFromBar" />
              </Transition>
              <!-- Voice / video call -->
              <template v-if="view==='dm' || view==='group'">
                <button v-press="0.94" class="icon-btn call-btn" :class="{ calling: callActiveHere }" v-tip="callActiveHere ? 'Leave Call' : 'Start Voice Call'" @click.stop="toggleCall">
                  <!-- Phone, not PhoneCall: the waves read as "ringing", which is
                       wrong for a button that starts a call. -->
                  <component :is="callActiveHere ? PhoneOff : Phone" :size="18" :stroke-width="2.25"/>
                </button>
                <button v-press="0.94"
                  class="icon-btn call-btn video"
                  :class="{ calling: callActiveHere && media.localCamOn }"
                  v-tip="callActiveHere && media.localCamOn ? 'Turn Camera Off' : 'Start Video Call'"
                  @click.stop="startVideoCall">
                  <component :is="callActiveHere && media.localCamOn ? CameraOff : Camera" :size="18" :stroke-width="2.25"/>
                </button>
              </template>
              <button v-press="0.94" v-if="view==='group' && activeGroup" class="icon-btn icon-btn-invite" v-tip="'Add friends to DM'" @click.stop="showInviteGroup = true">
                <UserPlus :size="18" :stroke-width="1.5"/>
              </button>
              <!-- Not while the stage owns the column: `.chat.call-expanded ~
                   .members-panel` already hides the panel, so the toggle would
                   be a button with no visible outcome — the same reason the
                   CallBar's hide-chat control is suppressed for a channel. -->
              <button v-press="0.94" v-if="(view==='server' || view==='group') && !voiceStageOpen" class="icon-btn icon-btn-members" :class="{ active: membersShown, 'members-in-group': view==='group' }" :aria-label="membersShown ? 'Hide Member List' : 'Show Member List'" v-tip="isMobile ? '' : (membersShown ? 'Hide Member List' : 'Show Member List')" @click.stop="toggleMembers">
                <Users :size="18" :stroke-width="1.5"/>
              </button>

              <!-- Search: a permanent field on desktop, the reference's layout;
                   on a phone an icon that opens a search screen of its own. -->
              <SearchField
                v-if="!isMobile && searchScope"
                :placeholder="searchPlaceholder" :members="searchMembers" :channels="searchChannels"
                @more-filters="showSearchFilters = true"
              />
              <button v-press="0.94" v-else-if="searchScope" class="icon-btn icon-btn-search" v-tip="'Search'" @click.stop="onSearchTap">
                <Search :size="18" :stroke-width="1.5"/>
              </button>
            </div>
          </div>
          <ConnectionBanner row />

          <!-- Active voice call bar (participants + controls; persists while a
               call is happening here, joined or not) -->
          <!-- Not shown in a server while you are reading a text channel.
               A voice channel is a place you are, not a call laid over the
               conversation you happen to be looking at — being in one is
               already said by the Voice Connected panel above the user
               panel, which carries mute, deafen and leave. A bar on top of
               every text channel in the server would repeat that on every
               screen and steal height from the messages to do it.

               It still renders for the voice channel's own stage, which is
               the CallBar drawn without any bar chrome, and for DM and
               group calls, where the call really is an event happening over
               a conversation. -->
          <CallBar
            v-if="currentCall && (currentCall.kind !== 'channel' || voiceStageOpen)"
            :conv-id="currentCall.id"
            :kind="currentCall.kind"
            :name="currentCall.name"
            :participants="callParticipantsHere"
            :me="{ name: authUser?.displayName || authUser?.username || 'You', avatar: myAvatar }"
            :callee="currentCall.kind === 'dm' && activeDM ? { id: activeDM.id, name: activeDM.name, avatar: activeDM.avatar } : undefined"
            :dismissed="currentCallDismissed"
            :owns-pane="voiceStageOpen"
            @dismiss="dismissCurrentCall"
            @toast="showToast"
            @open-settings="openSettings($event ?? 'account')"
            @expand="callExpanded = $event"
            @minimize="onCallMinimize"
            @profile="showUserProfile = $event.id"
            @preview-camera="openCameraPreview('camera')"
            @open-music-library="musicModal = true"
            @invite="inviteFromCall"
          />

          <!-- Pinned messages panel -->
          <div v-if="showPinned" class="pinned-sidebar" @click.stop>
            <PinnedMessagesModal :messages="currentMessages" @close="showPinned=false"
              @jump="(id: string) => { showPinned = false; jumpToMessage(id) }"/>
          </div>

          <!-- Message list (modular component) -->
          <MessageList
            ref="msgListRef"
            :messages="currentMessages"
            :conversation="activeConv ? convId(activeConv) : ''"
            :memory="scrollMemory"
            :myId="authUser?.id || 'me'"
            :typers="currentTypers"
            :channelName="activeChannel?.name || ''"
            :isDM="view==='dm'"
            :dmPartner="activeDM ? { name: activeDM.name, avatar: activeDM.avatar } : undefined"
            :group="view==='group' && activeGroup ? { name: groupDisplayName(activeGroup), avatar: activeGroup.avatar } : undefined"
            :loadingMsgs="loadingMsgs"
            :serverId="view==='server' ? activeServerId : null"
            :hasOlder="activeWindow?.hasOlder ?? false"
            :live="activeWindow?.live ?? true"
            :awayCount="activeWindow?.awayCount ?? 0"
            :loadingOlder="loadingOlder"
            :loadingNewer="loadingNewer"
            @loadOlder="loadOlderMessages"
            @loadNewer="loadNewerMessages"
            @jumpToPresent="jumpToPresent"
            @react="handleReact"
            @openEmoji="openReactionPickerById"
            @edit="handleEditSave"
            @openCtx="openCtx"
            @clickAuthor="(id) => showUserProfile = id"
            @reply="handleReply"
            @openReplyTree="openReplyTree"
            @jumpToMessage="jumpToMessage"
            @groupJoined="handleGroupJoined"
            @serverJoined="handleServerJoined"
            :can-send="abilities.send"
            :can-react="abilities.react"
            :can-read-history="abilities.readHistory"
          />

          <!-- Message input (modular component) — reply strip lives inside it -->
          <MessageInput
            v-if="!composerLocked"
            ref="composerRef"
            v-model="newMessage"
            :conv-key="convKey"
            :can-attach="canAttach"
            :limits="attachLimits"
            @notice="showToast"
            :placeholder="view==='dm' && activeDM ? `Message @${activeDM.name}` : view==='group' && activeGroup ? `Message ${groupDisplayName(activeGroup)}` : `Message #${activeChannel?.name ?? ''}`"
            :sending="sendingMsg"
            :replyTargets="replyTargetMeta"
            :members="chatMembers"
            :roles="composerRoles"
            :slowmode="slowmodeSeconds"
            :slowmode-exempt="slowmodeExempt"
            :cooldown-until="activeCooldownUntil"
            @send="doSend"
            @typing="handleTyping"
            @openEmoji="openEmojiForInput"
            @openGif="openGifForInput"
            @clearReply="clearReplyTarget"
            @clearAllReply="replyTargets = []"
          />
          <p v-else ref="lockedRef" class="composer-locked">
            <Lock :size="15" :stroke-width="2" aria-hidden="true" />
            You don't have permission to send messages in this channel.
          </p>
        </section>

        <!-- Scrim behind the members sheet. Mobile only — on desktop the panel
             is part of the layout, not something laid over it. -->
        <div v-if="isMobile && membersOpen && (view==='server' || view==='group')"
             class="m-sheet-scrim" @click="membersOpen = false" />

        <!-- Members sidebar (server). Markup mirrors the group DM panel just
             below — avatar, live status dot, name, owner tag — split into
             Online/Offline sections the way the old mock stub used to
             pretend to, except the groups and the count now come from
             activeMembers (grouped by livePresence, never the fetched
             snapshot) instead of an empty literal. -->
        <!-- Search results take the member list's column while they are open. -->
        <SearchResultsPanel
          v-if="searchPanelShown" class="search-panel"
          :channels="searchChannels" :active-id="openedResultId"
          @open="openSearchResult" @close="closeSearch()"
        />
        <aside v-if="view==='server' && !searchPanelShown" class="members-panel" :class="{ closed: !membersOpen }" v-drawer-glide="membersOpen" v-bind="membersSheetAttrs" @keydown.esc="closeMembersSheet">
          <div class="mp-header"><h3>Members <span class="mp-count">{{ activeMembers.online.length + activeMembers.offline.length }}</span></h3></div>
          <div class="mp-search">
            <Search :size="14" :stroke-width="1.5"/>
            <input v-model="memberQuery" type="text" aria-label="Search members" placeholder="Search members…" @keydown.esc.stop="memberQuery = ''"/>
          </div>
          <div class="mp-list">
            <!-- Wrapped for the same reason the Offline block below is: a section
                 header with nothing under it is noise, and a server where everyone
                 happens to be offline should not announce "Online — 0". -->
            <template v-if="shownMembers.online.length">
            <div class="mp-section-label">Online — {{ shownMembers.online.length }}</div>
            <div v-for="m in shownMembers.online" :key="m.id" class="mp-member" @click.stop="openProfilePopout($event, m.id, m, 'left', activeServerId)"
                 @contextmenu="openMemberMenu($event, m)">
              <div class="mp-av">
                <Avatar :src="m.avatar || avatarFor(m.username)" :alt="m.displayName || m.username" :crop="m.avatarCrop" />
                <StatusDot class="mp-dot" :status="livePresence(m.id, m.status)" />
              </div>
              <div class="mp-info">
                <span class="mp-name">{{ m.displayName || m.username }}</span>
                <span v-if="m.isOwner" class="mp-owner">Owner</span>
              </div>
            </div>

            </template>

            <template v-if="shownMembers.offline.length">
              <div class="mp-section-label">Offline — {{ shownMembers.offline.length }}</div>
              <div v-for="m in shownMembers.offline" :key="m.id" class="mp-member mp-offline" @click.stop="openProfilePopout($event, m.id, m, 'left', activeServerId)"
                   @contextmenu="openMemberMenu($event, m)">
                <div class="mp-av">
                  <Avatar :src="m.avatar || avatarFor(m.username)" :alt="m.displayName || m.username" :crop="m.avatarCrop" />
                </div>
                <div class="mp-info">
                  <span class="mp-name">{{ m.displayName || m.username }}</span>
                  <span v-if="m.isOwner" class="mp-owner">Owner</span>
                </div>
              </div>
            </template>
            <div v-if="memberQuery.trim() && !shownMembers.online.length && !shownMembers.offline.length" class="empty mp-empty">No one matches “{{ memberQuery.trim() }}”</div>
          </div>
        </aside>

        <!-- Members sidebar (group DM) -->
        <aside v-if="view==='group' && activeGroup && !searchPanelShown" class="members-panel" :class="{ closed: !membersOpen }" v-drawer-glide="membersOpen" v-bind="membersSheetAttrs" @keydown.esc="closeMembersSheet">
          <div class="mp-header"><h3>Members <span class="mp-count">{{ activeGroup.memberCount }}</span></h3></div>
          <div class="mp-list">
            <div v-for="m in activeGroup.members" :key="m.id" class="mp-member" @click.stop="openProfilePopout($event, m.id, m, 'left')"
                 @contextmenu="openUserMenu($event, m)">
              <div class="mp-av">
                <Avatar :src="m.avatar || avatarFor(m.username)" :alt="m.displayName || m.username" :crop="(m as any).avatarCrop" />
                <StatusDot class="mp-dot" :status="livePresence(m.id, m.status)" />
              </div>
              <div class="mp-info">
                <span class="mp-name">{{ m.displayName || m.username }}</span>
                <span v-if="m.id === activeGroup.owner" class="mp-owner">Owner</span>
              </div>
            </div>
          </div>
          <button class="mp-invite" @click.stop="showInviteGroup = true">
            <UserPlus :size="16" :stroke-width="2.25"/> Invite to Group DM
          </button>
        </aside>
      </template>

      <!-- A phone's four tabs, under the list and under the conversation. Gone
           while the keyboard is up: the list takes its room. -->
      <div v-if="isMobile" v-show="!keyboardOpen" ref="tabsDockRef" class="tabs-dock">
        <PhoneTabBar :tab="mobileNav.tab.value" :badges="phoneTabBadges" @select="showTab" />
      </div>
    </div>
    <!-- Once, for the whole app: its Escape listener, which Android's Back uses, is added as it opens. -->
    <PhoneRoomSheet
      :room="sheetRoom" :live="sheetId === liveRoomId" :joining="sheetId !== null && sheetId === joins.roomId.value"
      @close="sheetId = null" @join="joinFromVoice" @return="sheetId = null; returnFromVoice()" @person="openRoomPerson"
    />
    <JoinInviteModal v-if="showJoinInvite" @close="showJoinInvite = false" @code="openInviteCode" />
    <MusicModal
      v-if="musicModal" :rooms="musicRoomChoices"
      @close="musicModal = false" @join="joinFromMusic"
    />
  </div>
</template>

<style scoped>
*,*::before,*::after{box-sizing:border-box;margin: 0;padding: 0}
button{background:none;border:none;cursor:pointer;color:inherit;font:inherit}
input{background:none;border:none;outline:none;color:inherit;font:inherit}
img{display:block;width:100%;height:100%;object-fit:cover}

/* Counter-scale by the zoom factor: `zoom` magnifies 100vw/100vh past the real
   viewport (clipping the bottom user panel at >100%), so divide the root box by
   the factor — after zoom it lands back at exactly one viewport.

   Height uses dvh, not vh. On mobile browsers 100vh means the viewport with the
   URL bar HIDDEN, which is taller than what you can actually see while it's
   showing — so the bottom of the app (the composer, the user panel) sits below
   the fold until you scroll. dvh tracks the real visible height as the bar
   collapses and expands. The vh line stays first as a fallback for browsers
   that don't know dvh. */
.app{
  width:calc(100vw / var(--zoom-factor, 1));
  height:calc(100vh / var(--zoom-factor, 1));
  /* --keyboard-h is written by useViewport from visualViewport. On iOS the
     keyboard does NOT resize the layout viewport — it slides over the top — so
     without subtracting it here the composer ends up underneath the keyboard
     and the message list scrolls behind it. It's 0 whenever the keyboard is
     closed, so this is inert on desktop. */
  /* --conn-h is the connection strip's measured height (0 when it's hidden).
     Shifting down by it, and shrinking to match, keeps the strip from covering
     the chat header — it was hiding the back button. */
  height:calc((100dvh - var(--keyboard-h, 0px) - var(--conn-h, 0px)) / var(--zoom-factor, 1));
  margin-top: var(--conn-h, 0px);
  overflow:hidden;overflow:clip;background:var(--bg-floor);color:var(--text-1);font-family: var(--font-ui);
  /* No transition. Height and margin follow --conn-h and --keyboard-h, and
     animating them reflowed the whole app on every frame; the connection
     strip animates its own entrance, by transform. */
}
/* `overflow:hidden` still leaves this a scroll container, and focus landing on
   something off-screen scrolls it: measured scrollLeft 158 on a phone, the whole
   app slid left. `clip` cuts without being scrollable. `hidden` stays on the line
   before it for WebViews that predate `clip` — they drop the second declaration. */
.shell{display:flex;height:100%;overflow:hidden;overflow:clip}

/* ── Rail ──────────────────────────────────────────────────────────────── */
.rail{width:68px;flex-shrink:0;background:var(--bg-floor);display:flex;flex-direction:column;align-items:center;padding: 10px 0;gap: 2px;overflow: hidden auto}
/* No scrollbar on the rail. It still scrolls — it just doesn't draw a track.
   The global 4px bar costs real width inside a 68px strip, and it lands right
   against the 44px icons, so with enough servers it reads as a stripe down the
   middle of the rail rather than as a scrollbar. There is nothing to read here
   either: the icons ARE the position indicator. */
.rail{scrollbar-width:none}
.rail::-webkit-scrollbar{width:0;height:0}
/* ── Discover ─────────────────────────────────────────────────────────────
   Its own surface rather than a modal: it is a place you navigate to from the
   rail and can stay in, like Friends, which is the view it borrows its header
   from. */
.dsc{display:flex;flex-direction:column;min-height:0}
.dsc-body{flex:1;overflow: hidden auto;padding: 24px 24px 40px}
.dsc-hero{margin-bottom: 24px}
.dsc-h1{margin:0;font-size:24px;font-weight:700;color:var(--text-strong)}
.dsc-sub{margin: 6px 0 0;font-size:14px;color:var(--text-2);max-width:60ch}
.dsc-msg{font-size:13px;margin: 0 0 16px}
.dsc-err{color:var(--danger-text)}

/* auto-fill, not auto-fit: with one server, auto-fit collapses the empty
   tracks and stretches that single card the full width of the column, which
   reads as a banner rather than as one item in a directory. */
.dsc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}

.dsc-card{position:relative;display:flex;flex-direction:column;background:var(--bg-raised);border:1px solid var(--border);border-radius:var(--edge-xl);overflow:hidden;transition: border-color var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out)}
.dsc-card:hover{border-color:var(--active-ring);transform:translateY(-2px)}
.dsc-banner{height:56px;flex-shrink:0}
/* Pulled up over the banner, the way the server icon sits on a Discord card. */
.dsc-ic{width:44px;height:44px;border-radius: var(--edge-xl);overflow:hidden;margin: -22px 0 0 14px;border:3px solid var(--bg-raised);background:var(--bg-panel);flex-shrink:0}
.dsc-name{font-size:15px;font-weight:700;color:var(--text-strong);padding: 8px 14px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Two lines, clamped: descriptions run to 300 chars server-side and an
   unclamped one makes every card in the row a different height. */
.dsc-desc{margin: 4px 0 0;padding: 0 14px;font-size:13px;line-height:1.4;color:var(--text-2);display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:36px}
.dsc-foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding: 12px 14px 14px}
.dsc-count{font-size:12px;color:var(--text-3);font-variant-numeric:tabular-nums}
.dsc-join{padding: 7px 16px;border-radius: var(--edge-md);background:var(--accent);color:var(--text-on-accent);font-size:13px;font-weight:600;cursor:pointer;transition: background var(--dur-1) var(--ease-out)}
.dsc-join:hover:not(:disabled){background:var(--accent-hover)}
.dsc-join:disabled{opacity:.6;cursor:default}

.dsc-empty{ padding: 56px 24px; }
.dsc-empty-ic{ opacity:.5;margin-bottom:14px }
.dsc-empty-t{ margin:0; }
.dsc-empty-s{ margin: 6px 0 0; }

.dsc-skel{padding: 20px 14px;gap:10px;pointer-events:none}
.dsc-skel-bar{height:10px;border-radius: var(--edge-sm);background:var(--hover);animation: dsc-pulse 1.4s var(--ease-out) infinite}
@keyframes dsc-pulse{0%,100%{opacity:.45}50%{opacity:.8}}
@media (prefers-reduced-motion: reduce){.dsc-skel-bar{animation:none}.dsc-card:hover{transform:none}}

/* Phone: one column, and the body owns the bottom safe area since nothing
   sits below it here. */
.shell.mobile .dsc-body{padding: 16px 16px calc(24px + env(safe-area-inset-bottom))}
.shell.mobile .dsc-grid{grid-template-columns:1fr}
.shell.mobile .dsc-h1{font-size:20px}
@media (pointer: coarse){.dsc-join{min-height:44px;padding-inline:20px}}

.ri{position:relative;cursor:pointer;display:flex;align-items:center;justify-content:center;width:68px;height:54px;flex-shrink:0}
.ri-pip{position:absolute;left:0;width:4px;background:var(--text-strong);border-radius: 0 2px 2px 0;height:36px;top:50%;transform:translateY(-50%) scaleY(0);transition: transform var(--dur-2) var(--ease-out)}
/* Scaled from the full 36px rather than grown, so the pip never makes the
   browser lay out the rail: 18px on hover is half, active is all of it. */
.ri:hover .ri-pip{transform:translateY(-50%) scaleY(.5)}.ri.active .ri-pip{transform:translateY(-50%) scaleY(1)}

/* Press feedback belongs to the ICON, not the hit box.
   `.ri` is a 68x54 target wrapping a 44px ROUND icon, and it carries
   role="button", so the global press veil in style.css matched it and painted
   `inset 0 0 0 100vmax` across the whole rectangle — white into the four
   corners around the circle, with no border-radius to clip it. That read as a
   white block appearing behind the server on every click, which is what it
   was mistaken for. style.css opts the rail out; this is what replaces it.

   Hover changes the corners only (N-02: growing every icon the cursor swept
   past made the rail bob). The press rule sits AFTER the hover rule: at equal
   specificity the later one wins, and the press used to come first, so with a
   mouse the hover's scale(1.05) won and pressing showed nothing (N-03). It
   lands at once (`transform 0s`) and the release springs back. */
.ri-icon{width:44px;height:44px;border-radius: 50%;overflow:hidden;background:var(--bg-panel);transition: border-radius var(--dur-2) var(--ease-out), transform var(--spring-rail-press-dur) var(--spring-rail-press), box-shadow var(--dur-3) var(--ease-out);display:flex;align-items:center;justify-content:center}
.ri-icon img{width:100%;height:100%}
.ri:hover .ri-icon{border-radius: var(--edge-xl)}
.ri.active .ri-icon{border-radius: var(--edge-xl);box-shadow:0 4px 16px rgba(var(--accent-rgb),.4)}
.ri:active .ri-icon{transform:scale(.94);transition: border-radius var(--dur-2) var(--ease-out), transform 0s, box-shadow var(--dur-3) var(--ease-out)}
/* Home logo colour is driven by the SkycordIcon `color` prop (accent in the
   friend zone, currentColor=--text-1 in a channel), so the icon colour is NOT
   set here — only the surrounding circle's surface changes. */
.ri.home .ri-icon{background:var(--bg-chat);color:var(--text-1)}
.ri.home:hover .ri-icon{background:var(--bg-panel)}
.ri.home.active .ri-icon{background:rgba(var(--accent-rgb),.15)}
.ri-badge-pos{position:absolute;bottom:4px;right:6px}
/* Unread chats under the logo. The same 44px round button as a server: an
   avatar where the server has its icon, and the count badge in the same lower
   right corner. A group without a picture shows the group glyph; "+N" is the
   overflow button. */
.ri-dm .ri-icon{color:var(--text-2)}
/* A group with no picture is the same gradient circle as its sidebar row: it
   takes .grp-av (declared further down) and only its size is set here. */
.ri-dm .ri-icon.grp-av{width:44px;height:44px}
.ri-more .ri-icon{color:var(--text-2);font-size:12px;font-weight:800;font-variant-numeric:tabular-nums}
.ri-more:hover .ri-icon{background:var(--bg-chat);color:var(--text-1)}
/* Voice-activity mark. Opposite corner from .ri-badge-pos above, so a server that
   is both unread and occupied shows two marks that never touch: this one at
   x 10–28, that one at x 44–60, with the 4px pip at x 0–4 clear of both.
   Same 18px circle + 2px floor-coloured ring as .dm-call in the DM list, so a
   voice indicator looks like a voice indicator wherever it appears — the ring
   is what keeps a green disc legible against a green server icon. */
.ri-voice{position:absolute;bottom:4px;left:10px;width:18px;height:18px;border-radius: 50%;background:var(--media-veil-strong);color:var(--on-media);display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px var(--bg-floor);pointer-events:none}
/* Green means you are in this one. Every other server with voice activity
   keeps the dark chip — the user asked for two colours, not a palette. */
.ri-voice.mine{background:var(--green)}

/* ── Rail voice hover preview ──────────────────────────────────────────────
   Surfaces and shadows deliberately match TooltipLayer's `.tip`, one z-index
   below it: the two are the same gesture answered at two levels of detail, and
   they should not look like they came from different apps. */
.rvp{position:fixed;z-index:9999;pointer-events:none;width:214px;padding: 10px 12px;border-radius: var(--edge-xl);background:var(--bg-floor,var(--bg-floor));border:1px solid var(--border);box-shadow:var(--shadow-md);
  /* Grows out of the icon it belongs to: left edge, at the icon's centre (--rvp-oy is set as the card is placed). */
  transform-origin: 0 var(--rvp-oy, 50%);--vag-ring:var(--bg-floor);--vag-size:24px}
.rvp-name{font-size:13px;font-weight:700;color:var(--text-strong);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rvp-sub{font-size:11.5px;color:var(--text-3);margin-top: 1px}
.rvp-ch{margin-top: 8px}
.rvp-ch-head{display:flex;align-items:center;gap: 6px;min-width:0}
.rvp-ch-ic{color:var(--green);flex-shrink:0}
.rvp-ch-name{font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* The row we could not name. Same slot, visibly not a channel name — it is not
   uppercased like one, and it does not pretend to be a title. */
.rvp-ch-name.unnamed{text-transform:none;letter-spacing:0;font-weight:500;font-style:italic;color:var(--text-faint,var(--text-3))}
/* The faces overlap leftwards by their own margin, so the row starts a little in. */
.rvp-faces{margin-top: 6px;padding-left: 8px}
/* Who is sharing in that channel, under its faces: the same red LIVE as the rows. */
.rvp-live{display:flex;align-items:center;gap: 8px}
.rvp-live .rvp-faces{padding-left: 8px}
.rvp-live-pill{flex-shrink:0;margin-top: 6px;font-size:9.5px;font-weight:800;letter-spacing:.4px;line-height:1.4;padding:1px 4px;border-radius: var(--edge-sm);background:var(--danger);color:var(--text-on-danger)}
/* Grows out of the rail icon the way menus grow (owner-approved O-04): from .9,
   coming into focus. The leave is shorter, into the same blur. --blur-pop is 0
   when blur is off, and .blurs takes the filter away outright. */
.rvp-enter-active{transition: opacity var(--dur-menu) var(--ease-dialog-in),transform var(--dur-menu) var(--ease-dialog-in),filter var(--dur-menu) var(--ease-dialog-in)}
.rvp-leave-active{transition: opacity var(--dur-exit) cubic-bezier(0,0,.58,1),transform var(--dur-exit) cubic-bezier(0,0,.58,1),filter var(--dur-exit) cubic-bezier(0,0,.58,1)}
.rvp-enter-from{opacity:0;transform:scale(.9);filter:blur(var(--blur-pop))}
.rvp-leave-to{opacity:0;transform:scale(.96);filter:blur(var(--blur-pop))}
@media (prefers-reduced-motion: reduce){
  .rvp-enter-active,.rvp-leave-active{transition: opacity var(--dur-1) var(--ease-out)}
  .rvp-enter-from,.rvp-leave-to{transform:none;filter:none}
}
.ri-divider{width:32px;height:2px;background:var(--bg-panel);border-radius: 1px;margin: 4px 0}
.add-icon,.exp-icon{display:flex;align-items:center;justify-content:center;color:var(--green)}
.ri.add:hover .ri-icon,.ri.explore:hover .ri-icon{background:var(--green)}
.ri.add:hover .add-icon,.ri.explore:hover .exp-icon{color:var(--text-on-green)}
/* Accent, not the green Add and Explore share: those two make something or
   go looking for something, and music is a place you already own. */
.music-icon{display:flex;align-items:center;justify-content:center;color:var(--accent)}
/* Ink declared in the same rule as the fill it sits on — DESIGN.md, and
   the test that enforces it. The glyph wrapper inherits rather than naming
   --text-on-accent itself, which would be a colour with no background. */
.ri.music:hover .ri-icon,.ri.music.active .ri-icon{background:var(--accent);color:var(--text-on-accent)}
.ri.music:hover .music-icon,.ri.music.active .music-icon{color:inherit}

/* ── Sidebar ───────────────────────────────────────────────────────────── */
.sidebar{width:234px;flex-shrink:0;background:var(--bg-raised);display:flex;flex-direction:column;border-right:1px solid var(--seam);transition: opacity var(--dur-3) var(--ease-out), width 0s;overflow:hidden}
.sidebar.collapsed{width:0;opacity:0;pointer-events:none;transition: opacity var(--dur-exit) var(--ease-in), width 0s var(--dur-exit)}

.sb-search{padding: 8px 8px 4px;flex-shrink:0}
.sb-search-btn{display:flex;align-items:center;gap: 8px;width:100%;padding: 6px 10px;border-radius: var(--edge-md);background:var(--bg-input);color:var(--text-faint);font-size:13px;text-align:left;transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.sb-search-btn:hover{background:var(--bg-floor);color:var(--text-1)}

.sb-nav{padding: 4px 8px}
.sb-nav-item{display:flex;align-items:center;gap: 10px;width:100%;padding: 8px 10px;border-radius: var(--edge-md);font-size:14px;font-weight:500;color:var(--text-3);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.sb-nav-item:hover{background:var(--hover);color:var(--text-1)}
/* Selected rows show it by fill and white text, never a line (owner-approved N-05:
   the outline read as a box drawn around the row). Same for DMs and channels. */
.sb-nav-item.active{color:var(--text-strong);background:var(--hover)}

.sb-section-label{display:flex;align-items:center;justify-content:space-between;font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--text-3);padding: 12px 16px 4px;white-space:nowrap}
.sb-add-btn{color:var(--icon);opacity:0;transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.sb-section-label:hover .sb-add-btn{opacity:1}
.sb-add-btn:hover{color: var(--text-strong)}

.sb-sk{padding: 10px 10px 4px;display:flex;flex-direction:column;gap: 16px}
.sb-sk-group{display:flex;flex-direction:column;gap: 8px}
.sb-sk-row{display:flex;align-items:center;gap: 8px;padding-left: 2px}

/* Seven decorative hover keyframes lived here — a gear spinning 180 degrees,
   a mic wiggling 15, a magnifier scaling 1.22. Every one of these controls
   already reported hover with a tint in 120ms. Deleted; the press response
   they never had takes their place. */
/* Icon buttons press through v-press (.94, springs back; owner-approved K-01). */
.icon-btn, .up-btn { transition:
  background var(--dur-1) var(--ease-out),
  color      var(--dur-1) var(--ease-out),
  transform  var(--dur-1) var(--ease-out); }

.sb-header{height:48px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap: 8px;padding: 0 16px;border-bottom:1px solid var(--seam);font-weight:700;font-size:14px;color: var(--text-strong);cursor:pointer;transition: background var(--dur-2) var(--ease-out);white-space:nowrap}
.sb-header:hover{background:var(--hover)}
/* The one flexible child, so the voice cluster and the chevron keep their
   size and a 40-character server name ellipses instead of shoving them out
   of the bar. min-width:0 is load-bearing — a flex item's default min-width
   is auto, which refuses to shrink below its text and defeats the ellipsis. */
.sb-header-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}

/* Your own call, inline in the 48px header. Sized down from the sidebar's own
   occupant rows (20px faces, 13px glyph) so the bar keeps its height and the
   server name stays the loudest thing in it. */
/* No cursor of its own: the whole 48px bar is one button that opens the server
   menu, and a default cursor over part of it would claim otherwise. */
.sb-hvoice{display:flex;align-items:center;gap: 6px;flex-shrink:0}
.sb-hvoice-ic{color:var(--green);flex-shrink:0}
.sb-hvoice-avs{display:flex;align-items:center}
/* Overlapped, each ringed in the sidebar's own background so the stack reads
   as separate faces rather than one smeared one. */
/* display:flex: Avatar's own span is inline-block at
   100%/100%, and an inline-block in a block box picks up a baseline gap. */
.sb-hvoice-av{position:relative;display:flex;width:20px;height:20px;border-radius: 50%;overflow:hidden;flex-shrink:0;margin-left: -6px;box-shadow:0 0 0 2px var(--bg-raised);transition: box-shadow var(--dur-3) var(--ease-out) var(--dur-2)}
.sb-hvoice-av:first-child{margin-left: 0}
/* Speaking ring, same green as the sidebar occupant rows' Avatar `ring`. Done
   with box-shadow rather than that prop because these faces overlap: the prop
   draws inside the image, which the neighbour would then cover. The z-index
   lifts a speaking face above the one stacked on top of it, so its ring is a
   whole ring rather than a crescent. */
/* Speaking: on at once, off slowly after a beat (owner-approved V-02). */
.sb-hvoice-av.speaking{z-index:1;box-shadow:0 0 0 2px var(--bg-raised),0 0 0 3.5px var(--green);transition: box-shadow var(--dur-1) var(--ease-out)}
.sb-hvoice-more{font-size:10px;font-weight:700;color:var(--text-3);flex-shrink:0}
.sb-body{flex:1;overflow: hidden auto;padding: 8px 0}

.dm-item{display:flex;align-items:center;gap: 10px;padding: 6px 10px;margin: 0 6px;border-radius: var(--edge-md);cursor:pointer;transition: background var(--dur-1) var(--ease-out);position:relative}
.dm-item:hover{background:var(--hover)}
.dm-item.active{background:var(--hover)}
.dm-av{position:relative;width:32px;height:32px;flex-shrink:0}
.dm-av img{border-radius: 50%}
.dm-av.srv-av img{border-radius: 30%}
.dm-dot{background:var(--bg-raised);position:absolute;bottom:-1px;right:-1px;width:10px;height:10px;border-radius: 50%;border:2px solid var(--bg-raised)}
.dm-info{flex:1;min-width:0}
.dm-name{display:block;font-size:14px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dm-last{display:block;font-size:12px;color:var(--text-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* The name gives way, never the mark: it is what tells this from a person. A
   word there ("Server") left "Night …" of the name beside an unread count. */
.dm-name-srv{display:flex;align-items:center;gap:4px;min-width:0}
.dm-srv-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dm-srv-mark{flex:none;color:var(--text-2)}
/* Muted: the count still matters, it just stops shouting. */
.dm-pin{display:flex;align-items:center;color:var(--text-3);flex-shrink:0}
.dm-muted{display:flex;align-items:center;color:var(--text-3);flex-shrink:0}
/* The NAME also reads back a shade, so muted state is legible while scanning the
   list rather than only from the icon. Deliberately scoped to the name: dimming
   the whole row would also fade the close button and the in-a-call badge, which
   still need to be noticeable. The active row stays at full strength — you're
   reading it. */
.dm-item:not(.active):has(.dm-muted) .dm-name{opacity:.55}
.dm-call{width:18px;height:18px;border-radius: 50%;background:var(--green);color:var(--text-on-green);display:flex;align-items:center;justify-content:center;flex-shrink:0}
.dm-x{opacity:0;color:var(--text-faint);width:18px;height:18px;display:flex;align-items:center;justify-content:center;border-radius: var(--edge-sm);transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);flex-shrink:0}
.dm-item:hover .dm-x{opacity:1}
.dm-x:hover{color: var(--text-strong)}

/* Group DM sidebar item */
.grp-av{
  width:32px;height:32px;border-radius: 50%;flex-shrink:0;overflow:hidden;
  background:linear-gradient(135deg,var(--accent),#7b68ee);
  display:flex;align-items:center;justify-content:center;color: var(--text-strong);
}

/* Group header avatar */
.grp-header-av{
  width:28px;height:28px;border-radius: 50%;flex-shrink:0;overflow:hidden;
  background:linear-gradient(135deg,var(--accent),#7b68ee);
  display:flex;align-items:center;justify-content:center;color: var(--text-strong);
}

/* Edit Group pencil in header */
.ch-edit-btn{
  width:26px;height:26px;border-radius: var(--edge-md);flex-shrink:0;
  display:flex;align-items:center;justify-content:center;
  color:var(--text-2);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.ch-edit-btn:hover{background:var(--hover);color: var(--text-strong)}

/* Leave button */
.icon-btn-leave{color:var(--danger-text) !important}
.icon-btn-leave:hover{background:rgba(var(--danger-rgb), .12) !important}


/* Search results hide with the member list when a call takes the pane. */
.chat.call-expanded ~ .search-panel{display:none}

/* Group member panel — owner tag + invite button */
.mp-owner{font-size:11px;color:var(--text-3)}
.mp-invite{
  display:flex;align-items:center;justify-content:center;gap: 8px;
  margin: 8px 12px 14px;padding: 8px 12px;border-radius: var(--edge-md);
  font-size:14px;font-weight:600;color: var(--text-on-accent);
  background:var(--accent);transition: background var(--dur-1) var(--ease-out);
}
.mp-invite:hover{background:var(--accent-hover)}

.ch-group{padding: 0 6px;margin-bottom: 4px}
.ch-group-label{display:flex;align-items:center;gap: 4px;padding: 6px 6px;border-radius: var(--edge-sm);font-size:11px;font-weight:700;letter-spacing:.5px;color:var(--text-3);text-transform:uppercase;cursor:pointer;transition: color var(--dur-2) var(--ease-out);white-space:nowrap}
.ch-group-label:hover{color:var(--text-2)}
/* The fold control, now a real button inside the label. Transparent and
   flexed to fill, the same trick as .ch-open on a channel row — the label
   keeps every visual rule and this only has to carry the click. */
.ch-group-toggle{
  display:flex;align-items:center;gap:4px;flex:1 1 auto;min-width:0;
  background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;
  letter-spacing:inherit;text-transform:inherit;text-align:left;cursor:pointer;
}
.ch-group-toggle:focus{outline:none}
.ch-group-toggle:focus-visible{outline:2px solid var(--active-ring);outline-offset:2px;border-radius: var(--edge-sm)}
/* The name takes only the width it needs, so the chevron sits directly after
   it — `SERVER STAT ⌄`, the way the reference does it. With `flex: 1` here the
   span absorbed all the free space and threw the chevron out to the right
   edge, where it floated alone: the + and ⋯ beside it are opacity:0 until the
   row is hovered, so at rest there was nothing out there to group it with.
   min-width:0 + ellipsis because a flex item will not shrink below its content
   otherwise, and a long category name would push the chevron off the row. */
.ch-group-label span{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
/* Adjacent sibling, not :first-of-type — the + needs Manage Channels, so the
   first button here is + for someone who holds it and ⋯ for everyone else. This pushes whichever
   one comes first, and the rest follow it. */
.ch-group-chev + .ch-add-btn{margin-left:auto}
/* Right when folded, down when open — the chevron is the only thing that says
   which way the group is, since a collapsed category still shows its unread
   and active rows and so is never reliably empty.
   NOT `.ch-chev`, which is already taken by the chat header's mobile
   disclosure chevron and carries a desktop `display:none`. */
.ch-group-chev{flex-shrink:0;transition: transform var(--dur-2) var(--ease-out)}
.ch-group-chev.open{transform:rotate(90deg)}
/* Folding a category is a class, not a v-if, so the rows keep their state.
   The rows glide shut and open (owner-approved N-06, after a review on working
   previews): the vFold directive in this file's script animates each row's
   height over 350ms while its content fades through a 2px blur. That is
   layout animation, which the motion rules ban elsewhere; this is one of the
   three named exceptions (DESIGN.md "Motion", glideAllowList.test.ts). A
   folded row rests at zero height and out of the pointer's way. */
.ch-fold{overflow:hidden}
.ch-fold.folded{height:0;pointer-events:none}

/* Where the drag would land. min-height keeps the headerless uncategorised
   group hittable while it is empty — during a drag it is the only visible
   thing saying "you can put this outside every category". */
.ch-group.drop-target{outline:1px dashed var(--accent);outline-offset:1px;border-radius: var(--edge-md);background:rgba(var(--accent-rgb),.07);min-height:26px}
/* Where a dragged person would go. Still, like the channel drag's mark. */
.ch-item.voice.member-drop{outline:1px dashed var(--accent);outline-offset:-1px;background:rgba(var(--accent-rgb),.07)}
/* Where the composer would be, for a channel that can only be read. */
.composer-locked{
  flex:none;display:flex;align-items:center;gap:8px;margin:0 16px 16px;padding:12px 14px;
  border-radius:var(--edge-lg);background:var(--bg-chatbar);color:var(--text-2);font-size:14px;line-height:1.4;
}
.composer-locked svg{flex:none}
/* Off-screen until focused. Not display:none — that is unfocusable, and an
   unfocusable skip link is decoration. */
.skip-link{
  position:fixed; top:8px; left:8px; z-index:10000;
  transform:translateY(-200%);
  padding: 8px 14px; border-radius: var(--edge-md);
  background:var(--bg-panel); color:var(--text-strong);
  font-size:14px; font-weight:600; border:1px solid var(--active-ring);
  box-shadow:var(--shadow-md);
  transition: transform var(--dur-2) var(--ease-out);
}
.skip-link:focus-visible{ transform:translateY(0); }
@media (prefers-reduced-motion: reduce){ .skip-link{transition:none} }

.ch-item.dragging{opacity:.4}
/* A category header held mid-drag reads the same as a held channel row. */
.ch-group-label.dragging{opacity:.4}
/* Above a header rather than between two rows, so it takes a little air. */
.ch-drop-line.cat{margin:2px 4px 4px}
/* The insertion point. Zero height with a visible border so it marks the gap
   between two rows without adding one — a line that pushed the list down would
   move the row under the pointer mid-drag. */
.ch-drop-line{
  height:0;margin:0 4px;
  border-top:2px solid var(--accent);border-radius:2px;
  /* Pointer-transparent, or it would sit between the pointer and the row whose
     dragover set it, and the marker would flicker as the cursor crossed it. */
  pointer-events:none;
}

@media (prefers-reduced-motion: reduce){
  .ch-fold{transition:none}
  .ch-group-chev{transition:none}
}
.ch-add-btn{color:var(--icon);opacity:0;transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);flex-shrink:0}
.ch-group-label:hover .ch-add-btn,.ch-group-label:focus-within .ch-add-btn{opacity:1}
.ch-add-btn:hover{color:var(--text-strong)}
.ch-item{display:flex;align-items:center;gap: 8px;padding: 6px 8px;border-radius: var(--edge-md);font-size:14px;color:var(--text-3);width:100%;text-align:left;cursor:pointer;transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);white-space:nowrap}
/* The label, now a real button rather than the row pretending to be one.
   Everything visual still belongs to .ch-item — this only has to disappear:
   no chrome of its own, inheriting colour so the row's hover and active rules
   keep reaching the text, and flexed to fill so the whole row stays clickable
   rather than only the words. `min-width:0` lets the name ellipsize instead of
   forcing the row wider than the sidebar. */
.ch-open{
  display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;
  background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;
  text-align:left;cursor:pointer;
}
/* The row already draws a focus treatment; two rings inside each other is
   noise. Keyboard focus still lands here — this styles it, it does not
   remove it (see :focus-visible below). */
.ch-open:focus{outline:none}
.ch-open:focus-visible{outline:2px solid var(--active-ring);outline-offset:2px;border-radius: var(--edge-sm)}
/* Press feedback belongs to the ROW, not to the label.
   The global veil in style.css matches every real <button>, and .ch-open is
   one now — so a press would paint an unrounded rectangle across the label
   only, stopping short of `.ch-more` and squaring off inside a row with a
   6px radius. Same failure the server rail hit, and the same fix: opt the
   inner control out and put the veil where the shape is.
   `:has()` degrades to no press feedback if unsupported, never to a break. */
.ch-open:active, .ch-group-toggle:active { box-shadow: none }
.ch-item:has(.ch-open:active){ box-shadow: inset 0 0 0 100vmax var(--press-veil) }
.ch-group-label:has(.ch-group-toggle:active){ box-shadow: inset 0 0 0 100vmax var(--press-veil) }
.ch-item:hover{background:var(--hover);color:var(--text-2)}
/* The hover nudge, by transform: the label (icon and name) moves 4px while
   the row and its fill stay put. It was padding, which laid the row out on
   every frame of the hover. */
.ch-open{transition: transform var(--dur-1) var(--ease-out)}
.ch-item:hover .ch-open{transform:translateX(4px)}
.ch-item.active{color:var(--text-strong);background:var(--hover)}
/* Hover still has somewhere to go on a selected row: without this the
   active fill would swallow the hover tint, since both are (0,2,0) and
   .active is declared later. */
.ch-item.active:hover{background:var(--hover-strong)}
/* A voice channel you are in takes NEITHER the ring nor the tint. Being in one
   is already said twice — the speaker icon turns green and the occupant list
   opens beneath the row with your own name in it — so a ring and a background
   are a third and fourth copy of the same fact, and they make the row compete
   with the open text channel, which is the only genuinely "current" thing in
   the list. The text still brightens to white, which is the one signal the row
   itself owes you (measured settled, not mid-transition: colour animates over
   120ms and reads as unchanged if sampled early).

   :not(:hover) so this cannot swallow the hover feedback — .ch-item.active:hover
   is the same specificity and declared earlier, so a bare background here would
   win over it and leave the row dead to the pointer. */
.ch-item.voice.active{outline:none}
.ch-item.voice.active:not(:hover){background:transparent}
/* Green whenever ANYONE is in there, whether or not that includes you.
   The row is otherwise identical to an empty channel, so occupancy was
   only discoverable by reading the names underneath it. */
.ch-item.voice .ch-icon.occupied{color:var(--green)}
.ch-item.unread{color:var(--text-2);font-weight:600}
/* Muted: dimmed like a muted DM (.dm-muted), except the open one. */
.ch-item.muted:not(.active) .ch-open{opacity:.55}
.ch-item.no-access .ch-open{opacity:.5;cursor:not-allowed}
.ch-private{flex:none;color:var(--text-3)}
.ch-muted{display:flex;align-items:center;color:var(--text-3);flex-shrink:0}
.ch-more{opacity:0;color:var(--text-faint);width:18px;height:18px;display:flex;align-items:center;justify-content:center;border-radius: var(--edge-sm);transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);flex-shrink:0}
.ch-item:hover .ch-more,.ch-item:focus-within .ch-more{opacity:1}
.ch-more:hover{color:var(--text-strong)}
/* The voice row's fold control: a sibling of "…", revealed the same way. */
.vc-fold-btn{opacity:0;color:var(--text-faint);width:18px;height:18px;display:flex;align-items:center;justify-content:center;border-radius: var(--edge-sm);flex-shrink:0;position:relative;transition: opacity var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.ch-item:hover .vc-fold-btn,.ch-item:focus-within .vc-fold-btn{opacity:1}
.vc-fold-btn:hover{color:var(--text-strong)}
.vc-fold-btn:focus{outline:none}
.vc-fold-btn:focus-visible{opacity:1;outline:2px solid var(--active-ring);outline-offset:1px}
.vc-fold-chev{flex-shrink:0;transition: transform var(--dur-2) var(--ease-out)}
.vc-fold-chev.open{transform:rotate(90deg)}
/* LIVE and the faces travel together on a folded row. */
.vc-faces{display:inline-flex;align-items:center;gap: 6px;flex-shrink:0}
.ch-icon{flex-shrink:0;color:var(--icon)}
/* At rest a channel icon takes --icon, a step darker than its label on the
   light themes; once the row is hovered, active or unread it follows the
   row again, as it always did. The occupied voice icon keeps its green. */
.ch-item:hover .ch-icon:not(.occupied),.ch-item.active .ch-icon:not(.occupied),.ch-item.unread .ch-icon:not(.occupied){color:inherit}
.ch-name{flex:1;overflow:hidden;text-overflow:ellipsis}
/* Who is sitting in a voice channel. Indented under its row so the nesting is
   read from the left edge, and deliberately quieter than the channel name —
   these are occupants of the row above, not siblings of it. The reference also
   shows an avatar-only density for crowded servers; that needs a trigger
   (a per-server setting, or a count threshold) and is not built here. */
.vc-invite{display:flex;align-items:center;gap: 6px;width:calc(100% - 22px);margin-left: 22px;padding: 4px 8px;border-radius: var(--edge-sm);background:none;border:none;cursor:pointer;color:var(--text-3);font-size:12.5px;text-align:left}
.vc-invite:hover{background:var(--hover);color:var(--text-1)}
/* Not an icon: the reference uses a word, and a word survives being the
   only red thing in a list of grey ones. */
.vc-live{flex-shrink:0;font-size:9.5px;font-weight:800;letter-spacing:.4px;color:var(--text-on-danger);background:var(--danger);border-radius: var(--edge-sm);padding: 1px 4px;line-height:1.4}

/* User Panel */
.user-panel{flex-shrink:0;height:52px;background:var(--bg-deep);border-top:1px solid var(--seam);display:flex;align-items:center;justify-content:space-between;padding: 0 8px}
.up-left{display:flex;align-items:center;gap: 8px;cursor:pointer;padding: 4px 6px;border-radius: var(--edge-md);transition: background var(--dur-2) var(--ease-out);flex:1;min-width:0}
.up-left:hover{background:var(--hover)}
.up-av{position:relative;width:30px;height:30px;flex-shrink:0}
.up-av-img{width:100%;height:100%;border-radius: 50%;overflow:hidden}
.up-av-img img{width:100%;height:100%;object-fit:cover;border-radius: 50%}
.up-status-dot{position:absolute;bottom:-1px;right:-1px;width:10px;height:10px;background:var(--bg-deep);border-radius: 50%;border:2px solid var(--bg-deep);transition: color var(--dur-2) var(--ease-out)}
.up-info{display:flex;flex-direction:column;gap: 1px;min-width:0}
.up-name{font-size:13px;font-weight:700;color: var(--text-strong);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1}
.up-tag{font-size:10px;color:var(--text-faint);line-height:1}
/* Back-to-call. Icon-only, and sized like every other control in this panel.
   It was a text pill; the sidebar is 234px and already carries an avatar, a
   name column and five 30px buttons, so the words had nowhere to go and the
   pill overlapped the name. The width guard I had used a VIEWPORT media query
   (max-width:420px) when the constraint is the CONTAINER — on a 1280px window
   it never fired. Sizing it like its neighbours removes the problem instead of
   trying to measure around it. */
.up-callback{color:var(--green-text)}
.up-callback:hover{background:rgba(var(--green-rgb), .16);color:var(--green-text)}
.up-callback.connecting{color:var(--warning-text)}
.up-callback.connecting svg{animation:up-cb-pulse 1.1s ease-in-out infinite}
@keyframes up-cb-pulse{0%,100%{opacity:.45}50%{opacity:1}}

.up-btns{display:flex;gap: 1px;flex-shrink:0}
.up-btn{width:30px;height:30px;border-radius: var(--edge-md);display:flex;align-items:center;justify-content:center;color:var(--icon);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.up-btn:hover{background:var(--hover);color:var(--text-1)}
.up-btn.danger{color:var(--danger-text);background:rgba(var(--danger-rgb), .12)}
/* relative: anchors the upward device flyout to this control pair */
.up-split{display:flex;align-items:center;position:relative}
.up-chev{width:14px;height:30px;border-radius: var(--edge-md);display:flex;align-items:center;justify-content:center;color:var(--icon);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out)}
.up-chev:hover:not(:disabled){background:var(--hover);color:var(--text-1)}
/* The chevron points down when the menu is shut and up while it is open, so
   the button says which way it will move things. It was a hardcoded
   ChevronDown that never changed. */
.up-chev-ic{transition: transform var(--dur-2) var(--ease-out)}
.up-chev.open .up-chev-ic{transform:rotate(180deg)}
@media (prefers-reduced-motion: reduce){.up-chev-ic{transition:none}}
.up-chev:disabled{opacity:.45;cursor:not-allowed}

/* ── Friends view ──────────────────────────────────────────────────────── */
.main-content{flex:1;display:flex;flex-direction:column;background:var(--bg-chat);overflow:hidden;min-width:0}

/* ══ MOBILE ══════════════════════════════════════════════════════════════════
   Two screens on one horizontal track rather than three columns side by side.
   Everything keys off --m (0 = list, 1 = conversation), which the gesture layer
   writes continuously — so a half-finished drag renders correctly instead of
   snapping between two states.

   Only transform and opacity animate: both are compositor-only, so the pane
   moves without triggering layout on every frame. */
.shell.mobile{position:relative}
/* The status bar's inset for the head of a list: none of it while the
   connection strip is above, which carries it then. */
.shell.mobile{--head-inset:max(0px, env(safe-area-inset-top, 0px) - var(--conn-h, 0px))}
.shell.mobile :deep(.pth){
  min-height:calc(52px + var(--head-inset));
  padding-top:var(--head-inset);
}

/* ── The rail on a phone ───────────────────────────────────────────────
   It used to be display:none, with a note saying it would be designed
   alongside channels. Channels shipped, so this is that: without the rail
   there is no way to reach a server on a phone at all.

   68px, the desktop width, deliberately. Every part of the rail — the 68x54
   row, the 44x44 icon, the active pip, unread badges — is built for it, and
   narrowing to save 12px would mean re-tuning six things. 307px is left for
   channel names at 375px, which is plenty for a screen you pass through
   rather than dwell in. The 44px icon also already clears the 44x44 touch
   minimum, which is the number that would otherwise have forced a redesign. */
.shell.mobile .rail{
  display:flex;
  position:absolute;top:0;bottom:0;left:0;width:68px;
  /* The rail is the left edge of the screen now, and shares the top and
     bottom with nothing, so it carries all three insets itself. */
  padding-top:calc(10px + var(--head-inset));
  padding-bottom:calc(10px + env(safe-area-inset-bottom));
  padding-left:env(safe-area-inset-left);
  /* Same travel as the sidebar, in vw rather than %.

     A percentage resolves against each element's OWN width, so the identical
     declaration moved the 68px rail 19px and the 307px sidebar 86px — they
     drifted 67px apart mid-push instead of reading as one sheet. Parallax
     between layers is the point elsewhere; between two halves of the same
     surface it is just a seam.

     -28vw is also exactly what the sidebar used to travel when it was the
     full 375px width, so this preserves the original feel rather than
     inventing a new one. */
  transform:translate3d(calc(var(--m, 0) * -28vw), 0, 0);
  opacity:calc(1 - (var(--m, 0) * 0.35));
  transition: transform var(--dur-4) var(--ease-out), opacity var(--dur-4) var(--ease-out);
  z-index:1;
}

.shell.mobile .sidebar{
  position:absolute;top:0;bottom:0;right:0;left:68px;width:auto;
  border-right:none;
  /* Parallax: the list trails the conversation rather than moving with it, so
     the two read as separate layers instead of one sliding sheet. Same trick
     iOS uses on a navigation push.

     vw, not %: the sidebar is no longer full-width now the rail sits beside
     it, so -28% quietly became -86px instead of the -105px it travelled
     before. Keyed to the screen it keeps its original distance and matches
     the rail exactly. */
  transform:translate3d(calc(var(--m, 0) * -28vw), 0, 0);
  opacity:calc(1 - (var(--m, 0) * 0.35));
  transition: transform var(--dur-4) var(--ease-out), opacity var(--dur-4) var(--ease-out);
  z-index:1;
}

/* Without the rail a list has the whole width. */
.shell.mobile .sb-lost{padding:24px 16px;}
.shell.mobile .sidebar.phone-wide{left:0;padding-left:env(safe-area-inset-left)}

/* ── The four tabs ─────────────────────────────────────────────────────
   Under the list: --tabs-h is the room they take at its foot, none while the
   keyboard is up. The bar measures itself (--tabbar-h), as large text makes
   it taller, and carries the bottom inset then, so the rail and the
   user panel drop theirs. It travels and dims as the list does. */
.shell.mobile{--tabs-h:0px}
.shell.mobile.has-tabs{--tabs-h:var(--tabbar-h, calc(60px + env(safe-area-inset-bottom, 0px)))}
.shell.mobile .rail,
.shell.mobile .sidebar{bottom:calc(var(--tabs-h) + var(--call-bar-h, 0px))}
/* The call bar (--call-bar-h, on .app while it stands in) rests on the composer,
   or at the foot of a screen that has none; the thread ends above it. */
.shell.mobile .chat :deep(.input-area),
.shell.mobile .chat .composer-locked{margin-top:var(--call-bar-h, 0px)}
.has-call-bar .shell.mobile .main-content{padding-bottom:calc(var(--call-bar-h) + env(safe-area-inset-bottom, 0px))}
.has-call-bar .cd,
.has-call-bar .shell.mobile .pinned-sidebar{padding-bottom:calc(var(--call-bar-h) + env(safe-area-inset-bottom, 0px))}
.shell.mobile.has-tabs .rail{padding-bottom:10px}
.tabs-dock{
  position:absolute;right:0;bottom:0;left:0;z-index:1;
  transform:translate3d(calc(var(--m, 0) * -28vw), 0, 0);
  opacity:calc(1 - (var(--m, 0) * 0.35));
  transition: transform var(--dur-4) var(--ease-out), opacity var(--dur-4) var(--ease-out), visibility 0s;
}
/* Under a conversation it cannot be tapped or reached with Tab. Hidden only
   once the push has ended, and back from the first pixel of a swipe. */
.shell.mobile.m-chat:not(.m-drag) .tabs-dock{
  visibility:hidden;
  transition: transform var(--dur-4) var(--ease-out), opacity var(--dur-4) var(--ease-out), visibility 0s linear var(--dur-4);
}
.shell.mobile.m-drag .tabs-dock{transition:none}
/* With motion reduced it fades where it stands. A finger dragging still takes
   it along, as it takes the list. */
@media (prefers-reduced-motion: reduce){.shell.mobile:not(.m-drag) .tabs-dock{transform:none}}
:global(:root[data-motion="off"] .shell.mobile:not(.m-drag) .tabs-dock){transform:none}

/* Both the friends view and the chat section are "the conversation screen". */
.shell.mobile .main-content,
.shell.mobile .chat{
  position:absolute;inset:0;
  transform:translate3d(calc((1 - var(--m, 0)) * 100%), 0, 0);
  transition: transform var(--dur-4) var(--ease-out);
  z-index:2;
  /* A shadow along the leading edge separates the pushed screen from the list
     underneath, which is what makes the parallax legible. */
  box-shadow:var(--shadow-drawer);
  /* A sideways drag is the back swipe's: left to itself the browser takes it
     for a pan and cancels the pointer. Pinching stays. */
  touch-action:pan-y pinch-zoom;
  overscroll-behavior-x:none;
}
/* Waiting just off the screen it casts none: it would fall on the list and the
   bar as a grey strip. Taken away only once the pop has ended. */
.shell.mobile:not(.m-chat):not(.m-drag) .main-content,
.shell.mobile:not(.m-chat):not(.m-drag) .chat{
  box-shadow:none;
  transition: transform var(--dur-4) var(--ease-out), box-shadow 0s linear var(--dur-4);
}

/* Mid-drag the finger owns the position; a transition here would fight it. */
.shell.mobile.m-drag .rail,
.shell.mobile.m-drag .sidebar,
.shell.mobile.m-drag .main-content,
.shell.mobile.m-drag .chat{transition:none}

/* Safe areas: the sidebar header and the user panel are the top and bottom
   edges of the screen once the rail is gone, so they carry the insets. */
/* ── Touch targets ─────────────────────────────────────────────────────
   A channel row is 31px on desktop, which a mouse hits precisely and a
   thumb does not. Everything tappable in the list gets the 44px minimum.
   min-height rather than padding so a wrapping name still grows the row
   instead of overflowing it. */
.shell.mobile .ch-item{min-height:44px}
.shell.mobile .vc-invite{min-height:44px}
.shell.mobile .ch-group-label{min-height:44px}

/* ── Hover does not exist here ─────────────────────────────────────────
   These two are opacity:0 until :hover, which on a phone means never. The
   consequence was not cosmetic: with no visible + and no visible row
   actions, there was no discoverable way to make a channel or open a
   channel menu on a phone. Long-press reaches the same menu, but nothing
   advertises long-press. They are permanent on touch instead. */
.shell.mobile .ch-add-btn{opacity:1}
.shell.mobile .ch-more{opacity:1}
/* The fold chevron stays when "…" goes (long-press reaches the menu, but
   nothing else folds a channel). The glyph keeps its size so an occupied row
   is no taller than an empty one; the hit area grows to the 40px every phone
   target gets. 11px above and below; sideways it leans left (14px + 18px + 8px),
   because the row's fold clips anything past its 8px right padding. */
.shell.mobile .vc-fold-btn{opacity:1}
.shell.mobile .vc-fold-btn::before{content:'';position:absolute;inset:-11px -8px -11px -14px;border-radius: var(--edge-md)}

/* The head grows by the status bar instead of being squeezed by it. */
.shell.mobile .sb-header{height:calc(48px + var(--head-inset));padding-top: var(--head-inset)}
/* ── Mobile chat header ────────────────────────────────────────────────────
   The old rule added padding-top for the notch on top of a FIXED 48px height.
   With border-box that comes out of the content box, so on a phone with a
   59px inset the header had nothing left to draw in. Height now GROWS by the
   inset instead, and the row sits below it. */
.shell.mobile .chat-header{
  /* 48, matching desktop. The extra 8px was the only slack left in the column
     — the message list already holds 692 of 812px on a 375x812 phone — and it
     bought nothing: the header's controls are icon buttons whose own 44px
     targets still fit inside 48, so nothing here drops below the touch
     minimum. The notch inset is still ADDED rather than absorbed. */
  height:calc(48px + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) 4px 0 4px;
  align-items:stretch;
  gap: 2px;
}
.shell.mobile .chat-header-left{flex:1;min-width:0;gap: 2px;align-items:center}
.shell.mobile .m-back{margin-left: 0}
.shell.mobile .chat-header-right{gap: 0;align-items:center}

/* Title + subtitle stack, and the whole block is the tap target for details. */
.shell.mobile .ch-ident{
  display:flex;flex-direction:column;justify-content:center;align-items:flex-start;
  gap: 1px;min-width:0;flex:1;height:100%;
  padding: 0 4px;border-radius: var(--edge-lg);text-align:left;
  transition: background var(--dur-1) var(--ease-out);
}
.shell.mobile .ch-ident:active{background:var(--hover)}
.shell.mobile .ch-ident-static:active{background:none}
.shell.mobile .ch-ident-row{display:flex;align-items:center;gap: 4px;min-width:0;max-width:100%}
.shell.mobile .ch-ident .chat-title{
  font-size:16px;font-weight:600;line-height:1.15;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;
}
/* The chevron is the affordance that says the title goes somewhere. Dimmer
   than the title so it reads as a hint, not a second piece of content. */
.shell.mobile .ch-chev{display:block;flex-shrink:0;color:var(--icon);opacity:.9}
/* The desktop separator dot is meaningless once the two lines are stacked. */
.shell.mobile .ch-topic-sep{display:none}
.shell.mobile .ch-topic{
  display:flex;align-items:center;gap: 6px;
  font-size:12px;line-height:1.2;color:var(--text-3);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;
}
.shell.mobile .ch-topic-dot{
  display:block;width:8px;height:8px;border-radius: 50%;flex-shrink:0;
}
.shell.mobile .ch-topic-dot.online{background:var(--green)}

/* Bigger avatar to match the two-line block beside it. */
.shell.mobile .dm-header-av,
.shell.mobile .grp-header-av{width:32px;height:32px;flex-shrink:0}
.shell.mobile .dm-header-av img,
.shell.mobile .grp-header-av img{width:100%;height:100%}

/* Unread on the way back. Sits on the arrow rather than beside it so the
   44px target is unchanged. */
.m-back{position:relative}
.shell.mobile .m-back-badge{
  display:flex;align-items:center;justify-content:center;
  position:absolute;top:3px;right:0;
  min-width:18px;height:18px;padding: 0 6px;
  background:var(--danger);color:var(--text-on-danger);
  font-size:11px;font-weight:700;line-height:1;
  border-radius: var(--edge-lg);border:2px solid var(--bg-chat);
  pointer-events:none;
}

/* Pin, invite and members are desktop affordances — on a phone they belong on
   the details screen, and crowding them in here costs the title its room.
   A server channel has no details screen, so its members button stays: it opens
   the members sheet. A group DM does have one, so its copy still goes.

   `icon-btn-sidebar` is the desktop "collapse the channel list" toggle. On a
   phone the list is its own screen, so there is nothing to collapse — and
   tapping it left the list on screen but untappable (pointer-events:none)
   until a reload. */
.shell.mobile .icon-btn-pin,
.shell.mobile .icon-btn-members.members-in-group,
.shell.mobile .icon-btn-invite,
.shell.mobile .icon-btn-sidebar,
.shell.mobile .ch-edit-btn{display:none}
/* If the desktop toggle was left collapsed (a window dragged narrow, or a saved
   state), the phone list must still behave like the normal phone list. Its width,
   opacity and transition already come from .shell.mobile .sidebar above, which
   is later than .sidebar.collapsed at the same weight; only pointer-events is
   set by .collapsed alone, so only that is undone here. */
.shell.mobile .sidebar.collapsed{pointer-events:auto}

/* Beside the call's chip a narrow header keeps the name: not the line under it,
   nor the arrow beside it (the name still opens the details). */
@media (max-width: 360px){
  .shell.mobile .chat-header.has-chip .ch-topic,
  .shell.mobile .chat-header.has-chip .ch-chev{display:none}
}
@media (prefers-reduced-motion: reduce){
  .shell.mobile .ch-ident{transition:none}
}

/* Touch targets. The desktop sizes are built for a cursor; 44px is the floor
   for a fingertip. */
.shell.mobile .icon-btn{min-width:44px;min-height:44px}
/* Every interactive control on a phone, not just .icon-btn. Measured at 390px:
   up-chev was 14x30, the user-panel buttons 30x30, the Friends tabs 63x27 and
   the search bar 374x29 — all comfortably under the 44px minimum, and the
   14px-wide chevron was effectively un-hittable with a thumb. */
.shell.mobile .up-btn,
.shell.mobile .btn-mic,
.shell.mobile .btn-headphones,
.shell.mobile .btn-settings{min-width:44px;min-height:44px}
/* The device chevrons beside mic and deafen are gone on a phone. At 360px the
   panel holds an avatar, three 44px buttons and two 28px chevrons, which left the
   name about 40px — "Be…". Long-pressing mic or deafen opens the same device
   flyout (their contextmenu handler), and a 28px sliver was a poor target anyway. */
.shell.mobile .up-chev{display:none}
.shell.mobile .ftab{min-height:44px;min-width:44px;display:inline-flex;align-items:center;justify-content:center}
.shell.mobile .sb-search-btn{min-height:44px}
.shell.mobile .add-friend-btn,
.shell.mobile .an-add-btn{min-height:44px}
/* iOS ZOOMS THE WHOLE PAGE when a focused input's text is under 16px, and
   never zooms back out. Every text field on a phone is 16px for that reason
   alone — it is not a typographic choice. */
.shell.mobile input,
.shell.mobile textarea,
.shell.mobile select{font-size:16px}
.shell.mobile .sb-nav-item{min-height:44px}

/* ── Friends, on a phone ──────────────────────────────────────────────────
 *
 * The desktop layout is one header row (back, icon, title, three tabs, an
 * "Add Friend" button) above a two-column body (list + a 280px "Active Now"
 * rail). Neither survives 375px, and the failure was not gentle. Measured
 * before this block existed:
 *
 *   - "Add Friend" sat at x=370 on a 375px screen. The page's primary action
 *     was five pixels of a 115px button.
 *   - Active Now took its fixed 280px, leaving the friends list 95px. Every
 *     name computed to 0px wide, and the row actions painted at x=88 —
 *     outside their own 63px row, on top of the next column.
 *   - The search field was 63px wide and clipped.
 *
 * So the header becomes two rows and the body becomes one column.
 */

/* Row 1: back, title, add. Row 2: the tabs, full width. The desktop rule
   fixes height at 48px, which would clip the second row. */
.shell.mobile .friends-header{height:auto;min-height:48px;flex-wrap:wrap;padding:0 8px 8px;row-gap:2px}
/* The chevron already says "this is a pushed screen" and the title says which
   one. A third glyph for the same fact costs 28px of a 375px row. */
.shell.mobile .fh-icon{display:none}
.shell.mobile .fh-title{font-size:17px;margin-right:0}

/* A segmented control: three equal thirds across the full width, which is the
   shape a thumb expects and the only one that fits all three labels. */
.shell.mobile .fh-tabs{order:3;flex-basis:100%;width:100%;gap:4px}
.shell.mobile .ftab{flex:1;min-width:0;font-size:14px;border-radius: var(--edge-lg);background:var(--hover)}
/* --accent-text, not the desktop rule's #8d96f8. DESIGN.md defines that token
   as "text sitting ON a translucent accent tint", which is exactly this: the
   inherited colour measures 3.85:1 over the tint and fails AA at 14px, while
   this measures 6.44:1. (The desktop tab has the same problem at 13px and is
   left alone here — it is not this change's to fix.) */
.shell.mobile .ftab.active{background:rgba(var(--accent-rgb),.22);color:var(--accent-text)}
.shell.mobile .ftab:active{background:var(--hover-strong)}

/* Icon only. The label is hidden rather than the button duplicated, and the
   button's aria-label carries the name it no longer shows. */
.shell.mobile .add-friend-btn{order:2;margin-left:auto;width:44px;padding:0;justify-content:center;border-radius:50%}
.shell.mobile .afb-label{display:none}
.shell.mobile .add-friend-btn:hover{transform:none}
.shell.mobile .add-friend-btn:active{background:var(--accent-hover)}

/* One column. */
.shell.mobile .friends-body{flex-direction:column}
.shell.mobile .friends-list{padding:12px 8px calc(12px + env(safe-area-inset-bottom))}
/* Active Now lists the online friends, and the Online tab is already exactly
   that list — on a phone it is the same people twice, and it was the column
   winning the space fight. Hidden rather than restyled: there is nothing here
   for it to add. */
.shell.mobile .active-now{display:none}

.shell.mobile .f-search{padding:10px 12px;margin-bottom:12px}
.shell.mobile .f-section-label{padding:0 4px}

/* Rows: a bigger avatar reads better at arm's length, and both actions go to
   full touch size. 12+40+12+name+96+12 leaves ~200px for the name at 375px,
   which fits every name tested including the longest. */
.shell.mobile .f-row{min-height:64px;gap:12px;padding:10px 8px;border-radius:var(--edge-lg)}
.shell.mobile .f-row:hover{background:none}
.shell.mobile .f-row:active{background:var(--hover)}
.shell.mobile .f-av{width:40px;height:40px}
.shell.mobile .f-actions{gap:4px}
.shell.mobile .f-btn{width:44px;height:44px}
/* Hover does not exist here; left alone these stick in the hovered look after
   a tap and the row reads as still selected. */
.shell.mobile .f-btn:hover{background:var(--hover);color:var(--icon);transform:none}
.shell.mobile .f-btn.accept:hover{background:rgba(var(--green-rgb), .15);color:var(--green-text);transform:none}
.shell.mobile .f-btn.decline:hover{background:rgba(var(--danger-rgb), .15);color:var(--danger-text);transform:none}
.shell.mobile .f-btn:active{background:var(--hover-strong)}

.shell.mobile .f-empty{padding:48px 24px}
.shell.mobile .f-empty-btn{min-height:44px}

/* Press feedback belongs on pointer-down, and hover doesn't exist on a phone —
   a :hover rule either never fires or sticks after the tap. */
.shell.mobile .icon-btn:active{opacity:.6}

/* Hover-revealed buttons are either invisible or permanently showing on touch.
   Long-press opens the context menu instead, which is the same set of actions. */
.shell.mobile .ch-more{display:none}
.shell.mobile .ch-add-btn{display:none}

/* iOS pops its own callout ("Copy / Look Up") on a long press, which would race
   our menu. Suppressing the callout is enough — user-select is deliberately NOT
   touched, because that would also stop people copying message text, and
   selection is still reachable by double-tap. */
.shell.mobile{-webkit-touch-callout:none}
/* The composer keeps its own callout: that menu carries Paste, Undo and
   spellcheck, and replacing it would make the input worse than a plain field. */
.shell.mobile input, .shell.mobile textarea, .shell.mobile [contenteditable]{
  -webkit-touch-callout:default;
}

/* Back button: 44px hit area, sat at the leading edge where the platform puts
   it, with instant press feedback rather than a hover state. */
.m-back{
  display:flex;align-items:center;justify-content:center;
  min-width:44px;min-height:44px;margin-left: -6px;
  color:var(--text-2);border-radius: var(--edge-lg);flex-shrink:0;
}
.m-back:active{background:var(--hover);color:var(--text-strong)}

@media (prefers-reduced-motion: reduce){
  .shell.mobile .sidebar,
  .shell.mobile .main-content,
  .shell.mobile .chat{transition: opacity var(--dur-3) var(--ease-out)}
  /* It leaves at once, and so does its shadow. */
  .shell.mobile:not(.m-chat):not(.m-drag) .main-content,
  .shell.mobile:not(.m-chat):not(.m-drag) .chat{transition: opacity var(--dur-3) var(--ease-out)}
}
.friends-header{height:48px;flex-shrink:0;background:var(--bg-chat);border-bottom:1px solid var(--seam);display:flex;align-items:center;gap: 8px;padding: 0 16px}
.fh-icon{color:var(--icon);flex-shrink:0}
.fh-title{font-size:15px;font-weight:700;color: var(--text-strong);margin-right: 4px;white-space:nowrap}
.fh-tabs{display:flex;gap: 2px}
.ftab{padding: 6px 12px;border-radius: var(--edge-md);font-size:13px;font-weight:500;color:var(--text-2);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);white-space:nowrap}
.ftab:hover{background:var(--hover);color:var(--text-1)}
.ftab.active{background:rgba(var(--accent-rgb),.2);color:var(--accent-text)}
.pend-tab{position:relative}
.pend-badge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding: 0 4px;background:var(--danger);color:var(--text-on-danger);font-size:10px;font-weight:700;border-radius: var(--edge-lg);margin-left: 4px}
.add-friend-btn{margin-left: auto;padding: 6px 14px;background:var(--accent);color:var(--text-on-accent);border-radius: var(--edge-md);font-size:13px;font-weight:600;display:flex;align-items:center;gap: 6px;transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);white-space:nowrap}
.add-friend-btn:hover{background:var(--accent-hover);transform:translateY(-1px)}

.friends-body{flex:1;display:flex;overflow:hidden}
.friends-list{flex:1;overflow: hidden auto;padding: 16px}
.f-loading{display:flex;align-items:center;gap: 10px;padding: 20px;color:var(--text-faint);font-size:14px}
.f-search{display:flex;align-items:center;gap: 8px;background:var(--bg-input);border-radius: var(--edge-md);padding: 8px 12px;margin-bottom: 16px}
.f-search input{flex:1;font-size:14px;color:var(--text-1)}
.f-search input::placeholder{color:var(--text-faint)}
.f-section-label{font-size:12px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--text-3);margin-bottom: 8px}
.f-empty{padding: 40px 20px}
/* .f-empty-icon's font-size: 48px was dead — it wraps a Lucide icon, which
   does not read font-size. The shared .empty-pane-icon carries the rest. */
.f-empty span{font-size:14px;line-height:1.5}
.f-empty strong{color:var(--text-1)}
.f-empty-btn{margin-top: 8px;padding: 8px 18px;border-radius: var(--edge-md);background:var(--accent);color:var(--text-on-accent);font-size:14px;font-weight:600;display:flex;align-items:center;gap: 6px;transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out)}
.f-empty-btn:hover{background:var(--accent-hover);transform:translateY(-1px)}
.f-row{display:flex;align-items:center;gap: 12px;padding: 10px 12px;border-radius: var(--edge-lg);border-bottom:1px solid var(--hover);cursor:pointer;transition: background var(--dur-1) var(--ease-out)}
.f-row:hover{background:var(--hover);border-color:transparent}
.f-av{position:relative;width:36px;height:36px;flex-shrink:0}
.f-av img{border-radius: 50%}
.f-dot{background:var(--bg-chat);position:absolute;bottom:-1px;right:-1px;width:12px;height:12px;border-radius: 50%;border:2px solid var(--bg-chat)}
.f-info{flex:1;min-width:0}
/* Truncation, which this never had. `.f-info` is `flex:1;min-width:0`, so when
   the row is squeezed the name has no way to ellipsise and is crushed to zero
   width instead — measured at 0px for every name on a 375px screen. */
.f-name{display:block;font-size:15px;font-weight:600;color: var(--text-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.f-sub{display:block;font-size:13px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* flex-shrink:0 — without it the actions are the thing that gives, and they
   were rendering OUTSIDE their own row (row 63px wide, actions painted at x=88
   on top of the next column). */
.f-actions{display:flex;gap: 6px;flex-shrink:0}
.f-btn{width:34px;height:34px;border-radius: 50%;display:flex;align-items:center;justify-content:center;color:var(--icon);background:var(--hover);transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out)}
.f-btn:hover{background:var(--hover-strong);color: var(--text-strong)}
.f-btn.accept{background:rgba(var(--green-rgb), .15);color:var(--green-text)}
.f-btn.accept:hover{background:rgba(var(--green-rgb), .28);transform:scale(1.1)}
.f-btn.decline{background:rgba(var(--danger-rgb), .15);color:var(--danger-text)}
.f-btn.decline:hover{background:rgba(var(--danger-rgb), .28);transform:scale(1.1)}

/* Active Now */
.active-now{width:280px;flex-shrink:0;border-left:1px solid var(--divider);padding: 16px;overflow: hidden auto}
.an-title{font-size:16px;font-weight:700;color: var(--text-strong);margin-bottom: 16px}
.an-empty{padding: 32px 0}
.an-add-btn{margin-top: 8px;padding: 6px 14px;border-radius: var(--edge-md);background:var(--accent);color:var(--text-on-accent);font-size:13px;font-weight:600;transition: background var(--dur-1) var(--ease-out)}
.an-add-btn:hover{background:var(--accent-hover)}
.an-item{display:flex;align-items:center;gap: 10px;padding: 10px;border-radius: var(--edge-lg);background:var(--hover);margin-bottom: 8px;cursor:pointer;transition: background var(--dur-1) var(--ease-out)}
.an-item:hover{background:var(--hover)}
.an-av{position:relative;width:36px;height:36px;flex-shrink:0}
.an-av img{border-radius: 50%}
.an-dot{background:var(--bg-chat);position:absolute;bottom:-1px;right:-1px;width:12px;height:12px;border-radius: 50%;border:2px solid var(--bg-chat)}
.an-info{flex:1;min-width:0}
.an-name{display:block;font-size:14px;font-weight:600;color: var(--text-strong)}
.an-sub{display:block;font-size:12px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ── Chat view ─────────────────────────────────────────────────────────── */
.chat{flex:1;display:flex;flex-direction:column;background:var(--bg-chat);overflow:hidden;min-width:0;position:relative}
/* Files dragged over a conversation. pointer-events:none so the drop lands on
   the section underneath, which owns the handlers. */
.drop-veil{position:absolute;inset:0;z-index:60;display:grid;place-items:center;padding:24px;background:var(--media-veil);pointer-events:none}
.drop-card{display:flex;flex-direction:column;align-items:center;gap:8px;max-width:360px;padding:28px 32px;border-radius:var(--edge-xl);background:var(--bg-panel);box-shadow:var(--shadow-md),inset 0 0 0 2px rgba(var(--accent-rgb),.6);color:var(--accent-text);text-align:center}
.drop-card strong{font-size:16px;font-weight:700;color:var(--text-strong)}
.drop-card span{font-size:13px;color:var(--text-3)}
.drop-veil.refused .drop-card{box-shadow:var(--shadow-md),inset 0 0 0 2px rgba(var(--danger-rgb),.6);color:var(--danger-text)}
.drop-veil-enter-active{transition:opacity var(--dur-2) var(--ease-out)}
.drop-veil-enter-active .drop-card{transition:transform var(--dur-2) var(--ease-out)}
.drop-veil-leave-active{transition:opacity var(--dur-exit) var(--ease-in)}
.drop-veil-enter-from,.drop-veil-leave-to{opacity:0}
.drop-veil-enter-from .drop-card{transform:scale(.97)}
/* Call "hide chat": the call takes the whole column — messages and composer step
   aside (rails stay). Beats the :has() 34% split rule below via the extra class. */
/* ── Members as a bottom sheet (mobile) ──────────────────────────────────────
   A 240px side panel can't sit beside a 375px conversation. Members is a glance
   at context rather than a destination, so it becomes a sheet over the chat
   instead of a pushed screen — you check who's in the group and dismiss without
   losing your place.

   Presentation-only, so every row keeps the handlers it already has: tap for the
   profile popout, long-press for the user menu. Duplicating this markup into a
   sheet component would have meant duplicating those too. */
.shell.mobile .members-panel{
  position:fixed;left:0;right:0;bottom:0;top:auto;
  width:100%;max-width:none;height:70dvh;
  z-index:960;
  border-left:none;border-radius: 16px 16px 0 0;
  box-shadow:var(--shadow-sheet);
  padding-bottom: env(safe-area-inset-bottom);
  transform:translate3d(0,0,0);
  transition: transform var(--dur-4) var(--ease-out), box-shadow var(--dur-4) var(--ease-out);
}
/* .closed is the desktop collapse (width:0). On mobile it has to mean
   "off the bottom" instead, or the sheet would still occupy the screen. */
.shell.mobile .members-panel.closed{
  width:100%;transform:translate3d(0,100%,0);box-shadow:none;
}
/* Grab handle, so it reads as a sheet rather than a panel that appeared. */
.shell.mobile .members-panel::before{
  content:'';position:absolute;top:8px;left:50%;margin-left: -18px;
  width:36px;height:4px;border-radius: 2px;background:var(--grabber);
}
.shell.mobile .mp-header{padding-top: 20px}
.shell.mobile .mp-member{min-height:56px}

.m-sheet-scrim{
  position:fixed;inset:0;z-index:955;
  background:var(--scrim);
  animation: m-scrim-in var(--dur-3) var(--ease-out);
}
@keyframes m-scrim-in{from{opacity:0}to{opacity:1}}

@media (prefers-reduced-motion: reduce){
  .shell.mobile .members-panel{transition: opacity var(--dur-3) var(--ease-out)}
}

/* Hide-chat: the whole point is that the call gets the column, so everything
   that competes for it goes — not just the message list and composer.
   The pinned panel floated OVER the call stage, and the members panel kept its
   width because it's a SIBLING of .chat, so `.chat.call-expanded` never reached
   it. Hidden with CSS rather than closed, so both come back in the state the
   user left them when hide-chat is turned off. */
/* .ml-wrap, NOT .ml. MessageList's root is the wrapper (added so the
   jump-to-present pill can sit over the scroller); .ml is a child inside it.
   Scoped CSS only stamps this component's id onto a child's ROOT element, so
   `.chat.call-expanded .ml` silently matched nothing and the message list
   stayed on screen through hide-chat — the composer vanished, the list didn't,
   and the call bar was left with ~60% of the column. */
.chat.call-expanded .ml-wrap,
.chat.call-expanded .input-area,
.chat.call-expanded .pinned-sidebar { display: none; }
.chat.call-expanded ~ .members-panel { display: none; }
/* With video on the call stage, split the column: stage takes the majority,
   messages keep a usable minimum and stay scrollable. */
/* The call bar owns an explicit height (drag-resizable, default 40%); messages
   simply take whatever's left. */
/* Same reason as above — the child's root is .ml-wrap, so targeting .ml from
   here does nothing and the split never applied when video was on the stage. */
.chat:has(.callbar.has-video) .ml-wrap { flex: 1 1 auto; min-height: 0; }
.chat-header{height:48px;flex-shrink:0;background:var(--bg-chat);border-bottom:1px solid var(--seam);display:flex;align-items:center;justify-content:space-between;padding: 0 8px 0 12px}
.chat-header-left,.chat-header-right{display:flex;align-items:center;gap: 4px}
/* The search field, the one shrinkable thing here, gives up width before the channel name does. */
.chat-header-right{min-width:0}
.ch-ident{display:contents}
.ch-ident-row{display:contents}
.ch-chev,.ch-topic-dot,.m-back-badge{display:none}
/* Voice/video call header buttons — animated + colour-coded */
.call-btn{transition: transform var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out)}
.call-btn:hover{transform:translateY(-1px) scale(1.08)}
.call-btn:active{transform:scale(.9)}
.call-btn.video{color:var(--text-2)}
.call-btn.calling{color:var(--danger-text);animation:call-pulse 1.25s ease-in-out infinite}
@keyframes call-pulse{0%,100%{transform:scale(1);filter:drop-shadow(0 0 0 rgba(var(--danger-rgb), 0))}50%{transform:scale(1.14);filter:drop-shadow(0 0 5px rgba(var(--danger-rgb), .6))}}
/* Not Chakra Petch: this is the channel/DM/group's own name — data the user
   or server named, not a heading the app authored. */
.chat-title{font-family: var(--font-ui);font-size:15px;font-weight:700;color: var(--text-strong);white-space:nowrap}
.ch-hash{color:var(--icon);flex-shrink:0;margin-right: 4px}
.ch-topic-sep{width:1px;height:16px;background:var(--border);margin: 0 10px;flex-shrink:0}
.ch-topic{font-size:13px;color:var(--text-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dm-header-av{position:relative;width:28px;height:28px;margin-right: 4px;flex-shrink:0;cursor:pointer}
.dm-header-av img{border-radius: 50%}
.dm-header-dot{background:var(--bg-chat);position:absolute;bottom:-1px;right:-1px;width:9px;height:9px;border-radius: 50%;border:2px solid var(--bg-chat)}

.icon-btn{width:32px;height:32px;border-radius: var(--edge-md);display:flex;align-items:center;justify-content:center;color:var(--icon);transition: background var(--dur-1) var(--ease-out), color var(--dur-2) var(--ease-out)}
.icon-btn:hover{background:var(--hover);color:var(--text-1)}
.icon-btn.active{color:var(--accent-text);background:rgba(var(--accent-rgb),.15)}

/* Pinned sidebar */
.pinned-sidebar{position:absolute;top:48px;right:0;width:320px;height:calc(100% - 48px);z-index:100;background:var(--bg-panel);border-left:1px solid var(--seam);animation:slide-in var(--dur-3) var(--ease-out)}
@keyframes slide-in{from{opacity:0;transform:translateX(20px)}to{opacity:1;transform:translateX(0)}}

/* Members panel */
/* A drawer (owner-approved N-07): it slides in from the right edge with a 1%
   overshoot while its shadow grows, and leaves in 160ms. The width it takes
   from the chat glides in v-drawer-glide on the same curves. The contents
   keep their full width throughout, so names do not re-wrap mid-slide. */
.members-panel{width:234px;flex-shrink:0;background:var(--bg-panel);border-left:1px solid var(--seam);display:flex;flex-direction:column;box-shadow:var(--shadow-drawer);transition: transform var(--dur-drawer) var(--ease-drawer), box-shadow var(--dur-drawer) var(--ease-drawer), border-color var(--dur-drawer) var(--ease-drawer);overflow:hidden}
.members-panel.closed{width:0;transform:translateX(100%);box-shadow:none;border-left-color:transparent;pointer-events:none;transition: transform var(--dur-drawer-exit) var(--ease-drawer-exit), box-shadow var(--dur-drawer-exit) var(--ease-drawer-exit), border-color var(--dur-drawer-exit) var(--ease-drawer-exit)}
.members-panel > *{min-width:234px}
.mp-header{height:48px;flex-shrink:0;border-bottom:1px solid var(--seam);display:flex;align-items:center;padding: 0 14px}
.mp-header h3{font-size:13px;font-weight:700;color: var(--text-strong);display:flex;align-items:center;gap: 6px}
.mp-count{font-size:11px;background:var(--hover-strong);padding: 1px 6px;border-radius: var(--edge-lg);color:var(--text-3)}
.mp-search{margin: 8px 10px;background:var(--bg-input);border-radius: var(--edge-md);display:flex;align-items:center;gap: 6px;padding: 6px 8px;border:1px solid transparent;transition: border-color var(--dur-2) var(--ease-out)}
.mp-search:focus-within{border-color:rgba(var(--accent-rgb),.4)}
.mp-search input{flex:1;font-size:13px;color:var(--text-1)}
.mp-search input::placeholder{color:var(--text-faint)}
.mp-list{flex:1;overflow: hidden auto;padding: 4px 6px}
.mp-section-label{font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--text-3);padding: 6px 8px 4px}
/* Sections read as sections when there is air between them — but only from
   the second one on, or the list starts with a hole under the search box. */
.mp-section-label:not(:first-child){margin-top: 14px}
.mp-empty{ padding: 12px 8px; }
.mp-member{display:flex;align-items:center;gap: 10px;padding: 6px 8px;border-radius: var(--edge-md);cursor:pointer;transition: background var(--dur-1) var(--ease-out)}
.mp-member:hover{background:var(--hover)}
.mp-member.mp-offline{opacity:.35}
.mp-member.mp-offline:hover{opacity:.8}
.mp-av{position:relative;width:32px;height:32px;flex-shrink:0}
.mp-av img{width:100%;height:100%;border-radius: 50%;object-fit:cover}
.mp-dot{background:var(--bg-panel);position:absolute;bottom:-1px;right:-1px;width:10px;height:10px;border-radius: 50%;border:2px solid var(--bg-panel)}
.mp-info{flex:1;min-width:0}
.mp-name{display:block;font-size:14px;font-weight:600;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mp-member:hover .mp-name{color:var(--text-1)}

/* Emoji float */
.emoji-float{position:fixed;bottom:72px;right:20px;z-index:500}

/* A <Transition> rather than the old enter-only `animation: pop-up`, so the
   picker has a way OUT as well as in — it used to vanish on the frame it was
   dismissed. Exit runs on --dur-exit, shorter than its entrance. */
.pf-enter-active{transition:opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out)}
.pf-leave-active{transition:opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in)}
/* Scales from the bottom-right, where the buttons that open it live — a
   popover that grows from the middle of nowhere reads as unrelated to its
   trigger. .96 rather than 0: nothing real appears from nothing. */
.emoji-float{transform-origin:bottom right}
.pf-enter-from,.pf-leave-to{opacity:0;transform:scale(.96) translateY(8px)}

.emoji-scrim{display:none}

/* ── On a phone: a bottom sheet, not a floating popover ────────────────────
 * A 360px card pinned above the composer is a desktop shape. On a phone it
 * leaves a strip of dead chat visible down one side, cannot be dismissed by
 * anything but an exact tap outside it, and fights the keyboard. Sizing the
 * buttons up (which was the earlier fix) made it hittable without making it
 * right — the pattern itself was wrong.
 *
 * Teleported to <body>, so `.shell.mobile` is not an ancestor and cannot be
 * the condition here; 768px is useViewport's MOBILE_MAX.
 */
@media (max-width: 768px) {
  .emoji-scrim{
    display:block; position:fixed; inset:0; z-index:499;
    background:var(--scrim);
  }
  .pf-scrim-enter-active{transition:opacity var(--dur-3) var(--ease-out)}
  .pf-scrim-leave-active{transition:opacity var(--dur-exit) var(--ease-in)}
  .pf-scrim-enter-from,.pf-scrim-leave-to{opacity:0}

  .emoji-float{left:0;right:0;bottom:0;transform-origin:bottom center}
  /* Slides, does not scale. A sheet comes from the edge it is attached to —
     that is the whole reason a swipe down to dismiss it feels obvious. */
  .pf-enter-from,.pf-leave-to{opacity:1;transform:translateY(100%)}
  .pf-enter-active{transition:transform var(--dur-3) var(--ease-out)}
  .pf-leave-active{transition:transform var(--dur-exit) var(--ease-in)}
}

/* Spin utility */
.spin{animation:spin .8s linear infinite}

/* Scrollbars */
.sb-body::-webkit-scrollbar,.friends-list::-webkit-scrollbar,.active-now::-webkit-scrollbar,.mp-list::-webkit-scrollbar{width:4px}
.sb-body::-webkit-scrollbar-track,.friends-list::-webkit-scrollbar-track,.active-now::-webkit-scrollbar-track,.mp-list::-webkit-scrollbar-track{background:transparent}
.sb-body::-webkit-scrollbar-thumb,.friends-list::-webkit-scrollbar-thumb,.active-now::-webkit-scrollbar-thumb,.mp-list::-webkit-scrollbar-thumb{background:var(--track);border-radius: 2px}

/* Reply banner — neutral, blends with chat surface */
.reply-banner {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 16px;
  background: var(--bg-panel);
  border-top: 1px solid var(--seam);
  flex-shrink: 0;
  animation: reply-slide-in var(--dur-2) var(--ease-out);
}
@keyframes reply-slide-in {
  from { opacity: 0; transform: translateY(4px); }
  to   { opacity: 1; transform: translateY(0); }
}
.reply-bar {
  width: 2px; height: 28px; background: var(--border);
  border-radius: 1px; flex-shrink: 0;
}
.reply-banner-info { flex: 1; min-width: 0; }
.reply-banner-label {
  display: block; font-size: 12.5px;
  font-weight: 500; color: var(--text-3);
}
.reply-banner-label strong { color: var(--text-1); font-weight: 600; }
.reply-banner-preview {
  display: block; font-size: 12.5px; color: var(--text-faint);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.reply-banner-close {
  width: 22px; height: 22px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  color: var(--text-faint); flex-shrink: 0;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.reply-banner-close:hover { background: var(--hover-strong); color: var(--text-strong); }

/* Jump-to-message flash (owner-approved M-05): the tint and a 2px accent edge
   hold for the first 30% so the eye finds the row, then let go over the rest
   of --dur-linger. */
:global(.msg-flash) {
  animation: msg-flash-anim var(--dur-linger) var(--ease-out);
}
@keyframes msg-flash-anim {
  0%, 30% { background: rgba(var(--accent-rgb),.18); box-shadow: inset 2px 0 0 var(--accent); }
  100%    { background: transparent; box-shadow: inset 2px 0 0 transparent; }
}
</style>

<style>
/* Quick-reaction strip — slot content inside ContextMenu, so it cannot be
   scoped from here (the slot renders in that component's scope, not this
   one). Prefixed instead, the same way CallFlyout handles its row styles. */
.cm .qr-strip {
  display: flex; gap: 2px; padding: 2px 6px 6px;
  border-bottom: 1px solid var(--divider);
  margin-bottom: 4px;
}
.cm .qr {
  flex: 1; height: 36px; border-radius: var(--edge-md);
  display: flex; align-items: center; justify-content: center;
  background: none; border: none; cursor: pointer; color: inherit;
  font-size: 20px; line-height: 1;
  transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
.cm .qr:hover { background: var(--hover-strong); transform: scale(1.28); }
.cm .qr-more  { color: var(--text-3); font-size: 16px; }
.cm .qr-more:hover { color: var(--text-1); }

/* ── Discover: section tabs + theme gallery ── */
.dsc-tabs { display: flex; gap: 4px; margin-left: 18px; }
.dsc-tab {
  padding: 6px 14px; border-radius: var(--edge-md); font-size: 14px; font-weight: 500;
  color: var(--text-3); background: none; border: none; cursor: pointer; font-family: inherit;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out),
              transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .dsc-tab:hover { background: var(--hover); color: var(--text-strong); }
}
.dsc-tab:active { transform: scale(.97); }
/* Neutral fill plus a hairline ring — the same "you are here" the nav rails
   use. An accent fill is forbidden by DESIGN.md's anti-patterns table. */
.dsc-tab.on {
  background: var(--active-bg);
  box-shadow: inset 0 0 0 1px var(--active-ring);
  color: var(--text-strong);
}

/* UI face, like .st-section: a small uppercase label, not a title. */
.dsc-sec { font-family: var(--font-ui);
           font-size: 13px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase;
           color: var(--text-3); margin: 28px 0 8px; }
.dsc-secsub { font-size: 13px; color: var(--text-3); line-height: 1.5; margin: 0 0 14px; max-width: 62ch; }
.dsc-themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.dsc-theme {
  display: flex; flex-direction: column; gap: 9px; padding: 10px;
  border-radius: var(--edge-lg); background: var(--bg-panel); border: 1px solid transparent;
  cursor: pointer; font-family: inherit; text-align: left;
  transition: border-color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
              transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .dsc-theme:hover { background: var(--hover-strong); }
}
.dsc-theme:active { transform: scale(.97); }
.dsc-theme.on { border-color: var(--accent); }
.dsc-theme-sw { height: 76px; border-radius: var(--edge-md); border: 1px solid var(--border); }
.dsc-theme-name { font-size: 14px; font-weight: 500; color: var(--text-1);
                  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
