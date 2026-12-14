/// <reference types="node" />
/**
 * What the service tells the API when a song is over, per way it ended.
 *
 * The publisher says how a play finished: 'ended' (played out), 'replaced'
 * (something newer took the channel, so no end is reported) or 'failed' (a
 * source that closed early and cannot be fetched again, a sink that threw, or
 * a file that decoded to nothing). A failed play must reach `onEnded` as
 * `failed === true`: the API never repeats a failed song, and a loop-song
 * channel would otherwise replay an unplayable one without limit.
 *
 * Both ways in are covered because each has its own call to the publisher:
 * /play (a link, fetched through the URL guard, stubbed here so no network is
 * needed) and /play-track (a library track, read from a local stand-in API).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import type { AddressInfo } from 'net'
import { createServer, type Server } from 'http'
import { Readable } from 'stream'
import { createMusicServer } from '../src/server.js'
import type { MusicPublisher } from '../src/publisher.js'

// The guard and the fetch are the network's half and have their own tests.
// What this file needs from a link is a body that arrives.
vi.mock('../src/safeFetch.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/safeFetch.js')>()),
  fetchFollowing: async () => ({
    kind: 'stream' as const, status: 200, contentType: 'audio/mpeg',
    body: Readable.from([Buffer.from('bytes')]), tooBig: () => false,
  }),
}))

const SECRET = 'a-shared-secret-of-some-length'
const TRACK = 'a'.repeat(24)

type How = 'ended' | 'replaced' | 'failed'
type End = { room: string; id: string; failed: boolean | undefined }

const waitFor = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 20)) }

const open: Server[] = []
afterEach(async () => {
  for (const s of open.splice(0)) { s.closeAllConnections?.(); await new Promise<void>(r => s.close(() => r())) }
})

const setup = async (how: How) => {
  const api = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'audio/webm' }); res.end(Buffer.from('bytes'))
  })
  await new Promise<void>(r => api.listen(0, '127.0.0.1', () => r()))
  open.push(api)

  const ends: End[] = []
  const played: string[] = []
  const pub = {
    open: async () => {},
    play: async (room: string, id: string) => { played.push(`${room}/${id}`); return how },
  } as unknown as MusicPublisher
  const svc = createMusicServer(pub, {
    port: 0, host: '127.0.0.1', secret: SECRET, maxBytes: 1024,
    apiInternalUrl: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    onEnded: (room, id, failed) => { ends.push({ room, id, failed }) },
  })
  await new Promise<void>(r => svc.listening ? r() : svc.once('listening', () => r()))
  open.push(svc)
  const at = `http://127.0.0.1:${(svc.address() as AddressInfo).port}`
  const send = (path: string, body: unknown) => fetch(at + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-music-secret': SECRET },
    body: JSON.stringify(body),
  })
  return { ends, played, send }
}

const WAYS = [
  ['/play', { room: 'voice:1', channelId: 'c', url: 'https://cdn.example.com/a.mp3' }],
  ['/play-track', { room: 'voice:1', channelId: 'c', trackId: TRACK }],
] as const

describe.each(WAYS)('%s: how the play finished', (path, body) => {
  it("reports a 'failed' play as a failed end, so the API does not repeat it", async () => {
    const { ends, played, send } = await setup('failed')
    expect((await send(path, body)).status).toBe(200)
    await waitFor(() => ends.length > 0)
    expect(played).toEqual(['voice:1/c'])
    expect(ends).toHaveLength(1)
    expect(ends[0].failed).toBe(true)
  })

  it("reports an 'ended' play as an end that did not fail", async () => {
    const { ends, send } = await setup('ended')
    await send(path, body)
    await waitFor(() => ends.length > 0)
    expect(ends).toHaveLength(1)
    // Absent or false, never true: only a song that could not play is a failure.
    expect(ends[0].failed === true).toBe(false)
  })

  it("reports nothing for a 'replaced' play: a newer song already owns the channel", async () => {
    const { ends, played, send } = await setup('replaced')
    await send(path, body)
    await waitFor(() => played.length > 0)
    await new Promise(r => setTimeout(r, 150))
    expect(played).toHaveLength(1)
    expect(ends).toEqual([])
  })
})
