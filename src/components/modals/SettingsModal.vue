<script setup lang="ts">
import SpringSlider from '@/components/ui/SpringSlider.vue'
import ToggleSwitch from '@/components/ui/ToggleSwitch.vue'
import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue'
import {
  X, CircleCheck, ArrowRight, LogOut, ChevronLeft, ChevronRight,
} from 'lucide-vue-next'
import { useViewport } from '@/composables/useViewport'
import { useAuth } from '@/composables/useAuth'
import { useApi } from '@/composables/useApi'
import { musicAvailable } from '@/composables/useMusic'
import { avatarFor } from '@/composables/useAvatar'
import { useAppearance, accentHex, ACCENT_PRESETS, CUSTOM_TOKENS, UI_FONTS, MONO_FONTS, type Density,
  chooseFamily, chooseVariant, chooseStudio, setAutomaticTheme } from '@/composables/useAppearance'
import { familyOf, type DarkVariant, type LightVariant } from '@/composables/themeMode'
import { resolveAccentHex, onAccentText, isAutoAccent, SKY_DARK, SKY_LIGHT } from '@/composables/onAccent'
import type { SchemeName } from '@/composables/materialScheme'
import EditFieldModal from './EditFieldModal.vue'
import ChangeIconModal from './ChangeIconModal.vue'
import EditImageModal from './EditImageModal.vue'
import { idleMinutes, setIdleMinutes, IDLE_MIN, IDLE_MAX } from '@/composables/usePresence'
import GifPickerModal from './GifPickerModal.vue'
import ColorPicker from '@/components/ui/ColorPicker.vue'
import ProfileCard from '@/components/profile/ProfileCard.vue'
import SetStatusModal from '@/components/profile/SetStatusModal.vue'

import AnimatedImage from '@/components/ui/AnimatedImage.vue'
import VoiceVideoSettings from '@/components/voice/VoiceVideoSettings.vue'
// Shared with Server Settings — one vocabulary for both, so they cannot drift.
import '@/styles/settingsShared.css'
import { applyClickOrigin, lastClickOrigin } from '@/composables/useClickOrigin'
import { useSharedHighlight, pageOut, pageIn, travelDirection, growFrom, staggerIn, tweenAnimate, PALETTE } from '@/motion'
import {
  savedThemes, saveCurrentTheme, applySavedTheme, renameSavedTheme, deleteSavedTheme,
  MAX_NAME, type SavedTheme,
} from '@/composables/useSavedThemes'
import { THEME_OPTS, STUDIO_OPTS, type ThemeOpt } from '@/composables/themePresets'
// Async: DevicesPage pulls in the flag stylesheet, which nobody should pay for
// unless they open this page.
const DevicesPage = defineAsyncComponent(() => import('@/components/settings/DevicesPage.vue'))
import AboutInstancePage from '@/components/settings/AboutInstancePage.vue'
import ServersPage from '@/components/settings/ServersPage.vue'
import PerformancePage from '@/components/settings/PerformancePage.vue'
import NotificationsPage from '@/components/settings/NotificationsPage.vue'
import UpdatesPage from '@/components/settings/UpdatesPage.vue'
import DebugPage from '@/components/settings/DebugPage.vue'
import { debugUnlocked } from '@/composables/debugUnlock'
import { appBridge } from '@/composables/desktopBridge'
import LegalPage from '@/components/settings/LegalPage.vue'

const emit = defineEmits<{ close: [] }>()
const { user: authUser, logout, authFetch, updateUser } = useAuth()

const { appearance, setAppearance, setCustomToken, serializeTheme, parseTheme, sanitizeTheme, previewTheme } = useAppearance()
const { createTheme } = useApi()
// 'auto' (or empty) has no fixed hex to match against ACCENT_PRESETS, so
// without this check it fell through to "custom" — the picker showed Custom
// selected (and nothing else) for the theme-aware default, which is the one
// accent that is least custom of all.
const isCustomAccent = computed(() => !isAutoAccent(appearance.accent) && !ACCENT_PRESETS.some(p => p.hex === appearance.accent.toLowerCase()))
const resetCustom = () => setAppearance({ custom: {}, theme: 'default' })

// ── Theme sharing ──
const themeCodeInput = ref('')
const themeName = ref('')
const copyFlash = ref(false)
const linkFlash = ref(false)
const linkBusy  = ref(false)
const shareErr  = ref('')
const copyThemeCode = async () => {
  try {
    await navigator.clipboard.writeText(serializeTheme())
    copyFlash.value = true; setTimeout(() => (copyFlash.value = false), 1800)
  } catch { shareErr.value = 'Couldn’t access the clipboard — copy manually below.' }
}
const createShareLink = async () => {
  if (linkBusy.value) return
  linkBusy.value = true; shareErr.value = ''
  try {
    const { slug } = await createTheme(themeName.value.trim() || 'Shared Theme', sanitizeTheme(appearance) as Record<string, unknown>)
    await navigator.clipboard.writeText(`${location.origin}/theme/${slug}`)
    linkFlash.value = true; setTimeout(() => (linkFlash.value = false), 1800)
  } catch { shareErr.value = 'Couldn’t create a share link. Try again.' }
  finally { linkBusy.value = false }
}
const loadedTheme = () => {
  const t = parseTheme(themeCodeInput.value)
  if (!t) { shareErr.value = 'That doesn’t look like a valid theme code.'; return null }
  shareErr.value = ''
  return t
}
const previewThemeCode = () => { const t = loadedTheme(); if (t) previewTheme(t) }
// An imported theme is an explicit choice, so Automatic steps aside, and a
// core theme becomes its family's remembered variant.
const applyThemeCode = () => {
  const t = loadedTheme()
  if (!t) return
  const fam = t.theme ? familyOf(t.theme) : null
  setAppearance({ ...t, automatic: false,
    ...(fam === 'light' ? { lastLight: t.theme as LightVariant } : fam === 'dark' ? { lastDark: t.theme as DarkVariant } : {}) })
}
const UI_FONT_KEYS   = Object.keys(UI_FONTS)
const MONO_FONT_KEYS = Object.keys(MONO_FONTS)


const newThemeName = ref('')
const savedFlash = ref(false)
const doSaveTheme = () => {
  if (!saveCurrentTheme(newThemeName.value)) return
  newThemeName.value = ''
  savedFlash.value = true
  setTimeout(() => { savedFlash.value = false }, 1400)
}
const startRename = (t: SavedTheme) => {
  // eslint-disable-next-line no-alert -- the app has no inline-rename control
  // yet, and a prompt is honest about that rather than shipping a half one.
  const next = window.prompt('Rename theme', t.name)
  if (next !== null) renameSavedTheme(t.id, next)
}
/** The saved swatch shows the surface and accent that entry would restore —
 *  the two things that actually change when it is applied. Resolved against
 *  the SNAPSHOT's own theme, not the live one — a saved 'auto' means "that
 *  theme's Sky", which can differ from whatever theme is live while this
 *  list is on screen. */
const savedPreview = (t: SavedTheme) => {
  const opt = [...THEME_OPTS, ...STUDIO_OPTS].find(o => o.id === t.theme.theme)
  const surface = (opt?.preview.background) || '#313338'
  return { background: surface, boxShadow: `inset 0 -7px 0 ${resolveAccentHex(t.theme.accent, t.theme.theme)}` }
}

/** A theme card. Studio entries bring their accent with them. */
const pickTheme = (t: ThemeOpt) => {
  if (familyOf(t.id)) chooseVariant(t.id as LightVariant | DarkVariant)
  else chooseStudio(t.id, t.accent ? { accent: t.accent } : {})
}
// Light / Dark / Automatic. activeFamily is null while a Studio theme or
// Custom is on, which is also when Automatic is off by rule.
const activeFamily = computed(() => familyOf(appearance.theme))
const variantsOf = (f: 'light' | 'dark') => THEME_OPTS.filter(o => familyOf(o.id) === f)
const previewOf = (id: string) => THEME_OPTS.find(o => o.id === id)?.preview ?? {}
const labelOf = (id: string) => THEME_OPTS.find(o => o.id === id)?.label ?? id
const autoHint = computed(() => {
  if (!activeFamily.value) return 'Off while a Studio theme is chosen — Studio themes are dark only.'
  if (appearance.automatic) return `Follows your system: ${labelOf(appearance.lastLight)} when it is light, ${labelOf(appearance.lastDark)} when it is dark.`
  return 'Switch between light and dark with your system.'
})
const SCHEME_OPTS: { id: SchemeName; label: string }[] = [
  { id: 'off',        label: 'Off' },
  { id: 'tonalSpot',  label: 'Tonal Spot' },
  { id: 'neutral',    label: 'Neutral' },
  { id: 'monochrome', label: 'Monochrome' },
  { id: 'fruitSalad', label: 'Fruit Salad' },
]
const CONTRAST_STEPS  = [-1, 0, 0.5, 1]
const CONTRAST_LABELS = ['Reduced', 'Normal', 'More', 'High']
const contrastIdx = computed(() => { const i = CONTRAST_STEPS.indexOf(appearance.contrast); return i < 0 ? 1 : i })
const EMOJI_OPTS: { id: 'native' | 'twemoji' | 'noto'; label: string; sample: string }[] = [
  { id: 'native',  label: 'Native',  sample: '' },
  { id: 'twemoji', label: 'Twemoji', sample: 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/1f600.svg' },
  { id: 'noto',    label: 'Noto',    sample: 'https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji/svg/emoji_u1f600.svg' },
]
const DENSITY_OPTS: { id: Density; label: string }[] = [
  { id: 'cozy',    label: 'Default' },
  { id: 'compact', label: 'Compact' },
  { id: 'roomy',   label: 'Spacious' },
]
const LAYOUT_OPTS: { id: 'cozy' | 'compact'; label: string }[] = [
  { id: 'cozy',    label: 'Default' },
  { id: 'compact', label: 'Compact' },
]
// Stepped sliders — store the real value, snap the thumb to the nearest stop.
const GAP_STEPS  = [0, 4, 8, 16, 24]
const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200]
const nearestIdx = (steps: number[], v: number) =>
  steps.reduce((best, s, i) => Math.abs(s - v) < Math.abs(steps[best] - v) ? i : best, 0)
const gapIdx  = computed(() => nearestIdx(GAP_STEPS, appearance.groupSpacing))
const zoomIdx = computed(() => nearestIdx(ZOOM_STEPS, appearance.zoom))
// Fill % for a slider's themed track (0..max → CSS gradient width).
const fillPct = (value: number, min: number, max: number) =>
  `${max === min ? 0 : ((value - min) / (max - min)) * 100}%`

// Which pane to land on. Context-menu items like "Voice Settings" have to open
// the voice pane directly — dumping the user on the account page and making
// them find it is the difference between a shortcut and a nuisance.
const props = withDefaults(defineProps<{ initialPage?: 'account' | 'profile' | 'appearance' | 'voice'; origin?: Element | null }>(),
  { initialPage: 'account' })
const page = ref<string>(props.initialPage)

// Which field-edit modal is currently open — null means none. Each one is a
// real centered dialog (EditFieldModal), not an inline-expanding row, per
// the actual Discord pattern this is matching.
const activeModal = ref<null | 'username' | 'email' | 'displayName' | 'password'>(null)

const editVal          = ref('')   // new value for username/email/displayName
const confirmPassword  = ref('')   // current-password field, used by username/email AND as the "current" field for password change
const newPassword      = ref('')
const confirmNewPassword = ref('')

const saving   = ref(false)
const saveErr  = ref('')
const saveMsg  = ref('')
const emailRevealed = ref(false)

const openModal = (field: typeof activeModal.value, current = '') => {
  activeModal.value = field
  editVal.value = current
  confirmPassword.value = ''
  newPassword.value = ''
  confirmNewPassword.value = ''
  saveErr.value = ''
}
const closeModal = () => { activeModal.value = null; saveErr.value = '' }

const saveUsername = async () => {
  if (!editVal.value.trim())   { saveErr.value = 'Enter a new username'; return }
  if (!confirmPassword.value)  { saveErr.value = 'Enter your current password'; return }
  saving.value = true; saveErr.value = ''
  try {
    const res = await authFetch('/users/me/username', {
      method: 'PATCH',
      body: JSON.stringify({ newUsername: editVal.value.trim(), currentPassword: confirmPassword.value }),
    })
    if (res.ok) {
      const data = await res.json()
      updateUser(data.user)
      saveMsg.value = 'Username updated'; closeModal(); flashSaved()
    }
    else { const b = await res.json().catch(()=>({})); saveErr.value = b.message || 'Failed to save' }
  } catch { saveErr.value = 'Network error — please try again' }
  finally { saving.value = false }
}

const saveEmail = async () => {
  if (!editVal.value.trim())   { saveErr.value = 'Enter a new email'; return }
  if (!confirmPassword.value)  { saveErr.value = 'Enter your current password'; return }
  saving.value = true; saveErr.value = ''
  try {
    const res = await authFetch('/users/me/email', {
      method: 'PATCH',
      body: JSON.stringify({ newEmail: editVal.value.trim(), currentPassword: confirmPassword.value }),
    })
    if (res.ok) {
      const data = await res.json()
      updateUser(data.user)
      saveMsg.value = 'Email updated'; closeModal(); flashSaved()
    }
    else { const b = await res.json().catch(()=>({})); saveErr.value = b.message || 'Failed to save' }
  } catch { saveErr.value = 'Network error — please try again' }
  finally { saving.value = false }
}

const saveDisplayName = async () => {
  if (!editVal.value.trim()) { saveErr.value = 'Enter a display name'; return }
  saving.value = true; saveErr.value = ''
  try {
    const res = await authFetch('/users/me', {
      method: 'PATCH',
      body: JSON.stringify({ displayName: editVal.value.trim() }),
    })
    if (res.ok) {
      const data = await res.json()
      updateUser(data.user)
      saveMsg.value = 'Display name updated'; closeModal(); flashSaved()
    }
    else { const b = await res.json().catch(()=>({})); saveErr.value = b.message || 'Failed to save' }
  } catch { saveErr.value = 'Network error — please try again' }
  finally { saving.value = false }
}

const savePassword = async () => {
  if (!confirmPassword.value)     { saveErr.value = 'Enter your current password'; return }
  if (newPassword.value.length < 8) { saveErr.value = 'New password must be at least 8 characters'; return }
  if (newPassword.value !== confirmNewPassword.value) { saveErr.value = 'New passwords do not match'; return }
  saving.value = true; saveErr.value = ''
  try {
    const res = await authFetch('/users/me/password', {
      method: 'PATCH',
      body: JSON.stringify({ currentPassword: confirmPassword.value, newPassword: newPassword.value }),
    })
    if (res.ok) { saveMsg.value = 'Password updated'; closeModal(); flashSaved() }
    else { const b = await res.json().catch(()=>({})); saveErr.value = b.message || 'Failed to save' }
  } catch { saveErr.value = 'Network error — please try again' }
  finally { saving.value = false }
}

const onModalDone = () => {
  if (activeModal.value === 'username')    saveUsername()
  else if (activeModal.value === 'email')  saveEmail()
  else if (activeModal.value === 'displayName') saveDisplayName()
  else if (activeModal.value === 'password')    savePassword()
}

const flashSaved = () => setTimeout(() => saveMsg.value = '', 2500)

// ── Profile page ────────────────────────────────────────────────────────────
// Every control here writes straight through to PATCH /users/me and updates the
// auth user on success, so the card reflects what's actually stored rather than
// an optimistic guess that could disagree with the server.
const profileErr = ref('')
const savingProfile = ref(false)

const patchProfile = async (body: Record<string, unknown>, okMsg: string) => {
  if (savingProfile.value) return false
  savingProfile.value = true; profileErr.value = ''
  try {
    const res = await authFetch('/users/me', { method: 'PATCH', body: JSON.stringify(body) })
    if (!res.ok) {
      const b = await res.json().catch(() => ({}))
      profileErr.value = b.message || 'Couldn’t save that'
      return false
    }
    const data = await res.json()
    updateUser(data.user)
    saveMsg.value = okMsg; flashSaved()
    return true
  } catch {
    profileErr.value = 'Network error — try again'
    return false
  } finally { savingProfile.value = false }
}

// Banner colour — the picker fires on every drag frame, so the network write is
// debounced while the card updates immediately from local state.
const bannerDraft = ref<string | null>(null)
const bannerColor = computed(() => bannerDraft.value ?? authUser.value?.bannerColor ?? null)
let bannerTimer: ReturnType<typeof setTimeout> | null = null
const onBannerColor = (hex: string) => {
  bannerDraft.value = hex
  if (bannerTimer) clearTimeout(bannerTimer)
  bannerTimer = setTimeout(() => { void patchProfile({ bannerColor: hex }, 'Banner colour updated') }, 400)
}
const showBannerPicker = ref(false)

// Avatar and banner both reuse the group-icon chain: pick source → crop → save.
// `imageTarget` decides which field the result lands on, so one set of modals
// serves both rather than two near-identical copies.
type ImgTarget = 'avatar' | 'banner'
const imageTarget = ref<ImgTarget>('avatar')
const avatarPicker = ref<null | 'change' | 'edit' | 'gif'>(null)
const avatarUploadSrc = ref('')

const openImagePicker = (target: ImgTarget) => {
  imageTarget.value = target
  avatarPicker.value = 'change'
}
/**
 * Downscale a raw upload so a phone photo doesn't arrive as a multi-megabyte
 * data URL. GIFs are passed through untouched — drawing one to a canvas
 * flattens it to a single frame, which is exactly what an animated banner
 * shouldn't be. An oversized GIF is refused by the server instead, and that
 * message is surfaced.
 */
const downscale = (dataUrl: string, maxW: number): Promise<string> =>
  new Promise(resolve => {
    if (/^data:image\/gif/i.test(dataUrl)) { resolve(dataUrl); return }
    const img = new Image()
    img.onload = () => {
      if (img.width <= maxW) { resolve(dataUrl); return }
      const c = document.createElement('canvas')
      const scale = maxW / img.width
      c.width = maxW
      c.height = Math.round(img.height * scale)
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/jpeg', 0.86))
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })

/**
 * Everything goes through the cropper now — avatars and banners, static and
 * animated. Banners used to skip it because it was a square 256px exporter,
 * so a wide strip was left to object-fit and you had no say in the framing.
 * It takes a shape now, so there's nothing left to skip for.
 */
const onAvatarUpload = async (dataUrl: string) => {
  // Downscale a banner BEFORE editing: the source can be huge, and a 960px
  // wide working copy is still far more than the 1024px export needs.
  avatarUploadSrc.value = imageTarget.value === 'banner'
    ? await downscale(dataUrl, 1600)
    : dataUrl
  avatarPicker.value = 'edit'
}
const saveImage = async (value: string | null) => {
  const t = imageTarget.value
  avatarPicker.value = null
  const label = t === 'avatar'
    ? (value ? 'Avatar updated' : 'Avatar removed')
    : (value ? 'Banner updated' : 'Banner removed')
  await patchProfile(
    { [t]: value, [t === 'avatar' ? 'avatarCrop' : 'bannerCrop']: null },
    label,
  )
}
const onAvatarCropped = (dataUrl: string) => saveImage(dataUrl)

/**
 * An animated image comes back untouched, with its framing as numbers. Saving
 * the crop alongside the source is the only way to keep both the animation and
 * the framing — baking it would cost the animation, dropping it would cost the
 * framing.
 */
const onAvatarCroppedAnimated = async (src: string, crop: { zoom: number; x: number; y: number }) => {
  const t = imageTarget.value
  avatarPicker.value = null
  await patchProfile(
    { [t]: src, [t === 'avatar' ? 'avatarCrop' : 'bannerCrop']: crop },
    t === 'avatar' ? 'Avatar updated' : 'Banner updated',
  )
}

/** A GIF from the picker gets framed too, rather than being saved as-is. */
const onAvatarGif = (url: string) => {
  avatarUploadSrc.value = url
  avatarPicker.value = 'edit'
}
const removeAvatar = () => { imageTarget.value = 'avatar'; return saveImage(null) }
const removeBanner = () => { imageTarget.value = 'banner'; return saveImage(null) }

// Custom status
const showStatusModal = ref(false)
const saveStatus = async (payload: { text: string; clearAt: string | null }) => {
  const ok = await patchProfile(
    { customStatus: payload.text ? payload : null },
    payload.text ? 'Status updated' : 'Status cleared',
  )
  if (ok) showStatusModal.value = false
}
const clearStatus = () => patchProfile({ customStatus: null }, 'Status cleared')

// About me — debounced like the colour, since it's a free-text field.
const bioDraft = ref<string | null>(null)
const bioValue = computed(() => bioDraft.value ?? authUser.value?.bio ?? '')
let bioTimer: ReturnType<typeof setTimeout> | null = null
const onBioInput = (e: Event) => {
  const v = (e.target as HTMLTextAreaElement).value
  bioDraft.value = v
  if (bioTimer) clearTimeout(bioTimer)
  bioTimer = setTimeout(() => { void patchProfile({ bio: v }, 'About me updated') }, 600)
}

interface NavSection { label: string; items: NavItem[] }
/**
 * Only pages that exist are listed. Six of these twelve rows used to be
 * unbuilt, badged "Soon" — most of the first thing anyone read here. The
 * owner reversed the badge-don't-hide directive for Settings on 2026-09-12:
 * a page joins this list the day it is built. See docs/ROADMAP.md.
 */
interface NavItem    { id: string; label: string; icon?: any }

/**
 * The shortcuts the app actually listens for.
 *
 * Read-only, and this page says so. Rebinding needs stored bindings, a
 * capture control and conflict detection; listing what exists is the honest
 * half and the useful one — until now the app had four working shortcuts and
 * nowhere that admitted it, which is barely better than not having them.
 *
 * Kept beside useShortcuts by convention only. If a binding changes there
 * and not here this page starts lying, so they are cross-referenced in both
 * directions.
 */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = IS_MAC ? 'Cmd' : 'Ctrl'

const KEYBINDS: { keys: string[]; label: string }[] = [
  { keys: [MOD, 'K'],           label: 'Quick switcher' },
  { keys: [MOD, 'Shift', 'M'],  label: 'Toggle mute' },
  { keys: [MOD, 'Shift', 'D'],  label: 'Toggle deafen' },
  { keys: ['Alt', '↑'],         label: 'Previous channel' },
  { keys: ['Alt', '↓'],         label: 'Next channel' },
  { keys: ['Esc'],              label: 'Close what is open' },
]

// Computed, not a constant: the Debug entry appears the moment the icon in
// About this instance has been tapped seven times.
const navSections = computed<NavSection[]>(() => [
  {
    label: '',
    items: [
      { id: 'account',  label: 'Account'  },
      { id: 'profile',  label: 'Profile'  },
      { id: 'devices',  label: 'Devices'  },
    ]
  },
  {
    label: 'App Settings',
    items: [
      { id: 'appearance', label: 'Appearance'    },
      { id: 'voice',      label: 'Voice & Video' },
      { id: 'notifications', label: 'Notifications' },
      // Shortcuts need a keyboard; on a phone the page would only list keys
      // nobody can press.
      ...(isMobile.value ? [] : [{ id: 'keybinds', label: 'Keybinds' }]),
      { id: 'performance', label: 'Performance'  },
      // Only in the apps (Windows or Android), which keep the list of servers.
      ...(appBridge() ? [{ id: 'servers', label: 'Servers' }] : []),
      // Only in the app: a browser updates by reloading.
      ...(appBridge() ? [{ id: 'updates', label: 'Updates' }] : []),
    ]
  },
  {
    // No label: this is about the instance, not the app's settings, and it
    // sits apart from both groups above it (owner, 2026-09-14).
    label: '',
    items: [
      { id: 'about', label: 'About this instance' },
      { id: 'legal', label: 'Legal' },
      // Seven taps on the Skycord icon in About this instance.
      ...(debugUnlocked.value ? [{ id: 'debug', label: 'Debug' }] : []),
    ]
  },
])

// Sub-sections per page — clicking one scrolls .sm-content to the matching
// anchor rather than navigating away, matching Discord's in-page sub-nav. A page
// with no entry here has no sub-nav.
const PAGE_SUBSECTIONS: Record<string, { id: string; label: string }[]> = {
  appearance: [
    { id: 'ap-theme',       label: 'Theme' },
    { id: 'ap-color',       label: 'Color & Contrast' },
    { id: 'ap-readability', label: 'Text Readability' },
    { id: 'ap-density',     label: 'Visual Density' },
    { id: 'ap-motion',      label: 'Motion' },
    { id: 'ap-emoji',       label: 'Emoji' },
    { id: 'ap-share',       label: 'Share Theme' },
  ],
}
const activeSubSection = ref('acc-info')
const contentEl = ref<HTMLElement | null>(null)

/*
 * Mobile: same two-screen stack as the app shell.
 *
 * The nav is 268px wide, which leaves 92px of content on a 375px screen — so
 * side-by-side isn't a layout that can be shrunk into, it has to become a
 * stack. The category list is the root; picking one pushes the page over it.
 *
 * `mobileDetail` only means anything while isMobile is true; on desktop both
 * panes are always visible and this is ignored.
 */
const { isMobile } = useViewport()
const mobileDetail = ref(false)

/*
 * Settings navigation (owner-approved N-09): one surface sits behind the page
 * you are on and glides to the next on the highlight spring when you click;
 * the page swaps through src/motion/pages (old page fades out of the flow,
 * new one slides in from the direction you moved). On a phone the list is a
 * screen of its own with no selected row, and the page is pushed (N-10), so
 * neither runs there.
 */
const navEl = ref<HTMLElement | null>(null)
const navHl = useSharedHighlight(navEl, '.sm-nav-item', { hover: false })
const lightActivePage = () => {
  if (isMobile.value) return
  const item = navEl.value?.querySelector('.sm-nav-item.active')
  if (item) navHl.to(item)
}
watch([page, navEl, isMobile], () => nextTick(lightActivePage), { flush: 'post' })
const navOrder = computed(() => navSections.value.flatMap(s => s.items.map(i => i.id)))
let pageFrom = page.value
watch(page, (_to, from) => { pageFrom = from }, { flush: 'pre' })
const onPageLeave = (el: Element, done: () => void) => {
  if (isMobile.value) { done(); return }
  // The tail is measured from scrollHeight, which counts the leaving page
  // until it is gone.
  pageOut(el as HTMLElement).finished.then(() => { done(); nextTick(measureTail) }, done)
}
const onPageEnter = (el: Element, done: () => void) => {
  if (isMobile.value) { done(); return }
  pageIn(el as HTMLElement, travelDirection(navOrder.value, pageFrom, page.value)).finished.then(done, done)
}

// Opened via a deep link (Voice Settings, "open settings at X") — that names a
// page, so on a phone it should land ON that page rather than on the list the
// user then has to navigate again.
if (props.initialPage && props.initialPage !== 'account') mobileDetail.value = true

// Dragging the window across the breakpoint mid-session shouldn't strand the
// user on a detail pane that no longer exists as a separate screen.
watch(isMobile, m => {
  if (!m) mobileDetail.value = false
  // Keybinds has no row on a phone, so the pane must not be left showing it.
  else if (page.value === 'keybinds') page.value = 'account'
})

const currentPageLabel = computed(() => {
  for (const s of navSections.value) {
    const hit = s.items.find(i => i.id === page.value)
    if (hit) return hit.label
  }
  return 'Settings'
})

/*
 * Room beneath the last section.
 *
 * A section can only be scrolled to the top of the pane when there is a pane's
 * worth of content beneath it. The last few never had that, so the arithmetic
 * the scroll-spy runs — select this section once `offsetTop - 24 <= scrollTop`
 * — could never come true for them: the largest scrollTop reachable is
 * `scrollHeight - clientHeight`, which for a trailing section is short of its
 * own offsetTop. Scrolling all the way down left the sub-nav highlighted two or
 * three items above the bottom, and clicking one of those items scrolled as far
 * as it could and then had its highlight taken back by the next scroll event.
 *
 * Measured rather than a blanket 60vh: the real shortfall is usually 200-400px,
 * and a fixed value is dead scroll on every page that did not need it.
 */
const tailH = ref(0)
const measureTail = () => {
  const c = contentEl.value
  const ids = PAGE_SUBSECTIONS[page.value]
  if (!c || !ids?.length) { tailH.value = 0; return }
  const last = document.getElementById(ids[ids.length - 1].id)
  if (!last) { tailH.value = 0; return }
  // scrollHeight still counts the tail we set last time, so take it back out
  // before working out what the tail should be — otherwise this feeds itself.
  const below = (c.scrollHeight - tailH.value) - last.offsetTop
  // -16 rather than -24 leaves the spy's threshold a few pixels of slack so a
  // sub-pixel scrollHeight cannot land exactly on the boundary and miss.
  tailH.value = Math.max(0, c.clientHeight - below - 16)
}

const selectPage = (id: string) => {
  page.value = id
  activeSubSection.value = PAGE_SUBSECTIONS[id]?.[0]?.id || ''
  contentEl.value?.scrollTo({ top: 0 })
  if (isMobile.value) mobileDetail.value = true
  nextTick(measureTail)
}

const scrollToSection = async (id: string) => {
  activeSubSection.value = id
  await nextTick()
  // Re-measure first: the tail decides whether this section can actually reach
  // the top, and the page may have grown since it was last measured.
  measureTail()
  await nextTick()
  const el = document.getElementById(id)
  if (el && contentEl.value) {
    contentEl.value.scrollTo({ top: el.offsetTop - 12, behavior: 'smooth' })
  }
}

// Scroll-spy — highlight the topmost visible section as the user scrolls.
const onContentScroll = () => {
  const c = contentEl.value
  const ids = PAGE_SUBSECTIONS[page.value]
  if (!c || !ids) return
  let cur = ids[0].id
  for (const { id } of ids) {
    const el = document.getElementById(id)
    if (el && el.offsetTop - 24 <= c.scrollTop) cur = id
  }
  activeSubSection.value = cur
}

/**
 * Settings is mounted with `v-if` by its parent, so emitting `close` straight
 * from a button destroyed this component on that frame and no leave transition
 * could ever run — Settings entered over 180ms and then vanished between two
 * frames. Same pattern ModalBase already documents and solves.
 *
 * `requestClose` lowers our own flag, the leave plays, and `@after-leave` is
 * what finally tells the parent to unmount us. The transition is the clock.
 */
const shown = ref(false)
/*
 * The colour picker opens at the pointer. Both triggers — the card's banner and
 * the swatch in the field row — route through here so neither is privileged.
 *
 * Clamped to the viewport because nothing else will: a fixed panel summoned
 * from a control near the right edge would otherwise hang off the screen.
 */
/** First guess at the panel's size, used only for the frame before it exists.
 *  The real size replaces it in onPopEnter, so these need to be close, not
 *  right — ColorPicker is 240px wide inside 14px of padding. */
const POP_W = 268
const POP_H = 300
const EDGE = 12
const bannerPopPos = ref({ x: 0, y: 0 })

/** Keep a box of `w`×`h` fully on screen with a margin. */
const clampToViewport = (x: number, y: number, w: number, h: number) => ({
  x: Math.max(EDGE, Math.min(x, window.innerWidth  - w - EDGE)),
  y: Math.max(EDGE, Math.min(y, window.innerHeight - h - EDGE)),
})

const openBannerPicker = () => {
  const c = lastClickOrigin()
  const x = (c?.x ?? window.innerWidth  / 2) + 8
  const y = (c?.y ?? window.innerHeight / 2) + 8
  bannerPopPos.value = clampToViewport(x, y, POP_W, POP_H)
  showBannerPicker.value = true
}

/**
 * Re-clamp against the panel's real size, then set the growth origin.
 *
 * @before-enter runs with the element in the DOM but before the transition
 * starts, so measuring here corrects the estimate above without a visible
 * jump. That matters more than it sounds: the constants are a guess at another
 * component's height, and a guess that drifts when ColorPicker gains a row
 * would put the panel off the bottom of the screen with nothing to catch it.
 */
const onPopEnter = (el: Element) => {
  const panel = (el as HTMLElement).querySelector<HTMLElement>('.pf-pop-panel')
  if (!panel) return
  const r = panel.getBoundingClientRect()
  if (r.width && r.height) {
    const fixed = clampToViewport(r.left, r.top, r.width, r.height)
    if (fixed.x !== r.left || fixed.y !== r.top) bannerPopPos.value = fixed
    panel.style.left = `${fixed.x}px`
    panel.style.top  = `${fixed.y}px`
  }
  // After positioning, so the origin is measured against where it landed.
  applyClickOrigin(panel)
}

/*
 * Opening from the gear (owner-approved O-03): the panel grows out of the gear
 * the way the image viewer grows out of its thumbnail, corners rounding out as
 * it expands, and the rows unfold just after it lands; closing shrinks it back
 * into the gear on the firmer growBack spring. Without a gear (a shortcut, a
 * profile card) or on a phone, the usual fade runs instead.
 */
const grows = computed(() => !!props.origin && !isMobile.value)
// Never wait on an animation forever: a hidden tab pauses them, and a modal
// that never finishes leaving stays mounted.
const settle = (a: Animation, done: () => void) => {
  const t = setTimeout(done, 1200)
  a.finished.then(() => { clearTimeout(t); done() }, () => { clearTimeout(t); done() })
}
const onGrowEnter = (el: Element, done: () => void) => {
  const panel = (el as HTMLElement).querySelector<HTMLElement>('.sm-modal')
  if (!panel || !props.origin) { done(); return }
  const toRadius = getComputedStyle(panel).borderRadius || '12px'
  tweenAnimate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.32, .72, 0, 1)', fill: 'none' })
  settle(growFrom(panel, props.origin, { spring: PALETTE.grow, fromRadius: '50%', toRadius }), done)
  // The rows unfold once the panel has nearly landed. Each animation is let go
  // when it ends, so no row keeps a filter (which would re-anchor any fixed
  // pop-up inside it).
  const rows = [...panel.querySelectorAll<HTMLElement>('.sm-nav-item, .sm-page > *')].slice(0, 24)
  staggerIn(rows, { delay: 160 }).forEach(a => a.finished.then(() => a.cancel(), () => {}))
}
const onGrowLeave = (el: Element, done: () => void) => {
  const panel = (el as HTMLElement).querySelector<HTMLElement>('.sm-modal')
  if (!panel || !props.origin) { done(); return }
  const toRadius = getComputedStyle(panel).borderRadius || '12px'
  tweenAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
  settle(growFrom(panel, props.origin, { reverse: true, spring: PALETTE.growBack, fromRadius: '50%', toRadius }), done)
}
// Bound as an object so that without a gear no JS hooks exist at all and the
// CSS transition runs as it always has.
const growHooks = computed(() => (grows.value ? { css: false, onEnter: onGrowEnter, onLeave: onGrowLeave } : {}))

onMounted(() => {
  shown.value = true
  nextTick(measureTail)
  window.addEventListener('resize', measureTail)
})
onBeforeUnmount(() => window.removeEventListener('resize', measureTail))
const requestClose = () => { shown.value = false }

const handleLogout = () => { requestClose(); logout() }

// The devices page can revoke the row this client is sitting on. The access
// token keeps working for up to its own expiry after that, so the app would
// carry on for fifteen minutes and then fail with no explanation — clear it now
// and land on the login screen, which is the truth.
const handleSelfRevoked = () => handleLogout()
</script>

<template>
  <Teleport to="body">
    <!-- `:duration` is not decoration: without it Vue waits on transitionend,
         and a transition that never runs (a backgrounded tab pauses rAF) would
         mean @after-leave never fires and Settings stays mounted forever.
         Stuck open is a worse failure than an unanimated close. -->
    <Transition name="sm" appear :duration="{ enter: 240, leave: 140 }" v-bind="growHooks" @after-leave="emit('close')">
    <div v-if="shown" class="sm-overlay" data-overlay @mousedown.self="requestClose">
      <div class="sm-modal" :class="{ mobile: isMobile, 'm-detail': mobileDetail }">

        <!-- Nav sidebar -->
        <div ref="navEl" class="sm-nav">
          <!-- On a phone the nav IS a screen, so it needs its own title and a
               way out — the content pane's close button is off-screen here. -->
          <div v-if="isMobile" class="sm-mhead">
            <h2 class="sm-mhead-title">Settings</h2>
            <button class="sm-mhead-btn" aria-label="Close settings" @click="requestClose">
              <X :size="22" :stroke-width="1.5" />
            </button>
          </div>
          <div v-for="(section, si) in navSections" :key="si" class="sm-nav-section">
            <div v-if="section.label" class="sm-nav-label">{{ section.label }}</div>
            <template v-for="item in section.items" :key="item.id">
              <button
                class="sm-nav-item"
                :class="{ active: page === item.id }"
                @click="selectPage(item.id)"
              >
                {{ item.label }}
                <!-- A chevron says "this pushes a screen". Without it a phone
                     user can't tell a list row from a toggle. -->
                <ChevronRight v-if="isMobile" class="sm-nav-chev" :size="14" :stroke-width="2.25" />
              </button>

              <!-- In-page sub-nav — the sections of the page you are already on.
                   Always rendered so opening and closing it can be a CSS height
                   transition; `inert` keeps the collapsed copy out of the tab
                   order, which a plain height:0 would not. -->
              <div
                v-if="PAGE_SUBSECTIONS[item.id]"
                class="sm-subnav-wrap"
                :class="{ open: page === item.id }"
                :inert="page === item.id ? undefined : true"
                :aria-hidden="page === item.id ? undefined : 'true'"
              >
                <div class="sm-subnav">
                  <button
                    v-for="sub in PAGE_SUBSECTIONS[item.id]" :key="sub.id"
                    class="sm-nav-subitem"
                    :class="{ active: activeSubSection === sub.id }"
                    @click="scrollToSection(sub.id)"
                  >{{ sub.label }}</button>
                </div>
              </div>
            </template>
          </div>
          <div class="sm-nav-divider" />
          <button class="sm-nav-item danger" @click="handleLogout">
            <LogOut :size="14" :stroke-width="1.5" /> Log Out
          </button>
        </div>

        <!-- Content -->
        <div class="sm-content" ref="contentEl" @scroll="onContentScroll">
          <!-- Sticky so it survives a long settings page being scrolled — a
               back control that scrolls away strands the user. -->
          <div v-if="isMobile" class="sm-mhead sm-mhead-detail">
            <button class="sm-mhead-btn" aria-label="Back to settings list" @click="mobileDetail = false">
              <ChevronLeft :size="22" :stroke-width="2.25" />
            </button>
            <h2 class="sm-mhead-title">{{ currentPageLabel }}</h2>
            <button class="sm-mhead-btn" aria-label="Close settings" @click="requestClose">
              <X :size="22" :stroke-width="1.5" />
            </button>
          </div>
          <button v-if="!isMobile" class="sm-close" aria-label="Close settings" @click="requestClose">
            <span class="sm-close-x"><X :size="18" :stroke-width="2" /></span>
            <span class="sm-close-esc">ESC</span>
          </button>

          <!-- One keyed wrapper per page, so the page switch can animate the
               old page out while the new one comes in (owner-approved N-09). -->
          <Transition :css="false" @enter="onPageEnter" @leave="onPageLeave">
          <div :key="page" class="sm-page">
          <!-- ── Account page ── -->
          <template v-if="page === 'account'">
            <!-- The profile header card used to sit here; it moved to its own
                 Profile page, where it's editable rather than decorative. -->
            <div v-if="saveMsg" class="acc-save-msg">{{ saveMsg }}</div>

            <!-- Account Info -->
            <h2 id="acc-info" class="st-section">Account Info</h2>
            <div class="st-card">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Username</span>
                  <span class="st-field-value">{{ authUser?.username || '—' }}</span>
                </div>
                <button class="st-btn" @click="openModal('username', authUser?.username||'')">Edit</button>
              </div>
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Email</span>
                  <span class="st-field-value muted">
                    {{ emailRevealed ? (authUser?.email || '—') : '••••••••@••••.com' }}
                    <button class="reveal-btn" @click="emailRevealed = !emailRevealed">{{ emailRevealed ? 'Hide' : 'Reveal' }}</button>
                  </span>
                </div>
                <button class="st-btn" @click="openModal('email', authUser?.email||'')">Edit</button>
              </div>
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Display Name</span>
                  <span class="st-field-value">{{ authUser?.displayName || '—' }}</span>
                </div>
                <button class="st-btn" @click="openModal('displayName', authUser?.displayName||'')">Edit</button>
              </div>
            </div>

            <!-- Presence.
                 Moved here from Profile: Profile is what OTHER people see —
                 avatar, banner, display name, the live card beside it. How
                 long your own inactivity takes to register is a behaviour of
                 the account, not part of that picture. -->
            <h2 id="acc-presence" class="st-section">Presence</h2>
            <div class="st-card">
              <div class="st-field st-field-idle">
                <div class="st-field-left">
                  <span class="st-field-label">Go idle after</span>
                  <span class="st-field-value muted">Only while your status is Online — Do Not Disturb
                    and Invisible stay as you set them.</span>
                </div>
                <div class="acc-idlerow">
                  <SpringSlider
                    class="pf-idle" :min="IDLE_MIN" :max="IDLE_MAX" step="1"
                    :format="v => `${v} min`" :speak="v => `${v} minute${v === 1 ? '' : 's'}`"
                    :value="idleMinutes"
                    aria-label="Minutes of inactivity before your status turns to Idle"
                    @input="setIdleMinutes(+($event.target as HTMLInputElement).value)" />
                  <span class="pf-idleval">{{ idleMinutes }} min</span>
                </div>
              </div>
            </div>

            <!-- Password & Security -->
            <h2 id="acc-password" class="st-section">Password &amp; Security</h2>
            <div class="st-card">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Password</span>
                  <span class="st-field-value muted">••••••••••••</span>
                </div>
                <button class="st-btn" @click="openModal('password')">Edit</button>
              </div>
              <div class="st-field soon" v-tip="'Not available yet'">
                <div class="st-field-left">
                  <span class="st-field-label">Two-Factor Authentication</span>
                  <span class="st-field-value muted">Coming soon</span>
                </div>
                <button class="st-btn" disabled>Enable</button>
              </div>
              <!-- This row used to show a hardcoded "1 device" beside an arrow
                   with no click handler — a count that was never true for anyone
                   signed in twice, on the one screen where you go to check
                   exactly that. It is a real link now. -->
              <button class="st-field st-field-link" @click="selectPage('devices')">
                <div class="st-field-left">
                  <span class="st-field-label">Logged-in Devices</span>
                  <span class="st-field-value muted">See where you're signed in</span>
                </div>
                <span class="st-field-arrow" aria-hidden="true">
                  <ArrowRight :size="16" :stroke-width="1.5" />
                </span>
              </button>
            </div>

            <!-- Account Standing -->
            <h2 id="acc-standing" class="st-section">Account Standing</h2>
            <div class="st-card">
              <div class="acc-standing">
                <CircleCheck :size="24" :stroke-width="2.25" style="color:var(--green-text); flex-shrink:0" />
                <div style="flex:1">
                  <div class="acc-standing-title">Your account is all good</div>
                  <div class="acc-standing-sub">No violations. Thanks for keeping Skycord safe 🙏</div>
                </div>
                <ArrowRight :size="16" :stroke-width="1.5" style="color:var(--icon);flex-shrink:0" />
              </div>
            </div>

          </template>

          <!-- ── Profile ── -->
          <template v-else-if="page === 'profile'">
            <h2 class="st-section">Profile</h2>
            <p class="pf-sub">Changes save as you make them and show on your card straight away.</p>

            <div v-if="saveMsg" class="acc-save-msg">{{ saveMsg }}</div>
            <div v-if="profileErr" class="pf-err">{{ profileErr }}</div>

            <!--
              The card is the thing being edited and everything beside it writes
              here, so it is the biggest element on the page rather than a
              thumbnail beneath a form. Sticky, because a preview you have to
              scroll back up to check is a preview you stop looking at.

              Identity used to be split in half — avatar, banner and status in a
              rail, display name and about me stranded under the card — which is
              what made the page read as two unrelated columns. One list now.
            -->
            <div class="pf-stage">
              <aside class="pf-stagecard">
                <ProfileCard
                  editable
                  :username="authUser?.username || 'you'"
                  :display-name="authUser?.displayName"
                  :discriminator="authUser?.discriminator"
                  :avatar="authUser?.avatar"
                  :banner="authUser?.banner"
                  :banner-crop="(authUser as any)?.bannerCrop"
                  :avatar-crop="(authUser as any)?.avatarCrop"
                  :banner-color="bannerColor"
                  :bio="bioValue"
                  :status="authUser?.status"
                  :custom-status="authUser?.customStatus"
                  :member-since="authUser?.createdAt"
                  @edit-banner="openBannerPicker"
                  @edit-avatar="avatarPicker = 'change'"
                  @edit-status="showStatusModal = true"
                />
                <p class="pf-stagenote">This is how you look to everyone else.</p>
              </aside>

              <div class="pf-controls">
                <div class="st-card">

                  <div class="st-field pf-row-stack">
                    <div class="st-field-left">
                      <span class="st-field-label">Avatar</span>
                      <span class="st-field-value muted">Square, at least 128×128.</span>
                    </div>
                    <div class="pf-ctl">
                      <Avatar :src="avatarFor(authUser?.username||'you', authUser?.avatar)"
                              :size="40" class="pf-av" :crop="(authUser as any)?.avatarCrop" />
                      <button class="st-btn" @click="openImagePicker('avatar')">Change</button>
                      <button class="st-btn pf-danger" :disabled="!authUser?.avatar" @click="removeAvatar">Remove</button>
                    </div>
                  </div>

                  <div class="st-field pf-row-stack">
                    <div class="st-field-left">
                      <span class="st-field-label">Banner</span>
                      <!-- The colour stays live under an image, so say what
                           removing the image would fall back to. -->
                      <span class="st-field-value muted">
                        {{ authUser?.banner ? `Image · ${bannerColor || 'default'} if removed` : (bannerColor || 'Default') }}
                      </span>
                    </div>
                    <div class="pf-ctl">
                      <div class="pf-bnwrap">
                        <button
                          class="pf-bnbox" :style="{ background: authUser?.banner ? 'var(--bg-input)' : (bannerColor || 'var(--bg-input)') }"
                          aria-label="Pick banner colour"
                          @click="showBannerPicker ? (showBannerPicker = false) : openBannerPicker()"
                        >
                          <AnimatedImage v-if="authUser?.banner" :src="authUser.banner" class="pf-bnimg"
                                         :crop="(authUser as any).bannerCrop" />
                        </button>
                      </div>
                      <button class="st-btn" @click="openImagePicker('banner')">Image / GIF</button>
                      <button class="st-btn pf-danger" :disabled="!authUser?.banner" @click="removeBanner">Remove</button>
                    </div>
                  </div>

                  <div class="st-field">
                    <div class="st-field-left">
                      <span class="st-field-label">Display name</span>
                      <span class="st-field-value">{{ authUser?.displayName || '—' }}</span>
                    </div>
                    <div class="pf-ctl">
                      <button class="st-btn" @click="openModal('displayName', authUser?.displayName||'')">Edit</button>
                    </div>
                  </div>

                  <!-- Stacked: a textarea in a right-hand control slot is either
                       too narrow to write in or wide enough to break the row. -->
                  <div class="st-field pf-stack">
                    <div class="st-field-left">
                      <span class="st-field-label">About me</span>
                      <span class="st-field-value muted">Shows on your card, under your name.</span>
                    </div>
                    <textarea
                      class="pf-textarea" maxlength="190" rows="3"
                      placeholder="Describe yourself like a game character"
                      :value="bioValue" @input="onBioInput"
                    />
                    <div class="pf-count">{{ bioValue.length }} / 190</div>
                  </div>

                  <div class="st-field pf-row-stack">
                    <div class="st-field-left">
                      <span class="st-field-label">Custom status</span>
                      <span class="st-field-value" :class="{ muted: !authUser?.customStatus?.text }">
                        {{ authUser?.customStatus?.text || 'None set' }}
                      </span>
                    </div>
                    <div class="pf-ctl">
                      <button class="st-btn" @click="showStatusModal = true">Set</button>
                      <button class="st-btn pf-danger" :disabled="!authUser?.customStatus?.text" @click="clearStatus">Clear</button>
                    </div>
                  </div>

                </div>
              </div>
            </div>
          </template>

          <!-- ── Appearance ── -->
          <template v-else-if="page === 'appearance'">
            <!--
              Two columns. The preview used to sit at the top of the flow and
              scrolled away after the first section, so eight of the nine
              sections adjusted something you could no longer see. It is now a
              sticky column: every control on the left writes to it live.

              .ap-controls must NOT be positioned — the scroll-spy reads each
              heading's offsetTop against .sm-content, and an intervening
              offsetParent would rebase every one of them.
            -->
            <div class="ap-stage">
              <div class="ap-controls">
            <!-- ── Theme ── -->
            <h2 id="ap-theme" class="st-section">Theme</h2>
            <div class="ap-cards ap-modes">
              <button
                v-for="f in (['light', 'dark'] as const)" :key="f"
                class="ap-card ap-mode" :class="{ active: activeFamily === f }" :aria-pressed="activeFamily === f"
                @click="chooseFamily(f)"
              >
                <span class="ap-card-preview ap-mode-preview" :style="previewOf(f === 'light' ? appearance.lastLight : appearance.lastDark)" />
                <span class="ap-card-name">{{ f === 'light' ? 'Light' : 'Dark' }}</span>
              </button>
            </div>
            <div class="st-card ap-auto">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Automatic</span>
                  <span class="st-field-value muted">{{ autoHint }}</span>
                </div>
                <ToggleSwitch :model-value="appearance.automatic" label="Match the system's light or dark setting" @update:model-value="setAutomaticTheme(!appearance.automatic)" />
              </div>
            </div>
            <div v-if="activeFamily" class="ap-variants" role="radiogroup" :aria-label="activeFamily === 'light' ? 'Light variant' : 'Dark variant'">
              <button
                v-for="t in variantsOf(activeFamily)" :key="t.id"
                class="ap-chip" :class="{ active: appearance.theme === t.id }"
                role="radio" :aria-checked="appearance.theme === t.id"
                @click="pickTheme(t)"
              >{{ t.label }}</button>
            </div>

            <h3 class="ap-sub">Studio</h3>
            <p class="ap-hint ap-hint-top">
              Palettes borrowed from apps you already know. Each brings its own
              accent — change it afterwards and the surfaces stay.
            </p>
            <div class="ap-cards">
              <button
                v-for="t in STUDIO_OPTS" :key="t.id"
                class="ap-card" :class="{ active: appearance.theme === t.id }"
                @click="pickTheme(t)"
              >
                <span class="ap-card-preview" :style="t.preview" /><span class="ap-card-name">{{ t.label }}</span>
              </button>
            </div>

            <h3 class="ap-sub">Your themes</h3>
            <p class="ap-hint ap-hint-top">
              Save the look you have built under a name of your own. Stored on
              this device — to move one to another machine, or to someone else,
              use the share code under Share Theme.
            </p>
            <div class="ap-save">
              <input
                class="ap-name-input" aria-label="Name this theme"
                v-model="newThemeName" :maxlength="MAX_NAME"
                placeholder="Name this theme"
                @keydown.enter="doSaveTheme"
              />
              <button class="st-btn st-btn--primary" :disabled="!newThemeName.trim()" @click="doSaveTheme">
                {{ savedFlash ? 'Saved' : 'Save current' }}
              </button>
            </div>

            <div v-if="savedThemes.length" class="ap-saved">
              <div v-for="t in savedThemes" :key="t.id" class="ap-saved-row">
                <button class="ap-saved-main" @click="applySavedTheme(t)">
                  <span class="ap-saved-chip" :style="savedPreview(t)" />
                  <span class="ap-saved-name">{{ t.name }}</span>
                </button>
                <button class="st-btn st-btn--sm" @click="startRename(t)">Rename</button>
                <button class="st-btn st-btn--sm pf-danger" @click="deleteSavedTheme(t.id)">Delete</button>
              </div>
            </div>
            <p v-else class="ap-hint ap-hint-under">Nothing saved yet.</p>

            <h3 class="ap-sub">Accent Color</h3>
            <div class="ap-swatches">
              <button
                class="ap-swatch ap-swatch-auto" :class="{ active: isAutoAccent(appearance.accent) }"
                :style="{ background: `linear-gradient(135deg, ${SKY_DARK} 50%, ${SKY_LIGHT} 50%)` }"
                v-tip="'Automatic — Sky, tuned to each theme'" aria-label="Automatic — Sky, tuned to each theme"
                @click="setAppearance({ accent: 'auto' })"
              >
                <!-- Neither half's own onAccentText is right for a mark straddling
                     both: white clears SKY_LIGHT but fails SKY_DARK's 3:1 graphics
                     minimum (2.30:1), so ink — SKY_DARK's own answer — is the one
                     colour that clears both halves. -->
                <svg v-if="isAutoAccent(appearance.accent)" width="14" height="14" viewBox="0 0 24 24" fill="none" :stroke="onAccentText(SKY_DARK)" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
              </button>
              <button
                v-for="p in ACCENT_PRESETS" :key="p.hex"
                class="ap-swatch" :class="{ active: appearance.accent.toLowerCase() === p.hex }"
                :style="{ background: p.hex }" v-tip="p.name"
                @click="setAppearance({ accent: p.hex })"
              >
                <svg v-if="appearance.accent.toLowerCase() === p.hex" width="14" height="14" viewBox="0 0 24 24" fill="none" :stroke="onAccentText(p.hex)" stroke-width="3" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
              </button>
              <label class="ap-custom" :class="{ active: isCustomAccent }" v-tip="'Custom accent'" :style="{ background: accentHex }">
                <svg class="ap-custom-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg>
                <!-- type=color needs a real #rrggbb — 'auto' isn't one, and the
                     native picker would silently show black instead of the
                     colour that is actually applied. -->
                <input type="color" aria-label="Custom accent colour" :value="accentHex" @input="setAppearance({ accent: ($event.target as HTMLInputElement).value })" />
              </label>
            </div>

            <h3 class="ap-sub">Custom Colors <button class="ap-reset" @click="resetCustom">Reset</button></h3>
            <div class="ap-tokens">
              <label v-for="tk in CUSTOM_TOKENS" :key="tk.key" class="ap-token">
                <input type="color" :value="appearance.custom[tk.key] || tk.fallback" @input="setCustomToken(tk.key, ($event.target as HTMLInputElement).value)" />
                <span>{{ tk.label }}</span>
              </label>
              <p class="ap-hint">Editing a custom color switches the theme to <strong>Custom</strong>.</p>
            </div>

            <!-- ── Color & Contrast ── -->
            <h2 id="ap-color" class="st-section">Color &amp; Contrast</h2>
            <div class="ap-cards">
              <button
                v-for="s in SCHEME_OPTS" :key="s.id"
                class="ap-card ap-card-sm" :class="{ active: appearance.scheme === s.id }"
                @click="setAppearance({ scheme: s.id })"
              >{{ s.label }}</button>
            </div>
            <template v-if="appearance.scheme !== 'off'">
              <h3 class="ap-sub">Contrast — {{ CONTRAST_LABELS[contrastIdx] }}</h3>
              <SpringSlider class="ap-slider" aria-label="Contrast" min="0" max="3" step="1" :format="i => CONTRAST_LABELS[i]" :value="contrastIdx" :style="{ '--fill': fillPct(contrastIdx, 0, 3) }" @input="setAppearance({ contrast: CONTRAST_STEPS[+($event.target as HTMLInputElement).value] })" />
              <p class="ap-hint">Scheme generates the whole palette from your accent color. Set the scheme to <strong>Off</strong> to use the theme presets above.</p>
            </template>

            <!-- ── Text Readability ── -->
            <h2 id="ap-readability" class="st-section">Text Readability</h2>
            <h3 class="ap-sub">Text size in chat — {{ appearance.msgSize }}px</h3>
            <SpringSlider class="ap-slider" aria-label="Message font size" min="13" max="20" step="1" :format="v => `${v}px`" :speak="v => `${v} pixels`" :value="appearance.msgSize" :style="{ '--fill': fillPct(appearance.msgSize, 13, 20) }" @input="setAppearance({ msgSize: +($event.target as HTMLInputElement).value })" />

            <div class="st-card">
              <!-- Only where this server runs music: off, there is no music to colour. -->
              <div v-if="musicAvailable" class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Colour music from the artwork</span>
                  <span class="st-field-value muted">The music room takes its colour from the record that is playing. Off keeps your accent.</span>
                </div>
                <ToggleSwitch :model-value="appearance.musicColour === 'artwork'" label="Colour music from the artwork" @update:model-value="setAppearance({ musicColour: appearance.musicColour === 'artwork' ? 'accent' : 'artwork' })" />
              </div>
              <div class="st-field" :class="{ 'st-field-sep': musicAvailable }">
                <div class="st-field-left">
                  <span class="st-field-label">Always underline links</span>
                  <span class="st-field-value muted">Make links stand out more.</span>
                </div>
                <ToggleSwitch :model-value="appearance.underlineLinks" label="Always underline links" @update:model-value="setAppearance({ underlineLinks: !appearance.underlineLinks })" />
              </div>
              <div class="st-field st-field-sep">
                <div class="st-field-left">
                  <span class="st-field-label">Display Name Styles</span>
                  <span class="st-field-value muted">Enable custom display-name colors and effects across Skycord.</span>
                </div>
                <ToggleSwitch :model-value="appearance.displayNameStyles" label="Display name styles" @update:model-value="setAppearance({ displayNameStyles: !appearance.displayNameStyles })" />
              </div>
            </div>

            <h3 class="ap-sub">Interface Font</h3>
            <div class="ap-cards">
              <button v-for="f in UI_FONT_KEYS" :key="f" class="ap-card ap-card-sm" :class="{ active: appearance.fontUi === f }" :style="{ fontFamily: UI_FONTS[f] }" @click="setAppearance({ fontUi: f })">{{ f }}</button>
            </div>

            <h3 class="ap-sub">Monospace Font</h3>
            <div class="ap-cards">
              <button v-for="f in MONO_FONT_KEYS" :key="f" class="ap-card ap-card-sm" :class="{ active: appearance.fontMono === f }" :style="{ fontFamily: MONO_FONTS[f] }" @click="setAppearance({ fontMono: f })">{{ f }}</button>
            </div>

            <!-- ── Visual Density ── -->
            <h2 id="ap-density" class="st-section">Visual Density</h2>
            <h3 class="ap-sub">UI Density</h3>
            <p class="ap-hint ap-hint-top">Adjust how tightly messages and rows are packed.</p>
            <div class="ap-cards">
              <button v-for="d in DENSITY_OPTS" :key="d.id" class="ap-card ap-card-sm" :class="{ active: appearance.density === d.id }" @click="setAppearance({ density: d.id })">{{ d.label }}</button>
            </div>

            <h3 class="ap-sub">Chat Message Display</h3>
            <p class="ap-hint ap-hint-top">Compact puts each message on a single line.</p>
            <div class="ap-cards">
              <button v-for="l in LAYOUT_OPTS" :key="l.id" class="ap-card ap-card-sm" :class="{ active: appearance.msgLayout === l.id }" @click="setAppearance({ msgLayout: l.id })">{{ l.label }}</button>
            </div>

            <h3 class="ap-sub">Space Between Message Groups — {{ appearance.groupSpacing }}px</h3>
            <div class="ap-stepwrap">
              <SpringSlider class="ap-slider" aria-label="Space between message groups" min="0" :max="GAP_STEPS.length - 1" step="1" steady :format="i => `${GAP_STEPS[i]}px`" :speak="i => `${GAP_STEPS[i]} pixels`" :value="gapIdx" :style="{ '--fill': fillPct(gapIdx, 0, GAP_STEPS.length - 1) }" @input="setAppearance({ groupSpacing: GAP_STEPS[+($event.target as HTMLInputElement).value] })" />
              <div class="ap-ticks" :style="{ '--n': GAP_STEPS.length - 1 }"><span v-for="(g, i) in GAP_STEPS" :key="g" :style="{ '--i': i }" :class="{ on: GAP_STEPS[gapIdx] === g }">{{ g }}px</span></div>
            </div>

            <!-- Not on a phone: the screen is already the size it is, and a zoom
                 over 100% turns a 360px phone into a 240px layout. -->
            <template v-if="!isMobile">
              <h3 class="ap-sub">Zoom level — {{ appearance.zoom }}%</h3>
              <p class="ap-hint ap-hint-top">Adjust the size of the interface.</p>
              <div class="ap-stepwrap">
                <SpringSlider class="ap-slider" aria-label="Interface zoom" min="0" :max="ZOOM_STEPS.length - 1" step="1" steady :format="i => `${ZOOM_STEPS[i]}%`" :value="zoomIdx" :style="{ '--fill': fillPct(zoomIdx, 0, ZOOM_STEPS.length - 1) }" @input="setAppearance({ zoom: ZOOM_STEPS[+($event.target as HTMLInputElement).value] })" />
                <div class="ap-ticks ap-ticks-zoom" :style="{ '--n': ZOOM_STEPS.length - 1 }"><span v-for="(z, i) in ZOOM_STEPS" :key="z" :style="{ '--i': i }" :class="{ on: ZOOM_STEPS[zoomIdx] === z }">{{ z }}</span></div>
              </div>
            </template>

            <div class="st-card">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Show send button</span>
                  <span class="st-field-value muted">When off, press Enter to send.</span>
                </div>
                <ToggleSwitch :model-value="appearance.showSendButton" label="Show send button" @update:model-value="setAppearance({ showSendButton: !appearance.showSendButton })" />
              </div>
            </div>

            <!-- ── Emoji ── -->
            <h2 id="ap-motion" class="st-section">Motion</h2>
            <div class="st-card">
              <div class="st-field">
                <div class="st-field-left">
                  <span class="st-field-label">Reduce motion</span>
                  <span class="st-field-value muted prose">
                    Turn off animations and transitions. Worth trying if the app
                    feels sluggish on an older machine, or if movement bothers you.
                  </span>
                </div>
                <ToggleSwitch :model-value="appearance.reduceMotion" label="Reduce motion" @update:model-value="setAppearance({ reduceMotion: !appearance.reduceMotion })" />
              </div>
            </div>
            <p class="ap-hint ap-hint-under">
              Loading spinners keep turning either way — they say something is
              happening, so stopping them would remove information rather than
              movement. If your system already asks for reduced motion, that is
              respected whether this is on or off.
            </p>

            <h2 id="ap-emoji" class="st-section">Emoji</h2>
            <div class="ap-cards">
              <button
                v-for="e in EMOJI_OPTS" :key="e.id"
                class="ap-card" :class="{ active: appearance.emojiPack === e.id }"
                @click="setAppearance({ emojiPack: e.id })"
              >
                <img v-if="e.sample" :src="e.sample" class="ap-emoji-prev" alt="" />
                <span v-else class="ap-emoji-native">😀</span>
                <span class="ap-card-name">{{ e.label }}</span>
              </button>
            </div>

            <!-- ── Share Theme ── -->
            <h2 id="ap-share" class="st-section">Share Theme</h2>
            <p class="ap-hint ap-hint-top">Copy your current look as a code or a link and send it to anyone — they can preview it before keeping it.</p>
            <div class="ap-share">
              <input class="ap-name-input" aria-label="Theme name" v-model="themeName" placeholder="Theme name (optional)" maxlength="60" />
              <button class="st-btn st-btn--primary" @click="copyThemeCode">{{ copyFlash ? 'Copied!' : 'Copy theme code' }}</button>
              <button class="st-btn" :disabled="linkBusy" @click="createShareLink">{{ linkFlash ? 'Link copied!' : linkBusy ? '…' : 'Create share link' }}</button>
            </div>

            <h3 class="ap-sub">Load a theme</h3>
            <textarea
              class="ap-share-input" aria-label="Theme code" rows="2" spellcheck="false"
              placeholder="Paste a skycord-theme:… code here"
              v-model="themeCodeInput"
            />
            <p v-if="shareErr" class="ap-share-err">{{ shareErr }}</p>
            <div class="ap-share">
              <button class="st-btn" :disabled="!themeCodeInput.trim()" @click="previewThemeCode">Preview</button>
              <button class="st-btn st-btn--primary" :disabled="!themeCodeInput.trim()" @click="applyThemeCode">Apply</button>
            </div>
            <p class="ap-hint ap-hint-under">Preview applies the theme temporarily — use <strong>Keep</strong> or <strong>Revert</strong> in the banner. Apply saves it right away.</p>
              </div>

              <aside class="ap-previewcol">
                <!-- Live sample preview — reflects size, spacing, density + compact layout -->
                <div class="ap-preview" :class="{ 'prev-compact': appearance.msgLayout === 'compact' }" :style="{ fontFamily: 'var(--font-ui)' }">
                  <div class="ap-prev-msg">
                    <span class="ap-prev-ts">1:06 PM</span>
                    <div class="ap-prev-av" :style="{ background: accentHex }">S</div>
                    <div class="ap-prev-main">
                      <span class="ap-prev-head"><span class="ap-prev-name">SMD</span><span class="ap-prev-time">Today at 1:06 PM</span></span>
                      <span class="ap-prev-text" :style="{ fontSize: appearance.msgSize + 'px' }">Sphinx of black quartz, judge my vow</span>
                    </div>
                  </div>
                  <div class="ap-prev-msg" :style="{ marginTop: appearance.groupSpacing + 'px' }">
                    <span class="ap-prev-ts">1:06 PM</span>
                    <div class="ap-prev-av ap-prev-av2">M</div>
                    <div class="ap-prev-main">
                      <span class="ap-prev-head"><span class="ap-prev-name">MysticPixie</span><span class="ap-prev-time">Today at 1:06 PM</span></span>
                      <span class="ap-prev-text" :style="{ fontSize: appearance.msgSize + 'px' }">The quick brown fox jumped over the lazy dog · <code :style="{ fontFamily: 'var(--font-mono)' }">code()</code></span>
                    </div>
                  </div>
                </div>
                <p class="ap-prevnote">Every control writes here as you change it.</p>
              </aside>
            </div>
          </template>

          <!-- ── Devices ── -->
          <template v-else-if="page === 'devices'">
            <DevicesPage @signed-out="handleSelfRevoked" />
          </template>

          <!-- ── Voice & Video ── -->
          <template v-else-if="page === 'voice'">
            <VoiceVideoSettings />
          </template>

          <!-- ── Keybinds ── -->
          <template v-else-if="page === 'keybinds'">
            <p class="kb-note">
              These are fixed for now — customising them is not built yet.
              They match Discord's, so anything you already have in your hands
              should work here.
            </p>
            <div class="kb-list">
              <div v-for="k in KEYBINDS" :key="k.label" class="kb-row">
                <span class="kb-label">{{ k.label }}</span>
                <span class="kb-keys">
                  <template v-for="(key, i) in k.keys" :key="key">
                    <kbd class="kb-key">{{ key }}</kbd><span v-if="i < k.keys.length - 1" class="kb-plus">+</span>
                  </template>
                </span>
              </div>
            </div>
          </template>

          <!-- ── Performance ── -->
          <template v-else-if="page === 'performance'">
            <PerformancePage />
          </template>

          <!-- ── Notifications ── -->
          <template v-else-if="page === 'notifications'">
            <NotificationsPage />
          </template>

          <!-- ── Servers (Windows app only) ── -->
          <template v-else-if="page === 'servers'">
            <ServersPage />
          </template>

          <!-- ── Updates (app only) ── -->
          <template v-else-if="page === 'updates'">
            <UpdatesPage />
          </template>

          <!-- ── Debug (seven taps on the icon in About this instance) ── -->
          <template v-else-if="page === 'debug'">
            <DebugPage />
          </template>

          <!-- ── About this instance ── -->
          <template v-else-if="page === 'about'">
            <AboutInstancePage />
          </template>

          <!-- ── Legal ── -->
          <template v-else-if="page === 'legal'">
            <LegalPage />
          </template>
          </div>
          </Transition>

          <!-- See measureTail(): lets the last section reach the top of the
               pane so the sub-nav can actually select it. 0 on pages without
               a sub-nav. -->
          <div v-if="tailH" class="sm-content-tail" :style="{ height: tailH + 'px' }" aria-hidden="true" />
        </div>
      </div>
    </div>
    </Transition>
  </Teleport>

  <!-- ── Field-edit modals — real centered dialogs, not inline rows ───────── -->

  <EditFieldModal
    v-if="activeModal === 'username'"
    title="Change your username"
    description="Enter a new username and your existing password."
    :saving="saving"
    @close="closeModal"
    @done="onModalDone"
  >
    <div>
      <label class="efm-field-label" for="ef-username">Username</label>
      <input id="ef-username" class="efm-input" v-model="editVal" @keydown.enter="onModalDone" autofocus />
      <p class="efm-hint">Please only use numbers, letters, underscores, or periods.</p>
    </div>
    <div>
      <label class="efm-field-label" for="ef-username-pw">Current Password</label>
      <input id="ef-username-pw" class="efm-input" v-model="confirmPassword" type="password" @keydown.enter="onModalDone" />
    </div>
    <p v-if="saveErr" class="efm-err">{{ saveErr }}</p>
  </EditFieldModal>

  <EditFieldModal
    v-if="activeModal === 'email'"
    title="Change your email"
    description="Enter a new email and your existing password."
    :saving="saving"
    @close="closeModal"
    @done="onModalDone"
  >
    <div>
      <label class="efm-field-label" for="ef-email">Email</label>
      <input id="ef-email" class="efm-input" v-model="editVal" type="email" @keydown.enter="onModalDone" autofocus />
    </div>
    <div>
      <label class="efm-field-label" for="ef-email-pw">Current Password</label>
      <input id="ef-email-pw" class="efm-input" v-model="confirmPassword" type="password" @keydown.enter="onModalDone" />
    </div>
    <p v-if="saveErr" class="efm-err">{{ saveErr }}</p>
  </EditFieldModal>

  <EditFieldModal
    v-if="activeModal === 'displayName'"
    title="Change your display name"
    description="This is how your name appears to others — it doesn't need to be unique."
    :saving="saving"
    @close="closeModal"
    @done="onModalDone"
  >
    <div>
      <label class="efm-field-label" for="ef-display">Display Name</label>
      <input id="ef-display" class="efm-input" v-model="editVal" @keydown.enter="onModalDone" autofocus />
    </div>
    <p v-if="saveErr" class="efm-err">{{ saveErr }}</p>
  </EditFieldModal>

  <EditFieldModal
    v-if="activeModal === 'password'"
    title="Update your password"
    description="Enter your current password and a new password."
    :saving="saving"
    @close="closeModal"
    @done="onModalDone"
  >
    <div>
      <label class="efm-field-label" for="ef-pw-current">Current Password <span class="efm-req" aria-hidden="true">*</span></label>
      <input id="ef-pw-current" class="efm-input" v-model="confirmPassword" type="password" required autofocus />
    </div>
    <div>
      <label class="efm-field-label" for="ef-pw-new">New Password <span class="efm-req" aria-hidden="true">*</span></label>
      <input id="ef-pw-new" class="efm-input" v-model="newPassword" type="password" required />
    </div>
    <div>
      <label class="efm-field-label" for="ef-pw-confirm">Confirm New Password <span class="efm-req" aria-hidden="true">*</span></label>
      <input id="ef-pw-confirm" class="efm-input" v-model="confirmNewPassword" type="password" required @keydown.enter="onModalDone" />
    </div>
    <p v-if="saveErr" class="efm-err">{{ saveErr }}</p>
  </EditFieldModal>

  <!--
    Banner colour, positioned at the click rather than at one of its two
    triggers. Fixed, not absolute: it is summoned from the card AND from the
    field row, and an absolute panel can only ever be right for one of them.

    Teleported, and this is load-bearing rather than tidiness. This markup sits
    OUTSIDE the modal's own <Teleport>, so as a plain fixed element it painted
    underneath .sm-overlay (z-index 1000) — present in the DOM, invisible on
    screen, with its backdrop behind the modal too, so clicking the banner
    looked like it did nothing at all. To body, and above the modal it belongs
    to. It stayed visible before this only because it was absolute INSIDE the
    modal, sharing its stacking context.
  -->
  <Teleport to="body">
    <Transition name="pf-pop" @before-enter="onPopEnter">
      <div v-if="showBannerPicker" class="pf-pop">
        <div class="pf-pop-backdrop" @click="showBannerPicker = false" />
        <div class="pf-pop-panel" :style="{ left: bannerPopPos.x + 'px', top: bannerPopPos.y + 'px' }">
          <ColorPicker :model-value="bannerColor" @update:model-value="onBannerColor" />
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- Avatar sub-flow: pick source → crop, or pick a GIF. Same chain the group
       icon uses, so both stay consistent. -->
  <ChangeIconModal
    v-if="avatarPicker === 'change'"
    @upload="onAvatarUpload"
    @chooseGif="avatarPicker = 'gif'"
    @close="avatarPicker = null"
  />
  <EditImageModal
    v-if="avatarPicker === 'edit'"
    :src="avatarUploadSrc"
    :shape="imageTarget === 'banner' ? 'banner' : 'avatar'"
    @apply="onAvatarCropped"
    @apply-crop="onAvatarCroppedAnimated"
    @cancel="avatarPicker = 'change'"
    @close="avatarPicker = null"
  />
  <GifPickerModal
    v-if="avatarPicker === 'gif'"
    @select="onAvatarGif"
    @close="avatarPicker = null"
  />

  <SetStatusModal
    v-if="showStatusModal"
    :user="{
      username:      authUser?.username || 'you',
      displayName:   authUser?.displayName,
      discriminator: authUser?.discriminator,
      avatar:        authUser?.avatar,
      bannerColor:   bannerColor,
      status:        authUser?.status,
    }"
    :text="authUser?.customStatus?.text || ''"
    :saving="savingProfile"
    @save="saveStatus"
    @close="showStatusModal = false"
  />
</template>

<style scoped>
button { background: none; border: none; cursor: pointer; color: inherit; font: inherit; }
img    { display: block; object-fit: cover; }

/* ── Keybinds ── */
.kb-note { font-size: 13.5px; color: var(--text-3); line-height: 1.5; margin-bottom: 20px; max-width: 52ch; }
.kb-list { display: flex; flex-direction: column; }
.kb-row {
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 12px 0; border-bottom: 1px solid var(--divider);
}
.kb-row:last-child { border-bottom: none; }
.kb-label { font-size: 14px; color: var(--text-1); }
.kb-keys  { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.kb-key {
  font-family: var(--font-ui); font-size: 12px; font-weight: 600; line-height: 1;
  color: var(--text-1); background: var(--bg-input);
  border: 1px solid var(--border);
  border-bottom-width: 2px;
  border-radius: var(--edge-sm); padding: 6px 8px; min-width: 24px; text-align: center;
}
.kb-plus { font-size: 11px; color: var(--text-faint); }

/* ── Profile page ── */
.pf-sub { font-size: 13.5px; color: var(--text-3); margin: -6px 0 20px; }
.pf-err {
  padding: 10px 14px; margin-bottom: 14px; border-radius: var(--edge-lg); font-size: 13px;
  background: rgba(var(--danger-rgb), .14); border: 1px solid rgba(var(--danger-rgb), .32); color: var(--danger-text);
}
/*
 * Profile — the card is the stage.
 *
 * Was a 240px rail beside a 340px field column: under 700px of content in a
 * pane that is around 1130px wide, which is why the page read as small. Both
 * columns now size off the pane.
 */
.pf-stage { display: flex; gap: 32px; align-items: flex-start; }
.pf-stagecard {
  width: 380px; flex: none;
  /* Sticky: the field list is longer than the card, and a preview you have to
     scroll back up to check is one you stop looking at. */
  position: sticky; top: 0;
}
.pf-stagenote { font-size: 12px; color: var(--text-faint); text-align: center; margin-top: 12px; }
.pf-controls { flex: 1; min-width: 0; }
/* Control cluster on the right of a field row. Wraps rather than overflowing
   when the pane narrows — Banner carries a swatch and two buttons. */
.pf-ctl { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.pf-ctl .pf-bnwrap { width: 92px; }
.pf-stack { flex-direction: column; align-items: stretch; gap: 10px; }
.pf-stack .st-field-left { margin-bottom: 2px; }

.pf-av { flex: none; }   /* size and shape come from Avatar, which also clips */
/* The idle control now sits in an .st-field on the Account page, which is a
   space-between flex row: the slider needs its own width there rather than
   the flex:1 it had while it owned a full-width Profile field. */
.acc-idlerow { display: flex; align-items: center; gap: 12px; flex-shrink: 0; width: 240px; }
/* On a phone a 240px slider plus the label cannot share a row inside a 375px
   screen, so the row stacks and the slider takes the full width instead. */
.sm-modal.mobile .st-field-idle { flex-wrap: wrap; }
.sm-modal.mobile .st-field-idle .acc-idlerow { width: 100%; }
.pf-idle { flex: 1; min-width: 0; accent-color: var(--accent); cursor: pointer; }
.pf-idleval { font-variant-numeric: tabular-nums; font-size: 13px; color: var(--text-1); min-width: 52px; text-align: right; }
.pf-danger { color: var(--danger-text); background: none; }
.pf-danger:hover:not(:disabled) { background: rgba(var(--danger-rgb), .12); }
.pf-danger:disabled { opacity: .4; cursor: not-allowed; }

.pf-bnwrap { position: relative; }
.pf-bnbox {
  /* 16:5, matching .pc-banner and the crop window. A preview in a different
     shape is not a preview. */
  width: 100%; aspect-ratio: 16 / 5; border-radius: var(--edge-lg); cursor: pointer;
  border: 1px solid var(--seam); transition: filter var(--dur-1) var(--ease-out);
}
.pf-bnbox:hover { filter: brightness(1.25); }
.pf-bnbox { position: relative; overflow: hidden; padding: 0; }
.pf-bnimg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
/* The backdrop is a sibling of the panel, not a wrapper — a full-screen layer
   ABOVE the panel would swallow the very clicks the picker needs. */
.pf-pop-backdrop { position: fixed; inset: 0; z-index: 1400; }
/* Same 120ms grow as the menus. Opening a colour picker is occasional, so it
   earns an animation; it is short because the picker is what you came for. */
.pf-pop-enter-active .pf-pop-panel { transition: opacity var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out); }
.pf-pop-leave-active .pf-pop-panel { transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in); }
.pf-pop-enter-from .pf-pop-panel,
.pf-pop-leave-to   .pf-pop-panel { opacity: 0; transform: scale(.94); }
.pf-pop-panel {
  position: fixed; z-index: 1401;
  background: var(--bg-floor); border-radius: var(--edge-lg); padding: 14px;
  box-shadow: var(--shadow-lg);
}


.pf-textarea {
  width: 100%; background: var(--bg-input); border: 1px solid var(--seam);
  border-radius: var(--edge-md); padding: 10px 12px; color: var(--text-1);
  font: inherit; font-size: 14.5px; line-height: 1.5; resize: vertical; min-height: 74px;
}
.pf-textarea:focus { outline: none; border-color: var(--accent); }
.pf-count { font-size: 11px; color: var(--text-3); text-align: right; margin-top: 6px; font-variant-numeric: tabular-nums; }


/* A card over the dimmed app again (owner, 2026-12-07: "make setting a modal
   again so it suits this ui better"). It filled the screen from 2026-09-02.
   The room behind dims and softens exactly as it does behind every dialog
   (ModalBase, owner-approved O-01), and the Blur switch removes the blur.
   The card is as large as the September rebuild needs: at 1240px wide the page
   area is 972px, so Profile and Appearance keep their side-by-side preview on
   a 1080p screen. Server Settings stays full screen by the owner's choice.
   Pressing on the dim closes, on mousedown like ModalBase: a click would also
   fire for a drag that starts in a field inside the card and ends out here. */
.sm-overlay {
  position: fixed; inset: 0;
  background: var(--scrim);
  -webkit-backdrop-filter: blur(var(--blur-pop));
  backdrop-filter: blur(var(--blur-pop));
  display: flex; align-items: center; justify-content: center;
  z-index: 1000;
}

.sm-modal {
  width: min(1240px, 92vw); height: min(860px, 92vh);
  display: flex; overflow: hidden;
  background: var(--bg-raised);
  border-radius: var(--edge-xl);
  box-shadow: var(--shadow-lg);
  position: relative;
}

/* Enter and leave, on house tokens. The old pair were enter-only `animation`
   keyframes at hardcoded .15s/.18s on Material's curve — so Settings had no
   exit at all, and its timing belonged to no scale in this app.
   The modal keeps transform-origin at the centre: it is not anchored to a
   trigger, so scaling it from one would be a lie about where it came from. */
.sm-enter-active .sm-modal { transition: opacity var(--dur-3) var(--ease-out), transform var(--dur-3) var(--ease-out); }
.sm-leave-active .sm-modal { transition: opacity var(--dur-exit) var(--ease-in), transform var(--dur-exit) var(--ease-in); }
.sm-enter-from .sm-modal,
.sm-leave-to   .sm-modal { opacity: 0; transform: scale(.96); }

.sm-enter-active { transition: opacity var(--dur-3) var(--ease-out); }
.sm-leave-active { transition: opacity var(--dur-exit) var(--ease-in); }
.sm-enter-from, .sm-leave-to { opacity: 0; }

/* Nav */
/* The same 268px rail as Server Settings. Inside the card it needs no wide
   gutter: the card's edge is the gutter, so the padding is the card's own
   (36px down to the first row, level with the page title). */
.sm-nav {
  width: 268px; flex-shrink: 0; background: var(--bg-floor);
  padding: 36px 12px 24px 16px;
  display: flex; flex-direction: column; gap: 2px; overflow: hidden auto;
}
.sm-nav-section { margin-bottom: 10px; }
.sm-nav-label {
  font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px;
  color: var(--text-3); padding: 6px 12px;
}
/* The selected page's fill is one surface (useSharedHighlight) that glides
   between rows; the row keeps only its text colour. Fill, no outline
   (owner-approved N-05, N-09). Rows sit above the surface. */
.sm-nav { --hl-bg: var(--hover-strong); --hl-radius: var(--edge-lg); }
.sm-modal.mobile .sm-nav :deep(.shared-hl) { display: none; }
.sm-nav-item {
  position: relative; z-index: 1;
  display: flex; align-items: center; gap: 10px;
  width: 100%; text-align: left; padding: 10px 12px; border-radius: var(--edge-lg);
  font-size: 16px; color: var(--text-2); transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.sm-nav-item:hover { background: var(--hover); color: var(--text-strong); }
/* Never an accent fill (DESIGN.md's anti-patterns: "the row becomes one more
   coloured thing in a column of coloured things"). The neutral fill is the
   shared surface above. */
.sm-nav-item.active { color: var(--text-strong); }
.sm-nav-item.danger { color: var(--danger-text); margin-top: 4px; }
.sm-nav-item.danger:hover { background: rgba(var(--danger-rgb), .12); }
.sm-nav-divider { height: 1px; background: var(--divider); margin: 8px 10px; }

/*
 * In-page sub-nav — the sections of the page you are already on.
 *
 * This used to be a vertical rail with the active item drawing a hard white
 * segment over it, which put TWO selection idioms in one column: a neutral
 * fill + hairline ring for pages, a bright bar for sections. Reading down the
 * nav they looked like unrelated controls. It is now the same idiom as
 * .sm-nav-item one step down — same fill, same ring, smaller and inset — so
 * the column has one way of saying "this is the one you are on".
 *
 * The rail itself is gone. It was a permanent line carrying no state; the
 * indent already says these belong to the row above.
 */
.sm-subnav-wrap {
  /* The rows open at once and fade in. The 0fr → 1fr track used to animate
     so the Log Out row below slid rather than stepped; animating a grid
     track lays out the nav on every frame (audit finding 19), and a step
     that happens once, with the sub-sections fading in, reads as intended. */
  display: grid; grid-template-rows: 0fr; opacity: 0;
  transition: opacity var(--dur-2) var(--ease-out);
}
.sm-subnav-wrap.open { grid-template-rows: 1fr; opacity: 1; }
.sm-subnav {
  overflow: hidden;               /* required, or 0fr cannot clip the content */
  display: flex; flex-direction: column; gap: 1px;
  padding: 3px 0 6px 12px;
}
.sm-nav-subitem {
  display: block; width: 100%; text-align: left;
  padding: 7px 10px; border-radius: var(--edge-md);
  font-size: 13.5px; font-weight: 500; color: var(--text-3);
  /* Weight is deliberately NOT part of the active state. The scroll-spy
     retargets this on almost every scroll frame, and a weight change re-lays
     out the label under a cursor that is aiming at it. Colour and fill carry
     it instead — both are free to animate. */
  transition: background var(--dur-1) var(--ease-out),
              color var(--dur-1) var(--ease-out),
              transform var(--dur-1) var(--ease-out);
}
/* Touch devices fire :hover on tap and leave it stuck there afterwards. */
@media (hover: hover) and (pointer: fine) {
  .sm-nav-subitem:hover { color: var(--text-1); background: var(--hover); }
}
.sm-nav-subitem:active { transform: scale(.985); }
.sm-nav-subitem.active {
  background: var(--active-bg);
  box-shadow: inset 0 0 0 1px var(--active-ring);
  color: var(--text-strong);
}

/* Content */
/* The right padding is a gutter for the close button, which floats over this
   area — without it the X lands on whatever sits top-right of a page.
   84px = 24px from the card's edge + the 36px circle + 24px clear of it. */
.sm-content {
  flex: 1; padding: 36px 84px 48px 40px; overflow: hidden auto; position: relative;
}
/* A circled X with ESC beneath it — the key that already closes this, said out
   loud. It was a bare 20px glyph in the corner, which is the one control on the
   screen people hunt for. */
.sm-close {
  position: absolute; top: 32px; right: 24px;
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  color: var(--text-3); background: none; border: none; cursor: pointer;
  transition: color var(--dur-1) var(--ease-out);
  z-index: 2;
}
.sm-close-x {
  width: 36px; height: 36px; border-radius: 50%;
  border: 2px solid currentColor;
  display: flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
.sm-close-esc { font-size: 11px; font-weight: 700; letter-spacing: .4px; }
.sm-close:hover { color: var(--text-strong); }
.sm-close:hover .sm-close-x { background: var(--hover); }
.sm-close:active .sm-close-x { transform: scale(.94); }

/* Account page */
.acc-banner {
  display: flex; align-items: center; gap: 16px;
  margin-bottom: 24px; padding: 20px; border-radius: var(--edge-xl);
  position: relative; overflow: hidden; background: rgba(var(--accent-rgb),.08);
}
.acc-banner-bg {
  position: absolute; inset: 0;
  background: linear-gradient(135deg, rgba(var(--accent-rgb),.3), rgba(235,69,158,.15));
}
.acc-av-wrap { position: relative; width: 64px; height: 64px; flex-shrink: 0; z-index: 1; }
.acc-av { width: 64px; height: 64px; border-radius: 50%; border: 3px solid var(--bg-raised); }
.acc-av-status {
  position: absolute; bottom: 2px; right: 2px;
  width: 14px; height: 14px; background: var(--green); border-radius: 50%; border: 2px solid var(--bg-raised);
}
.acc-av-names { z-index: 1; }
.acc-display  { display: block; font-size: 20px; font-weight: 800; color: var(--text-strong); }
.acc-tag      { font-size: 13px; color: var(--text-3); }
.acc-save-msg { padding: 10px 14px; background: rgba(var(--green-rgb), .15); border: 1px solid rgba(var(--green-rgb), .3); border-radius: var(--edge-lg); color: var(--green-text); font-size: 13px; margin-bottom: 14px; }

/* The lift on hover went the way of the others tonight: hover announces that
   a thing is interactive, press answers that it heard you. These buttons had
   the flourish and no press state at all. */
/* Placeholder rows: visibly not ready, rather than looking live and doing
   nothing when clicked. */
.st-field.soon { opacity: .5; }
.st-field.soon .st-btn { cursor: not-allowed; }

.st-field-arrow { color: var(--text-3); width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: var(--edge-md); transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), transform var(--dur-2) var(--ease-out); }
.st-field-arrow:hover { background: var(--hover); color: var(--text-strong); }
/* A whole row that navigates. It is a <button> so it is reachable and
   announced as one control rather than as a div with a clickable arrow inside;
   the arrow is decorative and inherits the row's hover. */
.st-field-link { width: 100%; text-align: left; background: none; border: none; cursor: pointer; font: inherit; transition: background var(--dur-1) var(--ease-out); }
.st-field-link:hover { background: var(--hover); }
.st-field-link:hover .st-field-arrow { color: var(--text-strong); transform: translateX(2px); }
@media (prefers-reduced-motion: reduce) { .st-field-link:hover .st-field-arrow { transform: none } }
.reveal-btn { font-size: 12px; color: var(--accent); font-weight: 600; }
.reveal-btn:hover { text-decoration: underline; }
.acc-standing { display: flex; align-items: center; gap: 14px; padding: 16px 20px; }
.acc-standing-title { font-size: 15px; font-weight: 600; color: var(--text-strong); margin-bottom: 2px; }
.acc-standing-sub   { font-size: 12px; color: var(--text-3); }

/* Appearance */
.ap-swatches { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 8px; }
.ap-swatch {
  width: 40px; height: 40px; border-radius: 50%; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  border: 2px solid transparent; transition: transform var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .ap-swatch:hover { transform: scale(1.08); }
}
.ap-swatch:active { transform: scale(.94); }
.ap-swatch.active { border-color: var(--text-strong); }
.ap-custom {
  position: relative; width: 40px; height: 40px; border-radius: 50%; cursor: pointer;
  border: 2px solid transparent;
  display: flex; align-items: center; justify-content: center;
  box-shadow: inset 0 0 0 2px var(--active-ring);
  transition: transform var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
}
.ap-custom:hover { transform: scale(1.08); }
.ap-custom.active { border-color: var(--text-strong); }
/* Swatch background is the live accent (inline style) — stroke follows the
   same measured token a solid accent fill uses anywhere else, not a hardcoded
   white that only reads on the darker presets. */
.ap-custom-ico { stroke: var(--text-on-accent); opacity: .92; filter: drop-shadow(var(--shadow-xs)); pointer-events: none; }
.ap-custom input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
/*
 * Appearance — controls left, live preview right.
 *
 * The preview was a block at the top of the flow that scrolled away after the
 * first section, so eight of the nine sections adjusted something you could no
 * longer see. Sticky column instead.
 */
.ap-stage { display: flex; gap: 36px; align-items: flex-start; }
/* No position here — the scroll-spy measures each heading's offsetTop against
   .sm-content, and making this an offsetParent would rebase all of them. */
.ap-controls { flex: 1; min-width: 0; }
.ap-previewcol { width: 380px; flex: none; position: sticky; top: 0; }
.ap-prevnote { font-size: 12px; color: var(--text-faint); text-align: center; margin-top: 12px; }

.ap-cards { display: flex; gap: 12px; flex-wrap: wrap; }
.ap-card {
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  padding: 10px; border-radius: var(--edge-xl); cursor: pointer;
  border: 2px solid var(--border); background: var(--bg-panel);
  transition: border-color var(--dur-1) var(--ease-out); min-width: 96px;
  font-size: 13px; font-weight: 600; color: var(--text-1);
}
.ap-card.active { border-color: var(--accent); }
.ap-card-preview { width: 72px; height: 44px; border-radius: var(--edge-md); background: var(--bg-chat); border: 1px solid var(--hover); }
.ap-card.theme-midnight .ap-card-preview { background: #1a1b1f; }
.ap-card.theme-amoled .ap-card-preview { background: #000; }
.ap-card-sm { min-width: 0; padding: 10px 20px; }
/* Light / Dark: the two big choices, and the variants of whichever is on. */
.ap-mode { min-width: 150px; }
.ap-mode-preview { width: 132px; height: 72px; }
.ap-auto { margin-top: 14px; }
.ap-variants { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.ap-chip {
  padding: 6px 14px; border-radius: var(--edge-pill); cursor: pointer;
  border: 1px solid var(--border); background: var(--bg-panel);
  font-size: 13px; font-weight: 600; color: var(--text-2);
  transition: border-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out);
}
.ap-chip:hover { color: var(--text-1); }
.ap-chip.active { border-color: var(--accent); color: var(--text-strong); }
.ap-emoji-prev { width: 32px; height: 32px; object-fit: contain; }
.ap-emoji-native { font-size: 30px; line-height: 32px; }

/* Live preview pane */
.ap-preview { background: var(--bg-chat); border: 1px solid var(--border); border-radius: var(--edge-xl); padding: 16px; }
.ap-prev-msg { display: flex; gap: 12px; padding: var(--row-pad-y, 2px) 0; }
.ap-prev-ts { display: none; font-size: 11px; color: var(--text-faint); min-width: 52px; text-align: right; line-height: 1.5; }
/* Background is the live accent (inline style, below) — the token measured
   against it, not a hardcoded white that only ever suited the old blurple. */
.ap-prev-av { width: 38px; height: 38px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: var(--text-on-accent); font-weight: 700; }
/* This second avatar's background is the app's green, not the accent — it must
   not inherit --text-on-accent above, which is only ever measured against the
   accent and would go wrong the moment an accent choice flips it to ink.
   --text-on-green is its own measurement against --green, and for #23a55a
   that answer is ink, not the white this rule hand-picked before. */
.ap-prev-av2 { background: var(--green); color: var(--text-on-green); }
.ap-prev-main { min-width: 0; }
.ap-prev-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
.ap-prev-name { font-weight: 600; color: var(--text-strong); }
.ap-prev-time { font-size: 11px; color: var(--text-faint); }
.ap-prev-text { display: block; color: var(--text-1); line-height: 1.4; }
.ap-prev-text code { background: var(--bg-input); padding: 1px 6px; border-radius: var(--edge-sm); font-size: 13px; }

/* Compact: single line — [time] Name text, no avatar */
.ap-preview.prev-compact .ap-prev-msg { align-items: baseline; gap: 8px; margin-top: 4px !important; padding: 1px 0; }
.ap-preview.prev-compact .ap-prev-av { display: none; }
.ap-preview.prev-compact .ap-prev-ts { display: inline-block; }
.ap-preview.prev-compact .ap-prev-main { display: inline; }
.ap-preview.prev-compact .ap-prev-head { display: inline; margin: 0; }
.ap-preview.prev-compact .ap-prev-time { display: none; }
.ap-preview.prev-compact .ap-prev-name { margin-right: 8px; }
.ap-preview.prev-compact .ap-prev-text { display: inline; }

/* Custom token pickers */
.ap-tokens { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; }
.ap-token { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-2); cursor: pointer; }
.ap-token input { width: 32px; height: 32px; border: none; border-radius: var(--edge-lg); background: none; cursor: pointer; padding: 0; }
.ap-hint { width: 100%; font-size: 12px; color: var(--text-faint); margin-top: 2px; }
.ap-hint strong { color: var(--text-2); }
.ap-reset { margin-left: 10px; font-size: 11px; font-weight: 600; color: var(--accent); text-transform: none; letter-spacing: 0; cursor: pointer; }
.ap-reset:hover { text-decoration: underline; }

/* Sub-headings (controls grouped under a section title) */
.ap-sub {
  font-size: 12px; font-weight: 700; color: var(--text-strong);
  margin: 22px 0 8px;
}
.ap-hint-top { margin: -4px 0 10px; }
.st-field-sep { border-top: 1px solid var(--border); }

/* ── Touch targets on a phone ──────────────────────────────────────────────
 * This modal teleports to <body>, so it sits OUTSIDE `.shell` and every
 * `.shell.mobile …` rule in ChatApp.vue misses it. That is why the settings
 * pages never got the mobile pass the rest of the app did — not an oversight
 * in the sweep, a structural gap. `.sm-modal.mobile` is this modal's own
 * mobile flag and is the correct condition here.
 * Measured at 375px before this: Edit buttons 36px, Reveal 35x16, the idle
 * slider 16px tall, accent swatches 40px.
 */
.sm-modal.mobile .st-btn { min-height: 44px; }
/* Was a bare 12px text link — 16px tall and effectively un-hittable. Padding
   gives it a target without turning it into a button visually. */
.sm-modal.mobile .reveal-btn { min-height: 44px; padding: 0 10px; margin: -10px -10px -10px 0; }
/* A range input's box IS its drag area; padding does nothing. */
.sm-modal.mobile .pf-idle { height: 44px; }
.sm-modal.mobile .ap-swatch { width: 44px; height: 44px; }
.sm-modal.mobile .ap-swatch:hover { transform: none; }
.sm-modal.mobile .ap-swatch:active { transform: scale(.94); }

/* Sliders — fully theme-driven: unfilled groove = --bg-input, fill + thumb =
   --accent (the --fill % is bound inline per slider). */
.ap-slider {
  -webkit-appearance: none; appearance: none;
  width: 100%; max-width: 560px; height: 6px; border-radius: var(--edge-pill); cursor: pointer;
  margin: 4px 0 16px;
  background:
    linear-gradient(var(--accent), var(--accent)) 0 / var(--fill, 50%) 100% no-repeat,
    var(--bg-input);
}
.ap-slider::-webkit-slider-runnable-track { -webkit-appearance: none; height: 6px; background: transparent; border-radius: var(--edge-pill); }
.ap-slider::-moz-range-track { height: 6px; background: transparent; border-radius: var(--edge-pill); }
.ap-slider::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none;
  width: 16px; height: 16px; margin-top: -6px; border-radius: 50%;
  background: var(--accent); border: 2px solid var(--bg-panel); box-shadow: var(--shadow-xs);
}
.ap-slider::-moz-range-thumb {
  width: 16px; height: 16px; border-radius: 50%;
  background: var(--accent); border: 2px solid var(--bg-panel);
}
.ap-stepwrap { max-width: 560px; margin-bottom: 16px; }
.ap-stepwrap .ap-slider { margin-bottom: 0; }
/* Each label sits where its stop rests on the slider (the circle's travel, which
   starts half a circle in), so the pill opens over its own label. */
.ap-ticks { position: relative; height: 12px; margin-top: 6px; }
.ap-ticks span {
  position: absolute; top: 0; translate: -50% 0; white-space: nowrap;
  left: calc(var(--slider-circle) / 2 + var(--i) * (100% - var(--slider-circle)) / var(--n));
  font-size: 10px; color: var(--text-faint); transition: color var(--dur-1) var(--ease-out);
}
.ap-ticks span.on { color: var(--accent); font-weight: 700; }
.ap-ticks-zoom span { font-size: 9px; }

/* Share theme */
.ap-share { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; }
/* The other .ap-hint-top uses sit directly under a HEADING, where a negative
   top margin correctly tightens them to it. This one sits under a BUTTON ROW,
   where that same rule crushed the text against the buttons. */
.ap-hint-under { margin: 12px 0 4px; }
.ap-share-input {
  width: 100%; max-width: 680px; resize: vertical; min-height: 46px;
  background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--edge-lg);
  padding: 10px 12px; color: var(--text-1); font-family: var(--font-mono); font-size: 12.5px;
  word-break: break-all;
}
.ap-share-input:focus { outline: none; border-color: var(--accent); }
.ap-share-err { font-size: 12px; color: var(--danger-text); margin: 6px 0 2px; }
.ap-name-input {
  background: var(--bg-input); border: 1px solid var(--border); border-radius: var(--edge-md);
  padding: 8px 12px; color: var(--text-1); font-size: 14px; min-width: 180px;
}
.ap-name-input:focus { outline: none; border-color: var(--accent); }

/* Toggle */
/* On the accent the knob takes the accent's own measured ink: --toggle-knob
   is tuned to the grey track, and the member may set any accent. */

/* Scrollbar */
/* ══ MOBILE ═══════════════════════════════════════════════════════════════
   The nav is 268px wide, so on a 375px screen the content pane gets 92px.
   That's not a layout you can shrink into — it has to become a stack, the same
   two-screen model the app shell uses. Nav is the root; picking a category
   pushes the page over it. */
.sm-modal.mobile {
  width: 100%; height: 100%; border-radius: 0; box-shadow: none;
  max-width: none;
  position: relative;
}
/* Full-bleed, so it reads as a screen rather than a card floating on a phone.
   No backdrop blur either: nothing behind it shows, and phones are where the
   blur costs most (ModalBase drops it on phones too). */
.sm-overlay:has(.sm-modal.mobile) {
  background: var(--bg-raised);
  -webkit-backdrop-filter: none; backdrop-filter: none;
}
/* The connection strip (ConnectionBanner, z-index 10000) is pinned over the top
   edge and publishes its height as --conn-h while it is up. This overlay is
   position:fixed against the viewport, so it has to start below the strip
   itself. That height already includes the status-bar inset the strip pads for,
   so while it is up the header must not add the inset a second time. */
@media (max-width: 768px) {
  .sm-overlay {
    top: var(--conn-h, 0px);
    --sm-top-inset: max(0px, env(safe-area-inset-top) - var(--conn-h, 0px));
  }
}

.sm-modal.mobile .sm-nav,
.sm-modal.mobile .sm-content {
  position: absolute; inset: 0;
  width: 100%; padding-left: 0; padding-right: 0;
  /* Going back: 240ms on the house curve (owner-approved N-10). */
  transition: transform var(--dur-3) var(--ease-out), box-shadow var(--dur-3) var(--ease-out);
}
.sm-modal.mobile .sm-nav     { padding-top: 0; z-index: 1; }
/* Explicit background is required, not decorative. Side by side these panes sat
   on the modal's own background; stacked, the content pane is a transparent
   layer over the nav, and the category list shows straight through the page. */
.sm-modal.mobile .sm-content {
  padding-top: 0; z-index: 2;
  transform: translate3d(100%, 0, 0);
  background: var(--bg-raised);
}

/* A push (owner-approved N-10): the page pushes the list fully out on the
   page spring, and going back reverses it in 240ms (the rule above). Server
   Settings does the same. */
.sm-modal.mobile.m-detail .sm-nav     { transform: translate3d(-100%, 0, 0); }
.sm-modal.mobile.m-detail .sm-content { transform: translate3d(0, 0, 0); box-shadow: var(--shadow-drawer); }
.sm-modal.mobile.m-detail .sm-nav,
.sm-modal.mobile.m-detail .sm-content { transition: transform var(--spring-page-dur) var(--spring-page), box-shadow var(--spring-page-dur) var(--spring-page); }

/* Nav rows become list rows: full-bleed, 48px tall, chevron pushed right. */
/* flex-start + gap, NOT space-between: rows like "Log Out" have an icon next to
   their label, and space-between flings the two to opposite edges. The chevron
   is pushed right by its own margin-left: auto, which is all that was needed. */
.sm-modal.mobile .sm-nav-item {
  display: flex; align-items: center; justify-content: flex-start; gap: 10px;
  min-height: 48px; padding: 12px 16px; border-radius: 0; font-size: 15px;
}
.sm-modal.mobile .sm-nav-item:active { background: var(--hover); }
/* Highlighting the "current" row is desktop grammar — the two panes are visible
   at once there. In a stack you're either on the list or on the page, so a
   permanently-lit row just looks like a stuck selection. */
.sm-modal.mobile .sm-nav-item.active { background: transparent; box-shadow: none; color: var(--text-1); }
.sm-nav-chev { color: var(--icon); flex-shrink: 0; margin-left: auto; }
.sm-modal.mobile .sm-nav-label { padding-left: 16px; }
.sm-modal.mobile .sm-nav-divider { margin: 8px 0; }
/* The in-page sub-nav duplicates headings that are already in the scrolling
   page; on a narrow screen it's a second nav competing with the first. */
.sm-modal.mobile .sm-subnav-wrap { display: none; }

/* Sticky header on both panes, with the top safe-area inset baked in. */
.sm-mhead {
  position: sticky; top: 0; z-index: 5;
  display: flex; align-items: center; gap: 4px;
  padding: var(--sm-top-inset, env(safe-area-inset-top)) 8px 0;
  min-height: calc(56px + var(--sm-top-inset, env(safe-area-inset-top)));
  background: var(--bg-floor);
  border-bottom: 1px solid var(--border);
  margin-bottom: 8px;
}
.sm-mhead-detail { background: var(--bg-raised); }
.sm-mhead-title {
  font-size: 17px; font-weight: 700; color: var(--text-strong);
  flex: 1; text-align: center;
  /* Tighter tracking as the size grows, per the type scale. */
  letter-spacing: -0.01em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
/* The list pane has no back button, so its title would sit off-centre against
   a lone close button — left-aligning it is honest rather than faking balance. */
.sm-nav .sm-mhead-title { text-align: left; padding-left: 8px; }
.sm-mhead-btn {
  display: flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 44px;
  color: var(--text-2); border-radius: var(--edge-lg); flex-shrink: 0;
}
.sm-mhead-btn:active { background: var(--hover); color: var(--text-strong); }

/* Page content needs its own gutter now that the pane padding is gone.
   A margin, not padding: padding on a page's first-level card put the card's
   own background edge to edge and then padded its contents a second time, so
   the text column was 32px narrower than it needed to be (Account,
   Notifications, Performance). `clip` rather than `hidden` so a child that is a
   hair too wide is cut where it ends instead of becoming something to scroll
   sideways to — hidden is still programmatically scrollable, clip is not. */
.sm-modal.mobile .sm-content > :not(.sm-mhead) {
  margin-left: 16px; margin-right: 16px;
  overflow-x: clip;
}
/* The scroller itself: only ever vertical. (Computes to hidden next to
   overflow-y: auto; the clip above is what actually stops the drift.) */
.sm-modal.mobile .sm-content { overflow-x: clip; overscroll-behavior-x: none; }

@media (prefers-reduced-motion: reduce) {
  .sm-modal.mobile .sm-nav,
  .sm-modal.mobile .sm-content,
  .sm-modal.mobile.m-detail .sm-nav,
  .sm-modal.mobile.m-detail .sm-content { transition: none; }
}

.sm-content::-webkit-scrollbar, .sm-nav::-webkit-scrollbar { width: 4px; }
.sm-content::-webkit-scrollbar-track, .sm-nav::-webkit-scrollbar-track { background: transparent; }
.sm-content::-webkit-scrollbar-thumb, .sm-nav::-webkit-scrollbar-thumb { background: var(--track); border-radius: 2px; }

/* ── Profile / Appearance stages: press feedback and stacking ── */

/* These are pressed constantly and acknowledged nothing. */
.ap-card:active,
.pf-bnbox:active { transform: scale(.97); }
.ap-card { transition: border-color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out); }
.pf-bnbox:active { transition: transform var(--dur-1) var(--ease-out); }

/* The banner swatch is the one control whose whole job is showing a colour, so
   the colour is the one thing here that animates — it is being chosen, and the
   change should read as a change rather than a cut. */
.pf-bnbox { transition: background var(--dur-2) var(--ease-out), filter var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out); }
@media (hover: hover) and (pointer: fine) {
  .pf-bnbox:hover { filter: brightness(1.25); }
}

/*
 * Below this the pane is too narrow for a column plus a 380px preview without
 * squeezing the controls back to where they started. Preview goes on top
 * rather than to the bottom — it is the thing being watched.
 *
 * The columns need 768px of page content. Full screen that arrived at a
 * 1180px window; in the card (min(1240px, 92vw), less the 268px nav and the
 * page's 40 + 84px padding) it arrives at 1261px.
 */
@media (max-width: 1260px) {
  .pf-stage, .ap-stage { flex-direction: column-reverse; gap: 24px; }
  .pf-stagecard, .ap-previewcol { width: 100%; position: static; }
  .pf-stagecard { max-width: 420px; }
  .ap-previewcol { max-width: 560px; }
}

/* Phone: one column, and sticky would eat half the screen. */
/* stretch, not the desktop flex-start: in a column, flex-start sizes each child
   to its content, so one nowrap line made the whole controls column wider than
   the phone (Appearance measured 698px at 360). */
.sm-modal.mobile .pf-stage,
.sm-modal.mobile .ap-stage { flex-direction: column; align-items: stretch; gap: 20px; }
.sm-modal.mobile .pf-stagecard,
.sm-modal.mobile .ap-previewcol { width: 100%; max-width: none; position: static; }
.sm-modal.mobile .pf-ctl { justify-content: flex-start; }
.sm-modal.mobile .pf-stage .st-field { flex-wrap: wrap; gap: 10px; }
/* Rows whose control is wider than half the screen (avatar + two buttons, a
   banner swatch + two buttons, a status with Set and Clear): label above,
   controls below, so nothing sits on top of its own label or gets cut. */
.sm-modal.mobile .pf-row-stack { flex-direction: column; align-items: stretch; gap: 12px; }
.sm-modal.mobile .pf-row-stack .st-field-left { flex: none; }
.sm-modal.mobile .pf-row-stack .pf-ctl { gap: 10px; }
.sm-modal.mobile .pf-row-stack .pf-ctl .st-btn { flex: 1 1 0; }
.sm-modal.mobile .pf-row-stack .pf-ctl .pf-bnwrap { flex: 1 1 100%; width: auto; max-width: 260px; }
.sm-modal.mobile .pf-row-stack .pf-ctl .pf-av { flex: none; }


/* ── Saved themes ── */
.ap-save { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 14px; }
.ap-saved { display: flex; flex-direction: column; gap: 8px; max-width: 560px; }
.ap-saved-row { display: flex; align-items: center; gap: 8px; }
.ap-saved-main {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px;
  padding: 8px 12px; border-radius: var(--edge-lg); background: var(--bg-panel);
  color: var(--text-1); font-size: 14px; text-align: left;
  transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .ap-saved-main:hover { background: var(--hover-strong); }
}
.ap-saved-main:active { transform: scale(.99); }
.ap-saved-chip { width: 44px; height: 28px; border-radius: var(--edge-sm); flex: none; border: 1px solid var(--border); }
.ap-saved-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ══ PHONE: Appearance, and touch sizes ═══════════════════════════════════
   Everything here sits under `.sm-modal.mobile`, so the desktop look is
   untouched. Layout first: the controls column must be exactly as wide as the
   screen (see the stretch above), so grids reflow, chips wrap and nothing
   needs sideways scrolling. */

/* Option cards: a grid that reflows rather than a row that overflows. */
.sm-modal.mobile .ap-cards {
  display: grid; gap: 10px;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
}
/* Light / Dark are the two big previews: always two equal columns. */
.sm-modal.mobile .ap-cards.ap-modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.sm-modal.mobile .ap-card { min-width: 0; text-align: center; overflow-wrap: anywhere; }
.sm-modal.mobile .ap-mode-preview { width: 100%; }
/* Segmented buttons: 44px to press, label centred however many lines it takes
   ("JetBrains Mono" wraps in a third of the screen). */
.sm-modal.mobile .ap-card-sm { min-height: 44px; justify-content: center; padding: 10px 8px; }

/* Variant chips keep their pill shape, with a 44px hit height. */
.sm-modal.mobile .ap-variants { gap: 10px; }
.sm-modal.mobile .ap-chip {
  display: inline-flex; align-items: center; justify-content: center;
  min-height: 44px; padding: 0 18px;
}

/* Swatches wrap (they already did); the custom one matches the others' 44px. */
.sm-modal.mobile .ap-custom { width: 44px; height: 44px; }
.sm-modal.mobile .ap-custom:hover { transform: none; }
.sm-modal.mobile .ap-custom:active { transform: scale(.94); }

/* Custom colour pickers: each label wraps to its own line when it must, and the
   whole label is the 44px target for the little colour well inside it. */
.sm-modal.mobile .ap-tokens { gap: 4px 16px; }
.sm-modal.mobile .ap-token { min-height: 44px; flex: 1 1 100%; }
/* The inline "Reset" in a heading: a 44px hit box that does not grow the line. */
.sm-modal.mobile .ap-reset { position: relative; }
.sm-modal.mobile .ap-reset::after { content: ''; position: absolute; inset: -16px -10px; }

/* Name fields: full width on their own line, 44px tall. */
.sm-modal.mobile .ap-name-input { flex: 1 1 100%; min-width: 0; min-height: 44px; font-size: 16px; }
.sm-modal.mobile .ap-save .st-btn,
.sm-modal.mobile .ap-share .st-btn { flex: 1 1 140px; }
.sm-modal.mobile .ap-share-input { max-width: none; }

/* Saved themes: the name gets the whole row, Rename and Delete share the next. */
.sm-modal.mobile .ap-saved { max-width: none; }
.sm-modal.mobile .ap-saved-row { flex-wrap: wrap; }
.sm-modal.mobile .ap-saved-main { flex: 1 1 100%; min-height: 44px; }
.sm-modal.mobile .ap-saved-row .st-btn { flex: 1 1 0; }

/* Sliders: a 44px-tall hit area with the same thin 6px track. The groove and
   fill are drawn on the track pseudo-element instead of on the input, because
   the input's own box is the drag area and it is now much taller than the line
   it should look like. */
.sm-modal.mobile .ap-slider { height: 44px; margin: 0 0 4px; background: none; max-width: none; }
/* Two rules, not one selector list: a browser that does not know one of the
   pseudo-elements throws the whole list away. */
.sm-modal.mobile .ap-slider::-webkit-slider-runnable-track {
  background:
    linear-gradient(var(--accent), var(--accent)) 0 / var(--fill, 50%) 100% no-repeat,
    var(--bg-input);
}
.sm-modal.mobile .ap-slider::-moz-range-track {
  background:
    linear-gradient(var(--accent), var(--accent)) 0 / var(--fill, 50%) 100% no-repeat,
    var(--bg-input);
}
.sm-modal.mobile .ap-stepwrap { max-width: none; }

/* Toggles: the same look as the settings switches (48 x 28), with the hit area
   grown to 44px by a transparent box rather than by a bigger control. */

/* Text areas and fields typed into: 16px so the keyboard opens without a zoom. */
.sm-modal.mobile .pf-textarea,
.sm-modal.mobile .ap-share-input { font-size: 16px; }
</style>