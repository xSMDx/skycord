<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { ChevronRight, Check, Settings } from 'lucide-vue-next'
import { Track } from 'livekit-client'
import CallFlyout from './CallFlyout.vue'
import { useCallDevices } from '@/composables/useCallDevices'
import { useVoiceSettings } from '@/composables/useVoiceSettings'
import { useVoice } from '@/composables/useVoice'
import { useSelfAudio } from '@/composables/useSelfAudio'
import { getRoom } from '@/composables/voiceRoom'

// The call bar shows everything in one menu; the user panel splits it, because
// it has a separate mic button and headphone button and each should open the
// half it belongs to rather than one identical combined panel.
const props = withDefaults(defineProps<{
  mode?: 'all' | 'input' | 'output'
  dir?:  'down' | 'up'
}>(), { mode: 'all', dir: 'down' })
const show = (half: 'input' | 'output') => props.mode === 'all' || props.mode === half

const emit = defineEmits<{ close: []; openSettings: [] }>()
const { mics, speakers, supportsSinkId, refreshDevices, deviceLabel, setMicDevice, setSpeakerDevice } = useCallDevices()
const { voiceSettings, setVoiceSettings } = useVoiceSettings()
const { applyOutput } = useVoice()
const { deafened, toggleDeafen } = useSelfAudio()

const openSection = ref<'' | 'input' | 'output'>('')
const toggleSection = (s: 'input' | 'output') => { openSection.value = openSection.value === s ? '' : s }

const onInputVolume  = (e: Event) => setVoiceSettings({ inputVolume: +(e.target as HTMLInputElement).value })
const onOutputVolume = (e: Event) => { setVoiceSettings({ outputVolume: +(e.target as HTMLInputElement).value }); applyOutput() }

const currentMicLabel = () => {
  const d = mics.value.find(x => x.deviceId === voiceSettings.inputDeviceId)
  return d ? deviceLabel(d, 'Microphone') : 'Default'
}
const currentSpkLabel = () => {
  const d = speakers.value.find(x => x.deviceId === voiceSettings.outputDeviceId)
  return d ? deviceLabel(d, 'Speaker') : 'Default'
}

/*
 * Live input level.
 *
 * Prefers the EXISTING LiveKit mic track, so during a call there is no second
 * getUserMedia, no monitor loopback and no deafen side effects.
 *
 * Outside a call there is no room and no published track, and this used to
 * give up there — which is most of the time, because the user panel is where
 * this flyout normally gets opened. The meter simply sat at zero. So when
 * there is no track it opens its own stream purely to measure, honouring the
 * chosen input device, and stops it again on close.
 *
 * Never connected to destination in either case: this measures, it never
 * plays your own voice back at you.
 */
const level = ref(0)
let ctx: AudioContext | null = null
let raf = 0
let disposed = false
let boundTrack: MediaStreamTrack | null = null
let analyser: AnalyserNode | null = null
let src: MediaStreamAudioSourceNode | null = null
let data: Uint8Array<ArrayBuffer> | null = null
/** Only set when we opened the mic ourselves; must be stopped on close. */
let owned: MediaStream | null = null

const currentMicTrack = () =>
  getRoom()?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null

const bindTrack = (t: MediaStreamTrack) => {
  if (!ctx) return
  src?.disconnect()
  src = ctx.createMediaStreamSource(new MediaStream([t]))
  analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  src.connect(analyser)   // analysis only — never to destination
  data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
  boundTrack = t
}

onMounted(async () => {
  await refreshDevices()
  if (disposed) return                    // flyout closed during the await
  try {
    let t = currentMicTrack()
    if (!t) {
      // No call in progress — borrow the mic just for the meter.
      const id = voiceSettings.inputDeviceId
      owned = await navigator.mediaDevices.getUserMedia({
        audio: id ? { deviceId: { exact: id } } : true,
      })
      if (disposed) { owned.getTracks().forEach(k => k.stop()); owned = null; return }
      t = owned.getAudioTracks()[0] ?? null
    }
    if (!t) return                        // mic blocked or absent: meter idles
    ctx = new AudioContext()
    await ctx.resume()
    if (disposed) { ctx.close().catch(() => {}); ctx = null; return }
    bindTrack(t)
    const tick = () => {
      if (disposed) return
      // Rebind if the mic track was replaced (e.g. device switched from this menu)
      const cur = currentMicTrack()
      if (cur && cur !== boundTrack) {
        // A call started while the meter was open: switch to its track and
        // let go of ours.
        bindTrack(cur)
        owned?.getTracks().forEach(k => k.stop()); owned = null
      }
      if (analyser && data) {
        analyser.getByteTimeDomainData(data)
        let peak = 0
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128))
        level.value = Math.min(1, (peak / 128) * 1.6)
      }
      raf = requestAnimationFrame(tick)
    }
    tick()
  } catch { /* meter stays idle */ }
})

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(raf)
  src?.disconnect(); src = null
  owned?.getTracks().forEach(k => k.stop()); owned = null
  ctx?.close().catch(() => {}); ctx = null
})
</script>

<template>
  <CallFlyout :dir="dir" @close="emit('close')">
    <button v-if="show('input')" class="fr" @click="toggleSection('input')">
      <span>Input Device<span class="fr-sub">{{ currentMicLabel() }}</span></span>
      <ChevronRight :size="14" :stroke-width="2.25" :style="openSection==='input' ? 'transform:rotate(90deg)' : ''" />
    </button>
    <template v-if="show('input') && openSection==='input'">
      <button class="fr" @click="setMicDevice('')">
        <span>Default</span><Check v-if="!voiceSettings.inputDeviceId" class="fr-check" :size="16" :stroke-width="2.25" />
      </button>
      <button v-for="(d,i) in mics" :key="d.deviceId" class="fr" @click="setMicDevice(d.deviceId)">
        <span>{{ deviceLabel(d, `Microphone ${i+1}`) }}</span>
        <Check v-if="voiceSettings.inputDeviceId===d.deviceId" class="fr-check" :size="16" :stroke-width="2.25" />
      </button>
    </template>

    <button v-if="show('output')" class="fr" :disabled="!supportsSinkId" @click="toggleSection('output')">
      <span>Output Device<span class="fr-sub">{{ currentSpkLabel() }}</span></span>
      <ChevronRight :size="14" :stroke-width="2.25" :style="openSection==='output' ? 'transform:rotate(90deg)' : ''" />
    </button>
    <template v-if="show('output') && openSection==='output'">
      <button class="fr" @click="setSpeakerDevice('')">
        <span>Default</span><Check v-if="!voiceSettings.outputDeviceId" class="fr-check" :size="16" :stroke-width="2.25" />
      </button>
      <button v-for="(d,i) in speakers" :key="d.deviceId" class="fr" @click="setSpeakerDevice(d.deviceId)">
        <span>{{ deviceLabel(d, `Speaker ${i+1}`) }}</span>
        <Check v-if="voiceSettings.outputDeviceId===d.deviceId" class="fr-check" :size="16" :stroke-width="2.25" />
      </button>
    </template>

    <div class="fr-sep" />
    <template v-if="show('input')">
      <span class="fr-label">Input Volume — {{ voiceSettings.inputVolume }}%</span>
      <div class="fr static"><SpringSlider class="fr-slider" min="0" max="100" :format="v => `${v}%`" :value="voiceSettings.inputVolume" @input="onInputVolume" /></div>
      <span class="fr-label">Input Level</span>
      <div class="fr static"><div class="mf-meter"><div class="mf-fill" :style="{ '--level': level.toFixed(3) }" /></div></div>
    </template>
    <template v-if="show('output')">
      <span class="fr-label">Output Volume — {{ voiceSettings.outputVolume }}%</span>
      <div class="fr static"><SpringSlider class="fr-slider" min="0" max="100" :format="v => `${v}%`" :value="voiceSettings.outputVolume" @input="onOutputVolume" /></div>
    </template>

    <div class="fr-sep" />
    <!-- Deafen belongs to the output side: it's what silences everyone else. -->
    <div v-if="show('output')" class="fr" role="button" @click="toggleDeafen()">
      <span>Deafen</span>
      <span class="fr-tog" :class="{ on: deafened }"><span /></span>
    </div>
    <button class="fr" @click="emit('openSettings'); emit('close')">
      <span>Voice Settings</span><Settings :size="16" :stroke-width="2.25" />
    </button>
  </CallFlyout>
</template>

<style scoped>
.mf-meter { width: 100%; height: 8px; border-radius: var(--edge-sm); background: var(--bg-input); overflow: hidden; }
/* Scaled, not resized: a meter updates every frame, and width would lay the
   row out on every one. The gradient scales with it, exactly as it squeezed
   into a narrower width before. .05s linear is not a UI duration — it
   smooths a live signal — so it stays a literal. */
.mf-fill  {
  width: 100%; height: 100%; transform: scaleX(var(--level, 0)); transform-origin: left;
  background: linear-gradient(90deg, var(--green), var(--warning) 70%, var(--danger));
  transition: transform .05s linear;
}
</style>
