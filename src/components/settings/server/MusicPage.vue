<script setup lang="ts">
/**
 * Server Settings → Music (screen I).
 *
 * Needs Manage Server: the modal only lists this page for people who hold it,
 * and the server checks again. Every change saves at once, as the whole music
 * object, the way the Roles page saves. A refused value (400) keeps what was
 * typed and shows the server's own message under the row.
 *
 * Autoplay is shown only where there is a private music db to play from.
 */
import { reactive, ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { Minus, Plus, Info, TriangleAlert } from 'lucide-vue-next'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import RollingNumber from '@/components/ui/RollingNumber.vue'
import { useApi, type WireServer, type WireMusicSettings } from '@/composables/useApi'
import { useServers, sameAccount } from '@/composables/useServers'
import { musicSources, loadMusicSources } from '@/composables/useMusicLibrary'
import { useSharedHighlight } from '@/motion'
import {
  PER_PERSON_MIN, PER_PERSON_MAX, stepPerPerson, musicPatchBody, createDeferredSave,
} from './musicSettingsForm'
import '@/styles/settingsShared.css'

const props = defineProps<{ serverId: string; server: WireServer }>()
const emit = defineEmits<{ toast: [msg: string] }>()

const { updateServerApi } = useApi()
const { upsertServer } = useServers()

const form = reactive<WireMusicSettings>({ ...props.server.music })
const error = ref('')
// Asked here, not in `send`: closing the app sends too, after the stores were reset.
const still = sameAccount()

let ticket = 0

/** Sends the whole object. The newest request decides what is shown. */
const send = async () => {
  const mine = ++ticket
  try {
    const res = await updateServerApi(props.serverId, musicPatchBody({ ...form }, {}))
    if (mine !== ticket || !still()) return
    error.value = ''
    upsertServer(res.server)
  } catch (e: any) {
    if (mine !== ticket) return
    // The edited values stay on screen so they can be corrected.
    error.value = e?.message || 'That change did not save'
    emit('toast', error.value)
  }
}

const deferred = createDeferredSave(send)
// Closing the page sends what is still waiting; the screen already showed it.
onBeforeUnmount(() => deferred.flush())

const change = (patch: Partial<WireMusicSettings>, delay = 0) => {
  Object.assign(form, patch)
  deferred.schedule(delay)
}

// One surface glides to the radio under the pointer (mouse only).
const radiosEl = ref<HTMLElement | null>(null)
useSharedHighlight(radiosEl, '.mp-radio')

/**
 * Where songs come from, as the instance says it. Not knowing (a server too old
 * to say, or a request that failed) reads as the plain one: no private music db.
 */
onMounted(() => { void loadMusicSources() })
const sourcesState = computed<'ready' | 'unavailable' | 'none'>(() => {
  const c = musicSources.value?.catalog
  return c === 'ready' ? 'ready' : c === 'unavailable' ? 'unavailable' : 'none'
})
const SOURCES_SAY = {
  ready: "Songs come from what people upload, links they paste and this server's private music db.",
  unavailable: "The private music db isn't available on this server right now.",
  none: 'Songs come from what people upload and links they paste.',
}

const stepper = (dir: 1 | -1) => change({ perPerson: stepPerPerson(form.perPerson, dir) }, 400)
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'ArrowUp') { e.preventDefault(); stepper(1) }
  else if (e.key === 'ArrowDown') { e.preventDefault(); stepper(-1) }
}

const CONTROL: { id: WireMusicSettings['control']; label: string }[] = [
  { id: 'listeners', label: 'People listening to it' },
  { id: 'call', label: 'Everyone in the call' },
]
</script>

<template>
  <div class="mp">
    <h1 class="st-page-title">Music</h1>
    <p class="st-page-sub">Per-server rules for music channels.</p>

    <h2 class="st-section">Playing</h2>
    <div v-if="sourcesState !== 'none'" class="st-row">
      <div class="st-row-text">
        <span class="st-row-title">Autoplay</span>
        <span class="st-row-sub">New music channels keep playing songs like the last ones when their queue runs out.</span>
      </div>
      <ToggleSwitch :model-value="form.autoplay" label="Autoplay" @update:model-value="v => change({ autoplay: v })" />
    </div>
    <div class="st-row">
      <div class="st-row-text">
        <span class="st-row-title">Take turns</span>
        <span class="st-row-sub">Songs alternate between the people who added them. Play next and dragging still win.</span>
      </div>
      <ToggleSwitch :model-value="form.takeTurns" label="Take turns" @update:model-value="v => change({ takeTurns: v })" />
    </div>
    <div class="st-row">
      <div class="st-row-text">
        <span id="mp-pp" class="st-row-title">Songs per person</span>
        <span class="st-row-sub">How many songs one person can have waiting in a channel.</span>
      </div>
      <div
        class="mp-step" role="spinbutton" tabindex="0" aria-labelledby="mp-pp"
        :aria-valuenow="form.perPerson" :aria-valuemin="PER_PERSON_MIN" :aria-valuemax="PER_PERSON_MAX"
        @keydown="onKey"
      >
        <button v-press="0.94" type="button" class="mp-step-btn" tabindex="-1" aria-label="One fewer"
          :disabled="form.perPerson <= PER_PERSON_MIN" @click="stepper(-1)">
          <Minus :size="14" :stroke-width="2.25" />
        </button>
        <span class="mp-step-val"><RollingNumber :value="form.perPerson" /></span>
        <button v-press="0.94" type="button" class="mp-step-btn" tabindex="-1" aria-label="One more"
          :disabled="form.perPerson >= PER_PERSON_MAX" @click="stepper(1)">
          <Plus :size="14" :stroke-width="2.25" />
        </button>
      </div>
    </div>

    <h2 class="st-section">Control</h2>
    <div class="st-row mp-control">
      <div class="st-row-text">
        <span id="mp-ctl" class="st-row-title">Who can change a channel</span>
        <span class="st-row-sub">Skip, add, reorder, shuffle and close. People with Manage music always can.</span>
        <div ref="radiosEl" class="mp-radios" role="radiogroup" aria-labelledby="mp-ctl">
          <button
            v-for="c in CONTROL" :key="c.id" type="button"
            class="mp-radio" :class="{ on: form.control === c.id }"
            role="radio" :aria-checked="form.control === c.id"
            @click="change({ control: c.id })"
          >
            <span class="mp-radio-dot" aria-hidden="true" />{{ c.label }}
          </button>
        </div>
      </div>
    </div>
    <div class="st-row">
      <div class="st-row-text">
        <span class="st-row-title">Vote to skip</span>
        <span class="st-row-sub">With three or more listening, a skip needs half of them. Whoever added the song can always skip it.</span>
      </div>
      <ToggleSwitch :model-value="form.voteSkip" label="Vote to skip" @update:model-value="v => change({ voteSkip: v })" />
    </div>

    <p v-if="error" class="mp-error" role="alert">{{ error }}</p>

    <h2 class="st-section">Where songs come from</h2>
    <div class="mp-note">
      <TriangleAlert v-if="sourcesState === 'unavailable'" :size="15" :stroke-width="2" class="mp-note-ic warn" />
      <Info v-else :size="15" :stroke-width="2" class="mp-note-ic" />
      <span>{{ SOURCES_SAY[sourcesState] }} The person who runs this Skycord chooses the sources; they can't be changed here.</span>
    </div>
  </div>
</template>

<style scoped>
.mp-control { align-items: flex-start; }
.mp-step { display: inline-flex; align-items: center; gap: 4px; border-radius: var(--edge-md); outline: none; }
.mp-step:focus-visible { box-shadow: 0 0 0 2px var(--accent); }
.mp-step-btn {
  width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;
  border: none; background: none; cursor: pointer; border-radius: var(--edge-md);
  color: var(--text-2);
  transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.mp-step-btn:hover:not(:disabled) { background: var(--hover); color: var(--text-strong); }
.mp-step-btn:disabled { opacity: .4; cursor: default; }
.mp-step-val {
  min-width: 32px; text-align: center; font-size: 15px; font-weight: 700;
  color: var(--text-strong); display: inline-flex; justify-content: center;
}
.mp-radios {
  display: flex; flex-direction: column; gap: 2px; margin-top: 12px;
  background: var(--bg-panel); border-radius: var(--edge-lg); padding: 6px;
  --hl-bg: var(--hover); --hl-radius: var(--edge-md);
}
.mp-radio {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 10px; width: 100%;
  padding: 10px 12px; border: none; background: none; cursor: pointer;
  border-radius: var(--edge-md); font: inherit; font-size: 14px; font-weight: 500;
  color: var(--text-1); text-align: left;
}
.mp-radio-dot {
  width: 16px; height: 16px; flex: none; border-radius: 50%;
  border: 2px solid var(--text-3);
  transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
}
/* The dot is an inset ring, so the fill is not an accent background. */
.mp-radio.on .mp-radio-dot {
  border-color: var(--accent);
  box-shadow: inset 0 0 0 2px var(--bg-panel), inset 0 0 0 8px var(--accent);
}
.mp-error { margin-top: 12px; font-size: 13px; color: var(--danger-text); }
.mp-note {
  display: flex; gap: 10px; align-items: flex-start; padding: 14px 16px;
  border: 1px solid var(--border); border-radius: var(--edge-lg);
  font-size: 14px; line-height: 1.5; color: var(--text-2);
}
.mp-note-ic { flex: none; margin-top: 3px; color: var(--accent); }
.mp-note-ic.warn { color: var(--warning-text); }
@media (prefers-reduced-motion: reduce) {
  .mp-step-btn, .mp-radio, .mp-radio-dot { transition: none; }
}
</style>
