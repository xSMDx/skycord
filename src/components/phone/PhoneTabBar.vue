<script setup lang="ts">
/**
 * The phone's four tabs, at the bottom of the screen: Chats, Servers, Voice and
 * You. It only draws what it is given and says which one was tapped. Where it
 * sits, moving with the list and getting out of the keyboard's way are the
 * parent's.
 *
 * One pill glides between the tabs (the tabs spring). It goes behind a slot of
 * its own, outside the part that the press scales, so that a tap cannot make it
 * measure a shrunken box.
 *
 * It is 60px high, more where a large text size makes its labels taller, and
 * says which as --tabbar-h for what stands on it.
 *
 * Longhands in here: the Android app's Chromium 86 WebView knows neither
 * `inset` nor `translate`.
 */
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { Hash, MessageCircle, User, Volume2 } from 'lucide-vue-next'
import UnreadBadge from '@/components/ui/UnreadBadge.vue'
import { useSharedHighlight, PALETTE } from '@/motion'
import { tabName, type TabBadges } from '@/composables/phoneTabs'
import type { MobileTab } from '@/composables/useMobileNav'

const props = defineProps<{ tab: MobileTab; badges: TabBadges }>()
const emit = defineEmits<{ select: [MobileTab] }>()

const TABS = [
  { id: 'chats', label: 'Chats', icon: MessageCircle },
  { id: 'servers', label: 'Servers', icon: Hash },
  { id: 'voice', label: 'Voice', icon: Volume2 },
  { id: 'you', label: 'You', icon: User },
] as const

const count = (id: MobileTab): number => (id === 'you' ? 0 : props.badges[id])

const nav = ref<HTMLElement | null>(null)
const pill = useSharedHighlight(nav, '.ptb-slot', { hover: false, spring: PALETTE.tabs })
const slot = () => nav.value?.querySelector<HTMLElement>('.ptb-tab[aria-current="page"] .ptb-slot')

/** Put the pill where it belongs without a glide. */
const place = () => { const at = slot(); if (at) pill.jump(at) }
watch(() => props.tab, () => { const at = slot(); if (at) pill.to(at) }, { flush: 'post' })

const tell = () => {
  const tall = nav.value?.offsetHeight ?? 0
  // 0 is a bar put away for the keyboard: it keeps the height it had.
  if (tall) document.documentElement.style.setProperty('--tabbar-h', `${tall}px`)
}

// A new width moves every column. A bar that was hidden reports 0 and then its
// width again, which covers a tab changed meanwhile.
let width = 0
let sizes: ResizeObserver | null = null
onMounted(() => {
  void nextTick(() => { tell(); place() })
  if (typeof ResizeObserver === 'undefined') return
  sizes = new ResizeObserver(() => {
    tell()
    const now = nav.value?.offsetWidth ?? 0
    if (now === width) return
    width = now
    if (now) place()
  })
  // The safe area is padding, which the content box never shows.
  sizes.observe(nav.value!, { box: 'border-box' })
})
onBeforeUnmount(() => {
  sizes?.disconnect()
  sizes = null
  document.documentElement.style.removeProperty('--tabbar-h')
})
</script>

<template>
  <nav ref="nav" class="ptb" aria-label="Main">
    <button
      v-for="t in TABS" :key="t.id" type="button" class="ptb-tab"
      :aria-current="t.id === props.tab ? 'page' : undefined"
      :aria-label="tabName(t.id, count(t.id))" @click="emit('select', t.id)"
    >
      <span class="ptb-slot" aria-hidden="true" />
      <span v-press="0.94" class="ptb-press">
        <span class="ptb-icon">
          <component :is="t.icon" :size="22" aria-hidden="true" />
          <span class="ptb-badge" :class="{ voice: t.id === 'voice' }" aria-hidden="true">
            <UnreadBadge :count="count(t.id)" :cap="99" ring="var(--bg-floor)" />
          </span>
        </span>
        <span class="ptb-label" aria-hidden="true">{{ t.label }}</span>
      </span>
    </button>
  </nav>
</template>

<style scoped>
/* minmax(0, ...): a long word at a large text size cannot widen its column. */
.ptb {
  --hl-bg: var(--active-bg);
  --hl-radius: var(--edge-pill);
  position: relative; box-sizing: border-box; flex-shrink: 0;
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
  min-height: calc(60px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background: var(--bg-floor);
  border-top: 1px solid var(--divider);
  -webkit-user-select: none; user-select: none;
}

.ptb-tab {
  display: flex; flex-direction: column;
  position: relative; min-width: 0; padding: 0; border: 0; border-radius: 0;
  background: none; color: var(--text-3); font: inherit; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
/* The bar ends at the screen's edge, so the focus ring goes inside. */
.ptb-tab:focus-visible { outline-offset: -2px !important; }
.ptb-tab[aria-current="page"] { color: var(--text-strong); }

/* Where the pill goes: exactly behind the icon box. */
.ptb-slot { position: absolute; top: 6px; left: 50%; margin-left: -28px; width: 56px; height: 28px; }

/* Fills the button, so a press anywhere on it lands here. In the flow, so
   that a taller label makes a taller bar: 59px and the line above are 60. */
.ptb-press {
  position: relative; z-index: 1; flex: 1; box-sizing: border-box;
  width: 100%; min-width: 0; min-height: 59px;
  display: flex; flex-direction: column; align-items: center; gap: 3px;
  padding: 6px 0 4px;
}
.ptb-icon { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 56px; height: 28px; }
/* Pinned at the left, so "99+" grows away from the icon. */
.ptb-badge { position: absolute; top: -4px; left: 35px; display: flex; }
/* Voice counts people, not things to read: green. White on --green is under
   3 to 1, so it is the deeper green and its own ink (4.94 to 1, every theme). */
.ptb-badge.voice { --badge-bg: var(--green-deep); --badge-ink: var(--text-on-green-deep); }

.ptb-label {
  flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: min(12px, 3.4vw); line-height: 1.2; font-weight: 500;
}
.ptb-tab[aria-current="page"] .ptb-label { font-weight: 600; }
</style>
