<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { useVoiceSettings, SHARE_BITRATES, type ShareBitrate, micCaptureOptions, gateThreshold as sharedGateThreshold, noPushToTalkKey } from '@/composables/useVoiceSettings'
import { createRnnoiseNode } from '@/composables/rnnoiseProcessor'
import { useVoice } from '@/composables/useVoice'
import { soundDeafen, soundUndeafen } from '@/composables/useSocket'
import { useApi, type WireMyVoiceServer } from '@/composables/useApi'

const { voiceSettings, setVoiceSettings, resetVoiceSettings } = useVoiceSettings()

/**
 * The input mode as this screen shows it. A phone has no key to hold, so Push to
 * Talk is not offered there; if it is the saved choice (set on a desktop, or in a
 * browser), the screen shows Voice Activity as selected without rewriting the
 * saved setting — the preference stays the person's, this is only what they see.
 * The mic follows the same rule (effectiveInputMode), so what is shown is what
 * is in force.
 */
const shownMode = computed(() =>
  noPushToTalkKey.value && voiceSettings.inputMode === 'ptt' ? 'voice' : voiceSettings.inputMode)

const NOISE_MODES = [
  { value: 'off'        as const, label: 'None',           hint: 'Send your mic through untouched.' },
  { value: 'standard'   as const, label: 'Standard',       hint: "Your browser's built-in filter. Good for most setups." },
  { value: 'rnnoise'    as const, label: 'RNNoise',        hint: 'Stronger AI filter — kills fans, keyboards and hum, but can chew background music.' },
  {
    // Beta: measured at 24dB of suppression for 1.9dB of speech, which is the
    // best of the four — but measured against synthesised speech and synthetic
    // noise, not against real people in real rooms. Saying so is what lets
    // someone try it knowing to listen, and report back if their voice suffers.
    value: 'deepfilter' as const, label: 'DeepFilterNet 3', beta: true,
    hint: 'The strongest filter — best on keyboards, clatter and echoey rooms. '
        + 'One-off download of about 12MB the first time you turn it on, more '
        + "processor work than RNNoise, and about 40ms more delay on your voice. "
        + "Doesn't remove other people's voices — only noise. "
        + 'Still being tested — if your voice sounds thin or drops out, tell us and switch back to RNNoise.',
  },
]
const { applyOutput, voice, toggleDeafen } = useVoice()

// ── Device enumeration ───────────────────────────────────────────────────────
const devices = ref<MediaDeviceInfo[]>([])
const mics     = computed(() => devices.value.filter(d => d.kind === 'audioinput'))
const speakers = computed(() => devices.value.filter(d => d.kind === 'audiooutput'))
const cameras  = computed(() => devices.value.filter(d => d.kind === 'videoinput'))
const supportsSinkId = typeof (HTMLMediaElement.prototype as any).setSinkId === 'function'

const refreshDevices = async () => {
  try { devices.value = await navigator.mediaDevices.enumerateDevices() } catch { /* denied */ }
}
const label = (d: MediaDeviceInfo, fallback: string) => d.label || fallback

// ── Mic test (monitor: deafen + hear yourself + level meter) ──────────────────
const micTesting = ref(false)
const micLevel   = ref(0)
let micStream: MediaStream | null = null
let micCtx: AudioContext | null = null
let rnNode: Awaited<ReturnType<typeof createRnnoiseNode>> | null = null
let dfNode: AudioWorkletNode | null = null
let volNode: GainNode | null = null    // input-volume stage (live-updated)
let gateNode: GainNode | null = null   // sensitivity gate
const micOpen = ref(false)             // is the gate currently passing audio?

// Shared with the gate that runs on the published track, so the marker sits
// exactly where the call really opens up. Higher = needs a louder voice.
const gateThreshold = computed(() => sharedGateThreshold())

// Both sliders now take effect DURING a test — previously the gain was read
// once at start, so dragging them appeared to do nothing.
watch(() => voiceSettings.inputVolume, v => {
  if (volNode && micCtx) volNode.gain.setTargetAtTime(v / 100, micCtx.currentTime, 0.02)
})
let micRaf = 0
let deafenedByTest = false

const startMicTest = async () => {
  if (micTesting.value) { stopMicTest(); return }
  try {
    // Same constraints the call publishes with — one source of truth, so the
    // test can't drift from reality (it previously read a renamed field and so
    // requested NO suppression at all).
    micStream = await navigator.mediaDevices.getUserMedia({ audio: micCaptureOptions() })
    await refreshDevices()
    // 48kHz because both models assume it; harmless for the other modes.
    micCtx = new AudioContext({ sampleRate: 48000 })
    await micCtx.resume()              // some browsers start suspended — fixes the dead meter
    const src = micCtx.createMediaStreamSource(micStream)
    const gain = micCtx.createGain()
    gain.gain.value = voiceSettings.inputVolume / 100
    const analyser = micCtx.createAnalyser()
    analyser.fftSize = 1024
    // Run the monitor through whichever model is selected, so what you hear
    // here is what the call actually sends — the same chain a real call runs.
    if (voiceSettings.noiseMode === 'rnnoise') {
      try {
        rnNode = await createRnnoiseNode(micCtx)
        src.connect(rnNode)
        rnNode.connect(gain)
      } catch (e) {
        console.warn('[mic-test] RNNoise unavailable, monitoring raw input', e)
        src.connect(gain)
      }
    } else if (voiceSettings.noiseMode === 'deepfilter') {
      try {
        // Dynamic import: DeepFilterNet's wasm is a multi-megabyte download
        // that must never be pulled in by opening Settings — only by actually
        // testing or calling with this mode selected.
        const { createDeepFilterNode } = await import('@/composables/deepFilterProcessor')
        dfNode = await createDeepFilterNode(micCtx)
        src.connect(dfNode)
        dfNode.connect(gain)
      } catch (e) {
        console.warn('[mic-test] DeepFilterNet unavailable, monitoring raw input', e)
        src.connect(gain)
      }
    } else {
      src.connect(gain)
    }
    // Sensitivity gate: below the threshold nothing is transmitted, which is
    // what silences idle fan/keyboard noise between words. Measured BEFORE the
    // gate so the meter still shows your true input while it's closed.
    gateNode = micCtx.createGain()
    gateNode.gain.value = 0
    gain.connect(analyser)
    gain.connect(gateNode)
    gateNode.connect(micCtx.destination)   // monitor — hear yourself
    volNode = gain

    const data = new Uint8Array(analyser.frequencyBinCount)
    let lastLoudAt = 0
    const tick = () => {
      analyser.getByteTimeDomainData(data)
      let peak = 0
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128))
      const level = Math.min(1, (peak / 128) * 1.6)
      micLevel.value = level
      // Hangover keeps the gate open briefly so word endings aren't clipped.
      const now = performance.now()
      if (level >= gateThreshold.value) lastLoudAt = now
      const open = now - lastLoudAt < 250
      micOpen.value = open
      if (gateNode && micCtx) {
        gateNode.gain.setTargetAtTime(open ? 1 : 0, micCtx.currentTime, 0.02)
      }
      micRaf = requestAnimationFrame(tick)
    }
    tick()
    // Deafen during the test so you only hear your own mic; cue with the sound.
    soundDeafen()
    if (voice.connected && !voice.localDeafened) { toggleDeafen(); deafenedByTest = true }
    micTesting.value = true
  } catch { micTesting.value = false }
}
const stopMicTest = () => {
  cancelAnimationFrame(micRaf)
  micStream?.getTracks().forEach(t => t.stop()); micStream = null
  try { rnNode?.disconnect(); rnNode?.destroy() } catch { /* ignore */ }
  rnNode = null
  // DeepFilterNet's worklet frees with the AudioContext (see micChain.ts) —
  // disconnect is all that's needed here too.
  try { dfNode?.disconnect() } catch { /* ignore */ }
  dfNode = null
  try { gateNode?.disconnect(); volNode?.disconnect() } catch { /* ignore */ }
  gateNode = null; volNode = null
  micCtx?.close().catch(() => {}); micCtx = null
  micLevel.value = 0
  micOpen.value = false
  if (micTesting.value) {
    soundUndeafen()
    if (deafenedByTest) { toggleDeafen(); deafenedByTest = false }
  }
  micTesting.value = false
}

// ── Camera test ──────────────────────────────────────────────────────────────
const camTesting = ref(false)
const videoEl = ref<HTMLVideoElement | null>(null)
let camStream: MediaStream | null = null
const startCamTest = async () => {
  if (camTesting.value) { stopCamTest(); return }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: voiceSettings.cameraDeviceId || undefined },
    })
    await refreshDevices()
    if (videoEl.value) { videoEl.value.srcObject = camStream; await videoEl.value.play().catch(() => {}) }
    camTesting.value = true
  } catch { camTesting.value = false }
}
const stopCamTest = () => {
  camStream?.getTracks().forEach(t => t.stop()); camStream = null
  if (videoEl.value) videoEl.value.srcObject = null
  camTesting.value = false
}

const onOutputVolume = (v: number) => { setVoiceSettings({ outputVolume: v }); applyOutput() }
const onOutputDevice = (id: string) => { setVoiceSettings({ outputDeviceId: id }); applyOutput() }
// "auto" or one of the offered steps; the select hands back a string.
const onShareBitrate = (e: Event) => {
  const v = (e.target as HTMLSelectElement).value
  setVoiceSettings({ shareBitrate: v === 'auto' ? 'auto' : Number(v) as ShareBitrate })
}
const mbps = (kbps: number) => `${kbps / 1000} Mbps`

const onReset = () => { stopMicTest(); stopCamTest(); resetVoiceSettings() }

const capturingPtt = ref(false)
const capturePtt = () => {
  capturingPtt.value = true
  const h = (ev: KeyboardEvent) => {
    ev.preventDefault()
    setVoiceSettings({ pttKey: ev.code })
    window.removeEventListener('keydown', h)
    capturingPtt.value = false
  }
  window.addEventListener('keydown', h)
}

// ── Voice servers ────────────────────────────────────────────────────────────
// Every media server this account could be routed to. Empty on an instance
// where no community has registered one, and the whole control is hidden then:
// a picker whose only entry is "Automatic" asks a question with one answer.
const myVoiceServers = ref<WireMyVoiceServer[]>([])
const instanceServers = computed(() => myVoiceServers.value.filter(v => v.scope === 'instance'))
const guildServers    = computed(() => myVoiceServers.value.filter(v => v.scope === 'server'))
const { listMyVoiceServers } = useApi()
const loadVoiceServers = async () => {
  try { myVoiceServers.value = (await listMyVoiceServers()).voiceServers }
  catch { /* the picker just stays hidden — this is a preference, not a blocker */ }
}

onMounted(refreshDevices)
onMounted(loadVoiceServers)
onBeforeUnmount(() => { stopMicTest(); stopCamTest() })
</script>

<template>
  <div class="vv">
    <h2 class="vv-h">Voice</h2>

    <div class="vv-row2">
      <label class="vv-field">
        <span class="vv-label">Microphone</span>
        <div class="vv-selwrap">
          <select class="vv-select" :value="voiceSettings.inputDeviceId" @change="setVoiceSettings({ inputDeviceId: ($event.target as HTMLSelectElement).value })">
            <option value="">Default</option>
            <option v-for="(d,i) in mics" :key="d.deviceId" :value="d.deviceId">{{ label(d, `Microphone ${i+1}`) }}</option>
          </select>
          <ChevronDown class="vv-selchev" :size="14" :stroke-width="2.25" />
        </div>
      </label>
      <label class="vv-field">
        <span class="vv-label">Speaker</span>
        <div class="vv-selwrap">
          <select class="vv-select" :value="voiceSettings.outputDeviceId" :disabled="!supportsSinkId" @change="onOutputDevice(($event.target as HTMLSelectElement).value)">
            <option value="">Default</option>
            <option v-for="(d,i) in speakers" :key="d.deviceId" :value="d.deviceId">{{ label(d, `Speaker ${i+1}`) }}</option>
          </select>
          <ChevronDown class="vv-selchev" :size="14" :stroke-width="2.25" />
        </div>
      </label>
    </div>

    <div class="vv-row2">
      <label class="vv-field">
        <span class="vv-label">Input Volume — {{ voiceSettings.inputVolume }}%</span>
        <SpringSlider class="vv-slider" aria-label="Input volume" min="0" max="100" :format="v => `${v}%`" :value="voiceSettings.inputVolume" @input="setVoiceSettings({ inputVolume: +($event.target as HTMLInputElement).value })" />
      </label>
      <label class="vv-field">
        <span class="vv-label">Output Volume — {{ voiceSettings.outputVolume }}%</span>
        <SpringSlider class="vv-slider" aria-label="Output volume" min="0" max="100" :format="v => `${v}%`" :value="voiceSettings.outputVolume" @input="onOutputVolume(+($event.target as HTMLInputElement).value)" />
      </label>
    </div>

    <div v-if="myVoiceServers.length" class="vv-row2">
      <label class="vv-field">
        <span class="vv-label">Default Voice Server</span>
        <div class="vv-selwrap">
          <select class="vv-select" :value="voiceSettings.defaultVoiceServer"
                  @change="setVoiceSettings({ defaultVoiceServer: ($event.target as HTMLSelectElement).value })">
            <option value="">Automatic</option>
            <optgroup v-if="instanceServers.length" label="This instance">
              <option v-for="v in instanceServers" :key="v.id" :value="v.id">{{ v.name }}</option>
            </optgroup>
            <optgroup v-if="guildServers.length" label="Your servers">
              <option v-for="v in guildServers" :key="v.id" :value="v.id">{{ v.name }} — {{ v.serverName }}</option>
            </optgroup>
          </select>
          <ChevronDown class="vv-selchev" :size="14" :stroke-width="2.25" />
        </div>
        <span class="vv-hint">
          Where your direct and group calls start. Anyone in the call can move it
          afterwards. Voice channels ignore this — they use whatever their own
          server is set to, so everyone in the room stays together.
        </span>
      </label>
    </div>

    <div class="vv-mictest">
      <button class="vv-btn primary" @click="startMicTest">{{ micTesting ? 'Stop Test' : 'Mic Test' }}</button>
      <div class="vv-meter">
        <div class="vv-meter-fill" :class="{ open: micOpen }" :style="{ '--level': micLevel.toFixed(3) }" />
        <!-- where the sensitivity gate opens: bar past this line = transmitting -->
        <div class="vv-meter-thresh" :style="{ left: (gateThreshold*100).toFixed(0) + '%' }" />
      </div>
    </div>

    <div class="vv-divider" />

    <h3 class="vv-sub">Input Mode</h3>
    <label class="vv-radio">
      <input type="radio" value="voice" :checked="shownMode==='voice'" @change="setVoiceSettings({ inputMode: 'voice' })" />
      <span><strong>Voice Activity</strong><em>Transmit whenever you speak.</em></span>
    </label>
    <label v-if="!noPushToTalkKey" class="vv-radio">
      <input type="radio" value="ptt" :checked="shownMode==='ptt'" @change="setVoiceSettings({ inputMode: 'ptt' })" />
      <span><strong>Push to Talk</strong><em>Hold a key to transmit.</em></span>
    </label>

    <template v-if="shownMode==='voice'">
      <h3 class="vv-sub">Input Sensitivity — {{ voiceSettings.sensitivity }}</h3>
      <SpringSlider class="vv-slider" aria-label="Input sensitivity" min="0" max="100" :format="v => `${v}%`" :value="voiceSettings.sensitivity" @input="setVoiceSettings({ sensitivity: +($event.target as HTMLInputElement).value })" />
    </template>
    <template v-else>
      <h3 class="vv-sub">Push-to-Talk Key</h3>
      <button class="vv-btn" @click="capturePtt">{{ capturingPtt ? 'Press a key…' : voiceSettings.pttKey }}</button>
    </template>

    <h3 class="vv-sub">Noise Suppression</h3>
    <label v-for="o in NOISE_MODES" :key="o.value" class="vv-radio">
      <input
        type="radio" name="noiseMode" :value="o.value"
        :checked="voiceSettings.noiseMode === o.value"
        @change="setVoiceSettings({ noiseMode: o.value })"
      />
      <span>
        <strong>{{ o.label }}<span v-if="o.beta" class="vv-beta">Beta</span></strong>
        <em>{{ o.hint }}</em>
      </span>
    </label>
    <div class="vv-toggle-row">
      <div class="vv-toggle-text"><span class="vv-label">Echo Cancellation</span><span class="vv-hint">Cancel echo from your speakers.</span></div>
      <ToggleSwitch :model-value="voiceSettings.echoCancellation" label="Echo cancellation" @update:model-value="setVoiceSettings({ echoCancellation: !voiceSettings.echoCancellation })" />
    </div>

    <div class="vv-divider" />

    <h2 class="vv-h">Camera</h2>
    <div class="vv-cambox">
      <video ref="videoEl" class="vv-video" :class="{ live: camTesting }" muted playsinline />
      <button v-if="!camTesting" class="vv-btn primary vv-testvid" @click="startCamTest">Test Video</button>
      <span v-if="!camTesting" class="vv-cam-placeholder">Camera preview</span>
    </div>
    <label class="vv-field vv-cam-field">
      <span class="vv-label">Camera</span>
      <div class="vv-selwrap">
        <select class="vv-select" :value="voiceSettings.cameraDeviceId" @change="setVoiceSettings({ cameraDeviceId: ($event.target as HTMLSelectElement).value })">
          <option value="">Default</option>
          <option v-for="(d,i) in cameras" :key="d.deviceId" :value="d.deviceId">{{ label(d, `Camera ${i+1}`) }}</option>
        </select>
        <ChevronDown class="vv-selchev" :size="14" :stroke-width="2.25" />
      </div>
    </label>
    <button v-if="camTesting" class="vv-btn vv-stopcam" @click="stopCamTest">Stop Test</button>
    <p class="vv-hint">This preview only checks that your camera works.</p>

    <div class="vv-divider" />

    <h2 class="vv-h">Screen share</h2>
    <label class="vv-field vv-cam-field">
      <span class="vv-label">Bitrate</span>
      <div class="vv-selwrap">
        <select class="vv-select" :value="voiceSettings.shareBitrate" @change="onShareBitrate">
          <option value="auto">Auto</option>
          <option v-for="b in SHARE_BITRATES" :key="b" :value="b">{{ mbps(b) }}</option>
        </select>
        <ChevronDown class="vv-selchev" :size="14" :stroke-width="2.25" />
      </div>
    </label>
    <p class="vv-hint">The most a screen share sends. Lower it if people watching see it stutter on a slow connection. Takes effect the next time you share. The desktop app sets its own in its share window.</p>
    <div class="vv-toggle-row">
      <div class="vv-toggle-text">
        <span class="vv-label">Let others see a preview of my screen</span>
        <span class="vv-hint">People who hover you in the voice list see a small still picture of your screen, refreshed about every 20 seconds. Turn this off to share without it. People can still watch your share.</span>
      </div>
      <ToggleSwitch :model-value="voiceSettings.sharePreview" label="Let others see a preview of my screen" @update:model-value="setVoiceSettings({ sharePreview: !voiceSettings.sharePreview })" />
    </div>

    <div class="vv-divider" />
    <div class="vv-toggle-row">
      <div class="vv-toggle-text"><span class="vv-label">Reset all Voice &amp; Video settings</span><span class="vv-hint">Return to defaults.</span></div>
      <button class="vv-btn danger" @click="onReset">Reset</button>
    </div>
  </div>
</template>

<style scoped>
.vv { max-width: 760px; }
.vv-h { font-size: 20px; font-weight: 700; color: var(--text-strong); margin: 4px 0 16px; }
.vv-sub { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: var(--text-3); margin: 18px 0 8px; }
.vv-row2 { display: flex; gap: 16px; margin-bottom: 14px; flex-wrap: wrap; }
.vv-field { flex: 1; min-width: 220px; display: flex; flex-direction: column; gap: 6px; }
.vv-label { font-size: 12px; font-weight: 700; color: var(--text-2); }
.vv-hint { display: block; font-size: 12px; color: var(--text-faint); margin-top: 2px; }

/* Custom select — themed, with our own chevron instead of the native control */
.vv-selwrap { position: relative; }
.vv-select {
  -webkit-appearance: none; appearance: none;
  width: 100%; background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--edge-md);
  padding: 10px 34px 10px 12px; color: var(--text-1); font-size: 14px; cursor: pointer;
}
.vv-select:focus { outline: none; border-color: var(--accent); }
.vv-select:disabled { opacity: .6; cursor: not-allowed; }
.vv-select option { background: var(--bg-panel); color: var(--text-1); }
.vv-selchev { position: absolute; right: 12px; top: 50%; transform: translateY(-50%); color: var(--icon); pointer-events: none; }

.vv-slider { width: 100%; accent-color: var(--accent); cursor: pointer; }

/* This component renders inside SettingsModal but carries its own scope hash,
   so the modal's own mobile rules cannot reach these. `.sm-modal.mobile` is an
   ancestor selector, which does cross the boundary. */
.sm-modal.mobile .vv-select { min-height: 44px; font-size: 16px; }
/* A range input cannot be padded — its box IS the drag area, so the height has
   to grow. The track stays centred and thin; only the reachable area changes. */
.sm-modal.mobile .vv-slider { height: 44px; }
.sm-modal.mobile .vv-btn { min-height: 44px; }
/* The same switch as the rest of settings on a phone (48 x 28), with a 44px tall
   hit area from a transparent box rather than a bigger control. */
/* Hints and option descriptions at 12px are the densest text on a phone. */
.sm-modal.mobile .vv-hint, .sm-modal.mobile .vv-radio em { font-size: 13px; line-height: 1.45; }
/* Rows that sit side by side on a desktop share a line only if each can have
   220px; on a phone each takes its own line. */
.sm-modal.mobile .vv-field { min-width: 0; flex-basis: 100%; }
.vv-mictest { display: flex; align-items: center; gap: 14px; margin-top: 16px; }
.vv-meter { position: relative; flex: 1; height: 8px; border-radius: var(--edge-sm); background: var(--bg-input); overflow: hidden; }
/* Dim until the gate opens, so you can SEE when you're actually transmitting */
/* Scaled, not resized — see MicFlyout's .mf-fill. .05s smooths a live
   signal and stays a literal. */
.vv-meter-fill {
  width: 100%; height: 100%; transform: scaleX(var(--level, 0)); transform-origin: left;
  background: linear-gradient(90deg, var(--green), var(--warning) 70%, var(--danger));
  transition: transform .05s linear; opacity: .35;
}
.vv-meter-fill.open { opacity: 1; }
.vv-meter-thresh { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--text-1); border-radius: 1px; }
.vv-divider { height: 1px; background: var(--border); margin: 22px 0; }

.vv-radio { display: flex; align-items: center; gap: 10px; padding: 8px 0; cursor: pointer; }
.vv-radio input { accent-color: var(--accent); width: 16px; height: 16px; }
.vv-radio span { display: flex; flex-direction: column; }
.vv-radio strong { font-size: 14px; color: var(--text-1); }
/* Same badge as Devices' "This device", so a label reads as a label here too.
 * Scoped to .vv-radio because `.vv-radio span` above matches this span too and
 * would otherwise make it a flex column — a block, on its own line. */
.vv-radio .vv-beta {
  display: inline-block; margin-left: 7px; vertical-align: 1px;
  font-size: 10px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
  color: var(--accent-text);
  background: rgba(var(--accent-rgb), .18);
  padding: 3px 7px; border-radius: var(--edge-sm);
}
.vv-radio em { font-style: normal; font-size: 12px; color: var(--text-3); }

.vv-toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; }
.vv-toggle-text { display: flex; flex-direction: column; min-width: 0; }

.vv-btn { padding: 8px 16px; border-radius: var(--edge-md); border: none; font-size: 14px; font-weight: 600; background: var(--hover-strong); color: var(--text-1); cursor: pointer; }
.vv-btn:hover { background: var(--hover); }
.vv-btn.primary { background: var(--accent); color: var(--text-on-accent); }
.vv-btn.primary:hover { background: var(--accent-hover); }
.vv-btn.danger { background: transparent; border: 1px solid var(--danger); color: var(--danger-text); }
.vv-btn.danger:hover { background: rgba(var(--danger-rgb), .12); }

/* Camera preview — centered + wide, breathing room before the dropdown */
.vv-cambox {
  position: relative; width: 100%; max-width: 600px; margin: 0 auto 20px;
  background: var(--letterbox); border: 1px solid var(--border); border-radius: var(--edge-xl);
  aspect-ratio: 16/9; display: flex; align-items: center; justify-content: center; overflow: hidden;
}
.vv-video { width: 100%; height: 100%; object-fit: cover; display: none; }
.vv-video.live { display: block; }
.vv-testvid { position: absolute; z-index: 1; }
.vv-cam-placeholder { position: absolute; bottom: 12px; font-size: 12px; color: var(--text-faint); }
.vv-cam-field { max-width: 600px; margin: 0 auto; }
.vv-stopcam { display: block; max-width: 600px; margin: 14px auto 0; }
</style>
