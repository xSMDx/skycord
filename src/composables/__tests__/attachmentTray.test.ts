/**
 * The composer's tray: files upload the moment they are added, each belongs
 * to the conversation it was added in, and Send waits until every one is up.
 *
 * The upload itself is faked: each call returns a promise the test settles,
 * so every in-between state (uploading, failed, cancelled) can be looked at.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createAttachmentTray, useAttachmentTray, type UploadResult } from '../useAttachmentTray'
import type { Attachment } from '@/types'
import chatApp from '@/views/ChatApp.vue?raw'

// The app's own instance, for what only it does: the retry after a 401.
const app = vi.hoisted(() => ({
  uploads: [] as ((r: any) => void)[],
  refreshed: [] as ((ok: boolean) => void)[],
}))
vi.mock('../attachmentUpload', () => ({ uploadAttachment: () => new Promise(r => { app.uploads.push(r) }) }))
vi.mock('../useAuth', () => ({
  useAuth: () => ({ accessToken: { value: 'token' } }),
  silentRefresh: () => new Promise(r => { app.refreshed.push(r) }),
}))
vi.mock('../useApi', () => ({ useApi: () => ({ discardAttachment: async () => {} }) }))

type Pending = { file: File; resolve: (r: UploadResult) => void; signal: AbortSignal; progress: (f: number) => void }

let pending: Pending[]
let discarded: string[]
let revoked: string[]
const L = { maxBytes: 1000, maxFiles: 3 }

const tray = () => createAttachmentTray({
  upload: (file, { onProgress, signal }) => new Promise<UploadResult>(resolve => {
    pending.push({ file, resolve, signal, progress: onProgress })
  }),
  discard: async key => { discarded.push(key) },
  objectUrl: f => (f.type.startsWith('image/') ? `blob:${f.name}` : null),
  revoke: url => { revoked.push(url) },
})

const file = (name: string, size = 10, type = 'application/octet-stream') => new File([new Uint8Array(size)], name, { type })
const done = (name: string): UploadResult => ({
  ok: true,
  attachment: { key: `key-${name}`, name, size: 10, mime: 'image/png', kind: 'image', width: 1, height: 1, url: `/messages/attachments/key-${name}/${name}` } as Attachment,
})
const flush = () => new Promise(r => setTimeout(r, 0))

beforeEach(() => { pending = []; discarded = []; revoked = [] })

describe('the tray', () => {
  it('uploads on add and is ready only when every item is done', async () => {
    const t = tray()
    expect(t.ready('dm:a')).toEqual([])
    t.add('dm:a', [file('one.png', 10, 'image/png'), file('two.pdf')], L)
    expect(t.items('dm:a').map(i => i.state)).toEqual(['uploading', 'uploading'])
    expect(t.items('dm:a')[0].previewUrl).toBe('blob:one.png')
    expect(t.ready('dm:a')).toBeNull()

    pending[0].progress(0.5)
    expect(t.items('dm:a')[0].progress).toBe(0.5)

    pending[0].resolve(done('one.png')); await flush()
    expect(t.ready('dm:a')).toBeNull()
    pending[1].resolve(done('two.pdf')); await flush()
    expect(t.ready('dm:a')?.map(a => a.key)).toEqual(['key-one.png', 'key-two.pdf'])
  })

  it('refuses a file over maxBytes without uploading it', () => {
    const t = tray()
    t.add('dm:a', [file('big.zip', 1001)], { maxBytes: 1000, maxFiles: 10 })
    expect(pending).toHaveLength(0)
    expect(t.items('dm:a')[0]).toMatchObject({ state: 'refused', error: 'Over 0 MB' })
    expect(t.ready('dm:a')).toBeNull()
  })

  it('names the limit in megabytes', () => {
    const t = tray()
    t.add('dm:a', [file('big.zip', 26 * 1024 * 1024)], { maxBytes: 25 * 1024 * 1024, maxFiles: 10 })
    expect(t.items('dm:a')[0].error).toBe('Over 25 MB')
  })

  it('refuses an empty file', () => {
    const t = tray()
    t.add('dm:a', [file('empty.txt', 0)], L)
    expect(t.items('dm:a')[0]).toMatchObject({ state: 'refused', error: 'Empty file' })
  })

  it('keeps at most maxFiles and says so', () => {
    const t = tray()
    const msg = t.add('dm:a', [file('1'), file('2'), file('3'), file('4'), file('5')], L)
    expect(t.items('dm:a')).toHaveLength(3)
    expect(msg).toBe('You can attach up to 3 files to one message.')
    expect(t.add('dm:a', [file('6')], L)).toBe('You can attach up to 3 files to one message.')
    expect(t.items('dm:a')).toHaveLength(3)
    expect(tray().add('dm:b', [file('x')], L)).toBeNull()
  })

  it('cancels an upload in flight on remove', () => {
    const t = tray()
    t.add('dm:a', [file('one.png', 10, 'image/png')], L)
    t.remove('dm:a', t.items('dm:a')[0].id)
    expect(pending[0].signal.aborted).toBe(true)
    expect(t.items('dm:a')).toEqual([])
    expect(revoked).toEqual(['blob:one.png'])
    expect(discarded).toEqual([])
  })

  it('ignores an upload that finishes after it was removed', async () => {
    const t = tray()
    t.add('dm:a', [file('one.png')], L)
    t.remove('dm:a', t.items('dm:a')[0].id)
    pending[0].resolve(done('one.png')); await flush()
    expect(t.items('dm:a')).toEqual([])
  })

  it('discards an uploaded file on remove', async () => {
    const t = tray()
    t.add('dm:a', [file('one.png')], L)
    pending[0].resolve(done('one.png')); await flush()
    t.remove('dm:a', t.items('dm:a')[0].id)
    expect(discarded).toEqual(['key-one.png'])
  })

  it('marks a failed upload and retries it', async () => {
    const t = tray()
    t.add('dm:a', [file('one.png')], L)
    pending[0].resolve({ ok: false, status: 503, message: 'Can’t check files for viruses right now.' }); await flush()
    expect(t.items('dm:a')[0]).toMatchObject({ state: 'failed', error: 'Can’t check files for viruses right now.' })
    expect(t.ready('dm:a')).toBeNull()

    t.retry('dm:a', t.items('dm:a')[0].id)
    expect(t.items('dm:a')[0]).toMatchObject({ state: 'uploading', error: null, progress: 0 })
    pending[1].resolve(done('one.png')); await flush()
    expect(t.items('dm:a')[0].state).toBe('done')
  })

  it('treats a size or virus refusal as final, not retryable', async () => {
    const t = tray()
    t.add('dm:a', [file('a'), file('b')], L)
    pending[0].resolve({ ok: false, status: 413, message: 'That file is over the 25 MB limit.' })
    pending[1].resolve({ ok: false, status: 422, message: 'The virus scanner flagged this file, so it wasn’t uploaded.' })
    await flush()
    expect(t.items('dm:a').map(i => i.state)).toEqual(['refused', 'refused'])
  })

  it('trays are per conversation', () => {
    const t = tray()
    t.add('dm:a', [file('one.png')], L)
    t.add('chan:b', [file('two.pdf')], L)
    expect(t.items('dm:a').map(i => i.name)).toEqual(['one.png'])
    expect(t.items('chan:b').map(i => i.name)).toEqual(['two.pdf'])
    expect(t.items('group:c')).toEqual([])
  })

  it('take() empties the tray without discarding; restore() puts items back', async () => {
    const t = tray()
    t.add('dm:a', [file('one.png', 10, 'image/png')], L)
    pending[0].resolve(done('one.png')); await flush()
    const taken = t.take('dm:a')
    expect(t.items('dm:a')).toEqual([])
    expect(discarded).toEqual([])
    // The local preview is let go; the uploaded file stands in for it.
    expect(revoked).toEqual(['blob:one.png'])
    expect(taken[0].previewUrl).toBe('/messages/attachments/key-one.png/one.png')

    t.restore('dm:a', taken)
    expect(t.ready('dm:a')?.map(a => a.key)).toEqual(['key-one.png'])
  })
})

// The tray outlives the app's view: signing out swaps it for the sign-in page
// without a reload, and the next account opens the same chats.
describe('signing out', () => {
  it('stops what is going up, lets go of the previews, empties every chat and asks the server nothing', async () => {
    const t = tray()
    t.add('dm:a', [file('up.png', 10, 'image/png')], L)
    t.add('group:g', [file('going.png', 10, 'image/png')], L)
    pending[0].resolve(done('up.png')); await flush()
    t.reset()
    expect(t.items('dm:a')).toEqual([])
    expect(t.items('group:g')).toEqual([])
    expect(pending[1].signal.aborted).toBe(true)
    expect(revoked.sort()).toEqual(['blob:going.png', 'blob:up.png'])
    expect(discarded).toEqual([])
  })

  it('a late answer to a stopped upload puts nothing back', async () => {
    const t = tray()
    t.add('dm:a', [file('going.png', 10, 'image/png')], L)
    t.reset()
    pending[0].progress(0.9)
    pending[0].resolve(done('going.png')); await flush()
    expect(t.items('dm:a')).toEqual([])
    expect(t.ready('dm:a')).toEqual([])
    expect(discarded).toEqual([])
  })

  it('a send that fails afterwards does not give its files back', async () => {
    const t = tray()
    t.add('dm:a', [file('old.pdf')], L)
    pending[0].resolve(done('old.pdf')); await flush()
    const taken = t.take('dm:a')
    t.reset()
    t.restore('dm:a', taken)
    expect(t.items('dm:a')).toEqual([])
    // Nor beside what the next account has picked since.
    t.add('dm:a', [file('new.pdf')], L)
    t.restore('dm:a', taken)
    expect(t.items('dm:a').map(i => i.name)).toEqual(['new.pdf'])
  })

  it('the tray works for the next account, and its failed send gets its files back', async () => {
    const t = tray()
    t.add('dm:a', [file('old.pdf')], L)
    t.reset()
    t.add('dm:a', [file('new.pdf')], L)
    pending[1].resolve(done('new.pdf')); await flush()
    const taken = t.take('dm:a')
    t.restore('dm:a', taken)
    expect(t.ready('dm:a')?.map(a => a.name)).toEqual(['new.pdf'])
  })

  it('an upload answered 401 before it is not sent again after the session is renewed', async () => {
    const t = useAttachmentTray()
    t.add('dm:a', [file('mine.pdf')], L)
    app.uploads[0]({ ok: false, status: 401, message: 'Expired' }); await flush()
    expect(app.refreshed).toHaveLength(1)
    t.reset()
    app.refreshed[0](true); await flush()
    expect(app.uploads).toHaveLength(1)
    expect(t.items('dm:a')).toEqual([])
  })

  // ChatApp cannot be mounted here, so this reads its source.
  it('happens when the app is torn down', () => {
    const at = chatApp.indexOf('  resetServers()\n')
    const teardown = chatApp.slice(chatApp.lastIndexOf('onBeforeUnmount(', at), chatApp.indexOf('\n})', at))
    expect(teardown).toContain('\n  tray.reset()\n')
  })
})
