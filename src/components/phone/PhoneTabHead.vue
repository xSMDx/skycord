<script setup lang="ts">
/**
 * The head of a phone tab: its title, and a place for buttons at the right.
 * It carries the status bar's inset itself, as the server list's header and the
 * chat header do: nothing above the lists adds it.
 */
defineProps<{ title: string }>()
</script>

<template>
  <header class="pth">
    <h2 class="pth-title">{{ title }}</h2>
    <slot />
  </header>
</template>

<style scoped>
/* border-box: the inset is added to the 52px, not taken out of it. */
.pth {
  box-sizing: border-box; flex-shrink: 0;
  display: flex; align-items: center; gap: 2px;
  min-height: calc(52px + env(safe-area-inset-top, 0px));
  padding: env(safe-area-inset-top, 0px) 6px 0 16px;
}
.pth-title {
  flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font-display); font-size: 22px; font-weight: 700; line-height: 1.2; color: var(--text-strong);
}
</style>
