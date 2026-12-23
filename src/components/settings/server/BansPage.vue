<script setup lang="ts">
/**
 * Server Settings → Bans.
 *
 * Everyone banned from this server, newest first, with a search box. Opening a
 * row shows the reason and the one action, Revoke Ban. Revoking lifts the ban
 * only; the person is not added back and needs a new invite.
 *
 * Two things the Server Settings shell makes easy to get wrong:
 *  - It is its own Teleport overlay at z-index 1000, so the Revoke dialog has
 *    to stack above it (ModalBase's `z`), not merely be later in the DOM.
 *  - It listens for Escape on window. ModalBase stops Escape at its own
 *    element, so with focus inside the dialog (it takes focus on open) Escape
 *    closes the dialog and Server Settings stays open.
 *
 * A moderator can lose Ban Members while this page is open. The next request
 * answers 403 and the page says so, instead of showing an empty list or
 * failing silently.
 */
import { ref, computed, onMounted } from 'vue'
import { Search } from 'lucide-vue-next'
import { useApi, type WireBan } from '@/composables/useApi'
import Avatar from '@/components/ui/Avatar.vue'
import ModalBase from '@/components/modals/ModalBase.vue'
import { avatarFor } from '@/composables/useAvatar'
import { useBusyFocus } from '@/composables/busyFocus'
import '@/styles/settingsShared.css'

const props = defineProps<{ serverId: string }>()
const emit = defineEmits<{ toast: [msg: string] }>()
const { getServerBansApi, unbanServerMember } = useApi()

const NO_PERMISSION = 'You no longer have permission to view bans.'

const bans = ref<WireBan[]>([])
const loading = ref(true)
const error = ref('')
const query = ref('')

const load = async () => {
  loading.value = true
  error.value = ''
  try {
    bans.value = (await getServerBansApi(props.serverId)).bans
  } catch (e: any) {
    error.value = e?.status === 403 ? NO_PERMISSION : (e?.message || 'Could not load the bans')
  } finally {
    loading.value = false
  }
}
onMounted(load)

const nameOf = (b: WireBan) => b.user.displayName || b.user.username

/** Name or username, case-insensitive. The server already sorts newest first. */
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return bans.value
  return bans.value.filter(b =>
    b.user.username.toLowerCase().includes(q) || (b.user.displayName ?? '').toLowerCase().includes(q))
})

const open = ref<WireBan | null>(null)
const revoking = ref(false)
const revokeBtn = ref<HTMLButtonElement | null>(null)
useBusyFocus(() => revoking.value, revokeBtn)
const dialog = ref<InstanceType<typeof ModalBase> | null>(null)

const revoke = async () => {
  const b = open.value
  if (!b || revoking.value) return
  revoking.value = true
  try {
    await unbanServerMember(props.serverId, b.user.id)
    bans.value = bans.value.filter(x => x.user.id !== b.user.id)
    emit('toast', `${nameOf(b)} was unbanned`)
    open.value = null
  } catch (e: any) {
    if (e?.status === 403) { error.value = NO_PERMISSION; open.value = null }
    else emit('toast', e?.message || 'Could not revoke the ban')
  } finally {
    revoking.value = false
  }
}
</script>

<template>
  <div class="bn-page">
    <h1 class="st-page-title">Bans</h1>
    <p class="st-page-sub">People banned from this server can't rejoin until the ban is revoked.</p>

    <p v-if="error" class="empty bn-error" role="alert">{{ error }}</p>

    <template v-else>
      <label class="bn-search">
        <Search :size="14" :stroke-width="1.5" aria-hidden="true" />
        <input v-model="query" type="text" aria-label="Search bans" placeholder="Search by name or username" />
      </label>

      <p v-if="loading" class="empty" aria-busy="true">Loading…</p>
      <p v-else-if="!bans.length" class="empty">No bans</p>
      <p v-else-if="!shown.length" class="empty">No one matches “{{ query.trim() }}”</p>

      <ul v-else class="bn-list">
        <li v-for="b in shown" :key="b.user.id">
          <button class="bn-row" @click="open = b">
            <Avatar class="bn-av" :size="32" :src="b.user.avatar || avatarFor(b.user.username)" alt="" still :crop="b.user.avatarCrop ?? undefined" />
            <span class="bn-name">{{ nameOf(b) }}</span>
            <span class="bn-user">{{ b.user.username }}</span>
          </button>
        </li>
      </ul>
    </template>

    <ModalBase v-if="open" ref="dialog" width="440px" :z="1100" @close="open = null">
      <div class="bn-dlg">
        <h3 class="bn-dlg-title">{{ nameOf(open) }}</h3>
        <p class="bn-dlg-user">{{ open.user.username }}</p>
        <div class="st-label">Reason</div>
        <p class="bn-dlg-reason">{{ open.reason || 'No reason given' }}</p>
        <div class="bn-dlg-foot">
          <button class="st-btn bn-btn" :disabled="revoking" @click="dialog?.requestClose()">Cancel</button>
          <button ref="revokeBtn" class="st-btn st-btn--danger-solid bn-btn" :disabled="revoking" @click="revoke">
            {{ revoking ? 'Working…' : 'Revoke Ban' }}
          </button>
        </div>
      </div>
    </ModalBase>
  </div>
</template>

<style scoped>
.bn-search {
  display: flex; align-items: center; gap: 8px;
  min-height: 44px; padding: 0 12px; margin-bottom: 14px;
  background: var(--bg-input); border-radius: var(--edge-md); color: var(--text-3);
}
.bn-search input {
  flex: 1; min-width: 0; background: none; border: none; outline: none;
  font-size: 14px; font-family: inherit; color: var(--text-1);
}
.bn-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.bn-row {
  display: flex; align-items: center; gap: 10px; width: 100%;
  min-height: 44px; padding: 6px 10px; border-radius: var(--edge-md);
  background: none; border: none; cursor: pointer; font-family: inherit; text-align: left;
  color: var(--text-1); transition: background var(--dur-1) var(--ease-out);
}
.bn-row:hover { background: var(--hover); }
.bn-av { width: 32px; height: 32px; flex: none; border-radius: 50%; overflow: hidden; }
.bn-name { font-size: 15px; font-weight: 600; color: var(--text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bn-user { font-size: 13px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bn-error { color: var(--danger-text); }

/* A long reason scrolls here, so Revoke Ban is never pushed off the end. */
.bn-dlg { min-height: 0; overflow-y: auto; padding: 20px; font-family: var(--font-ui); }
.bn-dlg-title { font-size: 18px; font-weight: 700; color: var(--text-strong); overflow-wrap: anywhere; }
.bn-dlg-user { font-size: 13px; color: var(--text-3); margin: 2px 0 16px; overflow-wrap: anywhere; }
.bn-dlg-reason { font-size: 14px; line-height: 1.5; color: var(--text-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.bn-dlg-foot { display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px; }
.bn-btn { min-height: 44px; }
/* 16px: below it, iOS zooms the page into the field. */
@media (max-width: 768px) { .bn-search input { font-size: 16px; } }
</style>
