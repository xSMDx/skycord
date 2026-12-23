/**
 * What MusicSearch and the channel card's heart decide, kept apart from the
 * components so it can be run in node: the debounced, never-stale search, the
 * words to bold, the "added" sentence, and the four branches of the heart.
 * No DOM in here.
 */
import { ref, computed, reactive, watch } from 'vue'
import type { Hit, MusicSearchResponse, MusicSources } from '@/composables/useApi'
import type { LibTrack } from '@/composables/useMusicLibrary'
import { classifyInput } from '@/composables/useMusicLibrary'

// ── the search ──────────────────────────────────────────────────────────────

/** How long the field waits after the last key before it asks (my pick). */
export const SEARCH_DEBOUNCE_MS = 250

export type SearchView = 'idle' | 'link' | 'loading' | 'results' | 'failed'

export const CATALOG_NOTICE: Readonly<Record<string, string>> = {
  unavailable: "The private music db isn't available on this server right now",
  'rate-limited': 'Searching too fast, try again in a moment.',
}
export const SEARCH_FAILED = "Couldn't search. Try again in a moment."

export interface SearchGroup { id: 'library' | 'catalog'; label: string; hits: Hit[] }

export type SearchRun = (q: string) => Promise<MusicSearchResponse>
export type Submitted = { kind: 'link'; url: string } | { kind: 'hit'; hit: Hit } | null

/**
 * A search box's state. `setText` takes every keystroke; the search runs once
 * the typing has paused. A link and a text of only spaces are never searched.
 * An answer counts only if it is for the latest thing typed: every keystroke,
 * clear, link and run takes a new ticket, and an answer with an old one is
 * dropped. Enter (`submit`) acts on an answer for what is in the box now,
 * waiting for it if it is still on its way.
 */
export function createSearch(run: SearchRun, opts: { debounceMs?: number } = {}) {
  const debounceMs = opts.debounceMs ?? SEARCH_DEBOUNCE_MS
  const text = ref('')
  const view = ref<SearchView>('idle')
  const library = ref<Hit[]>([])
  const catalog = ref<Hit[]>([])
  const catalogStatus = ref('ready')
  /** The trimmed words the hits on show were found for. */
  const answered = ref('')
  /** All, or one source's id (a chip). Filters what is on show; the search is the same. */
  const source = ref<string>('all')

  let ticket = 0
  const submitting = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let inflight: Promise<void> | null = null

  const stopTimer = (): void => { if (timer) { clearTimeout(timer); timer = null } }
  const clearHits = (): void => {
    library.value = []; catalog.value = []; catalogStatus.value = 'ready'; answered.value = ''
  }
  const trimmed = (): string => text.value.trim()

  const fire = (): Promise<void> => {
    stopTimer()
    const q = trimmed()
    const mine = ++ticket
    view.value = 'loading'
    const p = run(q).then(
      r => {
        if (mine !== ticket) return
        library.value = r.library ?? []
        catalog.value = r.catalog ?? []
        catalogStatus.value = r.catalogStatus ?? 'ready'
        answered.value = q
        view.value = 'results'
      },
      (e: unknown) => {
        if (mine !== ticket) return
        if ((e as { status?: number } | null)?.status === 429) {
          clearHits()
          catalogStatus.value = 'rate-limited'
          answered.value = q
          view.value = 'results'
          return
        }
        view.value = 'failed'
      },
    ).finally(() => { if (inflight === p) inflight = null })
    inflight = p
    return p
  }

  const setText = (next: string): void => {
    text.value = next
    stopTimer()
    ticket++
    const q = trimmed()
    if (!q) { clearHits(); view.value = 'idle'; return }
    if (classifyInput(q).kind === 'link') { clearHits(); view.value = 'link'; return }
    view.value = 'loading'
    timer = setTimeout(() => { void fire() }, debounceMs)
  }

  const shown = computed<SearchGroup[]>(() => {
    const all: SearchGroup[] = [
      { id: 'library', label: 'In your music', hits: library.value },
      { id: 'catalog', label: 'Private music db', hits: catalog.value },
    ]
    return all.filter(g => g.hits.length && (source.value === 'all' || source.value === g.id))
  })
  const notice = computed(() => CATALOG_NOTICE[catalogStatus.value] ?? '')
  /** The row Enter adds: the first of your own, else the first of the private music db. */
  const top = computed<Hit | null>(() => shown.value[0]?.hits[0] ?? null)

  const submit = async (): Promise<Submitted> => {
    const q = trimmed()
    if (!q || submitting.value) return null
    const c = classifyInput(q)
    if (c.kind === 'link') return { kind: 'link', url: c.url }
    submitting.value = true
    try {
      if (timer) await fire()
      else if (inflight) await inflight
    } finally { submitting.value = false }
    // Typed on while waiting, or the answer was refused: nothing to add.
    if (trimmed() !== q || answered.value !== q) return null
    return top.value ? { kind: 'hit', hit: top.value } : null
  }

  return { text, view, library, catalog, catalogStatus, answered, source, shown, notice, top, submitting, setText, submit, stop: () => { stopTimer(); ticket++ } }
}

export type SearchState = ReturnType<typeof createSearch>

/** Chips (screen M): "All" plus one per source that is not your own library, only when there are two or more of them (a self-hosted server). With your music and the private music db alone (screen C) there are none. */
export const SOURCE_LABELS: Readonly<Record<string, string>> = {
  catalog: 'Private music db',
}
export const sourceChips = (s: Pick<MusicSources, 'sources'> | null): { id: string; label: string }[] => {
  const others = (s?.sources ?? []).filter(x => x !== 'library')
  return others.length > 1 ? [{ id: 'all', label: 'All' }, ...others.map(id => ({ id, label: SOURCE_LABELS[id] ?? id }))] : []
}

export const placeholderFor = (s: Pick<MusicSources, 'sources'> | null): string =>
  s?.sources.includes('catalog')
    ? 'Search the private music db or paste a link'
    : 'Search your music or paste a link'

/** What a row's artist line says: the artist, and where it comes from only while chips are showing. */
export const artistLine = (h: Hit, chips: boolean): string => {
  const from = h.source === 'catalog' ? 'Private music db' : 'Your music'
  return [h.artist ?? '', chips ? from : ''].filter(Boolean).join(' · ')
}

// ── bold words ──────────────────────────────────────────────────────────────

export interface Part { text: string; bold: boolean }

/** `text` cut into pieces, the ones that are one of the typed words marked bold. Never HTML. */
export const highlightParts = (text: string, query: string): Part[] => {
  const words = [...new Set(query.trim().split(/\s+/).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!text || !words.length) return text ? [{ text, bold: false }] : []
  const re = new RegExp(words.join('|'), 'gi')
  const out: Part[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (!m[0]) continue
    const i = m.index ?? 0
    if (i > at) out.push({ text: text.slice(at, i), bold: false })
    out.push({ text: m[0], bold: true })
    at = i + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), bold: false })
  return out
}

// ── "added" ─────────────────────────────────────────────────────────────────

/** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st. */
export const ordinal = (n: number): string => {
  const hundred = n % 100
  if (hundred >= 11 && hundred <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/** "Bidad added · 7th in Chill" when the place is known, else "Bidad added to Chill". */
export const addedText = (title: string, channel: string, position: number | null): string =>
  position ? `${title} added · ${ordinal(position)} in ${channel}` : `${title} added to ${channel}`

export const playsNextText = (title: string, channel: string): string => `${title} plays next in ${channel}`

interface EntryLike { id: string; ref?: string | null; kind: string; addedBy: string | null }
/**
 * Whether what I asked for has landed, read off the channel's own state so a
 * refused add never says "added". `before` is every entry id seen at the click;
 * `claimed` the entries another toast has already named, so two quick adds each
 * find their own. The place is the row's place in Up next, or null when it went
 * straight to now; `entryId` is what Undo removes.
 */
export const findAdded = (
  ch: { now: EntryLike | null; queue: readonly EntryLike[] },
  before: ReadonlySet<string>,
  want: { ref: string | null; kind: string },
  me: string,
  claimed: ReadonlySet<string> = new Set(),
): { position: number | null; entryId: string } | null => {
  const mine = (e: EntryLike): boolean =>
    !before.has(e.id) && !claimed.has(e.id) && e.addedBy === me && (want.ref ? e.ref === want.ref : e.kind === want.kind)
  const i = ch.queue.findIndex(mine)
  if (i >= 0) return { position: i + 1, entryId: ch.queue[i].id }
  return ch.now && mine(ch.now) ? { position: null, entryId: ch.now.id } : null
}

/** Entries a toast has named, shared by every search panel, so no two toasts name one entry. */
export const claimedEntries = new Set<string>()

export const entryIds = (ch: { now: { id: string } | null; queue: readonly { id: string }[] }): Set<string> =>
  new Set([...(ch.now ? [ch.now.id] : []), ...ch.queue.map(e => e.id)])

// ── the heart ───────────────────────────────────────────────────────────────

export type HeartPlan =
  | { kind: 'catalog'; ref: string }
  | { kind: 'link'; url: string }
  | { kind: 'library'; ref: string }

interface NowLike { kind: string; ref?: string | null; url?: string | null; addedBy: string | null }

/**
 * Which of the four things a heart on the playing song does, keyed on its
 * `ref`: a private music db song is saved and liked; a link is imported and
 * liked; one of my own uploads is liked; another member's upload has no heart.
 */
export const heartPlan = (now: NowLike | null, me: string): HeartPlan | null => {
  if (!now) return null
  if (now.kind === 'catalog') return now.ref ? { kind: 'catalog', ref: now.ref } : null
  if (now.kind === 'link') return now.url ? { kind: 'link', url: now.url } : null
  if (now.kind === 'library') return now.ref && now.addedBy === me ? { kind: 'library', ref: now.ref } : null
  return null
}

export const planKey = (p: HeartPlan): string => (p.kind === 'link' ? `link:${p.url}` : `${p.kind}:${p.ref}`)

const CATALOG_COVER = '/music/cover/catalog/'
/** The private music db id inside a saved song's cover path (the server builds it from the stored id), or null. */
export const catalogIdFromPath = (path: string | null | undefined): string | null => {
  if (!path || !path.startsWith(CATALOG_COVER)) return null
  const raw = path.slice(CATALOG_COVER.length)
  if (!raw) return null
  try { return decodeURIComponent(raw) } catch { return raw }
}

/**
 * What a hit is when it is queued: a saved private music db song sits in your
 * library but the channel knows it by its catalog id, so that is the id to
 * wait for. Anything else keeps its own.
 */
export const wantOf = (h: Pick<Hit, 'source' | 'id' | 'coverPath'>): { ref: string; kind: 'catalog' | 'library' } => {
  if (h.source === 'catalog') return { ref: h.id, kind: 'catalog' }
  const cat = catalogIdFromPath(h.coverPath)
  return cat ? { ref: cat, kind: 'catalog' } : { ref: h.id, kind: 'library' }
}

/** What this session saved or hearted: by plan key, the song and whether it has the heart. */
export type SaveMemory = Map<string, { id: string; liked: boolean }>
export const heartMemory: SaveMemory = reactive(new Map())
/** Ids the app knows are gone (deleted here, or answered "no such track"), even where a stale list still holds one. */
export const heartGone = reactive(new Set<string>())

/**
 * The library song a plan is, when it is known, and whether it has a heart.
 * By id only, never by words: a library song is its own id; a private music
 * db song is the one whose cover path carries its catalog id; a link is the
 * one imported from that address, and what was kept for it is also found by the
 * song's own id (its library-hit row). The loaded library's own state wins when it
 * shows the song; else what this session saved (the list may be filtered);
 * else no heart.
 */
export const savedTrackOf = (
  plan: HeartPlan,
  tracks: readonly LibTrack[],
  memory: ReadonlyMap<string, { id: string; liked: boolean }>,
  gone: ReadonlySet<string> = heartGone,
): { id: string; likedAt: string | null; liked: boolean; inLibrary: boolean } | null => {
  const found = tracks.find(t => !gone.has(t.id) && (
    plan.kind === 'library' ? t.id === plan.ref
      : plan.kind === 'catalog' ? catalogIdFromPath(t.coverPath) === plan.ref
        : !!t.sourceUrl && t.sourceUrl === plan.url))
  if (found) return { id: found.id, likedAt: found.likedAt ?? null, liked: !!found.likedAt, inLibrary: true }
  const kept = memory.get(planKey(plan))
    ?? (plan.kind === 'library' ? [...memory.values()].find(k => k.id === plan.ref) : undefined)
  if (kept && !gone.has(kept.id)) return { id: kept.id, likedAt: null, liked: kept.liked, inLibrary: false }
  return plan.kind === 'library' ? { id: plan.ref, likedAt: null, liked: false, inLibrary: false } : null
}

/**
 * A search row's heart. It is planned as it is queued (`wantOf`), so a saved
 * private music db song is one song on a library row and everywhere else. A
 * library row's own id is the known one, for when the list does not show it.
 */
export const hitHeart = (
  h: Pick<Hit, 'source' | 'id' | 'coverPath'>,
  tracks: readonly LibTrack[],
  memory: ReadonlyMap<string, { id: string; liked: boolean }>,
  gone: ReadonlySet<string> = heartGone,
): { plan: HeartPlan; liked: boolean; known: string | null } => {
  const plan: HeartPlan = wantOf(h)
  const saved = savedTrackOf(plan, tracks, memory, gone)
  return { plan, liked: !!saved?.liked, known: saved?.id ?? (h.source === 'library' ? h.id : null) }
}

export interface HeartDeps {
  saveCatalog: (id: string, like: boolean) => Promise<{ id: string }>
  likeTrack: (id: string, liked: boolean) => Promise<{ id: string }>
  /** A link brought in as a song of mine; null when it was refused, with the reason through `importError`. */
  importTrack: (url: string) => Promise<{ id: string } | null>
  importError: () => string
}
/** `gone`: the id a heart was sent for, when the server says there is no such song. */
export type HeartResult = { ok: true; liked: boolean; trackId: string } | { ok: false; message: string; gone?: string }

const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || 'Something went wrong.'

/**
 * Flip the heart. `known` is the library song when it is known (needed to
 * take a heart off a song that came from the private music db or a link, and
 * to keep a link that is already kept from being imported again).
 * A refusal comes back as a message for a toast, and the heart goes back.
 */
export const pressHeart = async (
  plan: HeartPlan, liked: boolean, known: string | null, deps: HeartDeps,
): Promise<HeartResult> => {
  let gone: string | undefined
  const like = async (id: string, on: boolean): Promise<{ id: string }> => {
    try { return await deps.likeTrack(id, on) } catch (e) {
      if ((e as { status?: number } | null)?.status === 404) gone = id
      throw e
    }
  }
  try {
    if (liked) {
      const id = plan.kind === 'library' ? plan.ref : known
      if (!id) return { ok: false, message: 'Could not find this song in your music.' }
      await like(id, false)
      return { ok: true, liked: false, trackId: id }
    }
    if (plan.kind === 'catalog') {
      const t = await deps.saveCatalog(plan.ref, true)
      return { ok: true, liked: true, trackId: t.id }
    }
    if (plan.kind === 'library') {
      const t = await like(plan.ref, true)
      return { ok: true, liked: true, trackId: t.id }
    }
    if (known) {
      const t = await like(known, true)
      return { ok: true, liked: true, trackId: t.id }
    }
    const imported = await deps.importTrack(plan.url)
    if (!imported) return { ok: false, message: deps.importError() || 'Could not save this link.' }
    const t = await like(imported.id, true)
    return { ok: true, liked: true, trackId: t.id }
  } catch (e) {
    return { ok: false, message: messageOf(e), ...(gone ? { gone } : {}) }
  }
}

interface HeartEntry {
  /** A wish still on its way. Null once its answer is in. */
  wanted: boolean | null
  busy: boolean
  /** A press made while one was on its way: the state to send once that answer is in. */
  pending: boolean | null
}

const heartStore = reactive(new Map<string, HeartEntry>())
/** Goes up when the account changes: an answer to an older press is dropped. */
let account = 0

/**
 * Hearts, one state per song (the playing entry's id, or a hit's key), so an
 * answer lands on the song that was pressed and never on the next one. The
 * heart is never disabled while waiting: a press made then is remembered and
 * sent when the answer is in. What an answer confirmed goes to the save
 * memory, which `savedTrackOf` reads when the library list does not show the song.
 */
export const createHeartTracker = (
  send: (plan: HeartPlan, liked: boolean, known: string | null) => Promise<HeartResult>,
  onRefuse: (message: string, key: string) => void,
  opts: { store?: Map<string, HeartEntry>; memory?: SaveMemory; gone?: Set<string> } = {},
) => {
  const store = opts.store ?? heartStore
  const memory = opts.memory ?? heartMemory
  const gone = opts.gone ?? heartGone
  const entry = (key: string): HeartEntry => {
    let e = store.get(key)
    if (!e) { store.set(key, { wanted: null, busy: false, pending: null }); e = store.get(key)! }
    return e
  }
  /** A press waiting to go, else a wish on its way, else what the library or the save memory says. */
  const displayed = (key: string, known: boolean): boolean => {
    const e = store.get(key)
    return e?.pending ?? e?.wanted ?? known
  }
  const run = async (key: string, plan: HeartPlan, desired: boolean, known: string | null): Promise<void> => {
    const e = entry(key)
    const mine = account
    e.busy = true
    e.wanted = desired
    const pk = planKey(plan)
    const id = memory.get(pk)?.id ?? known
    const r = await send(plan, !desired, id && !gone.has(id) ? id : null)
    if (mine !== account) return
    e.busy = false
    e.wanted = null
    if (!r.ok) {
      e.pending = null
      if (r.gone) forgetTrack(r.gone, memory, gone)
      onRefuse(r.message, key)
      return
    }
    gone.delete(r.trackId)
    memory.set(pk, { id: r.trackId, liked: desired })
    for (const kept of memory.values()) if (kept.id === r.trackId) kept.liked = desired
    const next = e.pending
    e.pending = null
    if (next !== null && next !== desired) await run(key, plan, next, known)
  }
  const press = (key: string, plan: HeartPlan, shown: boolean, known: string | null): Promise<void> => {
    const e = entry(key)
    const desired = !displayed(key, shown)
    if (e.busy) { e.pending = desired; return Promise.resolve() }
    return run(key, plan, desired, known)
  }
  return { press, displayed, memory, store }
}

// The save memory forgets a song only for these four reasons. A filtered load is none of them.

/** It was deleted in the app, or the server says there is no such song. */
export const forgetTrack = (id: string, memory: SaveMemory = heartMemory, gone: Set<string> = heartGone): void => {
  gone.add(id)
  for (const [k, kept] of [...memory]) if (kept.id === id) memory.delete(k)
}

/**
 * Called when the whole library is asked for; give the answer to what it
 * returns. A save kept before the ask and missing from the answer is dropped;
 * one made while the answer was on its way is newer than it, and stays.
 */
export const snapshotSaves = (memory: SaveMemory = heartMemory): ((tracks: readonly LibTrack[]) => void) => {
  const before = [...memory]
  return tracks => {
    const held = new Set(tracks.map(t => t.id))
    for (const [k, kept] of before) if (memory.get(k) === kept && !held.has(kept.id)) memory.delete(k)
  }
}

/** Not forgetting: where the list shows a saved song, its heart there is what is kept. */
export const refreshSaves = (tracks: readonly LibTrack[], memory: SaveMemory = heartMemory): void => {
  const liked = new Map(tracks.map(t => [t.id, !!t.likedAt]))
  for (const kept of memory.values()) if (liked.has(kept.id)) kept.liked = liked.get(kept.id)!
}

/** Someone else signed in: all of it goes, and answers still on their way are dropped. */
export const forgetAll = (store: Map<string, HeartEntry> = heartStore, memory: SaveMemory = heartMemory, gone: Set<string> = heartGone): void => {
  account++
  store.clear()
  memory.clear()
  gone.clear()
}

// ── Escape ──────────────────────────────────────────────────────────────────

/**
 * Escape closes the innermost small layer first: with anything in the field
 * (or results showing) it clears the search and the event stops there; with
 * the field empty it goes on to whatever panel or page surrounds the search.
 */
export const escapeStep = (text: string): 'clear' | 'pass' => (text.length ? 'clear' : 'pass')

/** Run the step on a key event: a clear swallows it, a pass leaves it untouched. */
export const handleEscape = (ev: { preventDefault: () => void; stopPropagation: () => void }, text: string, clear: () => void): void => {
  if (escapeStep(text) === 'pass') return
  ev.preventDefault()
  ev.stopPropagation()
  clear()
}

/**
 * Where Escape goes with several results picked: leaving picking comes before
 * clearing the text, which comes before the surround's own Escape.
 */
export const escapeLayer = (o: { selecting: boolean; text: string }): 'selection' | 'text' | 'pass' =>
  o.selecting ? 'selection' : o.text.length ? 'text' : 'pass'

// ── picking several results ─────────────────────────────────────────────────

/** A hit's place in a selection: the same id from two sources is two rows. */
export const hitKey = (h: Pick<Hit, 'source' | 'id'>): string => `${h.source}:${h.id}`

/** The rows' keys in the order they are drawn: every group in turn, hit by hit. */
export const shownKeys = (groups: readonly { hits: readonly Hit[] }[]): string[] =>
  groups.flatMap(g => g.hits.map(hitKey))

/** The picked hits, in the order drawn, not the order they were clicked. */
export const pickedHits = (groups: readonly { hits: readonly Hit[] }[], picked: ReadonlySet<string>): Hit[] =>
  groups.flatMap(g => g.hits.filter(h => picked.has(hitKey(h))))

// ── Enter, and what a link does ─────────────────────────────────────────────

/** Enter adds once per press: not a held key, not while an IME is composing, not while an earlier press waits. */
export const enterAllowed = (ev: { repeat?: boolean; isComposing?: boolean }, busy: boolean): boolean =>
  !ev.repeat && !ev.isComposing && !busy

/** A channel the way `/play` names one: the person's name, at most 32 characters. Never the song. */
export const newChannelName = (name: string): string => `${name}'s music`.slice(0, 32)

export type LinkPlan = 'queue' | 'create' | 'import'
/** A pasted link goes into the channel; with none, starts one in a call, or is kept in your music with no call. */
export const linkPlan = (w: { hasChannel: boolean; inCall: boolean }): LinkPlan =>
  w.hasChannel ? 'queue' : w.inCall ? 'create' : 'import'

export const linkNote = (p: LinkPlan): string =>
  p === 'queue' ? 'Press Enter to add this link'
    : p === 'create' ? 'Press Enter to start a channel with this link'
      : 'Press Enter to save this link to your music'

/** What `findAdded` found can be taken back by Undo only from Up next, never when it went straight to now. */
export const undoable = <T extends { position: number | null }>(found: T): boolean => found.position !== null

// ── one pending send per link ───────────────────────────────────────────────

/**
 * A send is held by what it sends, so the same link does not go twice while its
 * answer is on the way, and a corrected link goes at once. A send that can get
 * no answer (a channel send) also lets go after `timeoutMs`; an import has no
 * timeout and is held until its own answer. `end` of an old send never
 * releases a newer one.
 */
export const createSendGuard = () => {
  interface Send { token: number; by?: number; timer: ReturnType<typeof setTimeout> | null; onRefused?: () => void }
  const sends = new Map<string, Send>()
  let seq = 0
  const end = (key: string, token: number): void => {
    const s = sends.get(key)
    if (!s || s.token !== token) return
    if (s.timer) clearTimeout(s.timer)
    sends.delete(key)
  }
  const begin = (key: string, opts: { by?: number; timeoutMs?: number; onRefused?: () => void } = {}): number | null => {
    if (sends.has(key)) return null
    const token = ++seq
    const timer = opts.timeoutMs ? setTimeout(() => end(key, token), opts.timeoutMs) : null
    sends.set(key, { token, by: opts.by, timer, onRefused: opts.onRefused })
    return token
  }
  /** The channel refused what `by` sent. */
  const refused = (by: number): void => {
    for (const [key, s] of [...sends]) {
      if (s.by !== by) continue
      end(key, s.token)
      s.onRefused?.()
    }
  }
  const clear = (): void => { for (const [key, s] of [...sends]) end(key, s.token) }
  return { begin, end, refused, clear }
}

/**
 * A new music channel, asked for once: a second ask with the same key sends
 * nothing until a new channel of mine is there, the server refuses what `by`
 * sent, or `timeoutMs` have passed. False when it was held back.
 */
export const createOnce = (o: {
  guard: ReturnType<typeof createSendGuard>
  key: string
  by: number
  /** The ids of the channels I made, read reactively. */
  mine: () => readonly string[]
  send: () => void
  timeoutMs?: number
}): boolean => {
  let stop = (): void => {}
  let timer: ReturnType<typeof setTimeout> | null = null
  const done = (): void => { stop(); if (timer) clearTimeout(timer); if (token !== null) o.guard.end(o.key, token) }
  const token = o.guard.begin(o.key, { by: o.by, onRefused: () => done() })
  if (token === null) return false
  const known = new Set(o.mine())
  stop = watch(() => o.mine().join(), () => { if (o.mine().some(id => !known.has(id))) done() }, { flush: 'sync' })
  timer = setTimeout(done, o.timeoutMs ?? 6000)
  o.send()
  return true
}

// ── a searched list ─────────────────────────────────────────────────────────

/**
 * Your music's loads, remembering whether a search's words were asked since the
 * whole library was last read. `leave` (the room going away) then reads the
 * whole library once, quietly: the card and the hearts read that same list, and
 * the newer ask also drops a filtered answer still on its way.
 */
export const createLibraryScope = (load: (q: string, opts?: { quiet?: boolean }) => Promise<boolean>) => {
  let filtered = false
  return {
    load: async (q: string): Promise<boolean> => {
      if (q.trim()) filtered = true
      const fresh = await load(q)
      if (fresh && !q.trim()) filtered = false
      return fresh
    },
    leave: (): void => {
      if (!filtered) return
      filtered = false
      void load('', { quiet: true })
    },
  }
}

// ── whose refusal it is ─────────────────────────────────────────────────────

type Sender = number | 'card'

/** How soon after a send a refusal still answers it. */
export const REFUSAL_WINDOW_MS = 6000

/**
 * A refusal belongs to the send it answers, not to whoever is drawing: each
 * search takes an id at its send, the card sends as 'card', and a refusal that
 * arrives soon after is theirs. One that nobody sent (Up next, the mini player,
 * a chat command) belongs to no one, and an old one is never inherited by a
 * search that opens later (its id is new).
 */
export const createRefusals = (clock: () => number = Date.now) => {
  const owner = ref<Sender | null>(null)
  let last: { by: Sender; at: number } | null = null
  return {
    owner,
    sent: (by: Sender): void => { last = { by, at: clock() } },
    arrived: (): void => { owner.value = last && clock() - last.at <= REFUSAL_WINDOW_MS ? last.by : null },
    cleared: (): void => { owner.value = null },
    release: (by: number): void => { if (owner.value === by) owner.value = null; if (last?.by === by) last = null },
    ownedBySearch: (): boolean => typeof owner.value === 'number',
  }
}

/** The one answer to "whose refusal is this" that every surface reads. */
export const refusals = createRefusals()

/**
 * The channel card shows every refusal for its own channel unless a search owns
 * it (it says it in its own place). A chat command's shows here as well as in the
 * composer's note, which can be covered or off screen: twice is fine, nowhere is
 * not. One that names no channel is the card's only when the card sent.
 */
export const cardShowsRefusal = (error: string, errorChannelId: string | null, channelId: string, owner: Sender | null): boolean =>
  !!error && typeof owner !== 'number'
  && (errorChannelId === channelId || (errorChannelId === null && owner === 'card'))
