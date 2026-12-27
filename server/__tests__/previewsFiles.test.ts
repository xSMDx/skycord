/**
 * Links straight to a file: which endings make one, what the card says about
 * it, and that nothing of the file is kept.
 */
import { describe, expect, it } from 'vitest'
import { linkedFile } from '../previews/files'
import { resolveLink, type ResolveDeps } from '../previews/resolve'
import type { FetchRequest, Fetcher } from '../previews/types'

interface Answer { type: string; body?: Buffer | string; final?: string; length?: number | null; complete?: boolean }

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)])

const run = async (url: string, answer: Answer, over: Partial<ResolveDeps> = {}) => {
  const calls: { url: string; req: FetchRequest }[] = []
  const saved: Buffer[] = []
  const fetch: Fetcher = async (asked, req) => {
    calls.push({ url: asked, req })
    if (!req.rule(answer.type)) return { ok: false, reason: 'type' }
    const body = Buffer.from(answer.body ?? 'x')
    return {
      ok: true, url: answer.final ?? asked, type: answer.type, charset: null,
      length: answer.length === undefined ? body.length : answer.length, body, complete: answer.complete ?? true,
    }
  }
  const result = await resolveLink(url, {
    fetch, savePicture: async b => { saved.push(b); return null }, steamCountry: 'us', knownOnly: false, ...over,
  })
  return { result, preview: result.state === 'found' ? result.preview : null, calls, saved }
}

const at = (url: string) => new URL(url)

describe('linkedFile', () => {
  it('takes the name of the link as written, else of where it ended', () => {
    const asked = 'https://a.example/dl/tool.zip'
    expect(linkedFile(at(asked), at('https://b.example/o/9f3a'), 'application/zip')).toEqual({ name: 'tool.zip', audio: false })
    expect(linkedFile(at('https://a.example/x'), at('https://b.example/Notes.PDF'), 'application/pdf'))
      .toEqual({ name: 'Notes.PDF', audio: false })
  })

  it('says where the link really ends when that is another kind of file', () => {
    expect(linkedFile(at('https://a.example/report.pdf'), at('https://a.example/payload.exe'), 'application/pdf')?.name).toBe('payload.exe')
    expect(linkedFile(at('https://a.example/latest.zip'), at('https://a.example/tool-2.1.ZIP'), 'application/zip')?.name).toBe('latest.zip')
  })

  it('is null without a common ending', () => {
    for (const path of ['', '/', '/items', '/a.unknown', '/zip', '/a.zip/']) {
      expect(linkedFile(at(`https://a.example${path}`), at(`https://a.example${path}`), 'application/zip')).toBeNull()
    }
  })

  it('knows audio by the ending or the type', () => {
    for (const ext of ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac']) {
      const u = at(`https://a.example/s.${ext}`)
      expect(linkedFile(u, u, 'application/octet-stream')?.audio).toBe(true)
    }
    const u = at('https://a.example/s.zip')
    expect(linkedFile(u, u, 'audio/x-thing')?.audio).toBe(true)
  })

  it('judges the ending of the name that will be shown', () => {
    const u = at('https://a.example/a.pdf%2Fevil.bin')
    expect(linkedFile(u, u, 'application/pdf')).toBeNull()
    const v = at('https://a.example/setup.exe%E2%80%8B')
    expect(linkedFile(v, v, 'application/octet-stream')?.name).toBe('setup.exe')
  })
})

describe('resolveLink: files', () => {
  const PDF = 'https://files.example/files/Rules%20v2.pdf'

  it('gives name, type and size', async () => {
    const r = await run(PDF, { type: 'application/pdf', length: 12345 })
    expect(r.preview).toEqual({
      kind: 'file', site: 'files.example', title: 'Rules v2.pdf', description: null, author: null, adult: false,
      picture: null, media: { mime: 'application/pdf', width: null, height: null, size: 12345 },
    })
  })

  it('takes the size from a whole body, and has none for a cut one', async () => {
    const whole = await run(PDF, { type: 'application/pdf', body: 'abcde', length: null })
    expect(whole.preview?.media?.size).toBe(5)
    const cut = await run(PDF, { type: 'application/pdf', body: 'abcde', length: null, complete: false })
    expect(cut.preview?.media?.size).toBeNull()
  })

  it('keeps the name and site of a release link that moves elsewhere', async () => {
    const r = await run('https://code.example/x/releases/download/v1/tool.zip',
      { type: 'application/octet-stream', final: 'https://store.cdn.example/blob/8a1f?sig=1' })
    expect(r.preview).toMatchObject({ kind: 'file', title: 'tool.zip', site: 'code.example' })
  })

  it.each([
    ['audio/mpeg', 'a.mp3'], ['application/octet-stream', 'song.mp3'], ['binary/octet-stream', 'song.flac'],
  ])('%s at %s is audio', async (type, name) => {
    const r = await run(`https://files.example/${name}`, { type })
    expect(r.preview).toMatchObject({ kind: 'audio', title: name, media: { mime: type } })
  })

  it('an MP4 sent as bytes stays a video, unless it is audio', async () => {
    const video = await run('https://files.example/clip.mp4', { type: 'application/octet-stream', body: MP4 })
    expect(video.preview).toMatchObject({ kind: 'video', media: { mime: 'video/mp4' } })
    const sound = await run('https://files.example/song.m4a', { type: 'audio/mp4', body: MP4 })
    expect(sound.preview?.kind).toBe('audio')
  })

  it.each([
    ['https://files.example/api/items', 'application/json'],
    ['https://files.example/feed', 'text/xml'],
    ['https://files.example/a.mp4', 'audio/mp4'],
  ])('%s gives nothing', async (url, type) => {
    expect((await run(url, { type })).result).toEqual({ state: 'nothing' })
  })

  it('HTML at a file name is an ordinary page', async () => {
    const r = await run('https://files.example/x/report.pdf',
      { type: 'text/html', body: '<head><meta property="og:title" content="Sign up"></head>' })
    expect(r.preview).toMatchObject({ kind: 'page', title: 'Sign up' })
  })

  it('cannot hide the real ending', async () => {
    const r = await run('https://files.example/invoice%E2%80%AEfdp.exe', { type: 'application/octet-stream' })
    expect(r.preview?.title).toBe('invoicefdp.exe')
  })

  it('keeps the ending of a very long name', async () => {
    const r = await run(`https://files.example/${'a'.repeat(400)}.exe`, { type: 'application/octet-stream' })
    expect(r.preview?.title).toHaveLength(200)
    expect(r.preview?.title?.endsWith('.exe')).toBe(true)
  })

  it('does not store a type of any length', async () => {
    const r = await run(PDF, { type: `application/${'x'.repeat(5000)}` })
    expect(r.preview?.media?.mime).toBe('application/octet-stream')
  })

  it.each(['audio/ogg', 'text/plain', 'application/zip', 'binary/octet-stream'])('reads 64 KB at most of %s', async type => {
    const r = await run(PDF, { type })
    expect(r.calls[0].req.rule(type)).toEqual({ maxBytes: 64 * 1024, over: 'cut' })
    expect(r.calls[0].req.rule('font/woff2')).toBeNull()
  })

  it('stores nothing, and asks nothing when only known sites are contacted', async () => {
    expect((await run(PDF, { type: 'application/pdf' })).saved).toEqual([])
    const r = await run(PDF, { type: 'application/pdf' }, { knownOnly: true })
    expect(r.result).toEqual({ state: 'nothing' })
    expect(r.calls).toHaveLength(0)
  })
})
