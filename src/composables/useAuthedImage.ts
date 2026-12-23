/**
 * Pictures behind the sign-in, for an <img>.
 *
 * A saved song's cover is served by the API, which reads a Bearer header, and
 * an <img> cannot send one. So the picture is fetched with the token, as a
 * song's audio is, and shown from an object URL.
 *
 * It always ends in one of two ways: a `src`, or the state `none`, which is
 * the caller's word to draw its fallback art. A cover can be missing for good
 * (a song without one) or for now (the server forgot it in a restart), and
 * neither is worth waiting on or asking about again and again.
 */
import { computed, onScopeDispose, shallowReactive, shallowRef, toValue, watch, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import { useAuth } from './useAuth'

export type AuthedImageState = 'none' | 'loading' | 'ready'

/**
 * Pictures kept, on screen or not: a few screens of a library, so scrolling
 * back is instant. The browser's own cache has the ones let go of. Those on
 * screen are never dropped, so a list longer than this holds them until it goes.
 */
export const MAX_IMAGES = 100
/** How long a picture that could not be had is not asked for again. After that, showing it anew asks once more. */
export const RETRY_AFTER_MS = 60_000

interface Picture {
  state: AuthedImageState
  url: string | null
  /** How many are showing it. Its URL is not revoked while any is. */
  users: number
  /** When it last could not be had. */
  failedAt: number
}

/** By path, the least recently shown first. */
const pictures = new Map<string, Picture>()

/** Drop the oldest nobody is showing, down to the limit. One on its way is dropped once it is in. */
const trim = (): void => {
  for (const [path, p] of pictures) {
    if (pictures.size <= MAX_IMAGES) return
    if (p.users || p.state === 'loading') continue
    if (p.url) URL.revokeObjectURL(p.url)
    pictures.delete(path)
  }
}

const load = async (path: string, p: Picture): Promise<void> => {
  p.state = 'loading'
  try {
    const { accessToken } = useAuth()
    const res = await fetch(path, {
      headers: accessToken.value ? { Authorization: `Bearer ${accessToken.value}` } : {},
      credentials: 'include',
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    // A proxy that does not know the path answers 200 with the app's own page.
    if (!blob.type.startsWith('image/')) throw new Error('Not a picture')
    p.url = URL.createObjectURL(blob)
    p.state = 'ready'
  } catch {
    p.failedAt = Date.now()
    p.state = 'none'
  }
  trim()
}

/** One request per path, however many show it: whoever comes second finds it loading, or done. */
const hold = (path: string): Picture => {
  const p = pictures.get(path)
    ?? shallowReactive<Picture>({ state: 'none', url: null, users: 0, failedAt: -Infinity })
  pictures.delete(path)
  pictures.set(path, p)
  p.users++
  if (p.state === 'none' && Date.now() - p.failedAt >= RETRY_AFTER_MS) void load(path, p)
  trim()
  return p
}

const letGo = (p: Picture | null): void => {
  if (!p) return
  p.users--
  trim()
}

/**
 * The picture at `path`, for as long as the calling component lives. No path
 * is no picture, and nothing is asked.
 */
export const useAuthedImage = (path: MaybeRefOrGetter<string | null | undefined>): {
  /** For the <img>, or null while there is nothing to show. */
  src: ComputedRef<string | null>
  /** `none` means there is no picture and none on its way: draw the fallback art. */
  state: ComputedRef<AuthedImageState>
} => {
  const held = shallowRef<Picture | null>(null)
  watch(() => toValue(path) || null, now => {
    const before = held.value
    held.value = now ? hold(now) : null
    letGo(before)
  }, { immediate: true })
  onScopeDispose(() => { letGo(held.value); held.value = null })
  return {
    src: computed(() => held.value?.url ?? null),
    state: computed(() => held.value?.state ?? 'none'),
  }
}
