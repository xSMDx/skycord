<script setup lang="ts">
/**
 * "Live now", over the phone's chats: a card for each room with people in it,
 * sideways. The name opens who is inside (the parent's PhoneRoomSheet) and
 * only Join joins. The room you are in is left out: the call bar shows it.
 *
 * Cards keep their places under a finger (roomHolder). While the list is
 * hidden (`away`) it holds what it drew and no more.
 */
import { computed, shallowRef, watch } from 'vue'
import Avatar from '@/components/ui/Avatar.vue'
import PhoneRoomJoin from '@/components/phone/PhoneRoomJoin.vue'
import { peopleCount, roomHolder, type VoiceRoomRow } from '@/composables/phoneTabs'

const FACES = 3

const props = defineProps<{ rooms: VoiceRoomRow[]; liveId: string | null; joiningId?: string | null; away?: boolean }>()
const emit = defineEmits<{ join: [id: string]; people: [id: string] }>()

let hold = roomHolder()
const shown = shallowRef<VoiceRoomRow[]>([])
watch(() => [props.rooms, props.liveId, !!props.away] as const, ([rows, liveId, away], old) => {
  if (away) return
  // Shown again: sorted anew, as the Voice tab is.
  if (old?.[2]) hold = roomHolder()
  shown.value = hold(rows.filter(r => r.people.length && !r.locked && r.id !== liveId), false)
}, { immediate: true })

const cards = computed(() => shown.value.map(r => ({ room: r, faces: r.people.slice(0, FACES), more: r.people.length - FACES })))
</script>

<template>
  <section v-if="cards.length" class="pln" aria-label="Live now">
    <h3 class="pln-label">Live now</h3>
    <ul class="pln-row">
      <li v-for="{ room: r, faces, more } in cards" :key="r.id" class="pln-card">
        <button type="button" class="pln-who" :aria-label="`${r.name}, ${r.serverName}, ${peopleCount(r.people.length)}`" @click="emit('people', r.id)">
          <span class="pln-faces" aria-hidden="true">
            <span v-for="p in faces" :key="p.id" class="pln-face"><Avatar still :src="p.avatar" alt="" :crop="p.crop" /></span>
            <span v-if="more > 0" class="pln-face pln-more">+{{ more }}</span>
          </span>
          <span class="pln-two">
            <span class="pln-name">{{ r.name }}</span>
            <span class="pln-server">{{ r.serverName }}</span>
          </span>
        </button>
        <PhoneRoomJoin
          :live="false" :joining="r.id === props.joiningId" :name="r.name" :server="r.serverName"
          @join="emit('join', r.id)"
        />
      </li>
    </ul>
    <h3 class="pln-label">Messages</h3>
  </section>
</template>

<style scoped>
.pln { flex: none; }
.pln-label { margin: 0; padding: 14px 16px 6px; font-family: inherit; font-size: 13px; font-weight: 600; color: var(--text-3); }
.pln-row {
  display: flex; gap: 10px; margin: 0; padding: 2px 16px 4px; list-style: none;
  overflow-x: auto; overscroll-behavior-x: contain; touch-action: pan-x pan-y; scrollbar-width: none;
}
.pln-row::-webkit-scrollbar { display: none; }
.pln-card { flex: none; display: flex; align-items: center; border-radius: var(--edge-xl); background: var(--bg-panel); }
.pln-who {
  display: flex; align-items: center; gap: 10px; min-height: 52px; margin: 0; padding: 6px 4px 6px 12px; border: 0; border-radius: var(--edge-xl);
  background: none; color: inherit; font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pln-faces { display: flex; }
.pln-face {
  flex: none; width: 30px; height: 30px; margin-left: -8px; border-radius: 50%; overflow: hidden;
  background: var(--bg-deep); box-shadow: 0 0 0 2px var(--bg-panel);
}
.pln-face:first-child { margin-left: 0; }
.pln-more { display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; color: var(--text-1); }
.pln-two { display: flex; flex-direction: column; min-width: 0; }
.pln-name, .pln-server { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pln-name { font-size: 14px; font-weight: 600; color: var(--text-strong); }
.pln-server { font-size: 12px; color: var(--text-3); }
</style>
