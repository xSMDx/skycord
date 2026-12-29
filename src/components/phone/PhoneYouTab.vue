<script setup lang="ts">
/**
 * The You tab: your face, name and status, the two sound switches, Settings and
 * Your music. It only draws what it is given and says what was tapped. A switch
 * the server of your call holds off is off, cannot be tapped and says why.
 */
import ConnectionBanner from '@/components/ui/ConnectionBanner.vue'
import { computed } from 'vue'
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
  serverMuted?: boolean; serverDeafened?: boolean
}>()
const emit = defineEmits<{ profile: [e: MouseEvent]; mic: []; sound: []; settings: []; music: [] }>()

const micShown = computed(() => props.micOn && !props.serverMuted)
const soundShown = computed(() => props.soundOn && !props.serverDeafened)
</script>

<template>
  <section class="pyt">
    <PhoneTabHead title="You" />
    <ConnectionBanner row />
    <div class="pyt-body">
      <button type="button" class="pyt-me" @click="emit('profile', $event)">
        <span class="pyt-face" aria-hidden="true">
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
          <span class="pyt-grow pyt-both">
            <span>Status</span>
            <span class="pyt-value"><SwapText :text="statusLabel(props.status)" /></span>
          </span>
          <ChevronRight class="pyt-chev" :size="18" aria-hidden="true" />
        </button>
        <ToggleSwitch class="pyt-row" :model-value="micShown" :disabled="props.serverMuted" @update:model-value="emit('mic')">
          <component :is="micShown ? Mic : MicOff" class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">
            Join calls with my mic on
            <span v-if="props.serverMuted" class="pyt-why">A server has muted you</span>
          </span>
        </ToggleSwitch>
        <ToggleSwitch class="pyt-row" :model-value="soundShown" :disabled="props.serverDeafened" @update:model-value="emit('sound')">
          <component :is="soundShown ? Headphones : HeadphoneOff" class="pyt-ic" :size="20" aria-hidden="true" />
          <span class="pyt-grow">
            Sound on
            <span v-if="props.serverDeafened" class="pyt-why">A server has deafened you</span>
          </span>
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
/* At a large text size the value goes under the word instead of being cut. */
.pyt-both { display: flex; flex-wrap: wrap; align-items: center; column-gap: 14px; }
.pyt-value { min-width: 0; max-width: 100%; margin-left: auto; overflow-wrap: anywhere; font-size: 14px; color: var(--text-3); }
.pyt-why { display: block; font-size: 13px; color: var(--text-3); }
/* The switch's own dimming would take the reason with it. */
.pyt-row.tsw:disabled { opacity: 1; cursor: default; }
.pyt-row.tsw:disabled :deep(.tsw-track) { opacity: .5; }
.pyt-chev { flex: none; color: var(--text-3); }
</style>
