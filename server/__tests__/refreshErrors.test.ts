/**
 * A refresh that fails on the server's side leaves the refresh cookie alone.
 *
 * The refresh handler cleared the cookie for every error it caught, and only
 * then told a token that does not verify (a 401) from anything else (handed
 * on, a 500). So a database that failed during a refresh (the user lookup,
 * the device row) answered 500 and took the cookie with it. The client keeps
 * the session on a 500 and tries again, but that try had no cookie left:
 * 401 "No refresh token", signed out after all.
 *
 * Now only a refusal clears the cookie: a token that does not verify, one
 * that was revoked, a device that was signed out. An error of the server's
 * own says nothing about the cookie, and the next refresh works with it.
 *
 * Each test signs in through a supertest agent, which keeps what Set-Cookie
 * gives it and sends it back, as a browser does.
 */
import { beforeAll, afterAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { createApp } from '../app'
import { connectDb, disconnectDb, resetDb, register } from './helpers'
import { User } from '../models/User'
import { Session } from '../models/Session'

beforeAll(connectDb)
afterAll(disconnectDb)
beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

const RT = 'syk_rt'

const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
  const raw = res.headers['set-cookie']
  return Array.isArray(raw) ? raw : raw ? [String(raw)] : []
}
/** Whether the answer tells the browser to drop its refresh cookie. */
const clearsCookie = (res: { headers: Record<string, unknown> }) =>
  setCookies(res).some(c => c.startsWith(`${RT}=;`))

/** A browser that has just signed in: its cookie jar holds the refresh cookie. */
const signedInBrowser = async () => {
  const u = await register()
  const browser = request.agent(createApp())
  const res = await browser.post('/auth/login').send({ identifier: u.username, password: u.password })
  expect(res.status).toBe(200)
  return { browser, username: u.username }
}

const lost = () => new Error('connection lost')

describe('a refresh that fails on the server side', () => {
  it.each([
    ['the user lookup', () => vi.spyOn(User, 'findById').mockImplementationOnce(
      (() => ({ select: () => Promise.reject(lost()) })) as unknown as typeof User.findById)],
    ['the device row', () => vi.spyOn(Session, 'findOne').mockRejectedValueOnce(lost())],
  ])('a database error in %s answers 500, keeps the cookie, and the next refresh works', async (_where, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { browser } = await signedInBrowser()
    fail()

    const failed = await browser.post('/auth/refresh')
    expect(failed.status).toBe(500)
    expect(clearsCookie(failed)).toBe(false)

    const next = await browser.post('/auth/refresh')
    expect(next.status).toBe(200)
    expect(next.body.accessToken).toEqual(expect.any(String))
  })
})

describe('a refresh the server refuses still clears the cookie', () => {
  it('a token that does not verify', async () => {
    const res = await request(createApp()).post('/auth/refresh').set('Cookie', `${RT}=not-a-token`)
    expect(res.status).toBe(401)
    expect(res.body.message).toBe('Invalid or expired refresh token')
    expect(clearsCookie(res)).toBe(true)
  })

  it('a token that was revoked, and nothing renews after it', async () => {
    const { browser, username } = await signedInBrowser()
    await User.updateOne({ username }, { $inc: { tokenVersion: 1 } })

    const refused = await browser.post('/auth/refresh')
    expect(refused.status).toBe(401)
    expect(refused.body.message).toBe('Refresh token revoked')
    expect(clearsCookie(refused)).toBe(true)

    const next = await browser.post('/auth/refresh')
    expect(next.status).toBe(401)
    expect(next.body.message).toBe('No refresh token')
  })

  it('a device signed out from the devices screen', async () => {
    const { browser } = await signedInBrowser()
    await Session.deleteMany({})

    const refused = await browser.post('/auth/refresh')
    expect(refused.status).toBe(401)
    expect(refused.body.message).toBe('This device was signed out')
    expect(clearsCookie(refused)).toBe(true)
  })
})
