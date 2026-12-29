<script setup lang="ts">
/**
 * The Servers tab of someone in no server: an empty rail would be a dead end,
 * so it says what a server is and offers the three ways into one. `failed`:
 * whether you are in any is not known, so it says that instead.
 */
import ConnectionBanner from '@/components/ui/ConnectionBanner.vue'
import PhoneTabHead from '@/components/phone/PhoneTabHead.vue'
import PhoneLoadFailed from '@/components/phone/PhoneLoadFailed.vue'

const props = defineProps<{ failed?: boolean; retrying?: boolean }>()
const emit = defineEmits<{ create: []; join: []; explore: []; retry: [] }>()
</script>

<template>
  <section class="pns">
    <PhoneTabHead title="Servers" />
    <ConnectionBanner row />
    <div class="pns-body">
      <PhoneLoadFailed v-if="props.failed" :retrying="props.retrying" @retry="emit('retry')" />
      <template v-else>
        <h3 class="pns-title">No servers yet</h3>
        <p class="pns-text">A server is a home for one group: text channels, voice rooms and the people in them.</p>
        <button v-press type="button" class="pns-btn pns-main" @click="emit('join')">Join with an invite</button>
        <button v-press type="button" class="pns-btn" @click="emit('create')">Create a server</button>
        <button v-press type="button" class="pns-btn" @click="emit('explore')">Explore public servers</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.pns { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; background: var(--bg-raised); }
.pns-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 24px; }
.pns-title { margin: 0 0 6px; font-size: 18px; font-weight: 700; color: var(--text-strong); }
.pns-text { margin: 0 0 18px; line-height: 1.45; color: var(--text-2); }
.pns-btn {
  display: flex; align-items: center; justify-content: center;
  width: 100%; min-height: 46px; margin-bottom: 10px; padding: 8px 18px; border: 0; border-radius: var(--edge-lg);
  background: var(--active-bg); color: var(--text-1);
  font: inherit; font-size: 15px; font-weight: 600; text-align: center;
  -webkit-tap-highlight-color: transparent;
}
.pns-main { background: var(--accent); color: var(--text-on-accent); }
</style>
