<script setup lang="ts">
import { computed, ref } from 'vue'
import { Pencil, CornerUpLeft, Ellipsis, UserPlus, ArrowRight, ArrowLeft, PhoneCall, PhoneOff } from 'lucide-vue-next'
import type { Message } from '@/types'
import GroupInviteCard from './GroupInviteCard.vue'
import ServerInviteCard from './ServerInviteCard.vue'
import ThemeCard from './ThemeCard.vue'
import AttachmentList from './AttachmentList.vue'
import GifImage from './GifImage.vue'
import LinkPreviews from './LinkPreviews.vue'
import { isGifOnly, klipyGifLinks, loadsGifDirectly, previewText } from '@/utils/attachments'
import { hidesText } from '@/utils/linkPreviews'
import { renderMessage, stripMarkers } from '@/utils/richText'
import { rolesByServer } from '@/composables/serverRoles'
import { roleByName } from '@/composables/roleMentions'
import { appearance, THEME_CODE_RE } from '@/composables/useAppearance'
import RollingNumber from '@/components/ui/RollingNumber.vue'
import { vTypeOut } from '@/directives/vTypeOut'
import { burst } from '@/directives/vBurst'
import { springAnimate } from '@/motion/dom'
import { PALETTE } from '@/motion/springs'

const compact = computed(() => appearance.msgLayout === 'compact')

const props = withDefaults(
  defineProps<{ msg: Message; idx: number; consecutive: boolean; isOwn: boolean; isEditing: boolean; editText: string; myId: string; typeIn?: boolean; serverId?: string | null; canSend?: boolean; canReact?: boolean; canModerate?: boolean }>(),
  // Vue reads a missing boolean as false; anything that does not say may do both.
  { canSend: true, canReact: true, canModerate: false },
)
const emit  = defineEmits<{
  react:         [msgId: number, emoji: string]
  openEmoji:     [msgId: number]
  edit:          [msg: Message]
  editChange:    [text: string]
  editSave:      []
  editCancel:    []
  openCtx:       [e: MouseEvent, msg: Message]
  clickAuthor:   [authorId: string]
  reply:         [msg: Message]
  openReplyTree: [msg: Message]
  jumpToMessage: [dbId: string]
  groupJoined:   [group: any]
  serverJoined:  [server: any, channel: { id: string; name: string } | null]
}>()

// Both call logs share systemType 'call', so the start/end distinction comes
// from the content the server writes ("… started a call" vs "Call ended").
// A <@&Role> in a channel message is drawn in the colour the role has on this
// server right now. Anywhere else, or for a role that is gone, it is plain text.
const roleResolver = (name: string) => {
  if (props.msg.kind !== 'channel' || !props.serverId) return null
  const r = roleByName(rolesByServer.value[props.serverId], name)
  return r ? { color: r.color } : null
}

const callEnded = computed(() =>
  props.msg.systemType === 'call' && /\bended\b/i.test(props.msg.content || ''))

/**
 * Tooltip for a reaction pill.
 *
 * Discord names the reactors ("reacted by SMD"). We can't yet: the server sends
 * `userIds` with every reaction, but the client's Reaction type drops them and
 * this component only receives `myId` — there's no id→name map here to resolve
 * against. Rather than print a name we haven't got, this says what's actually
 * known. Plumbing userIds through the type and passing a member map would make
 * the full Discord version possible.
 */
/*
 * Reactions (owner-approved M-03): counts roll per digit; a new pill pops in
 * on the lift spring; your own click gives the emoji a hop on the house
 * spring. Counts roll for everyone's reactions; only your click hops.
 */
const onPillEnter = (el: Element, done: () => void) => {
  if (!el.classList.contains('rp')) { done(); return }
  springAnimate(el, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], PALETTE.lift, { fill: 'none' })
    .finished.then(done, done)
}
const onPillClick = (e: MouseEvent, r: { emoji: string; reacted: boolean }) => {
  const emoji = (e.currentTarget as HTMLElement).querySelector('.rp-e')
  if (!r.reacted && emoji) {
    springAnimate(emoji, [
      { transform: 'scale(1)' },
      { transform: 'scale(1.3) translateY(-2px)', offset: .35 },
      { transform: 'scale(1)' },
    ], PALETTE.house, { fill: 'none' })
    // ...and a small burst, the icon-button moment (owner-approved K-01; my pick: reacting).
    burst(e.currentTarget as Element)
  }
  emit('react', props.msg.id, r.emoji)
}

const reactionTip = (r: { emoji: string; count: number; reacted: boolean }) => {
  const others = r.reacted ? r.count - 1 : r.count
  if (r.reacted && others === 0) return `${r.emoji}  you reacted`
  if (r.reacted) return `${r.emoji}  you and ${others} ${others === 1 ? 'other' : 'others'} reacted`
  return `${r.emoji}  ${r.count} ${r.count === 1 ? 'reaction' : 'reactions'}`
}

// System log line (join/leave/add/rename/icon/call) — icon + colour per type.
const systemIcon = computed(() => {
  switch (props.msg.systemType) {
    case 'add':   return UserPlus
    case 'join':  return ArrowRight
    case 'leave': return ArrowLeft
    case 'call':  return callEnded.value ? PhoneOff : PhoneCall
    default:      return Pencil   // rename / icon
  }
})

// A message that is only a GIF link shows the GIF instead of the link. The
// picker's own links, and messages from before link previews, load from their
// site; any other is shown by its preview card once the server has a copy, and
// reads as text until then and whenever that picture is not to be had.
// KLIPY GIF links inside longer text get a picture under the text. The rules
// live in utils/attachments and utils/linkPreviews.
/** Previews less those whose picture would not load. */
const gone = ref<string[]>([])
const shownPreviews = computed(() => props.msg.previews?.filter(p => !gone.value.includes(p.id)))
const loneLink = computed(() => (props.msg.content || '').trim())
const standsIn = computed(() => appearance.linkPreviews && hidesText(loneLink.value, shownPreviews.value))
const failedGif = ref<string | null>(null)
const directGif = computed(() => loadsGifDirectly(loneLink.value, props.msg.beforePreviews)
  && failedGif.value !== loneLink.value
  && !(appearance.linkPreviews && props.msg.previews?.some(p => p.url === loneLink.value)))
const gifLinks = computed(() => (isGifOnly(props.msg.content || '') ? [] : klipyGifLinks(props.msg.content || '')))

// Emoji-only messages (1-3 emoji, nothing else) render larger — matches the
// convention Discord/Slack/Telegram all use. Built from a proper "emoji cluster"
// pattern (pictographic + optional skin-tone modifier + optional variation selector,
// repeated via ZWJ for sequences like family emoji 👨‍👩‍👧) rather than a naive
// character-count heuristic, which misfires constantly on real emoji since most
// are multiple Unicode codepoints, not one.
const EMOJI_CLUSTER =
  '\\p{Extended_Pictographic}(\\p{Emoji_Modifier})?(\\uFE0F)?' +
  '(\\u200d\\p{Extended_Pictographic}(\\p{Emoji_Modifier})?(\\uFE0F)?)*'
const EMOJI_ONLY_RE = new RegExp(`^(${EMOJI_CLUSTER}\\s*){1,3}$`, 'u')
const isJumboEmoji = (content: string) => EMOJI_ONLY_RE.test(content.trim())

// Detect invite URLs — extract code and render embedded card
const INVITE_RE = /https?:\/\/[^/\s]+\/invite\/([A-Za-z0-9_-]{6,12})\/?/
const inviteCode = computed(() => {
  const m = INVITE_RE.exec(props.msg.content)
  return m?.[1] ?? null
})

// Server invites use /join/<code>; /invite/<code> above is group invites.
const JOIN_RE = /https?:\/\/[^/\s]+\/join\/([A-Za-z0-9_-]{6,16})\/?/
const joinCode = computed(() => JOIN_RE.exec(props.msg.content)?.[1] ?? null)

// Detect a shared theme — inline code (skycord-theme:…) or a /theme/<slug> link.
// The regex is the composable's, so it matches whatever that emits, plus the
// legacy `sykord-` spelling still sitting in old messages.
const THEME_LINK_RE = /https?:\/\/[^/\s]+\/theme\/([A-Za-z0-9_-]{6,16})\/?/
const themeRef = computed<{ code?: string; slug?: string } | null>(() => {
  const code = THEME_CODE_RE.exec(props.msg.content)?.[0]
  if (code) return { code }
  const slug = THEME_LINK_RE.exec(props.msg.content)?.[1]
  if (slug) return { slug }
  return null
})
// The ugly base64 code is hidden from the rendered text (the card replaces it);
// links stay visible like invite links do.
const displayContent = computed(() => {
  if (standsIn.value) return ''
  return themeRef.value?.code ? props.msg.content.replace(THEME_CODE_RE, '').trim() : props.msg.content
})

/*
 * @everyone pings highlight the whole message row (Discord-style gold rail + tint).
 *
 * Read off the message, NOT matched against its text. Regexing the content here
 * is what made Mention @everyone unenforceable: anybody could type the word and
 * every client would light the row up regardless of permission. The server now
 * decides once at send time and stores the answer — see `mentionsEveryone` on
 * the Message model for why it is stored rather than re-derived on read.
 *
 * Absent (a message older than the field) reads as false.
 */
const hasEveryone = computed(() => !!props.msg.mentionsEveryone)

// Hold-to-view-tree gesture on the reply pill (Telegram-style long-press).
// Short tap → jump to the original message. Hold past the threshold → open the full chain.
const HOLD_MS = 350
let holdTimer: ReturnType<typeof setTimeout> | null = null
let wasHeld   = false

const onReplyPillDown = () => {
  wasHeld = false
  holdTimer = setTimeout(() => {
    wasHeld = true
    emit('openReplyTree', props.msg)
  }, HOLD_MS)
}
const onReplyPillUp = (parentId: string) => {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null }
  if (!wasHeld) emit('jumpToMessage', parentId)
}
const onReplyPillLeave = () => {
  if (holdTimer) { clearTimeout(holdTimer); holdTimer = null }
}
</script>
<template>
  <!-- System log line (group rename / icon / add / join / leave) -->
  <div v-if="msg.kind === 'system'" class="msg-system" :class="['sys-' + (msg.systemType || 'rename'), { 'call-ended': callEnded }]"
       @contextmenu.prevent="emit('openCtx', $event, msg)">
    <span class="msg-system-icon"><component :is="systemIcon" :size="16" :stroke-width="2.25" /></span>
    <span class="msg-system-text">{{ msg.content }}</span>
    <span v-if="msg.systemType === 'rename' || msg.systemType === 'icon'" class="msg-system-link">Edit Group</span>
    <span class="msg-system-time">{{ msg.time }}</span>
  </div>

  <!-- tabindex="0" so the row can hold focus, which is what lets the action
       toolbar inside it appear for a keyboard. No role: this is a container
       of content and controls, not a control, and calling it a button would
       hide the controls inside it from assistive tech. -->
  <div v-else class="msg" :class="{ consecutive, own: isOwn, compact, failed: (msg as any).failed, mentioned: hasEveryone }"
    :data-msg-id="msg.id"
    tabindex="0"
    @contextmenu.prevent="emit('openCtx', $event, msg)">

    <div class="msg-left">
      <div v-if="!consecutive && !compact" class="msg-av" @click.stop="emit('clickAuthor', msg.authorId)">
        <Avatar :src="msg.avatar" :alt="msg.author" :crop="(msg as any).avatarCrop" />
      </div>
      <span v-else class="msg-ts">{{ msg.time }}</span>
    </div>

    <div class="msg-body">
      <!-- Reply previews — one pill per parent (multi-parent). Tap to jump,
           hold to see the full chain. Stacked pills share a left rail. -->
      <div v-if="msg.replyTo?.length" class="reply-previews" :class="{ multi: msg.replyTo.length > 1 }">
        <div v-for="p in msg.replyTo" :key="p.id" class="reply-preview"
          @mousedown.stop="onReplyPillDown"
          @mouseup.stop="onReplyPillUp(p.id)"
          @mouseleave="onReplyPillLeave"
          v-tip="'Click to jump · hold to see reply chain'">
          <svg class="reply-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 17l-5-5 5-5M4 12h11a4 4 0 0 1 4 4v1"/>
          </svg>
          <span class="reply-author">{{ p.author }}</span>
          <span class="reply-content">{{ stripMarkers(previewText({ content: p.content, summary: p.attachments })) }}</span>
        </div>
      </div>

      <div v-if="!consecutive && !compact" class="msg-meta">
        <span class="msg-author" @click.stop="emit('clickAuthor', msg.authorId)">{{ msg.author }}</span>
        <span class="msg-time">{{ msg.time }}</span>
        <span v-if="msg.edited"  class="msg-edited">(edited)</span>
        <span v-if="msg.pinned"  class="msg-pin">📌</span>
        <span v-if="(msg as any).failed" class="msg-fail">Failed</span>
      </div>

      <template v-if="!isEditing">
        <span v-if="compact" class="msg-author msg-author-inline" @click.stop="emit('clickAuthor', msg.authorId)">{{ msg.author }}</span>
        <GifImage v-if="directGif" :src="loneLink" class="msg-gif" @error="failedGif = loneLink" />
        <p v-else-if="displayContent" class="msg-text" v-type-out="typeIn" :class="{ jumbo: isJumboEmoji(displayContent) }" v-html="renderMessage(displayContent, { role: roleResolver })" />
        <span v-if="compact && msg.edited" class="msg-edited">(edited)</span>
        <div v-if="gifLinks.length" class="msg-gifs">
          <GifImage v-for="u in gifLinks" :key="u" :src="u" />
        </div>
        <AttachmentList v-if="msg.attachments?.length" :attachments="msg.attachments" :author="msg.author" />
      </template>
      <template v-else>
        <div class="edit-wrap">
          <input class="edit-input" :value="editText"
            @input="emit('editChange', ($event.target as HTMLInputElement).value)"
            @keydown.enter.exact.prevent="emit('editSave')"
            @keydown.esc="emit('editCancel')" autofocus />
          <div class="edit-hint">
            esc to <button class="el" @click="emit('editCancel')">cancel</button>
            · enter to <button class="el" @click="emit('editSave')">save</button>
          </div>
        </div>
      </template>

      <!-- Outside the edit switch: editing must not stop a video that is playing. -->
      <LinkPreviews v-if="appearance.linkPreviews" :previews="shownPreviews" :message-id="msg.dbId" :author="msg.author"
        :can-remove="isOwn || canModerate" @gone="gone.push($event)" />
      <GroupInviteCard v-if="inviteCode" :code="inviteCode" @joined="emit('groupJoined', $event)" />
      <ServerInviteCard v-if="joinCode" :code="joinCode" @joined="(s, ch) => emit('serverJoined', s, ch)" />
      <ThemeCard v-if="themeRef" v-bind="themeRef" />

      <!-- Always rendered (hidden while empty), so a message's FIRST reaction
           pops in too: a group mounted with its first pill does not animate. -->
      <TransitionGroup tag="div" class="msg-reactions" :class="{ empty: !msg.reactions?.length }"
        :css="false" @enter="onPillEnter">
        <button v-for="r in msg.reactions ?? []" :key="r.emoji"
          class="rp" :class="{ active: r.reacted }"
          v-press="0.96"
          v-tip="reactionTip(r)"
          @click.stop="onPillClick($event, r)">
          <span class="rp-e">{{ r.emoji }}</span> <span class="rp-n"><RollingNumber :value="r.count" /></span>
        </button>
        <button v-if="msg.reactions?.length && canReact" key="+add" class="rp-add" v-tip="'Add Reaction'" @click.stop="emit('openEmoji', msg.id)">+</button>
      </TransitionGroup>
    </div>

    <!-- The keyboard's bar. A mouse gets the one bar that rides the list's
         hover surface (MessageList, owner-approved M-02). -->
    <div v-if="!isEditing" class="msg-actions" @click.stop>
      <button v-if="canReact" class="ap" @click.stop="emit('openEmoji', msg.id)" v-tip="'React'">😀</button>
      <button v-if="canSend" class="ap" @click.stop="emit('reply', msg)" v-tip="'Reply'"><CornerUpLeft :size="16" :stroke-width="1.5"/></button>
      <button v-if="isOwn && canSend" class="ap" @click.stop="emit('edit', msg)" v-tip="'Edit'"><Pencil :size="16" :stroke-width="1.5"/></button>
      <button class="ap" @click.stop="emit('openCtx', $event, msg)" v-tip="'More'"><Ellipsis :size="16" :stroke-width="1.5"/></button>
    </div>
  </div>
</template>
<style scoped>
*,*::before,*::after{box-sizing:border-box;margin: 0;padding: 0}
button{background:none;border:none;cursor:pointer;color:inherit;font:inherit}
img{display:block;width:100%;height:100%;object-fit:cover}
/* System log line */
.msg-system{display:flex;align-items:center;gap: 8px;padding: 4px 48px 4px 18px;font-size:13.5px;color:var(--text-3)}
.msg-system-icon{display:flex;align-items:center;justify-content:center;width:22px;color:var(--icon);flex-shrink:0}
.msg-system-text{color:var(--text-2)}
.msg-system.sys-join .msg-system-icon{color:var(--green-text)}
.msg-system.sys-leave .msg-system-icon{color:var(--danger-text)}
.msg-system.sys-add .msg-system-icon{color:var(--green-text)}
/* Call logs: green when a call starts, red once it ends */
.msg-system.sys-call .msg-system-icon{color:var(--green-text)}
.msg-system.sys-call.call-ended .msg-system-icon{color:var(--danger-text)}
.msg-system-link{color:var(--text-link);font-weight:500;cursor:pointer}
.msg-system-link:hover{text-decoration:underline}
.msg-system-time{font-size:11px;color:var(--text-faint);margin-left: 2px}

.msg{display:flex;align-items:flex-start;padding: var(--msg-pad-y, 1px) 48px var(--msg-pad-y, 1px) 16px;position:relative;transition: background var(--dur-1) var(--ease-out)}
/* The plain hover tint is one surface that glides along the list (MessageList,
   owner-approved M-02). A mentioned row paints its own fill over it, so it
   keeps its own hover shade. */
.msg.mentioned{background:var(--mention-row-bg);box-shadow:inset 2px 0 0 var(--mention-row-bar)}
@media (hover: hover) and (pointer: fine){
  .msg.mentioned:hover{background:var(--mention-row-bg-hover)}
}
.msg:not(.consecutive){margin-top: var(--msg-group-gap, 16px)}
.msg.consecutive{padding-top: 0}
.msg.failed .msg-text{color:var(--danger-text)}
.msg-left{width:56px;flex-shrink:0;display:flex;align-items:flex-start;justify-content:center;padding-top: 4px}
.msg-av{width:32px;height:32px;border-radius: 50%;overflow:hidden;cursor:pointer;flex-shrink:0;background:var(--bg-panel);transition: transform var(--dur-2) var(--ease-out)}
/* Was `.msg:hover .msg-av` — the avatar grew whenever any part of the row was
   hovered, which is movement about something the pointer is not aiming at. It
   was also one of four things firing at once on every message hover (row tint,
   avatar, timestamp, action bar). Scoped to the avatar itself: same affordance,
   but only when it is the thing you are actually pointing at. */
@media (hover: hover) and (pointer: fine){
  .msg-av:hover{transform:scale(1.06)}
}
.msg-ts{font-size:10px;color:transparent;line-height:22px;padding-left: 2px;transition: color var(--dur-1) var(--ease-out);white-space:nowrap}
@media (hover: hover) and (pointer: fine){
  .msg:hover .msg-ts{color:var(--text-faint)}
}
.msg-body{flex:1;min-width:0;padding-top: 4px}
.reply-previews{display:flex;flex-direction:column;gap: 1px;margin-bottom: 4px}
.reply-preview{display:flex;align-items:center;gap: 6px;margin-left: 6px;font-size:13px;color:var(--text-3);overflow:hidden;position:relative;padding-left: 14px;cursor:pointer;border-radius: var(--edge-sm);transition: background var(--dur-1) var(--ease-out);width:fit-content;max-width:100%}
.reply-preview:hover{background:var(--hover)}
.reply-preview:active{background:var(--press-veil)}
.reply-preview::before{content:'';position:absolute;left:0;top:50%;width:10px;height:12px;border-left:2px solid var(--border);border-top:2px solid var(--border);border-radius: 6px 0 0 0}
.reply-icon{flex-shrink:0;color:var(--icon);display:none}
.reply-author{color:var(--accent-text);font-weight:600;white-space:nowrap}
.reply-content{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-3)}
.msg-meta{display:flex;align-items:baseline;gap: 8px;margin-bottom: 2px;flex-wrap:wrap}
.msg-author{font-size:15px;font-weight:700;color: var(--text-strong);cursor:pointer;transition: color var(--dur-1) var(--ease-out)}
.msg-author:hover{color:var(--name-hover, var(--accent-text))}
.msg-time{font-size:11px;color:var(--text-faint)}
.msg-edited{font-size:10px;color:var(--text-faint);font-style:italic}
.msg-pin{font-size:11px}
.msg-fail{font-size:11px;color:var(--danger-text)}
/* Cap the measure, not the row.

   At 1512px the text ran to about 150 characters a line with no limit at all,
   and wider on a bigger display — roughly double what the eye tracks before it
   loses its place on the return sweep. The cap is on the TEXT, so the row keeps
   its full width and the hover tint, actions and selection still span the pane.

   80ch rather than the 65 a book would use: chat is short lines and scanning
   rather than sustained reading, and a narrow column in a wide pane reads as a
   layout mistake. Discord does not cap this either, so it is a deliberate
   departure — revert by deleting the max-width alone. */
.msg-text{font-size:var(--msg-font-size, 15px);line-height:1.5;color:var(--text-1);word-break:break-word;max-width:80ch}
.msg-gif{margin-top: 2px}
.msg-gifs{display:flex;flex-wrap:wrap;gap: 6px;margin-top: 6px}
.msg-text.jumbo{font-size:42px;line-height:1.25}
.msg-text :deep(.mention){color:var(--mention-fg);background:var(--mention-bg);padding: 0 4px;border-radius: var(--edge-sm);cursor:pointer;font-weight:500}
/* A role pill is tinted from its own colour (inline style); with none it falls back to the mention colours. */
.msg-text :deep(.mention-role){background:color-mix(in srgb, currentColor 16%, transparent)}
.msg-text :deep(.emoji){width:1.35em;height:1.35em;vertical-align:-.28em;margin: 0 .02em;object-fit:contain;display:inline-block}
.msg-text :deep(.msg-link){color:var(--text-link);text-decoration:var(--link-decoration, none);word-break:break-all}
.msg-text :deep(.msg-link):hover{text-decoration:underline}

/* Compact message display — single line: [time] Author text */
.msg.compact{align-items:baseline;padding-top: 1px;padding-bottom: 1px}
.msg.compact:not(.consecutive){margin-top: 6px}
.msg.compact .msg-left{width:auto;min-width:46px;justify-content:flex-end;padding: 0 8px 0 0}
.msg.compact .msg-ts{color:var(--text-faint);line-height:1.5}
@media (hover: hover) and (pointer: fine){
  .msg.compact:hover .msg-ts{color:var(--text-2)}
}
.msg.compact .msg-body{padding-top: 0}
.msg-author-inline{display:inline;margin-right: 8px;font-size:var(--msg-font-size, 15px);line-height:1.5;vertical-align:baseline}
.msg.compact .msg-text{display:inline}
.msg-text :deep(strong){font-weight:700;color: var(--text-strong)}
.msg-text :deep(em){font-style:italic}
.msg-text :deep(u){text-decoration:underline}
.msg-text :deep(s){text-decoration:line-through;color:var(--text-3)}
.msg-text :deep(.mention-all){color: var(--mention-all-fg);background:var(--mention-all-bg);padding: 0 4px;border-radius: var(--edge-sm);font-weight:600}
.msg-text :deep(.msg-time-token){background:var(--time-token-bg);color:var(--time-token-fg);padding: 0 4px;border-radius: var(--edge-sm);font-weight:500;cursor:default}
.msg-text :deep(.msg-bq){border-left:3px solid var(--border);padding: 1px 0 1px 10px;margin: 2px 0;color:var(--text-2)}
.msg-text :deep(.msg-cb){display:block;background:var(--bg-input);border:1px solid var(--border);border-radius: var(--edge-md);padding: 8px 10px;margin: 4px 0;font-family: var(--font-mono);font-size:13px;color:var(--text-1);white-space:pre-wrap;word-break:break-word}
.msg-text :deep(.ic){font-family: var(--font-mono);font-size:13px;background:var(--bg-input);padding: 1px 4px;border-radius: var(--edge-sm);color:var(--text-1)}
.edit-wrap{display:flex;flex-direction:column;gap: 4px}
.edit-input{width:100%;padding: 8px 12px;border-radius: var(--edge-lg);background:var(--bg-chatbar);border:1.5px solid rgba(var(--accent-rgb),.6);font-size:15px;color:var(--text-1);outline:none;font-family:inherit}
.edit-hint{font-size:12px;color:var(--text-faint)}
.el{color:var(--accent);font-size:12px;font-weight:600}
.el:hover{text-decoration:underline}
.msg-reactions{display:flex;flex-wrap:wrap;gap: 4px;margin-top: 4px}
.msg-reactions.empty{display:none}
/* The press lands at once through v-press (.96) and springs back; the border
   moves with the fill when a pill turns yours. */
.rp{display:flex;align-items:center;gap: 4px;background:var(--hover);border:1px solid var(--border);border-radius: var(--edge-lg);padding: 2px 8px;font-size:14px;cursor:pointer;transition: background var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out)}
.rp-e{display:inline-block}
.rp-n{font-size:12px;font-weight:600;color:var(--text-2)}
.rp:hover{background:var(--hover-strong)}
.rp.active{background:rgba(var(--accent-rgb),.2);border-color:rgba(var(--accent-rgb),.5)}
.rp.active .rp-n{color:var(--accent-text)}
.rp-add{width:24px;height:24px;border-radius: var(--edge-lg);background:var(--hover);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:14px;color:var(--text-3);cursor:pointer;transition: background var(--dur-1) var(--ease-out)}
.rp-add:hover{background:var(--hover-strong);color: var(--text-strong)}
/* Hover OR keyboard focus. The toolbar used to be revealed by @mouseenter
   alone on a row that could not hold focus, so Reply, Edit, React and Delete
   were unreachable without a mouse — and on a touchscreen laptop at desktop
   width, where hover does not exist, unreachable full stop.
   :focus-within rather than a focusin handler: it is declarative, so it
   cannot desync from the DOM and needs no event to fire. */
/* Was display:none -> display:flex. `display` cannot be transitioned, so the
   toolbar snapped into existence on every message hover — the most repeated
   hover in the app. Kept in the layout (it is absolutely positioned, so this
   costs no space) and faded instead.
   pointer-events:none while hidden so it cannot swallow a click aimed at the
   message underneath. Keyboard focus ignores pointer-events, so tabbing into
   it still works and :focus-within still reveals it. */
.msg-actions{
  position:absolute;right:10px;top:-16px;background:var(--bg-panel);
  border:1px solid var(--border);border-radius: var(--edge-lg);
  display:flex;gap: 1px;padding: 4px;box-shadow:var(--shadow-sm);z-index:10;
  opacity:0;pointer-events:none;transform:translateY(2px);
  transition: opacity var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
/* A mouse reveals the bar by hover (`shown`) or by focus. A tap must not: touch
   browsers fire an emulated mouseenter, so `shown` stuck on the tapped message
   and laid a row of 28px buttons over its text. Touch gets the long-press sheet
   instead. A keyboard still gets the bar on any device, via :focus-visible,
   which a tap on a button inside the row does not match. */
.msg:focus-visible .msg-actions,
.msg:has(:focus-visible) .msg-actions{opacity:1;pointer-events:auto;transform:none}
.ap{width:28px;height:28px;border-radius: var(--edge-md);display:flex;align-items:center;justify-content:center;color:var(--text-3);font-size:16px;transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out)}
/* 1.15 was the largest hover scale in the app, on a 28px button, in a bar that
   has just faded in — three pieces of motion stacked on one gesture. The tint
   and colour change carry the hover; :active below carries the press. */
.ap:hover{background:var(--hover-strong);color:var(--text-1)}
.ap:active{transform:scale(.9)}
/* Phone gutters. Desktop reserves 48px on the right for the hover toolbar and
   56px for the avatar column; on a 360px screen that is a third of the width
   gone before a word is set. Nothing is floated on the right on touch (the
   toolbar is off), so the text takes it back: 12px right, a 44px avatar column
   (the 32px avatar keeps 6px either side). Compact layout sets its own column
   width and is untouched. */
@media (max-width: 768px){
  .msg{padding-right: 12px}
  .msg-system{padding-right: 12px}
  .msg-left{width:44px}
}
</style>
