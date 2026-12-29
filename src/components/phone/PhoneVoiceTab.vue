<script setup lang="ts">
/**
 * The Voice tab: every voice room of your servers. A room with people is a card
 * with their faces; the empty ones are a row each under "Quiet rooms". The name
 * opens the sheet with who is inside (the parent's, PhoneRoomSheet), and only
 * Join joins.
 *
 * Rooms do not move under a finger: while the tab is up each keeps its place
 * (roomHolder). The tab stays made while another is up (`away`): it then holds
 * its rooms and nothing else, and sorts them anew when it is shown again.
 */
import ConnectionBanner from '@/components/ui/ConnectionBanner.vue'
import { computed, shallowRef, watch } from 'vue'
import { Lock, Volume2 } from 'lucide-vue-next'
import PhoneTabHead from '@/components/phone/PhoneTabHead.vue'
import Avatar from '@/components/ui/Avatar.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import PhoneRoomJoin from '@/components/phone/PhoneRoomJoin.vue'
import PhoneLoadFailed from '@/components/phone/PhoneLoadFailed.vue'
import { defaultAvatar } from '@/composables/useAvatar'
import { isAnimated } from '@/composables/useCrop'
import { firstName, peopleCount, roomHolder, roomFaces, type VoiceRoomPerson, type VoiceRoomRow } from '@/composables/phoneTabs'

const props = defineProps<{ rooms: VoiceRoomRow[]; loading: boolean; liveId: string | null; selfId: string; joiningId?: string | null; failed?: boolean; retrying?: boolean; away?: boolean; roomsFailed?: boolean; roomsRetrying?: boolean }>()
const emit = defineEmits<{ join: [id: string]; people: [id: string]; return: []; invite: []; retry: []; retryRooms: [] }>()

let hold = roomHolder()
const shown = shallowRef<VoiceRoomRow[]>([])
watch(() => [props.rooms, props.loading, !!props.away] as const, ([rooms, loading, away], old) => {
  if (away) return
  // Shown again: as if opened for the first time.
  if (old?.[2]) hold = roomHolder()
  shown.value = hold(rooms, loading)
}, { immediate: true })

const cards = computed(() => shown.value.filter(r => r.people.length).map(r => ({ room: r, ...roomFaces(r.people) })))
const quiet = computed(() => shown.value.filter(r => !r.people.length))

const faceName = (p: VoiceRoomPerson) => p.id === props.selfId ? 'You' : firstName(p.name)
/** A picture that moves or has a framing needs Avatar; the rest are plain images. */
const framed = (p: VoiceRoomPerson) => !!p.crop || isAnimated(p.avatar)
/** A dead link gets the drawn face, once. */
const onFaceError = (e: Event, name: string) => {
  const img = e.target as HTMLImageElement
  const fallback = defaultAvatar(name)
  if (img.getAttribute('src') !== fallback) img.src = fallback
}
</script>

<template>
  <section class="pvt">
    <PhoneTabHead v-if="!props.away" title="Voice" />
    <ConnectionBanner v-if="!props.away" row />
    <div class="pvt-body" :aria-busy="props.loading && !props.failed">
      <div v-if="props.failed && !shown.length" class="pvt-none">
        <PhoneLoadFailed :retrying="props.retrying" @retry="emit('retry')" />
      </div>
      <div v-else-if="props.roomsFailed && !shown.length" class="pvt-none">
        <PhoneLoadFailed title="Could not load your rooms" :retrying="props.roomsRetrying" @retry="emit('retryRooms')" />
      </div>
      <div v-else-if="!shown.length && !props.loading" class="pvt-none">
        <h3 class="pvt-none-title">No rooms yet</h3>
        <p class="pvt-none-text">Voice rooms from your servers show up here, with the people who are in them.</p>
        <button v-press type="button" class="pvt-invite" @click="emit('invite')">Join with an invite</button>
      </div>

      <article v-for="{ room: r, shown: faces, more } in cards" :key="r.id" class="pvt-room">
        <div class="pvt-top">
          <h3 class="pvt-heading">
            <button type="button" class="pvt-name" @click="emit('people', r.id)">
              <span class="pvt-title">{{ r.name }}</span>
              <span class="pvt-sub pvt-inside"><span class="pvt-server">{{ r.serverName }}</span><span class="pvt-count">, {{ peopleCount(r.people.length) }}</span></span>
            </button>
          </h3>
          <PhoneRoomJoin
            :live="r.id === props.liveId" :joining="r.id === props.joiningId" :name="r.name" :server="r.serverName"
            @join="emit('join', r.id)" @return="emit('return')"
          />
        </div>
        <ul class="pvt-faces">
          <li v-for="p in faces" :key="p.id" class="pvt-face">
            <span class="pvt-pic">
              <Avatar v-if="framed(p)" still :src="p.avatar" alt="" :crop="p.crop" />
              <img v-else :src="p.avatar || defaultAvatar(p.name)" alt="" loading="lazy" draggable="false" @error="onFaceError($event, p.name)">
            </span>
            <span class="pvt-first">{{ faceName(p) }}</span>
          </li>
          <li v-if="more" class="pvt-face pvt-more"><span aria-hidden="true">+{{ more }}</span><span class="sr-only">and {{ more }} more</span></li>
        </ul>
      </article>

      <h3 v-if="quiet.length" class="pvt-label">Quiet rooms</h3>
      <div v-for="r in quiet" :key="r.id" class="pvt-quiet">
        <div v-if="r.locked" class="pvt-quiet-name pvt-locked">
          <Lock class="pvt-ic" :size="20" aria-hidden="true" />
          <span class="pvt-two">
            <span class="pvt-quiet-title">{{ r.name }}</span>
            <span class="pvt-sub">{{ r.serverName }}</span>
          </span>
          <span class="sr-only">(no access)</span>
        </div>
        <button v-else type="button" class="pvt-quiet-name" @click="emit('people', r.id)">
          <Volume2 class="pvt-ic" :size="20" aria-hidden="true" />
          <span class="pvt-two">
            <span class="pvt-quiet-title">{{ r.name }}</span>
            <span class="pvt-sub">{{ r.serverName }}</span>
          </span>
        </button>
        <!-- The room you are in keeps its way back, locked or not. -->
        <PhoneRoomJoin
          v-if="!r.locked || r.id === props.liveId" quiet
          :live="r.id === props.liveId" :joining="r.id === props.joiningId" :name="r.name" :server="r.serverName"
          @join="emit('join', r.id)" @return="emit('return')"
        />
      </div>

      <template v-if="props.loading && !props.failed">
        <span class="sr-only" role="status">Loading rooms</span>
        <div v-for="i in 4" :key="i" class="pvt-quiet pvt-wait" aria-hidden="true">
          <div class="pvt-quiet-name">
            <Skeleton circle :h="20" />
            <span class="pvt-two pvt-bars">
              <Skeleton :w="`${38 + (i * 17) % 30}%`" :h="14" />
              <Skeleton :w="`${24 + (i * 23) % 26}%`" :h="11" />
            </span>
          </div>
          <span class="pvt-wait-join"><Skeleton class="pvt-wait-pill" :w="56" :h="32" /></span>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.pvt { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; background: var(--bg-raised); }
.pvt-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 12px; }

.pvt-room { margin: 0 12px 10px; padding: 10px 6px 10px 14px; border: 1px solid var(--border); border-radius: var(--edge-xl); background: var(--bg-panel); }
.pvt-top { display: flex; align-items: center; }
.pvt-name, .pvt-quiet-name {
  flex: 1; min-width: 0; padding: 0; border: 0;
  background: none; color: inherit; font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pvt-heading { flex: 1; min-width: 0; font: inherit; }
.pvt-name { display: flex; flex-direction: column; justify-content: center; width: 100%; min-height: 46px; border-radius: var(--edge-lg); }
.pvt-title, .pvt-quiet-title, .pvt-sub { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pvt-title { font-size: 16px; font-weight: 600; color: var(--text-strong); }
.pvt-sub { font-size: 13px; color: var(--text-3); }
/* A long server name is cut, never the number of people after it. */
.pvt-inside { display: flex; }
.pvt-server { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.pvt-count { flex: none; }

/* Where a room's button will be: as big as it, so nothing moves when it comes. */
.pvt-wait-join { flex: none; display: flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 0 8px; }

.pvt-faces { display: flex; flex-wrap: wrap; gap: 10px 16px; margin: 0; padding: 8px 8px 4px 0; list-style: none; }
.pvt-face { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 14px; color: var(--text-1); }
.pvt-pic { flex: none; width: 30px; height: 30px; border-radius: 50%; overflow: hidden; background: var(--bg-deep); }
.pvt-pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.pvt-first { max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pvt-more { min-height: 30px; font-weight: 600; color: var(--text-2); }

.pvt-label { margin: 0; padding: 14px 16px 6px; font-family: inherit; font-size: 13px; font-weight: 600; color: var(--text-3); }
.pvt-quiet { display: flex; align-items: center; min-height: 52px; padding: 0 6px 0 16px;
  content-visibility: auto; contain-intrinsic-size: 52px; contain-intrinsic-size: auto 52px; }
/* The 6px are inside: at a normal text size the row stays as high as it was. */
.pvt-quiet-name { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 6px 0; }
.pvt-quiet-name:focus-visible { outline-offset: -2px !important; }
.pvt-ic { flex: none; color: var(--text-3); }
.pvt-two { display: flex; flex-direction: column; min-width: 0; }
.pvt-quiet-title { font-size: 16px; font-weight: 500; color: var(--text-1); }
.pvt-bars { flex: 1; gap: 8px; }
.pvt-wait .pvt-wait-pill { border-radius: var(--edge-pill); }

.pvt-none { padding: 32px 24px; }
.pvt-none-title { margin: 0 0 6px; font-size: 18px; font-weight: 700; color: var(--text-strong); }
.pvt-none-text { margin: 0 0 18px; line-height: 1.45; color: var(--text-2); }
.pvt-invite {
  display: flex; align-items: center; justify-content: center;
  width: 100%; min-height: 46px; padding: 8px 18px; border: 0; border-radius: var(--edge-lg);
  background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 15px; font-weight: 600;
  -webkit-tap-highlight-color: transparent;
}
</style>
