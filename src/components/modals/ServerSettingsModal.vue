<script setup lang="ts">
/**
 * Server Settings — the shell.
 *
 * Full-screen, matching the user Settings modal rather than the small
 * EditChannelModal card. Server settings and user settings are the same KIND
 * of surface — a grouped nav down the left, one page at a time on the right —
 * so they should feel the same. The reference screenshots do this too.
 *
 * Only sections with a screen behind them are listed (see `visibleNav`). The
 * rest stay in NAV with `ready: false` so they can come back, but are not shown:
 * a row that opens a page saying "not built yet" reads as a developer's note,
 * which is what the phone audit found. Nothing here pretends to work, which was
 * the whole problem with the "1 device" row and the video button.
 */
import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { X, Trash2, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { useApi, type WireServer } from '@/composables/useApi'
import { useAuth } from '@/composables/useAuth'
import { useViewport } from '@/composables/useViewport'
import { useServers } from '@/composables/useServers'
import { useSharedHighlight, pageOut, pageIn, travelDirection } from '@/motion'
import { menu } from '@/composables/useContextMenu'
import ServerProfilePage from '../settings/server/ServerProfilePage.vue'
import RolesPage from '../settings/server/RolesPage.vue'
import MembersPage from '../settings/server/MembersPage.vue'
import MusicPage from '../settings/server/MusicPage.vue'
import '@/styles/settingsShared.css'

const props = defineProps<{ serverId: string }>()
const emit = defineEmits<{ close: []; toast: [msg: string] }>()

const { getServerDetail } = useApi()
const { user } = useAuth()
const { isMobile } = useViewport()
const { canInServer } = useServers()

const server = ref<WireServer | null>(null)
const isOwner = computed(() => !!server.value && !!user.value && server.value.owner === user.value.id)

/**
 * `ready: false` means the screen has no backend yet, so the nav does not list it.
 *
 * The list is deliberately NOT a copy of the reference. Server Tag, Boost
 * Perks, Engagement, App Directory, Enable Community, Server Template, AutoMod
 * and Integrations are Discord *platform* features — Nitro monetisation, their
 * bot marketplace, their moderation service. Cloning the chrome without the
 * thing behind it is how you get a settings screen full of rows that do
 * nothing, which is what this whole pass has been removing.
 */
const NAV: { label?: string; items: { id: string; label: string; ready: boolean }[] }[] = [
  { items: [
    { id: 'profile', label: 'Server Profile', ready: true },
    { id: 'access',  label: 'Access',         ready: false },
  ] },
  { label: 'Expression', items: [
    { id: 'emoji',      label: 'Emoji',      ready: false },
    { id: 'stickers',   label: 'Stickers',   ready: false },
    { id: 'soundboard', label: 'Soundboard', ready: false },
    { id: 'music',      label: 'Music',      ready: true },
  ] },
  { label: 'People', items: [
    { id: 'members', label: 'Members', ready: true },
    { id: 'roles',   label: 'Roles',   ready: true },
    { id: 'invites', label: 'Invites', ready: false },
  ] },
  { label: 'Moderation', items: [
    { id: 'audit', label: 'Audit Log', ready: false },
    { id: 'bans',  label: 'Bans',      ready: false },
  ] },
]

/**
 * What the nav lists. A section with no screen behind it is not offered: a row
 * that opens a page saying "not built yet" is a note to the developers, not
 * something for the person who opened settings to read. The entries stay in NAV
 * with `ready: false`, so turning one on later is a one-word change, and a group
 * whose entries are all unbuilt disappears with them rather than leaving its
 * heading over nothing.
 */
/** Pages that need more than being a member. Music is Manage Server. */
const allowed = (id: string) => id !== 'music' || canInServer(props.serverId, 'ManageServer')
const visibleNav = computed(() =>
  NAV.map(g => ({ ...g, items: g.items.filter(i => i.ready && allowed(i.id)) })).filter(g => g.items.length))

/**
 * Deleting a server has no page here yet — it lives in the server's own menu,
 * behind a confirm. Flip this when the page exists and the row comes back.
 */
const DELETE_PAGE_READY = false

const page = ref('profile')
const currentLabel = computed(() =>
  page.value === 'delete' ? 'Delete Server'
    : NAV.flatMap(g => g.items).find(i => i.id === page.value)?.label ?? '')

/** On a phone the nav is a screen of its own, pushed aside by the detail. */
const mobileDetail = ref(false)
watch(isMobile, m => { if (!m) mobileDetail.value = false })
const selectPage = (id: string) => {
  page.value = id
  if (isMobile.value) mobileDetail.value = true
}

/*
 * The same navigation as User Settings (owner-approved N-09): one surface
 * glides to the page you picked, and the page swaps through src/motion/pages.
 * On a phone the page is pushed (N-10), so the swap does not run there; the
 * list keeps showing which page is open, as it did.
 */
const navEl = ref<HTMLElement | null>(null)
const navHl = useSharedHighlight(navEl, '.sv-navitem', { hover: false })
watch([page, navEl], () => nextTick(() => {
  const item = navEl.value?.querySelector('.sv-navitem.active')
  if (item) navHl.to(item)
}), { flush: 'post' })
const navOrder = computed(() => [...visibleNav.value.flatMap(g => g.items.map(i => i.id)), 'delete'])
let pageFrom = page.value
watch(page, (_to, from) => { pageFrom = from }, { flush: 'pre' })
const onPageLeave = (el: Element, done: () => void) => {
  if (isMobile.value) { done(); return }
  pageOut(el as HTMLElement).finished.then(done, done)
}
const onPageEnter = (el: Element, done: () => void) => {
  if (isMobile.value) { done(); return }
  pageIn(el as HTMLElement, travelDirection(navOrder.value, pageFrom, page.value)).finished.then(done, done)
}

onMounted(async () => {
  try { server.value = (await getServerDetail(props.serverId)).server }
  catch { emit('toast', 'Could not load this server'); emit('close') }
})

// Esc closes, matching the reference's own "ESC" affordance beside the X. On a
// phone it first backs out of the detail, because that is the screen you are
// actually looking at.
//
// An open context menu (the Members page's Roles tick list) keeps its own
// Escape: that press closes the menu, not Server Settings under it.
//
// The guard cannot rely on seeing the menu open or the press marked handled:
// ChatApp's Escape handler listens on `document`, which runs before any window
// listener, and it used to close the menu without marking the press — so by
// the time this ran the menu was already gone and Settings closed under it
// (found in a real browser). A capture listener on window runs before all of
// them, so it records whether a menu was open when the press STARTED, which
// holds whatever order the others run in.
let menuWasOpen = false
const onKeyCapture = (e: KeyboardEvent) => {
  if (e.key === 'Escape') menuWasOpen = menu.open
}
const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return
  if (e.defaultPrevented || menuWasOpen || menu.open) return
  if (isMobile.value && mobileDetail.value) { mobileDetail.value = false; return }
  emit('close')
}
onMounted(() => {
  window.addEventListener('keydown', onKeyCapture, true)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyCapture, true)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <Teleport to="body">
    <div class="sv-overlay" data-overlay>
      <div class="sv" :class="{ mobile: isMobile, 'm-detail': mobileDetail }">

        <!-- ── Nav ── -->
        <nav class="sv-nav" :inert="isMobile && mobileDetail ? true : undefined">
          <!-- On a phone the list is a screen of its own, so it carries its own
               title and a way out, the same as the user-settings list does. -->
          <div v-if="isMobile" class="sv-mhead">
            <h2 class="sv-mhead-title">Server settings</h2>
            <button class="sv-mhead-btn" aria-label="Close server settings" @click="emit('close')">
              <X :size="22" :stroke-width="1.5" />
            </button>
          </div>
          <div ref="navEl" class="sv-nav-inner">
            <div class="sv-servername">{{ server?.name ?? '—' }}</div>

            <template v-for="(group, gi) in visibleNav" :key="gi">
              <div v-if="group.label" class="sv-navgroup">{{ group.label }}</div>
              <button
                v-for="item in group.items" :key="item.id"
                class="sv-navitem"
                :class="{ active: page === item.id }"
                @click="selectPage(item.id)"
              >
                <span class="sv-navitem-label">{{ item.label }}</span>
                <!-- A chevron says "this opens a screen". -->
                <ChevronRight v-if="isMobile" class="sv-navitem-chev" :size="14" :stroke-width="2.25" />
              </button>
            </template>

            <template v-if="isOwner && DELETE_PAGE_READY">
              <div class="sv-navsep" />
              <button
                class="sv-navitem danger"
                :class="{ active: page === 'delete' }"
                @click="selectPage('delete')"
              >
                <span class="sv-navitem-label">Delete Server</span>
                <Trash2 :size="14" :stroke-width="2" />
              </button>
            </template>
          </div>
        </nav>

        <!-- ── Content ── -->
        <main class="sv-main" :inert="isMobile && !mobileDetail ? true : undefined">
          <!-- On a phone the detail is its own screen: the section's name, a back
               arrow to the list and a close, as in user settings. -->
          <div v-if="isMobile" class="sv-mhead sv-mhead-detail">
            <button class="sv-mhead-btn" aria-label="Back to server settings" @click="mobileDetail = false">
              <ChevronLeft :size="22" :stroke-width="2.25" />
            </button>
            <h2 class="sv-mhead-title">{{ currentLabel }}</h2>
            <button class="sv-mhead-btn" aria-label="Close server settings" @click="emit('close')">
              <X :size="22" :stroke-width="1.5" />
            </button>
          </div>

          <div class="sv-scroll">
            <!-- Only the page being viewed is mounted; a settings surface with
                 ten pages should not build ten of them to show one. -->
            <Transition :css="false" @enter="onPageEnter" @leave="onPageLeave">
              <ServerProfilePage
                v-if="page === 'profile' && server"
                key="profile"
                :server="server"
                :is-owner="isOwner"
                @toast="m => emit('toast', m)"
              />
              <RolesPage
                v-else-if="page === 'roles'"
                key="roles"
                :server-id="serverId"
                :is-owner="isOwner"
                @toast="m => emit('toast', m)"
              />
              <MembersPage
                v-else-if="page === 'members'"
                key="members"
                :server-id="serverId"
                :is-owner="isOwner"
                @toast="m => emit('toast', m)"
              />
              <MusicPage
                v-else-if="page === 'music' && server && allowed('music')"
                key="music"
                :server-id="serverId"
                :server="server"
                @toast="m => emit('toast', m)"
              />
              <!-- The profile page describes a server that getServerDetail has not
                   returned yet. Until it does there is nothing true to show; a
                   failed load toasts and closes, so this never sticks. -->
              <div v-else key="loading" aria-busy="true" />
            </Transition>
          </div>
        </main>

        <!-- Matches the reference: a circled X with ESC underneath, outside the
             content column so it never collides with a scrolling page. -->
        <button v-if="!isMobile" class="sv-close" aria-label="Close settings" @click="emit('close')">
          <span class="sv-close-x"><X :size="18" :stroke-width="2" /></span>
          <span class="sv-close-esc">ESC</span>
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sv-overlay {
  position: fixed; inset: 0; z-index: 1000;
  background: var(--bg-raised);
}
.sv { display: flex; height: 100%; width: 100%; position: relative; }

/* ── Nav ── */
/* The rail is darker than the page, which is the app's own depth model:
   chrome recedes, content sits forward. Right-aligned inner column so the nav
   hugs the content rather than floating in a wide empty gutter. */
.sv-nav {
  width: 268px; flex-shrink: 0;
  background: var(--bg-floor);
  overflow: hidden auto;
  display: flex; justify-content: flex-end;
}
.sv-nav-inner { width: 218px; padding: 60px 12px 40px 0; display: flex; flex-direction: column; gap: 2px; }
/* The selected page's fill is one surface (useSharedHighlight) that glides
   between rows; rows keep only their colour and sit above it. */
.sv-nav-inner { --hl-bg: var(--hover-strong); }

.sv-servername {
  font-size: 12px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-3); padding: 0 10px 8px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sv-navgroup {
  font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--text-3); padding: 16px 10px 6px;
}
.sv-navitem {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 8px;
  width: 100%; padding: 8px 10px; border-radius: var(--edge-md);
  font-size: 15px; font-weight: 500; color: var(--text-2); text-align: left;
  background: none; border: none; cursor: pointer; font-family: inherit;
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.sv-navitem-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sv-navitem:hover { background: var(--hover); color: var(--text-strong); }
.sv-navitem:active { transform: scale(.99); }
/* Never an accent fill (DESIGN.md's anti-patterns name it). The neutral fill
   is the shared surface. */
.sv-navitem.active { color: var(--text-strong); }
.sv-navitem.danger { color: var(--danger-text); }
.sv-navitem.danger:hover { background: rgba(var(--danger-rgb), .12); color: var(--danger-text); }
.sv-navsep { height: 1px; background: var(--divider); margin: 12px 10px; }

/* ── Content ── */
.sv-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
/* The right padding is a gutter for the close button, which is positioned
   over this area. Without it the X lands on top of whatever sits at the top
   right of a page — on Server Profile that is the preview card. */
.sv-scroll { flex: 1; overflow: hidden auto; padding: 60px 104px 80px 40px; position: relative; }
/* Wide enough for a form column with a sidebar beside it. 740 was a reading
   measure, which is the right number for a page of prose and the wrong one
   here: it squeezed the form to 400px and left 350px of the window empty.
   Individual pages set their own text measure inside this. */
.sv-scroll > * { max-width: 940px; }

/*
 * Page switch: src/motion/pages (owner-approved N-09). The old page leaves the
 * flow and fades into a soft blur while the new one slides in from the
 * direction you moved, so .sv-scroll is the offset parent (position above).
 */

/* ── Close ── */
.sv-close {
  position: absolute; top: 60px; right: 40px;
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  background: none; border: none; cursor: pointer; color: var(--text-3);
  transition: color var(--dur-1) var(--ease-out);
}
.sv-close-x {
  width: 36px; height: 36px; border-radius: 50%;
  border: 2px solid currentColor;
  display: flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
.sv-close-esc { font-size: 11px; font-weight: 700; letter-spacing: .4px; }
.sv-close:hover { color: var(--text-strong); }
.sv-close:hover .sv-close-x { background: var(--hover); }
.sv-close:active .sv-close-x { transform: scale(.94); }

/* ── Phone: two screens, the nav pushed aside by the detail ── */
@media (max-width: 768px) {
  /* Below the connection strip, which is pinned over the top edge and publishes
     its height as --conn-h while it is up (see SettingsModal). That height
     already includes the status-bar inset, so the header drops its own while
     the strip is showing. */
  .sv-overlay {
    top: var(--conn-h, 0px);
    --sv-top-inset: max(0px, env(safe-area-inset-top) - var(--conn-h, 0px));
  }
  .sv { overflow: hidden; }
  .sv-nav, .sv-main {
    position: absolute; inset: 0; width: 100%;
    /* Going back: 240ms on the house curve (owner-approved N-10). */
    transition: transform var(--dur-3) var(--ease-out), box-shadow var(--dur-3) var(--ease-out);
  }
  /* A column, so the header sits above the list and sticks while it scrolls. */
  .sv-nav { z-index: 1; flex-direction: column; justify-content: flex-start; align-items: stretch; }
  .sv-nav-inner { width: 100%; padding: 8px 12px 40px; }
  .sv-main { z-index: 2; transform: translate3d(100%, 0, 0); background: var(--bg-raised); }
  /* A push, the same as User Settings (owner-approved N-10): the page pushes
     the list fully out on the page spring. */
  .sv.m-detail .sv-nav { transform: translate3d(-100%, 0, 0); }
  .sv.m-detail .sv-main { transform: translate3d(0, 0, 0); box-shadow: var(--shadow-drawer); }
  .sv.m-detail .sv-nav, .sv.m-detail .sv-main { transition: transform var(--spring-page-dur) var(--spring-page), box-shadow var(--spring-page-dur) var(--spring-page); }
  .sv-navitem { min-height: 48px; font-size: 15px; }
  .sv-navitem-chev { color: var(--icon); flex-shrink: 0; }
  /* Highlighting the "current" row is desktop grammar — both panes are on screen
     there. In a stack you are on the list or on the page, so a permanently lit
     row reads as a stuck selection (user settings drops it the same way). */
  .sv-navitem.active { background: none; box-shadow: none; color: var(--text-2); }
  .sv-nav-inner :deep(.shared-hl) { display: none; }
  .sv-scroll { padding: 16px 16px 60px; max-width: none; overflow-x: clip; }
  .sv-scroll > * { max-width: none; }

  /* The same header as the user-settings stack: title, close, and on a section a
     back arrow. 56px under the status bar, sticky so it survives a long page. */
  .sv-mhead {
    position: sticky; top: 0; z-index: 5; flex: none;
    display: flex; align-items: center; gap: 4px;
    padding: var(--sv-top-inset, env(safe-area-inset-top)) 8px 0;
    min-height: calc(56px + var(--sv-top-inset, env(safe-area-inset-top)));
    background: var(--bg-floor);
    border-bottom: 1px solid var(--border);
  }
  .sv-mhead-detail { background: var(--bg-raised); }
  .sv-mhead-title {
    flex: 1; margin: 0; text-align: center;
    font-size: 17px; font-weight: 700; letter-spacing: -0.01em; color: var(--text-strong);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  /* The list screen has no back arrow, so a centred title would sit off-centre
     against a lone close button — left-aligned is the honest version. */
  .sv-nav .sv-mhead-title { text-align: left; padding-left: 8px; }
  .sv-mhead-btn {
    display: flex; align-items: center; justify-content: center;
    min-width: 44px; min-height: 44px; flex-shrink: 0;
    background: none; border: none; cursor: pointer;
    color: var(--text-2); border-radius: var(--edge-lg);
  }
  .sv-mhead-btn:active { background: var(--hover); color: var(--text-strong); }
}
@media (max-width: 768px) and (prefers-reduced-motion: reduce) {
  .sv-nav, .sv-main, .sv.m-detail .sv-nav, .sv.m-detail .sv-main { transition: none; }
}
</style>
