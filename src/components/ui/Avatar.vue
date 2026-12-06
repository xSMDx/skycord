<script setup lang="ts">
/**
 * The one place an avatar is drawn.
 *
 * Exists for two reasons, both about animated images.
 *
 * FRAMING. A static avatar is cropped by canvas at upload and stored
 * already-cropped, so any `<img>` could point at it. A GIF can't be — drawing
 * it to a canvas flattens it to one frame — so its framing lives as numbers
 * and is re-applied as a CSS transform wherever it appears. That's only
 * maintainable if there IS one place.
 *
 * MOTION. A member list of twenty looping GIFs is twenty things competing with
 * the message you're reading. They hold still and move only when there's a
 * reason: hover on a pointer device, a shared periodic burst on touch. See
 * useGifPlayback for why the burst is one timer rather than one per avatar.
 */
import { computed, ref, watch, onMounted } from 'vue'
import type { Crop } from '@/composables/useCrop'
import { isAnimated, cropLayout } from '@/composables/useCrop'
import { useGifBurst, useTapToPlay, hasHover, motionAllowed, tapOnly, playbackPolicy, freezeFrame } from '@/composables/useGifPlayback'
import { defaultAvatar } from '@/composables/useAvatar'
import { serverIconFor } from '@/composables/useServers'

const props = withDefaults(defineProps<{
  src: string
  alt?: string
  /**
   * Rendered size in px. Omit to fill the parent instead — most call sites
   * already have a wrapper with the size baked into its own stylesheet, and
   * restating that number here would be a second place to change it.
   */
  size?: number | null
  crop?: Crop | null
  /** Square instead of round — group icons on some surfaces. */
  square?: boolean
  /** Ring colour for a speaking or selected state. */
  ring?: string | null
  /** Opt out of the motion policy — the profile editor wants to see the real
   *  thing move while you're choosing it. */
  alwaysAnimate?: boolean
  /**
   * Never a control. Where the policy would make an animated avatar wait for a
   * tap (the Light performance level), it holds its first frame instead of
   * drawing a play button: for an avatar that is decoration, or that sits
   * inside something which takes taps itself — a button inside a button, or
   * inside an image, is invalid, and a small play target there is under the
   * 44px floor a phone needs. Every other policy is unchanged.
   */
  still?: boolean
}>(), { alt: '', size: null, crop: null, square: false, ring: null, alwaysAnimate: false, still: false })

const animated = computed(() => isAnimated(props.src))
const { bursting } = useGifBurst()
const { played, play } = useTapToPlay()

/** Frozen first frame. null when we couldn't make one (cross-origin GIF). */
const poster = ref<string | null>(null)
const hovering = ref(false)

const loadPoster = async () => {
  poster.value = animated.value && motionAllowed && !props.alwaysAnimate
    ? await freezeFrame(props.src)
    : null
}
onMounted(loadPoster)
watch(() => props.src, loadPoster)

const reason = computed(() => {
  const r = playbackPolicy({
    animated: animated.value, alwaysAnimate: props.alwaysAnimate,
    reduced: !motionAllowed, tapOnly: tapOnly.value, hasHover,
  })
  // A still avatar offers no tap, so the one way it would have played is gone.
  return props.still && r === 'tap' ? 'never' : r
})

/**
 * Show the live image when it should be moving, the poster when it shouldn't.
 * With no poster (cross-origin) there is nothing to fall back TO, so it plays
 * — a broken picture would be worse than an unwanted animation.
 */
const playing = computed(() => {
  if (reason.value === 'always') return true
  if (reason.value === 'never') return false          // reduced motion: never
  if (!poster.value) return true                      // no still to show
  if (reason.value === 'hover') return hovering.value
  if (reason.value === 'burst') return bursting.value
  return played.value                                 // 'tap'
})

/**
 * Set on a load failure (a deleted upload, a dead CDN URL); cleared the
 * moment `src` changes so a freshly uploaded picture replaces the fallback
 * instead of being stuck behind it. Checked first in `shownSrc`, ahead of
 * the GIF poster logic, so a failure always wins over "should it be
 * playing" — there is no live image to play once the load has failed.
 *
 * `square` is how a caller marks this as a server/group icon rather than a
 * person: those already show the same initials tile (serverIconFor) when
 * there is no icon at all, so a broken one should degrade to the same
 * place rather than the person-shaped default avatar.
 */
const failed = ref(false)
watch(() => props.src, () => { failed.value = false })

const shownSrc = computed(() => {
  if (failed.value) return props.square ? serverIconFor(props.alt || '?') : defaultAvatar(props.alt || '?')
  return (playing.value || !poster.value) ? props.src : poster.value
})

const boxStyle = computed(() => {
  const s = props.size
  // Without a size the span is 100%/100% and the parent decides, so a wrapper
  // that already says 32px keeps saying it. The rounding for a square icon
  // then has no pixel value to scale from, hence the flat radius.
  return {
    width:  s ? `${s}px` : '100%',
    height: s ? `${s}px` : '100%',
    borderRadius: props.square ? (s ? `${Math.max(4, s * 0.22)}px` : '30%') : '50%',
    ...(props.ring ? { boxShadow: `0 0 0 2px ${props.ring}` } : {}),
    // A ring (the speaking one) comes on at once and lets go slowly after a
    // beat (owner-approved V-02), so a sentence with pauses reads as one ring.
    transition: props.ring ? 'box-shadow var(--dur-1) var(--ease-out)' : 'box-shadow var(--dur-3) var(--ease-out) var(--dur-2)',
  }
})

/*
 * A null crop must cost nothing: object-fit already frames a centred image, so
 * emit nothing at all rather than an identity layout.
 *
 * A real crop cannot use object-fit plus a transform. Cover crops to the
 * element box first, so translating the result just slides a finished image
 * inside its own frame and leaves a gap. See cropLayout.
 */
const el  = ref<HTMLImageElement | null>(null)
const box = ref({ w: 0, h: 0 })
const measure = () => {
  // clientWidth/Height, not getBoundingClientRect: the rect includes ancestor
  // transforms, and the settings modal animates in with a scale. Measuring
  // mid-animation returned 333 for a 340px card and sized the image to match,
  // leaving a slice of background down one side. The layout box ignores that.
  const p = el.value?.parentElement
  if (p) box.value = { w: p.clientWidth, h: p.clientHeight }
}
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && el.value?.parentElement) {
    new ResizeObserver(measure).observe(el.value.parentElement)
  }
})

const imgStyle = computed(() => {
  const c = props.crop
  if (!c || (c.zoom === 1 && c.x === 0 && c.y === 0)) return undefined
  const { w, h } = box.value
  return cropLayout(el.value?.naturalWidth ?? 0, el.value?.naturalHeight ?? 0, w, h, c)
})
</script>

<template>
  <span
    class="av" :style="boxStyle"
    @pointerenter="hovering = true"
    @pointerleave="hovering = false"
  >
    <!-- A tap is the only way this ever plays, so it must be a real,
         keyboard-reachable control — not a click handler on the img. Every
         other reason (hover, burst, always, never) leaves the img bare. -->
    <button v-if="reason === 'tap'" type="button" class="av-btn" :aria-label="`Play ${alt}`" @click="play">
      <img ref="el" :src="shownSrc" alt="" :style="imgStyle" draggable="false" @load="measure" @error="failed = true" />
    </button>
    <img v-else ref="el" :src="shownSrc" :alt="alt" :style="imgStyle" draggable="false" @load="measure" @error="failed = true" />
    <slot />
  </span>
</template>

<style scoped>
.av {
  position: relative; display: inline-block; flex-shrink: 0;
  overflow: hidden;                 /* the crop IS this clip */
  background: var(--bg-deep);
  /* Its own stacking context, so a scaled GIF can't paint over a neighbour. */
  isolation: isolate;
}
.av img {
  width: 100%; height: 100%;
  object-fit: cover;                /* frames a null-crop image by itself */
  display: block;
  user-select: none; -webkit-user-drag: none;
}
.av-btn {
  display: block; width: 100%; height: 100%;
  padding: 0; border: none; background: none; cursor: pointer;
}
</style>
