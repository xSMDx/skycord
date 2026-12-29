<script setup lang="ts">
/**
 * Over the phone's chat list: the title, Friends with the requests that wait,
 * New message, and the search field, which is a button that opens the quick
 * switcher. It sits above the list and does not scroll with it.
 */
import { Search, SquarePen, Users } from 'lucide-vue-next'
import PhoneTabHead from '@/components/phone/PhoneTabHead.vue'
import UnreadBadge from '@/components/ui/UnreadBadge.vue'
import { friendsName } from '@/composables/phoneTabs'

const props = defineProps<{ requests: number }>()
const emit = defineEmits<{ friends: []; newMessage: []; search: [] }>()
</script>

<template>
  <div class="pch">
    <PhoneTabHead title="Chats">
      <button v-press="0.94" type="button" class="pch-btn pch-friends" :aria-label="friendsName(props.requests)" @click="emit('friends')">
        <Users :size="22" aria-hidden="true" />
        <span class="pch-badge" aria-hidden="true">
          <UnreadBadge :count="props.requests" :cap="99" ring="var(--bg-raised)" />
        </span>
      </button>
      <button v-press="0.94" type="button" class="pch-btn pch-new" aria-label="New message" @click="emit('newMessage')">
        <SquarePen :size="22" aria-hidden="true" />
      </button>
    </PhoneTabHead>
    <button type="button" class="pch-find" @click="emit('search')">
      <Search :size="18" aria-hidden="true" />
      <span class="pch-find-text">Find or start a conversation</span>
    </button>
  </div>
</template>

<style scoped>
.pch { display: flex; flex-direction: column; flex-shrink: 0; background: var(--bg-raised); }

.pch-btn {
  position: relative; flex: none;
  display: flex; align-items: center; justify-content: center;
  width: 44px; height: 44px; padding: 0; border: 0; border-radius: var(--edge-xl);
  background: none; color: var(--text-2);
  -webkit-tap-highlight-color: transparent;
}
/* Pinned at its left edge, so a long count grows away from the icon. */
.pch-badge { position: absolute; top: 2px; left: 23px; display: flex; pointer-events: none; }

.pch-find {
  display: flex; align-items: center; gap: 10px;
  min-height: 44px; margin: 0 12px 8px; padding: 0 14px; border: 1px solid var(--border); border-radius: var(--edge-xl);
  background: var(--bg-panel); color: var(--text-3);
  font: inherit; font-size: 15px; text-align: left;
  -webkit-tap-highlight-color: transparent;
}
.pch-find svg { flex-shrink: 0; }
.pch-find-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
