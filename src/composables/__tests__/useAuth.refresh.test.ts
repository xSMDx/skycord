/**
 * A renewal signs the session out only when the server turns it down.
 *
 * silentRefresh renews the access token: at startup, every 14 minutes on a
 * timer, and on demand when a socket handshake, a call's token request or an
 * upload meets a token that lapsed. It used to clear the session on any answer
 * that was not OK. But the server turns a renewal down with a 401 and nothing
 * else (authController.refresh: no refresh cookie, a user or a device that is
 * gone, a token that was revoked or has expired). Every other answer is no
 * verdict on the session: the dev proxy's bodyless 500 while the API is down,
 * a reverse proxy's 502 while it restarts, the limiter's 429. So an API
 * restart signed out everyone whose renewal landed in it, and a sign-out ends
 * the call the person is in.
 *
 * Those answers now keep the session, as no answer at all already did, and the
 * renewal is tried again 30 seconds later. Something has to try again: useApi
 * does not renew a lapsed token itself, so a 14-minute renewal that failed left
 * a token that died a minute later, with nothing to replace it.
 *
 * The real useAuth runs here, a fresh copy for each test (the session, the
 * timer and `initialized` live in the module), against a fake fetch that
 * answers like the server and the proxies in front of it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { PublicUser } from '../useAuth'

let auth: typeof import('../useAuth')

const ME = { id: 'u1', username: 'ada', displayName: 'Ada' } as PublicUser

type Answer = () => Promise<Response>
/** The API's own answer: JSON, as every route of its gives. */
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Answer =>
  async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
/** An answer with nothing in it: a proxy talking, not the API. */
const bodyless = (status: number): Answer => async () => new Response(null, { status })
/** No answer at all: fetch itself fails. */
const noAnswer: Answer = () => Promise.reject(new TypeError('Failed to fetch'))

/** How POST /auth/refresh is answered. It renews the session unless a test says otherwise. */
let refreshAnswer: Answer

const fetchMock = vi.fn((path: string, _init?: RequestInit): Promise<Response> => {
  if (path === '/auth/refresh') return refreshAnswer()
  if (path === '/auth/login')   return json(200, { message: 'Logged in', accessToken: 'first', user: ME })()
  if (path === '/auth/me')      return json(200, { user: ME })()
  if (path === '/auth/logout')  return json(200, { message: 'Logged out' })()
  return json(404, { message: `${path} not found` })()
})
const refreshRequests = () => fetchMock.mock.calls.filter(([path]) => path === '/auth/refresh').length

const RETRY_MS = 30_000
const RENEW_MS = 14 * 60_000
const AN_HOUR = 60 * 60_000

/** Signed in the usual way, which also starts the 14-minute renewal. */
const signIn = async () => {
  const a = auth.useAuth()
  await a.login({ identifier: 'ada', password: 'correct horse' })
  expect(a.isAuthed.value).toBe(true)
  return a
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  fetchMock.mockClear()
  refreshAnswer = json(200, { accessToken: 'fresh' })
  vi.stubGlobal('fetch', fetchMock)
  auth = await import('../useAuth')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// ── Turned down: signed out ─────────────────────────────────────────────────

describe('a renewal the server turns down signs the session out', () => {
  it.each([
    'No refresh token',
    'User not found',
    'Refresh token revoked',
    'This device was signed out',
    'Invalid or expired refresh token',
  ])('401 "%s"', async (message) => {
    const a = await signIn()
    refreshAnswer = json(401, { message })

    expect(await auth.silentRefresh()).toBe(false)
    expect(a.user.value).toBeNull()
    expect(a.accessToken.value).toBeNull()
  })

  it('and nothing is renewed after it, not even by the timer that signing in started', async () => {
    await signIn()
    refreshAnswer = json(401, { message: 'This device was signed out' })
    await auth.silentRefresh()

    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(1)
  })
})

// ── No verdict: the session stays ───────────────────────────────────────────

describe('a renewal that gets no verdict keeps the session', () => {
  it.each([
    ['the dev proxy with the API down: a 500 with no body', bodyless(500)],
    ['an error the API reports: its own 500', json(500, { message: 'An unexpected error occurred' })],
    ['a reverse proxy while the API restarts: 502', bodyless(502)],
    ['a proxy with nothing to send it to: 503', bodyless(503)],
    ['a proxy that gave up waiting: 504', bodyless(504)],
    ['the limiter: 429', json(429, { message: 'Too many refresh requests', code: 'RATE_LIMITED' }, { 'Retry-After': '540' })],
    ['something in front of the API: 403', bodyless(403)],
    ['something in front of the API: 404', bodyless(404)],
    ['no answer at all', noAnswer],
    ['a 200 that is not the API talking', async () => new Response('<html>Sign in to the Wi-Fi</html>', { status: 200 })],
  ])('%s', async (_what, answer) => {
    const a = await signIn()
    refreshAnswer = answer

    expect(await auth.silentRefresh()).toBe(false)
    expect(a.user.value).toEqual(ME)
    expect(a.accessToken.value).toBe('first')
    expect(a.isAuthed.value).toBe(true)
  })
})

// ── And tried again ─────────────────────────────────────────────────────────

describe('a renewal that gets no verdict is tried again 30 seconds later', () => {
  it('and once it works, the new token carries on, on the usual 14-minute renewal', async () => {
    const a = await signIn()
    refreshAnswer = bodyless(502)
    await auth.silentRefresh()
    expect(refreshRequests()).toBe(1)

    refreshAnswer = json(200, { accessToken: 'fresh' })
    await vi.advanceTimersByTimeAsync(RETRY_MS - 1)
    expect(refreshRequests()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(refreshRequests()).toBe(2)
    expect(a.accessToken.value).toBe('fresh')

    await vi.advanceTimersByTimeAsync(RENEW_MS - 1)
    expect(refreshRequests()).toBe(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(refreshRequests()).toBe(3)
  })

  it('so is one that got no answer at all', async () => {
    const a = await signIn()
    refreshAnswer = noAnswer
    await auth.silentRefresh()

    refreshAnswer = json(200, { accessToken: 'fresh' })
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(refreshRequests()).toBe(2)
    expect(a.accessToken.value).toBe('fresh')
  })

  it('and again every 30 seconds while the API stays down, signed in throughout', async () => {
    const a = await signIn()
    refreshAnswer = bodyless(502)
    await auth.silentRefresh()

    await vi.advanceTimersByTimeAsync(3 * RETRY_MS)
    expect(refreshRequests()).toBe(4)
    expect(a.isAuthed.value).toBe(true)
  })

  it('the 14-minute renewal itself: one that lands in an API restart keeps the session, and the next try renews it', async () => {
    const a = await signIn()
    refreshAnswer = bodyless(502)
    await vi.advanceTimersByTimeAsync(RENEW_MS)
    expect(refreshRequests()).toBe(1)
    expect(a.isAuthed.value).toBe(true)

    refreshAnswer = json(200, { accessToken: 'fresh' })
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(refreshRequests()).toBe(2)
    expect(a.accessToken.value).toBe('fresh')
  })

  it('a try the server turns down signs out, and nothing is tried after it', async () => {
    const a = await signIn()
    refreshAnswer = bodyless(502)
    await auth.silentRefresh()

    refreshAnswer = json(401, { message: 'Refresh token revoked' })
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(refreshRequests()).toBe(2)
    expect(a.isAuthed.value).toBe(false)

    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(2)
  })

  it('signing out stops the next try', async () => {
    const a = await signIn()
    refreshAnswer = bodyless(502)
    await auth.silentRefresh()

    await a.logout()
    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(1)
  })

  it('a renewal still on its way when the person signs out is not tried again', async () => {
    const a = await signIn()
    let answerNow!: (r: Response) => void
    refreshAnswer = () => new Promise<Response>(resolve => { answerNow = resolve })
    const renewing = auth.silentRefresh()

    await a.logout()
    answerNow(new Response(null, { status: 502 }))
    expect(await renewing).toBe(false)

    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(1)
  })
})

// ── Startup ─────────────────────────────────────────────────────────────────

describe('startup', () => {
  it('with no session to renew, lands on the sign-in page', async () => {
    refreshAnswer = json(401, { message: 'No refresh token' })
    const a = auth.useAuth()
    await a.initialize()

    expect(a.initialized.value).toBe(true)
    expect(a.isAuthed.value).toBe(false)
    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(1)
  })

  it.each([
    ['the dev proxy with the API down: a 500 with no body', bodyless(500)],
    ['a reverse proxy while the API restarts: 502', bodyless(502)],
    ['no answer at all', noAnswer],
  ])('with the API out of reach (%s), still lands on the sign-in page and asks nothing more in the background', async (_what, answer) => {
    refreshAnswer = answer
    const a = auth.useAuth()
    await a.initialize()

    expect(a.initialized.value).toBe(true)
    expect(a.isAuthed.value).toBe(false)
    await vi.advanceTimersByTimeAsync(AN_HOUR)
    expect(refreshRequests()).toBe(1)
  })

  it('with a session, signs straight in', async () => {
    const a = auth.useAuth()
    await a.initialize()

    expect(a.initialized.value).toBe(true)
    expect(a.isAuthed.value).toBe(true)
    expect(a.user.value).toEqual(ME)
    expect(a.accessToken.value).toBe('fresh')
  })
})

// ── Answers about somebody else ─────────────────────────────────────────────

/** A status or profile save answered after another account signed in. */
describe('an update that names another account is not merged', () => {
  it('somebody else\'s answer changes nothing', async () => {
    const a = await signIn()
    a.updateUser({ id: 'u2', username: 'bob', status: 'dnd' })
    expect(a.user.value).toEqual(ME)
  })

  it('the signed-in person\'s own answer is merged', async () => {
    const a = await signIn()
    a.updateUser({ id: 'u1', displayName: 'Ada L.' })
    expect(a.user.value?.displayName).toBe('Ada L.')
  })

  it('as is a change that names nobody', async () => {
    const a = await signIn()
    a.updateUser({ bio: 'hi' })
    expect(a.user.value?.bio).toBe('hi')
  })
})
