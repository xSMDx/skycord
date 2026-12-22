<script setup lang="ts">
/**
 * Search for songs, in a music channel (screen C) and in Your music.
 *
 *   <MusicSearch mode="channel" :channel-id="id" @close />
 *   <MusicSearch mode="library" :channel-id="null" @close />
 *
 * Both modes share everything. In "library" mode with no channel tuned, Add
 * reads Play (in a call: a new channel; with no call: your own player) and
 * each row carries a heart. The default slot is what shows while the field is
 * empty (the channel card puts Up next and History there), so typing swaps it
 * for the results and clearing brings it back.
 *
 * What is asked, and which answer counts, is musicSearchLogic's: a pasted
 * link is queued as a link and never searched, a text of only spaces is never
 * searched, an old answer never replaces a newer one, and Enter adds the top
 * result. Matched words are bold as text nodes, never v-html.
 *
 * Escape closes the innermost layer, from the field or from a row: with text or
 * results showing it clears them, puts focus back in the field and stops the
 * event here; with the field empty it is left alone, so the panel around
 * closes. An open row menu keeps its own Escape. `close` is declared for the
 * surround's sake; the panel never emits it.
 *
 * It does not take focus unless asked to (`autofocus`): the channel card opens
 * it beside the controls, and the person did not ask to type.
 *
 * Motion (applying-motion-taste): results swap on the quick-switcher recipe
 * (the dialog tokens: 400ms in, 200ms out, blur to 4px, no travel, no
 * stagger); rows share one highlight surface (useSharedHighlight) and their
 * actions ride on the lit row; the heart is HeartButton's; waiting is the
 * existing skeleton sheen.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search, X, ListStart, Plus, Play, Heart, Ellipsis, Link } from 'lucide-vue-next'
import PingPongText from '@/components/ui/PingPongText.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import HeartButton from './HeartButton.vue'
import SongCover from './SongCover.vue'
import { openMenu, type MenuItem, type MenuAnchor } from '@/composables/useContextMenu'
import { pushToast } from '@/composables/useToasts'
import { voice } from '@/composables/useVoice'
import { useApi, type Hit } from '@/composables/useApi'
import { useMusicRights } from '@/composables/useMusicRights'
import { music, queueMusic, createMusicChannel, removeMusic, clearMusicError, type MusicSource } from '@/composables/useMusic'
import { useAuth } from '@/composables/useAuth'
import { playFrom } from '@/composables/useMusicPlayer'
import {
  library, musicSources, loadMusicSources, saveCatalog, likeTrack, importTrack, clearLibraryError,
  hitSource, hitToLibTrack, lengthText,
} from '@/composables/useMusicLibrary'
import { useSharedHighlight } from '@/motion'
import {
  createSearch, sourceChips, placeholderFor, artistLine, highlightParts, addedText, playsNextText,
  findAdded, entryIds, pressHeart, handleEscape, enterAllowed, wantOf, newChannelName, linkPlan, linkNote,
  createHeartTracker, heartMemory, hitHeart, claimedEntries, undoable, createOnce, type HeartDeps, type Part,
} from './musicSearchLogic'
import { refusals, nextSearchId, linkSends } from './musicSearchWiring'

const props = withDefaults(defineProps<{ mode: 'channel' | 'library'; channelId: string | null; autofocus?: boolean }>(), {
  autofocus: false,
})
const emit = defineEmits<{ close: []; active: [boolean] }>()

/** This panel's own id: a refusal that answers one of its sends is its to show, and no older one is. */
const myId = nextSearchId()
const { me } = useMusicRights()
const { user } = useAuth()
const myName = computed(() => user.value?.displayName || user.value?.username || 'Shared')
const { searchMusic } = useApi()
const s = createSearch(q => searchMusic(q, { type: 'songs' }))

onMounted(() => {
  void loadMusicSources()
  if (props.autofocus) void nextTick(() => input.value?.focus({ preventScroll: true }))
})

// ── the field ───────────────────────────────────────────────────────────────
const input = ref<HTMLInputElement | null>(null)
const chips = computed(() => sourceChips(musicSources.value))
const placeholder = computed(() => placeholderFor(musicSources.value))
const onInput = (ev: Event): void => { s.setText((ev.target as HTMLInputElement).value); clearMusicError() }
const clear = (): void => { s.setText(''); clearMusicError(); input.value?.focus({ preventScroll: true }) }
const onEscape = (ev: KeyboardEvent): void => handleEscape(ev, s.text.value, clear)
/** For the surround's Back and Escape: whether there is something to clear first. */
const hasText = (): boolean => s.text.value.length > 0 || s.view.value !== 'idle'
defineExpose({ hasText, clear })
/** Tells the surround there is text or results, so it can give way to them. */
watch(() => hasText(), v => emit('active', v), { immediate: true })

const chan = computed(() => music.channels.find(c => c.id === props.channelId) ?? null)
/** With no channel tuned in Your music, Add says Play. */
const addsToChannel = computed(() => !!chan.value)
const addLabel = computed(() => (addsToChannel.value ? 'Add' : 'Play'))

// ── what each action does ───────────────────────────────────────────────────
const titleOf = (h: Hit): string => h.title ?? 'Untitled'
const stoppers = new Set<() => void>()
onBeforeUnmount(() => { s.stop(); stoppers.forEach(f => f()); stoppers.clear(); refusals.release(myId) })

/**
 * "Added" is said when the channel's own state shows the song there, never at
 * the click: a refused add says its own reason and must not also say added.
 * The toast names its own entry's place and, for an add, offers Undo for it.
 */
const sayWhenLanded = (
  channelId: string, want: { ref: string | null; kind: string },
  text: (position: number | null, channel: string) => string,
  opts: { undo?: boolean; onLanded?: () => void; onDone?: () => void } = {},
): (() => void) | undefined => {
  const first = music.channels.find(c => c.id === channelId)
  if (!first) return
  const before = entryIds(first)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stop: () => void = () => {}
  const done = (): void => { stop(); if (timer) clearTimeout(timer); stoppers.delete(done); opts.onDone?.() }
  stop = watch(
    () => music.channels.find(c => c.id === channelId),
    ch => {
      if (!ch) { done(); return }
      const found = findAdded(ch, before, want, me.value, claimedEntries)
      if (!found) return
      done()
      claimedEntries.add(found.entryId)
      setTimeout(() => claimedEntries.delete(found.entryId), 15_000)
      opts.onLanded?.()
      pushToast(text(found.position, ch.name), opts.undo && undoable(found)
        ? { actions: [{ label: 'Undo', primary: true, run: () => removeMusic(channelId, found.entryId) }] }
        : {})
    },
    { deep: true, flush: 'post' },
  )
  timer = setTimeout(done, 6000)
  stoppers.add(done)
  return done
}

const queueTo = (
  ch: { id: string }, source: MusicSource, at: 'end' | 'next' | 'now', want: { ref: string | null; kind: string }, title: string,
  opts: { onLanded?: () => void; onDone?: () => void } = {},
): (() => void) | undefined => {
  let stopWaiting: (() => void) | undefined
  if (at === 'end') stopWaiting = sayWhenLanded(ch.id, want, (pos, name) => addedText(title, name, pos), { undo: true, ...opts })
  else if (at === 'next') sayWhenLanded(ch.id, want, (_pos, name) => playsNextText(title, name))
  refusals.sent(myId)
  clearMusicError()
  queueMusic(ch.id, source, at)
  return stopWaiting
}

/** Something to play with no channel to put it in: a new channel in a call, named as /play names it, else the personal player. */
const playFresh = (h: Hit): void => {
  if (voice.activeConvId) {
    // The server answers only after it has looked the song up: a second press meanwhile must not make a second channel.
    createOnce({
      guard: linkSends, key: `hit ${keyOf(h)}`, by: myId,
      mine: () => music.channels.filter(c => c.createdBy === me.value).map(c => c.id),
      send: () => { refusals.sent(myId); clearMusicError(); createMusicChannel(newChannelName(myName.value), hitSource(h)) },
    })
    return
  }
  void playFrom([hitToLibTrack(h)], 0, { key: `search:${s.answered.value}`, label: `“${s.answered.value}”` })
}

const act = (h: Hit, at: 'end' | 'next' | 'now', ch = chan.value): void => {
  if (!ch) { playFresh(h); return }
  queueTo(ch, hitSource(h), at, wantOf(h), titleOf(h))
}

/** What a pasted link does: queued in the channel, a new channel in a call, or kept in your music with no call. */
const linkKind = computed(() => {
  const ch = chan.value
  return linkPlan({ hasChannel: !!ch, inCall: !!voice.activeConvId })
})
const linkLine = computed(() => linkNote(linkKind.value))
const addLink = async (url: string, ch: { id: string } | null): Promise<void> => {
  const how = linkPlan({ hasChannel: !!ch, inCall: !!voice.activeConvId })
  // The same link does not go twice while its answer is on the way; a corrected one does.
  const key = `${how === 'queue' && ch ? ch.id : how} ${url}`
  let stopWaiting: (() => void) | undefined
  // An import is answered by its own request, however long that takes. A channel send may get no answer at all.
  const token = linkSends.begin(key, how === 'import' ? {} : { by: myId, timeoutMs: 6000, onRefused: () => stopWaiting?.() })
  if (token === null) return
  const end = (): void => linkSends.end(key, token)
  // What was typed since is not this send's to wipe.
  const sent = s.text.value
  const clearSent = (): void => { if (s.text.value === sent) s.setText('') }
  if (how === 'queue' && ch) {
    stopWaiting = queueTo(ch, { url }, 'end', { ref: null, kind: 'link' }, 'Link', {
      onLanded: () => { clearSent(); end() },
    })
  } else if (how === 'create') {
    // The link stays in the field until the new channel is there: a refused create keeps it.
    const known = new Set(music.channels.map(c => c.id))
    const stop = watch(() => music.channels.map(c => c.id).join(','), () => {
      const newChannel = music.channels.find(c => !known.has(c.id))
      if (!newChannel) return
      stop(); clearSent(); end()
    })
    const t = setTimeout(stop, 6000)
    stopWaiting = () => { stop(); clearTimeout(t) }
    stoppers.add(stopWaiting)
    refusals.sent(myId)
    clearMusicError()
    createMusicChannel(newChannelName(myName.value), { url })
  } else {
    try {
      const t = await importTrack(url)
      if (t) { pushToast('Saved to your music'); clearSent() }
      else { const m = library.error; clearLibraryError(); pushToast(m || 'Could not save this link.', { tone: 'warn' }) }
    } finally { end() }
  }
}

const onEnter = async (ev: KeyboardEvent): Promise<void> => {
  if (!enterAllowed(ev, s.submitting.value)) return
  const ch = chan.value
  const r = await s.submit()
  if (!r) return
  if (r.kind === 'link') { void addLink(r.url, ch); return }
  act(r.hit, 'end', ch)
}

/** The button next to a pasted link's line: the same as Enter. */
const submitLink = (): void => { void onEnter(new KeyboardEvent('keydown', { key: 'Enter' })) }
const linkButton = computed(() => ({ queue: 'Add', create: 'Start', import: 'Save' })[linkKind.value])

// ── Save (the heart) ────────────────────────────────────────────────────────
const deps: HeartDeps = {
  saveCatalog, likeTrack, importTrack,
  importError: () => { const m = library.error; clearLibraryError(); return m },
}
const keyOf = (h: Hit): string => `${h.source}:${h.id}`
const savedOf = (h: Hit) => hitHeart(h, library.tracks, heartMemory)
// One state per hit; an answer lands on the hit that was pressed, a press made while waiting is remembered.
const hearts = createHeartTracker(
  (p, was, known) => pressHeart(p, was, known, deps),
  message => pushToast(message, { tone: 'warn' }),
)
const isLiked = (h: Hit): boolean => hearts.displayed(keyOf(h), savedOf(h).liked)
const toggleHeart = (h: Hit): void => {
  const saved = savedOf(h)
  void hearts.press(keyOf(h), saved.plan, saved.liked, saved.known)
}

// ── the row menu ────────────────────────────────────────────────────────────
const itemsFor = (h: Hit): MenuItem[] => {
  const items: MenuItem[] = []
  items.push({ label: addsToChannel.value ? 'Play now' : 'Play', icon: Play, onSelect: () => act(h, 'now') })
  if (addsToChannel.value) {
    items.push({ label: 'Play next', icon: ListStart, onSelect: () => act(h, 'next') })
    items.push({ label: 'Add', icon: Plus, onSelect: () => act(h, 'end') })
  }
  items.push({ sep: true })
  items.push({ label: isLiked(h) ? 'Remove from Liked songs' : 'Save', icon: Heart, onSelect: () => toggleHeart(h) })
  return items
}

/** A click from the keyboard reports 0,0, so the menu hangs off the control that was activated. */
const menuAnchor = (ev: MouseEvent): MenuAnchor => {
  const fromKeyboard = (ev.type === 'click' && ev.detail === 0) || (!ev.clientX && !ev.clientY)
  const from = ev.currentTarget instanceof HTMLElement ? ev.currentTarget.getBoundingClientRect() : null
  if (!fromKeyboard || !from) return ev
  return {
    clientX: from.left, clientY: from.bottom,
    preventDefault: () => ev.preventDefault(), stopPropagation: () => ev.stopPropagation(),
  }
}
const rowMenu = (ev: MouseEvent, h: Hit): void => openMenu(menuAnchor(ev), itemsFor(h))

// ── drawing ─────────────────────────────────────────────────────────────────
const query = computed(() => s.answered.value || s.text.value.trim())
const parts = (text: string): Part[] => highlightParts(text, query.value)
const empty = computed(() => s.shown.value.length === 0)
const sourceLabel = (h: Hit): string => (h.source === 'catalog' ? 'Private music db' : 'Your music')

/** Which pane shows; a change of key is the swap. */
const pane = computed(() => {
  const v = s.view.value
  if (v === 'idle') return 'idle'
  if (v === 'link') return 'link'
  if (v === 'failed') return 'failed'
  if (s.answered.value) return `r:${s.answered.value}:${s.source.value}`
  return 'loading'
})

const listEl = ref<HTMLElement | null>(null)
const hl = useSharedHighlight(listEl, '.ms-row')
watch(() => s.shown.value, () => { void nextTick(() => hl.refresh()) })
</script>

<template>
  <div class="ms" :data-mode="mode" @keydown.esc="onEscape">
    <div class="ms-field" role="search">
      <Search class="ms-glass" :size="16" :stroke-width="2.25" aria-hidden="true" />
      <input
        ref="input" class="ms-input" type="text" autocomplete="off" spellcheck="false"
        :value="s.text.value" :placeholder="placeholder" aria-label="Search music"
        :enterkeyhint="s.view.value === 'link' ? 'go' : 'search'" @input="onInput" @keydown.enter.prevent="onEnter"
      />
      <button v-if="s.text.value" v-press="0.94" type="button" class="ms-clear" aria-label="Clear search" @click="clear">
        <X :size="16" :stroke-width="2.25" />
      </button>
    </div>

    <div v-if="chips.length" class="ms-chips" role="group" aria-label="Sources">
      <button
        v-for="c in chips" :key="c.id" v-press="0.97" type="button" class="ms-chip"
        :class="{ on: s.source.value === c.id }" :aria-pressed="s.source.value === c.id"
        @click="s.source.value = c.id"
      >{{ c.label }}</button>
    </div>

    <p v-if="music.error && refusals.owner.value === myId" class="ms-err" role="alert">{{ music.error }}</p>

    <Transition name="ms-swap" mode="out-in">
      <div :key="pane" class="ms-body">
        <slot v-if="pane === 'idle'" />

        <p v-else-if="pane === 'link'" class="ms-note">
          <Link :size="14" :stroke-width="2.25" aria-hidden="true" />
          <span class="ms-linkline">{{ linkLine }}</span>
          <button v-press="0.97" type="button" class="ms-linkbtn" @click="submitLink">{{ linkButton }}</button>
        </p>

        <p v-else-if="pane === 'failed'" class="ms-note" role="alert">Couldn't search. Try again in a moment.</p>

        <div v-else-if="pane === 'loading'" class="ms-skel" aria-hidden="true">
          <div v-for="i in 3" :key="i" class="ms-skel-row">
            <Skeleton :w="40" :h="40" />
            <div class="ms-skel-lines"><Skeleton :w="`${70 - i * 8}%`" :h="13" /><Skeleton :w="`${45 - i * 4}%`" :h="11" :dim="0.7" /></div>
          </div>
        </div>

        <template v-else>
          <p v-if="empty && s.notice.value" class="ms-note" role="status">{{ s.notice.value }}</p>
          <p v-else-if="empty" class="ms-note" role="status">Nothing found for '{{ s.answered.value }}'</p>
          <div v-else ref="listEl" class="ms-list" role="list">
            <template v-for="g in s.shown.value" :key="g.id">
              <h3 class="ms-group">{{ g.label }}</h3>
              <div
                v-for="h in g.hits" :key="h.source + h.id" class="ms-row" role="listitem" data-pingpong
                @contextmenu.prevent="rowMenu($event, h)"
              >
                <SongCover :cover="h.cover" :path="h.coverPath" />
                <span class="ms-lines">
                  <PingPongText :text="titleOf(h)" class="ms-t">
                    <template v-for="(p, i) in parts(titleOf(h))" :key="i"><b v-if="p.bold">{{ p.text }}</b><template v-else>{{ p.text }}</template></template>
                  </PingPongText>
                  <PingPongText :text="artistLine(h, chips.length > 0)" class="ms-a">
                    <template v-for="(p, i) in parts(h.artist ?? '')" :key="i"><b v-if="p.bold">{{ p.text }}</b><template v-else>{{ p.text }}</template></template><template v-if="chips.length">{{ h.artist ? ' · ' : '' }}{{ sourceLabel(h) }}</template>
                  </PingPongText>
                </span>
                <span class="ms-d">{{ lengthText(h.durationSec) }}</span>
                <span class="ms-acts">
                  <HeartButton v-if="mode === 'library'" :liked="isLiked(h)" :label="isLiked(h) ? `Remove ${titleOf(h)} from Liked songs` : `Save ${titleOf(h)}`" @toggle="toggleHeart(h)" />
                  <button v-if="addsToChannel" v-press="0.94" type="button" class="ms-ib" :aria-label="`Play ${titleOf(h)} next`" @click="act(h, 'next')">
                    <ListStart :size="16" :stroke-width="2.25" />
                  </button>
                  <button v-press="0.97" type="button" class="ms-add" :aria-label="`${addLabel} ${titleOf(h)}`" @click="act(h, 'end')">
                    <Plus v-if="addsToChannel" :size="16" :stroke-width="2.25" /><Play v-else :size="16" :stroke-width="2.25" />
                    <span>{{ addLabel }}</span>
                  </button>
                  <button v-press="0.94" type="button" class="ms-ib ms-more" :aria-label="`More for ${titleOf(h)}`" @click="rowMenu($event, h)">
                    <Ellipsis :size="16" :stroke-width="2.25" />
                  </button>
                </span>
              </div>
            </template>
          </div>
          <p v-if="!empty && s.notice.value" class="ms-note" role="status">{{ s.notice.value }}</p>
        </template>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ms { display: flex; flex-direction: column; gap: 10px; min-width: 0; }

.ms-field {
  display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 6px 0 12px;
  border-radius: var(--edge-md); background: var(--sheet-fill, var(--bg-raised)); color: var(--text-2);
  box-shadow: inset 0 0 0 1px transparent;
}
.ms-field:focus-within { box-shadow: inset 0 0 0 2px var(--accent); color: var(--text-strong); }
.ms-glass { flex: none; }
.ms-input {
  flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; padding: 0; background: none;
  font: inherit; font-size: 14px; color: var(--text-strong);
}
/* The field draws the ring; the global :focus-visible one would be a second ring inside it. */
.ms-input:focus-visible { outline: none !important; }
.ms-input::placeholder { color: var(--text-3); }
.ms-clear {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; padding: 0;
  border-radius: var(--edge-pill); background: none; color: var(--text-2); cursor: pointer;
}
.ms-clear:hover { color: var(--text-strong); background: var(--hover); }
.ms-clear:focus-visible, .ms-chip:focus-visible, .ms-ib:focus-visible, .ms-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

.ms-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ms-chip {
  padding: 6px 14px; border: 0; border-radius: var(--edge-pill); background: var(--sheet-fill, var(--bg-raised));
  color: var(--text-2); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.ms-chip.on { background: var(--text-strong); color: var(--bg-panel); }

.ms-body { min-width: 0; }

/* Results swap on the quick-switcher recipe: the dialog tokens, no travel. */
.ms-swap-enter-active { transition: opacity var(--dur-dialog-in) var(--ease-dialog-in), filter var(--dur-dialog-in) var(--ease-dialog-in); }
.ms-swap-leave-active { transition: opacity var(--dur-dialog-out) var(--ease-dialog-out), filter var(--dur-dialog-out) var(--ease-dialog-out); }
.ms-swap-enter-from, .ms-swap-leave-to { opacity: 0; filter: blur(var(--blur-pop)); }
@media (prefers-reduced-motion: reduce) {
  .ms-swap-enter-from, .ms-swap-leave-to { filter: none; }
}

.ms-err { margin: 0; font-size: 11.5px; line-height: 1.45; color: var(--danger-text); padding: 2px 4px; }
.ms-linkline { flex: 1; min-width: 0; }
.ms-linkbtn {
  flex: none; height: 28px; padding: 0 14px; border: 0; border-radius: var(--edge-pill);
  background: var(--bg-raised); color: var(--text-strong); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.ms-linkbtn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.ms-note { display: flex; align-items: center; gap: 8px; margin: 6px 4px; font-size: 13px; color: var(--text-2); }
.ms-skel { display: flex; flex-direction: column; gap: 4px; }
.ms-skel-row { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 6px 8px; }
.ms-skel-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }

/* One shared surface glides under the hovered row (useSharedHighlight). */
.ms-list { position: relative; display: flex; flex-direction: column; --hl-bg: var(--hover); --hl-radius: var(--edge-md); }
.ms-group {
  margin: 10px 8px 4px; font-size: 12px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; color: var(--text-2);
}
.ms-row {
  position: relative; z-index: 1; display: flex; align-items: center; gap: 10px;
  min-height: 56px; padding: 6px 8px; border-radius: var(--edge-md);
}
.ms-lines { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ms-t, .ms-a { display: block; min-width: 0; }
.ms-t { font-size: 14px; font-weight: 400; color: var(--text-strong); }
.ms-a { font-size: 12px; color: var(--text-2); }
.ms-a :deep(b) { color: var(--text-strong); }
.ms-t :deep(b) { font-weight: 700; }
.ms-d { flex: none; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--text-3); }

/*
 * Actions ride on the lit row and take real space when shown: the text column
 * ends where they begin and the length gives way to them. Unlit they are
 * clipped to nothing (still focusable, so keyboard focus lights the row).
 */
.ms-acts { flex: none; display: flex; align-items: center; gap: 4px; max-width: 0; overflow: hidden; opacity: 0; }
.ms-row:hover .ms-acts, .ms-row:focus-within .ms-acts { max-width: none; opacity: 1; overflow: visible; }
.ms-row:hover .ms-d, .ms-row:focus-within .ms-d { display: none; }
.ms-ib {
  flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; padding: 0;
  border-radius: var(--edge-md); background: none; color: var(--text-2); cursor: pointer;
}
.ms-ib:hover { color: var(--text-strong); }
.ms-add {
  flex: none; display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 12px 0 8px; border: 0;
  border-radius: var(--edge-pill); background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}

/* Touch (screen L): Play next and Add always shown, 44px targets, Add quiet, no More, no zoom on focus. */
@media (pointer: coarse) {
  .ms-input { font-size: 16px; }
  .ms-field { height: 44px; }
  .ms-linkbtn { min-height: 44px; min-width: 44px; }
  .ms-acts { max-width: none; opacity: 1; overflow: visible; }
  .ms-row:hover .ms-d, .ms-row:focus-within .ms-d { display: block; }
  .ms-ib, .ms-clear { min-width: 44px; min-height: 44px; }
  .ms-chip { min-height: 44px; }
  .ms-add { min-height: 44px; padding: 0 14px; background: var(--sheet-fill, var(--bg-raised)); color: var(--text-strong); }
  .ms-more { display: none; }
}
</style>
