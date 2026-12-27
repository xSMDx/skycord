import { ref, computed } from 'vue'
import { offlineMessage } from './offlineMessage'

/** A custom status line. `clearAt` null = it never expires. The server already
 *  filters expired ones out, so anything present here is live. */
export interface CustomStatus {
  text:    string
  clearAt: string | null
}

export interface PublicUser {
  id:            string
  username:      string
  email:         string
  displayName:   string
  discriminator: string
  avatar:        string | null
  bio:           string
  role:          'owner' | 'admin' | 'mod' | 'vip' | 'member'
  status:        string
  isVerified:    boolean
  bannerColor:   string | null
  banner:        string | null
  customStatus:  CustomStatus | null
  createdAt:     string
}
 
// ── Singleton state ────────────────────────────────────────────────────
const user        = ref<PublicUser | null>(null)
const accessToken = ref<string | null>(null)
const loading     = ref(false)
const initialized = ref(false)

// ── Server reachability ────────────────────────────────────────────────
// The dev proxy answers with a bodyless 500 when the API process is down —
// indistinguishable from a real error unless we probe. `serverDown` drives a
// persistent banner on the auth page and self-clears by re-probing /health.
const serverDown = ref(false)
let probeTimer: ReturnType<typeof setTimeout> | null = null

const probeServer = async (): Promise<void> => {
  try {
    const r = await fetch('/health', { cache: 'no-store' })
    serverDown.value = !r.ok
  } catch { serverDown.value = true }
  if (probeTimer) { clearTimeout(probeTimer); probeTimer = null }
  if (serverDown.value) probeTimer = setTimeout(() => { void probeServer() }, 5000)
}

// A response whose body isn't JSON is the proxy talking, not the API.
const readJson = async (res: Response): Promise<any | null> => {
  try { return await res.json() } catch { return null }
}

const flagServerDown = (path: string, detail: unknown) => {
  console.error(`[auth] ${path} unreachable — API server down behind the dev proxy?`, detail)
  serverDown.value = true
  void probeServer()
}
 
const authFetch = async (path: string, opts: RequestInit = {}): Promise<Response> => {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers as Record<string, string> ?? {}),
  }
  if (accessToken.value) headers['Authorization'] = `Bearer ${accessToken.value}`
  return fetch(path, { ...opts, headers, credentials: 'include' })
}
 
let _timer: ReturnType<typeof setTimeout> | null = null

/** How soon a renewal that got no verdict is tried again: well inside the
 *  minute the access token has left when the 14-minute timer fires. */
const RETRY_MS = 30 * 1000

const scheduleRefresh = (ms = 14 * 60 * 1000) => {
  if (_timer) clearTimeout(_timer)
  _timer = setTimeout(() => silentRefresh(), ms)
}

/** Only while someone is signed in: at startup there is no session to keep,
 *  and signing out while a renewal was on its way ends the session. */
const retrySoon = () => { if (accessToken.value) scheduleRefresh(RETRY_MS) }

/** Exported for useSocket: a rejected socket handshake is usually an expired
 *  access token, and the socket layer needs to mint a new one before retrying.
 *  The 14-minute timer above cannot be relied on for that — see the call site.
 *
 *  Only a 401 signs the session out. It is the one answer the server turns a
 *  renewal down with: no refresh cookie, a user or a device that is gone, a
 *  token revoked or expired (authController.refresh). Anything else says
 *  nothing about the session: no answer at all, the dev proxy's bodyless 500
 *  or a reverse proxy's 502 while the API restarts, the limiter's 429. Signing
 *  out on those signed out everyone whose renewal landed in a restart. They
 *  keep the session and try again soon, because nothing else renews a token
 *  whose renewal failed: useApi does not refresh on a 401 by itself. */
export const silentRefresh = async (): Promise<boolean> => {
  try {
    const res = await authFetch('/auth/refresh', { method: 'POST' })
    if (res.status === 401) {
      user.value = null; accessToken.value = null
      if (_timer) { clearTimeout(_timer); _timer = null }
      return false
    }
    if (!res.ok) { retrySoon(); return false }
    const data = await res.json()
    accessToken.value = data.accessToken
    scheduleRefresh()
    return true
  } catch { retrySoon(); return false }
}
 
export const useAuth = () => {
  const isAuthed = computed(() => !!user.value && !!accessToken.value)
 
  const register = async (payload: {
    username: string; email: string; password: string; displayName?: string
  }) => {
    loading.value = true
    try {
      const res  = await authFetch('/auth/register', { method: 'POST', body: JSON.stringify(payload) })
      const data = await readJson(res)
      if (!res.ok) {
        if (!data) { flagServerDown('/auth/register', `HTTP ${res.status}, non-JSON body`); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
        return { ok: false as const, errors: data.errors, message: data.message }
      }
      serverDown.value = false
      accessToken.value = data.accessToken
      user.value = data.user
      scheduleRefresh()
      return { ok: true as const }
    } catch (e) { flagServerDown('/auth/register', e); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
    finally   { loading.value = false }
  }
 
  const login = async (payload: { identifier: string; password: string }) => {
    loading.value = true
    try {
      const res  = await authFetch('/auth/login', { method: 'POST', body: JSON.stringify(payload) })
      const data = await readJson(res)
      if (!res.ok) {
        if (!data) { flagServerDown('/auth/login', `HTTP ${res.status}, non-JSON body`); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
        return { ok: false as const, errors: data.errors, message: data.message }
      }
      serverDown.value = false
      accessToken.value = data.accessToken
      user.value = data.user
      scheduleRefresh()
      return { ok: true as const }
    } catch (e) { flagServerDown('/auth/login', e); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
    finally   { loading.value = false }
  }
 
  /**
   * Ask for a reset link.
   *
   * The server answers the same way for a registered address and an unknown
   * one, on purpose, so this cannot report "no such account" even if a caller
   * wanted it to — there is nothing in the response to report.
   */
  const forgotPassword = async (email: string) => {
    loading.value = true
    try {
      const res  = await authFetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) })
      const data = await readJson(res)
      if (!res.ok) {
        if (!data) { flagServerDown('/auth/forgot-password', `HTTP ${res.status}, non-JSON body`); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
        return { ok: false as const, message: data.message }
      }
      serverDown.value = false
      return { ok: true as const, message: data.message as string }
    } catch (e) { flagServerDown('/auth/forgot-password', e); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
    finally   { loading.value = false }
  }

  /** Redeem a token from the emailed link. Unlike the request step this one
   *  can be specific: holding a token already implies the account exists. */
  const resetPassword = async (token: string, password: string) => {
    loading.value = true
    try {
      const res  = await authFetch('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) })
      const data = await readJson(res)
      if (!res.ok) {
        if (!data) { flagServerDown('/auth/reset-password', `HTTP ${res.status}, non-JSON body`); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
        return { ok: false as const, message: data.message }
      }
      serverDown.value = false
      return { ok: true as const, message: data.message as string }
    } catch (e) { flagServerDown('/auth/reset-password', e); return { ok: false as const, message: offlineMessage(import.meta.env.DEV) } }
    finally   { loading.value = false }
  }

  /** Whether this instance can send mail at all. Read once when the auth page
   *  mounts, so a self-hosted instance without a provider can say so rather
   *  than accepting a request for a link that will never arrive. */
  const resetAvailable = async (): Promise<boolean> => {
    try {
      const res = await authFetch('/auth/reset-available')
      const data = await readJson(res)
      return !!data?.enabled
    } catch { return false }
  }

  const logout = async () => {
    try { await authFetch('/auth/logout', { method: 'POST' }) } finally {
      user.value = null
      accessToken.value = null
      if (_timer) clearTimeout(_timer)
    }
  }
 
  const updateUser = (updates: Partial<PublicUser>) => {
    if (!user.value) return
    // An answer about somebody else: asked for before this account signed in.
    if (updates.id && updates.id !== user.value.id) return
    user.value = { ...user.value, ...updates }
  }
 
  const initialize = async () => {
    if (initialized.value) return
    const ok = await silentRefresh()
    if (ok) {
      try {
        const res = await authFetch('/auth/me')
        if (res.ok) { const d = await res.json(); user.value = d.user }
      } catch { /* ignore */ }
    }
    initialized.value = true
  }
 
  return {
    user, accessToken, loading, initialized, isAuthed,
    register, login, logout, initialize, updateUser,
    forgotPassword, resetPassword, resetAvailable,
    authFetch, serverDown, probeServer
  }
}