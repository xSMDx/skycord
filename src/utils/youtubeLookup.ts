/**
 * What YouTube says about a video or playlist, asked by this app for a server
 * that cannot connect to YouTube itself (previewAsk.ts). No cookies and no
 * referrer. Addresses are built from checked ids only, and every request has a
 * time limit of its own that does not rely on the request ending when aborted.
 */
const VIDEO_ID = /^[\w-]{11}$/
const LIST_ID = /^[\w-]{2,64}$/
const PICTURES = ['hq720', 'maxresdefault', 'mqdefault', 'hqdefault']
const REQUEST_MS = 5000
const LINK_MS = 10_000

export interface VideoFacts { title: string; author: string | null; picture: ArrayBuffer | null }

/** A playlist names its own picture; only YouTube's picture host is believed. */
const listPicture = (raw: unknown): string[] => {
  if (typeof raw !== 'string') return []
  try {
    const url = new URL(raw)
    const ours = url.hostname === 'ytimg.com' || url.hostname.endsWith('.ytimg.com')
    return ours && url.protocol === 'https:' ? [url.href] : []
  } catch {
    return []
  }
}

export const lookUpYouTube = async (
  link: { videoId: string | null; listId: string | null }, maxPicture: number, get: typeof fetch = fetch,
  /** Ends the lookup at once, with nothing. */
  dropped?: AbortSignal,
): Promise<VideoFacts | null> => {
  const { videoId, listId } = link
  const isVideo = typeof videoId === 'string' && VIDEO_ID.test(videoId)
  if (!isVideo && (videoId != null || typeof listId !== 'string' || !LIST_ID.test(listId))) return null

  const end = Date.now() + LINK_MS
  /** Null for a miss: not ok, threw, too slow, or no time left. */
  const request = async <T>(url: string, read: (res: Response) => Promise<T>): Promise<T | null> => {
    const ms = Math.min(REQUEST_MS, end - Date.now())
    if (ms <= 0 || dropped?.aborted) return null
    // Not AbortSignal.timeout: older web views do not have it.
    const stop = new AbortController()
    let giveUp = () => {}
    const late = new Promise<null>(done => { giveUp = () => { stop.abort(); done(null) } })
    const timer = setTimeout(giveUp, ms)
    dropped?.addEventListener('abort', giveUp)
    try {
      const answer = get(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal })
        .then(res => (res.ok ? read(res) : null))
      return await Promise.race([answer, late])
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      dropped?.removeEventListener('abort', giveUp)
    }
  }

  const page = isVideo
    ? `https://www.youtube.com/watch?v=${videoId}`
    : `https://www.youtube.com/playlist?list=${listId}`
  const said = await request(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`, res => res.json())
  const { title, author_name, thumbnail_url } = (said ?? {}) as Record<string, unknown>
  if (typeof title !== 'string' || !title) return null

  let picture: ArrayBuffer | null = null
  const addresses = isVideo ? PICTURES.map(n => `https://i.ytimg.com/vi/${videoId}/${n}.jpg`) : listPicture(thumbnail_url)
  for (const address of addresses) {
    const body = await request(address, res => res.arrayBuffer())
    if (body && body.byteLength > 0 && body.byteLength <= maxPicture) {
      picture = body
      break
    }
  }
  if (dropped?.aborted) return null
  return { title, author: typeof author_name === 'string' ? author_name : null, picture }
}
