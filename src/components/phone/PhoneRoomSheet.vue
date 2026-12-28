<script setup lang="ts">
/**
 * Who is inside a voice room, as a phone sheet: the room, its server, a row for
 * each person, and Join or Return. An empty room says so.
 *
 * The parent passes the room as it is now, so people coming and going show
 * while it is open, and null to close it. The last room stays drawn while the
 * sheet slides away.
 */
import { shallowRef, watch } from 'vue'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import Avatar from '@/components/ui/Avatar.vue'
import SwapText from '@/components/ui/SwapText.vue'
import { defaultAvatar } from '@/composables/useAvatar'
import type { VoiceRoomRow } from '@/composables/phoneTabs'

const props = defineProps<{ room: VoiceRoomRow | null; live: boolean; joining?: boolean }>()
const emit = defineEmits<{ close: []; join: [id: string]; return: []; person: [id: string] }>()

// With `live`, or joining would turn Join into Return on the way out.
const held = shallowRef<{ room: VoiceRoomRow; live: boolean; joining: boolean } | null>(null)
watch(() => [props.room, props.live, props.joining], () => {
  if (props.room) held.value = { room: props.room, live: props.live, joining: props.joining }
}, { immediate: true })
</script>

<template>
  <BottomSheet :open="props.room !== null" :title="held?.room.name ?? ''" height="fit" @close="emit('close')">
    <template #head>
      <span v-if="held" class="prs-head">
        <span class="prs-room">{{ held.room.name }}</span>
        <span class="prs-server">{{ held.room.serverName }}</span>
      </span>
    </template>

    <template v-if="held">
      <p v-if="!held.room.people.length" class="prs-empty">{{ held.room.locked ? 'You no longer have access to this room' : 'Nobody is here' }}</p>
      <ul v-else class="prs-list">
        <li v-for="p in held.room.people" :key="p.id">
          <button type="button" class="prs-person" @click="emit('person', p.id)">
            <span class="prs-pic"><Avatar still :src="p.avatar || defaultAvatar(p.name)" alt="" :crop="p.crop" /></span>
            <span class="prs-name">{{ p.name }}</span>
          </button>
        </li>
      </ul>
      <div class="prs-foot">
        <button
          v-if="!held.room.locked || held.live" v-press type="button" class="prs-go" :class="{ live: held.live }"
          :aria-label="held.live ? undefined : `${held.joining ? 'Joining' : 'Join'} ${held.room.name}, ${held.room.serverName}`"
          @click="held.live ? emit('return') : emit('join', held.room.id)"
        ><template v-if="held.live">Return</template><SwapText v-else :text="held.joining ? 'Joining' : 'Join'" /></button>
      </div>
    </template>
  </BottomSheet>
</template>

<style scoped>
.prs-head { display: flex; flex-direction: column; min-width: 0; }
.prs-room { overflow-wrap: anywhere; }
.prs-server { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 400; color: var(--text-3); }

.prs-empty { margin: 0; padding: 8px 4px 12px; color: var(--text-3); }
.prs-list { margin: 0; padding: 0; list-style: none; }
.prs-person {
  display: flex; align-items: center; gap: 12px;
  width: 100%; min-height: 48px; padding: 4px; border: 0; border-radius: var(--edge-lg);
  background: none; color: var(--text-1); font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.prs-person:focus-visible { outline-offset: -2px !important; }
.prs-pic { flex: none; width: 36px; height: 36px; border-radius: 50%; overflow: hidden; }
.prs-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 600; }

/* Stays in reach under a long list. The sheet's body has 12px below its
   content, which this takes over so that no row shows under the button. */
.prs-foot { position: sticky; bottom: -12px; margin-bottom: -12px; padding: 8px 0 12px; background: var(--bg-raised); }
.prs-go {
  display: flex; align-items: center; justify-content: center;
  width: 100%; min-height: 46px; padding: 8px 18px; border: 0; border-radius: var(--edge-lg);
  background: var(--accent); color: var(--text-on-accent);
  font: inherit; font-size: 15px; font-weight: 600;
  -webkit-tap-highlight-color: transparent;
}
.prs-go.live { background: var(--active-bg); color: var(--green-text); }
</style>
