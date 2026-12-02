<script setup lang="ts">
defineProps<{ typers: string[] }>()
</script>

<template>
  <transition name="ti-slide">
    <div v-if="typers.length" class="ti-wrap">
      <div class="ti-dots">
        <span class="dot d1" />
        <span class="dot d2" />
        <span class="dot d3" />
      </div>
      <span class="ti-text">
        <strong>{{ typers.join(', ') }}</strong>
        {{ typers.length === 1 ? 'is' : 'are' }} typing
      </span>
    </div>
  </transition>
</template>

<style scoped>
.ti-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 20px 2px;
  min-height: 28px;
}

.ti-dots {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* The dots wave: each lifts 3px and brightens in turn (owner-approved M-07). */
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  opacity: .35;
  animation: dot-wave 1.4s var(--ease-inout) infinite;
}
/* Offsets between the three dots of one loop, not durations. */
.d1 { animation-delay: 0s;    }
.d2 { animation-delay: 0.22s; }
.d3 { animation-delay: 0.44s; }

@keyframes dot-wave {
  0%, 60%, 100% { opacity: .35; transform: none; }
  30%           { opacity: .95; transform: translateY(-3px); }
}

.ti-text {
  font-size: 12px;
  color: var(--text-3);
  font-style: italic;
}
.ti-text strong {
  color: var(--text-2);
  font-style: normal;
  font-weight: 600;
}

/* Slide up / down transition */
/* The row's height and padding SNAP — they are layout, and animating them
   would lay out the message list on every frame. What is scheduled is WHEN
   they snap: on the way out, after the fade, or the box collapses on the
   first frame and the fade is never seen. Same shape as .ch-fold in ChatApp.
   transform is not listed: nothing here changes it. */
.ti-slide-enter-active {
  transition: opacity var(--dur-2) var(--ease-out), max-height 0s, padding-top 0s;
  overflow: hidden;
}
.ti-slide-leave-active {
  transition: opacity var(--dur-exit) var(--ease-in),
              max-height 0s var(--dur-exit), padding-top 0s var(--dur-exit);
  overflow: hidden;
}
.ti-slide-enter-from,
.ti-slide-leave-to {
  opacity: 0;
  max-height: 0;
  padding-top: 0;
}
.ti-slide-enter-to,
.ti-slide-leave-from {
  opacity: 1;
  max-height: 32px;
}
</style>