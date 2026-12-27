<script setup lang="ts">
/**
 * The You tab: your face, name and status, the two sound switches, Settings and
 * Your music. It only draws what it is given and says what was tapped.
 */
import ConnectionBanner from '@/components/ui/ConnectionBanner.vue'
import { ChevronRight, Headphones, HeadphoneOff, Mic, MicOff, Music2, Settings, Smile } from 'lucide-vue-next'
import PhoneTabHead from '@/components/phone/PhoneTabHead.vue'
import Avatar from '@/components/ui/Avatar.vue'
import StatusDot from '@/components/ui/StatusDot.vue'
import SwapText from '@/components/ui/SwapText.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { statusLabel } from '@/composables/usePresence'
import type { AvatarCrop } from '@/types'

const props = defineProps<{
  name: string; tag: string; avatar: string; crop?: AvatarCrop | null; status: string
  micOn: boolean; soundOn: boolean; music: boolean
}>()
const emit = defineEmits<{ profile: [e: MouseEvent]; mic: []; sound: []; settings: []; music: [] }>()
</script>

<template>
  <section class="pyt">
    <PhoneTabHead title="You" />
    <ConnectionBanner row />
    <div class="pyt-body">
      <button type="button" class="pyt-me" @click="emit('profile', $event)">
        <span class="pyt-face">
          <Avatar still :src="props.avatar" :alt="props.name" :crop="props.crop" />
          <StatusDot class="pyt-dot" :status="props.status" />
        </span>
        <span class="pyt-who">
          <span class="pyt-name">{{ props.name }}</span>
          <span class="pyt-tag">{{ props.tag }}</span>
        </span>
      </button>

      <div class="pyt-group">
        <button type="button" class="pyt-row pyt-status" @click="emit('profile', $event)">
          <Smile class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">Status</span>
          <span class="pyt-value"><SwapText :text="statusLabel(props.status)" /></span>
          <ChevronRight class="pyt-chev" :size="18" aria-hidden="true" />
        </button>
        <ToggleSwitch class="pyt-row" :model-value="props.micOn" @update:model-value="emit('mic')">
          <component :is="props.micOn ? Mic : MicOff" class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">Join calls with my mic on</span>
        </ToggleSwitch>
        <ToggleSwitch class="pyt-row" :model-value="props.soundOn" @update:model-value="emit('sound')">
          <component :is="props.soundOn ? Headphones : HeadphoneOff" class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">Sound on</span>
        </ToggleSwitch>
      </div>

      <div class="pyt-group">
        <button type="button" class="pyt-row pyt-settings" @click="emit('settings')">
          <Settings class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">Settings</span>
          <ChevronRight class="pyt-chev" :size="18" aria-hidden="true" />
        </button>
        <button v-if="props.music" type="button" class="pyt-row pyt-music" @click="emit('music')">
          <Music2 class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">Your music</span>
          <ChevronRight class="pyt-chev" :size="18" aria-hidden="true" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pyt { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; background: var(--bg-raised); }
.pyt-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 12px; }

.pyt-me {
  display: flex; align-items: center; gap: 14px;
  width: 100%; padding: 8px 16px 14px; border: 0;
  background: none; color: inherit; font: inherit; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pyt-face { position: relative; flex: none; width: 64px; height: 64px; }
/* The dot's holes show the surface under it. */
.pyt-dot { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; border-radius: 50%; border: 3px solid var(--bg-raised); background: var(--bg-raised); }
.pyt-who { display: flex; flex-direction: column; min-width: 0; }
.pyt-name, .pyt-tag { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pyt-name { font-size: 20px; font-weight: 700; color: var(--text-strong); }
.pyt-tag { font-size: 14px; color: var(--text-3); }

/* Clipped, so a row's press follows the corners. */
.pyt-group { margin: 0 12px 14px; border: 1px solid var(--border); border-radius: var(--edge-xl); background: var(--bg-panel); overflow: hidden; }
/* A whole reset: ToggleSwitch keeps its own inside :where(), which the Android
   app's Chromium 86 may not know. */
.pyt-row {
  display: flex; align-items: center; gap: 14px;
  width: 100%; min-height: 50px; margin: 0; padding: 6px 14px; border: 0; border-radius: 0;
  background: none; color: var(--text-1);
  font: inherit; font-size: 15px; text-align: left; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
/* After .pyt-row, whose `border: 0` weighs the same. */
.pyt-group > * + * { border-top: 1px solid var(--divider); }
/* The group clips, so the focus ring goes inside. */
.pyt-row:focus-visible, .pyt-me:focus-visible { outline-offset: -2px !important; }
.pyt-ic { flex: none; color: var(--text-2); }
.pyt-grow { flex: 1; min-width: 0; }
/* At a large text size the value is cut, not the word. */
.pyt-status .pyt-grow { flex: 1 0 auto; }
.pyt-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; color: var(--text-3); }
.pyt-chev { flex: none; color: var(--text-3); }
</style>
