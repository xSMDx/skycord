<script setup lang="ts">
/**
 * A server's own conversation: the messages it sent you when you were kicked
 * or banned, or when a ban was lifted (serverNotices.ts). Read-only, so where
 * the message box would be it says why there is none.
 *
 * It is drawn here rather than through MessageList because these are not
 * Messages: no author to open, nothing to reply to, edit, pin or react to.
 */
import ConnectionBanner from '@/components/ui/ConnectionBanner.vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ChevronLeft, Lock } from 'lucide-vue-next'
import Avatar from '@/components/ui/Avatar.vue'
import { serverIconFor } from '@/composables/useServers'
import { noticeText, type NoticeThread } from '@/composables/serverNotices'
import { PALETTE, springAnimate } from '@/motion'

const props = defineProps<{ thread: NoticeThread; isMobile?: boolean; otherUnread?: number }>()
const emit = defineEmits<{ back: [] }>()

const icon = computed(() => serverIconFor(props.thread.name, props.thread.icon))
const shown = computed(() => props.thread.notices.map(n => ({ n, ...noticeText(n) })))

// The newest is at the bottom, so that is where it opens and where it stays,
// unless you have scrolled up to read an older one.
const scroller = ref<HTMLElement | null>(null)
const toEnd = () => { const s = scroller.value; if (s) s.scrollTop = s.scrollHeight }
onMounted(toEnd)
watch(() => props.thread.notices.length, async () => {
  const s = scroller.value
  const atEnd = !s || s.scrollHeight - s.scrollTop - s.clientHeight < 80
  await nextTick()
  if (atEnd) toEnd()
}, { flush: 'pre' })

// Only what lands while you are looking comes into focus; opening the
// conversation is navigation, and stays instant (no `appear` below).
const onEnter = (el: Element, done: () => void) => {
  const a = springAnimate(el, [
    { transform: 'translateY(8px)', opacity: 0, filter: 'blur(4px)' },
    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
  ], PALETTE.house)
  a.finished.then(() => { a.cancel(); done() }, done)
}
</script>

<template>
  <section class="main-content sn" :aria-label="`Messages from ${thread.name}`">
    <header class="sn-head">
      <button
        v-if="isMobile" v-press="0.94" type="button" class="sn-back"
        :aria-label="otherUnread ? `Back to conversations, ${otherUnread} unread` : 'Back to conversations'"
        @click.stop="emit('back')"
      >
        <ChevronLeft :size="20" :stroke-width="2.25" />
      </button>
      <Avatar :src="icon" :crop="thread.crop" :alt="thread.name" :size="24" square />
      <h2 class="sn-title">{{ thread.name }}</h2>
      <span class="sn-tag">Server</span>
    </header>

    <ConnectionBanner row />

    <div ref="scroller" class="sn-scroll">
      <div class="sn-intro">
        <Avatar :src="icon" :crop="thread.crop" :alt="thread.name" :size="72" square />
        <p class="sn-intro-name">{{ thread.name }}</p>
        <p class="sn-intro-sub">Messages from this server about your membership. Only you can see them.</p>
      </div>

      <TransitionGroup tag="ol" class="sn-list" aria-live="polite" :css="false" @enter="onEnter">
        <li v-for="{ n, said, next } in shown" :key="n.id" class="sn-msg">
          <Avatar :src="icon" :crop="thread.crop" :alt="thread.name" :size="32" square />
          <div class="sn-body">
            <div class="sn-meta">
              <span class="sn-name">{{ n.serverName }}</span>
              <span class="sn-tag">Server</span>
            </div>
            <p class="sn-text">{{ said }}</p>
            <dl v-if="n.reason" class="sn-reason">
              <dt>Reason</dt>
              <dd>{{ n.reason }}</dd>
            </dl>
            <p class="sn-text">{{ next }}</p>
          </div>
        </li>
      </TransitionGroup>
    </div>

    <p class="sn-foot"><Lock :size="14" :stroke-width="2" aria-hidden="true" /> Automatic message. You can't reply.</p>
  </section>
</template>

<style scoped>
.sn { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--bg-chat); overflow: hidden; }

.sn-head {
  flex: none; min-height: 48px; padding: 0 16px;
  display: flex; align-items: center; gap: 10px;
  border-bottom: 1px solid var(--seam);
}
.sn-title {
  margin: 0; min-width: 0; font-size: 15px; font-weight: 700; color: var(--text-strong);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sn-back {
  display: grid; place-items: center; width: 44px; height: 44px; margin-left: -12px; padding: 0;
  background: none; border: 0; border-radius: var(--edge-md); color: var(--text-1); cursor: pointer;
}
.sn-tag {
  flex: none; padding: 1px 6px; border-radius: var(--edge-sm);
  background: var(--hover-strong); color: var(--text-2); font-size: 11px; font-weight: 600;
}

/* The conversation sits on the bottom edge and grows upward, like a DM. */
.sn-scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; padding: 24px 16px 20px; }
.sn-intro { margin-top: auto; padding-bottom: 20px; }
.sn-intro-name { margin: 12px 0 4px; font-size: 22px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.sn-intro-sub { margin: 0; font-size: 14px; line-height: 1.5; color: var(--text-2); }

.sn-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 20px; }
.sn-msg { display: flex; gap: 14px; }
.sn-body { flex: 1; min-width: 0; max-width: 68ch; }
.sn-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; margin-bottom: 4px; }
.sn-name { font-size: 15px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.sn-text { margin: 0; font-size: 15px; line-height: 1.5; color: var(--text-1); overflow-wrap: anywhere; }
.sn-reason { margin: 8px 0; padding: 10px 12px; border-radius: var(--edge-lg); background: var(--bg-panel); }
.sn-reason dt { font-size: 12px; font-weight: 600; color: var(--text-3); }
.sn-reason dd { margin: 2px 0 0; font-size: 14px; line-height: 1.5; color: var(--text-1); white-space: pre-wrap; overflow-wrap: anywhere; }

.sn-foot {
  flex: none; display: flex; align-items: center; gap: 8px; margin: 0 16px 16px; padding: 12px 14px;
  border-radius: var(--edge-lg); background: var(--bg-chatbar); color: var(--text-2); font-size: 14px; line-height: 1.4;
}
.sn-foot svg { flex: none; }
</style>
