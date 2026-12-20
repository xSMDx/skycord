<script setup lang="ts">
/**
 * "Watching": everyone watching a stream, on a phone (spec, "UI: phones").
 *
 * The stage shows four faces at most and has no hover to name them, so a tap
 * on them opens this: every watcher, earliest first, with face and name. A row
 * opens that person's sheet, as a row of the call sheet does; this one goes
 * first, so the two never stack. Your own row is there (you are watching
 * too) but opens nothing: nothing of yours is set in a person's sheet.
 *
 * A BottomSheet, so it drags to dismiss like every other sheet. The host keeps
 * the list live and closes it when nobody is left watching.
 */
import BottomSheet from '@/components/ui/BottomSheet.vue'
import Avatar from '@/components/ui/Avatar.vue'
import { defaultAvatar } from '@/composables/useAvatar'
import type { WatcherFace } from '@/composables/streamWatchers'

defineProps<{ open: boolean; watchers: WatcherFace[]; selfId: string }>()
const emit = defineEmits<{ close: []; person: [id: string] }>()
</script>

<template>
  <BottomSheet :open="open && !!watchers.length" title="Watching" height="fit" @close="emit('close')">
    <ul class="pws" aria-label="Watching">
      <li v-for="w in watchers" :key="w.id">
        <button
          v-if="w.id !== selfId" type="button" class="pws-row"
          @click="emit('close'); emit('person', w.id)"
        >
          <span class="pws-av"><Avatar :src="w.avatar || defaultAvatar(w.name)" alt="" still /></span>
          <span class="pws-name">{{ w.name }}</span>
        </button>
        <div v-else class="pws-row is-self">
          <span class="pws-av"><Avatar :src="w.avatar || defaultAvatar(w.name)" alt="" still /></span>
          <span class="pws-name">{{ w.name }}</span>
          <span class="pws-you">You</span>
        </div>
      </li>
    </ul>
  </BottomSheet>
</template>

<style scoped>
.pws { list-style: none; margin: 0; padding: 4px 8px calc(12px + env(safe-area-inset-bottom)); }
.pws-row {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px;
  padding: 0 12px; border: 0; border-radius: var(--edge-lg);
  background: none; color: var(--text-1); font: inherit; text-align: left;
}
button.pws-row { cursor: pointer; }
button.pws-row:active { background: var(--hover); }
button.pws-row:focus { outline: none; }
button.pws-row:focus-visible { outline: 2px solid var(--active-ring); outline-offset: -2px; }
.pws-av { width: 36px; height: 36px; flex-shrink: 0; border-radius: 50%; overflow: hidden; }
.pws-name { min-width: 0; flex: 1; font-size: 15px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pws-you { font-size: 13px; color: var(--text-3); }
</style>
