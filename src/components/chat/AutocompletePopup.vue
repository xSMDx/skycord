<script setup lang="ts">
defineProps<{
  header: string
  /** `dot` marks a role: a colour dot in place of an avatar (null = the role has no colour). */
  items: { key: string; title: string; subtitle?: string; glyph?: string; avatar?: string; dot?: string | null }[]
  selectedIndex: number
}>()
// A role's colour reaches a style only as a plain #rrggbb, never as anything else.
const swatch = (c: string | null | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : 'var(--text-3)')
const emit = defineEmits<{ select: [key: string]; hover: [index: number] }>()
</script>

<template>
  <div class="ac" @mousedown.prevent>
    <div class="ac-header">{{ header }}</div>
    <div class="ac-list">
      <button
        v-for="(it, i) in items" :key="it.key"
        class="ac-item" :class="{ active: i === selectedIndex }"
        @mouseenter="emit('hover', i)"
        @click="emit('select', it.key)"
      >
        <span class="ac-icon">
          <Avatar v-if="it.avatar" :src="it.avatar" :alt="it.title" :crop="(it as any).avatarCrop" />
          <span v-else-if="it.dot !== undefined" class="ac-dot" :style="{ background: swatch(it.dot) }" aria-hidden="true" />
          <span v-else class="ac-glyph">{{ it.glyph || '/' }}</span>
        </span>
        <span class="ac-text">
          <span class="ac-title">{{ it.title }}</span>
          <span v-if="it.subtitle" class="ac-sub">{{ it.subtitle }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }
img { display: block; width: 100%; height: 100%; object-fit: cover; }

.ac {
  background: var(--bg-panel); border: 1px solid var(--seam); border-radius: var(--edge-lg);
  box-shadow: var(--shadow-md); overflow: hidden;
}
.ac-header {
  font-size: 12px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-2); padding: 10px 14px 6px;
}
.ac-list { max-height: 280px; overflow: hidden auto; padding: 0 6px 6px; }
.ac-item {
  display: flex; align-items: center; gap: 12px; width: 100%; text-align: left;
  padding: 8px 8px; border-radius: var(--edge-md); transition: background var(--dur-1) var(--ease-out);
}
.ac-item.active { background: var(--active-bg); box-shadow: inset 0 0 0 1px var(--active-ring); color: var(--text-strong); }
.ac-icon {
  width: 30px; height: 30px; border-radius: 50%; flex-shrink: 0; overflow: hidden;
  background: var(--bg-input); display: flex; align-items: center; justify-content: center;
}
.ac-glyph { font-size: 16px; }
.ac-dot { width: 12px; height: 12px; border-radius: 50%; }
.ac-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.ac-title { font-size: 14px; font-weight: 600; color: var(--text-strong); white-space: nowrap; }
.ac-sub { font-size: 12px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
