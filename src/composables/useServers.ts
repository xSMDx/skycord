/**
 * Servers and their channels.
 *
 * Module-level refs, the same shape as useMessages: one copy of the state for
 * the whole app, so the rail, the sidebar, and the socket handlers are all
 * looking at the same objects rather than each holding a snapshot.
 *
 * This replaces four hardcoded server literals and six channel literals that
 * lived inside ChatApp.vue.
 */
import { ref, computed } from 'vue'
import type { Server, Channel, Category } from '@/types'
import type {
  WireServer, WireChannel, WireCategory, WireMember,
  WireMyAccess, WireVoiceRestriction,
} from './useApi'
import { useApi } from './useApi'
import { mergeCounts, standingRows, type ChannelRow, type Change } from './channelCounts'
import { useServerRoles, resetServerRoles } from './serverRoles'
import { colorForUsername } from './useAvatar'
import { livePresence } from './usePresence'
import { PERMISSION_BIT, parseWireBits, type PermissionName } from './permissionMeta'
import { activeCalls, voiceRoomServers } from './useSocket'

const servers            = ref<Server[]>([])
const channelsByServer   = ref<Record<string, Channel[]>>({})
const categoriesByServer = ref<Record<string, Category[]>>({})
/**
 * Server members, keyed by server id — the same "fetched once, kept honest by
 * events" shape as channelsByServer/categoriesByServer above.
 *
 * Holds the wire shape essentially verbatim (see `ServerMember` and
 * `toClientMember` below): unlike a server/channel/category, a member has
 * nothing to rename or reshape between the wire and the UI.
 */
const membersByServer    = ref<Record<string, ServerMember[]>>({})
/**
 * What THIS user may do in each server, as the server resolved it.
 *
 * Presentation only. It decides whether a moderation row is drawn, never
 * whether an action succeeds — the endpoints check again, and would refuse a
 * client that had edited this in memory. Absent means "not fetched yet", which
 * reads as no powers, so a surface that gates on it degrades to hiding rather
 * than to offering something that 403s.
 */
const myAccessByServer = ref<Record<string, WireMyAccess>>({})
/** Channels hidden from @everyone, per server. Absent from an older server. */
const privateByServer = ref<Record<string, string[]>>({})
/** Who is server-muted or server-deafened, per server. Almost always empty. */
const voiceRestrictionsByServer = ref<Record<string, WireVoiceRestriction[]>>({})
/** Bumped per openServer call, so a superseded fetch's tail can bail. */
let openSeq = 0
/** Which account the store holds: a load asked for before `resetServers` writes nothing after it. */
let account = 0
const activeServerId     = ref<string | null>(null)
const activeChannelId    = ref<string | null>(null)
/**
 * The voice channel whose stage is on screen right now — deliberately its own
 * ref, NOT a repurposing of `activeChannelId`. `activeChannelId` means "the
 * text channel whose messages are on screen"; it is untouched by joining a
 * voice channel (see `joinVoiceChannel` in ChatApp.vue) precisely because
 * people sit in a voice call while reading a text channel elsewhere. Looking
 * AT a voice channel's stage is a third, independent thing: you can view the
 * stage while a text channel still sits selected underneath it (so leaving
 * the stage has somewhere to fall back to), and you can be connected to a
 * voice call without viewing its stage at all. Folding this into
 * `activeChannelId` would make "stop looking at voice" indistinguishable from
 * "stop reading text" — resist the temptation to merge these two.
 */
const viewedVoiceId      = ref<string | null>(null)
/** Channel id → count of messages that arrived while you were not looking. */
const unreadChannels     = ref<Record<string, number>>({})
/** Channel id → how many of those unread messages mention you. */
const mentionChannels    = ref<Record<string, number>>({})
/**
 * The server's list of every channel you can read, keyed by channel id. It is
 * how a count finds its server before that server has ever been opened.
 */
const channelRows        = ref<Record<string, ChannelRow>>({})
/** Bumped per request for that list, and at sign-out, so an old answer is dropped. */
let countsSeq = 0
/**
 * What happened here while the list is on its way, by channel id (server id for
 * a removed server), oldest first; null when no list is out.
 */
let changed: Map<string, Change> | null = null
/** Re-inserted rather than overwritten, so the latest change is also the last. */
const noteChange = (id: string, what: Change) => {
  changed?.delete(id)
  changed?.set(id, what)
}

/**
 * Where you were last time you were in each server. Discord does this and it
 * matters more than it sounds: without it, every rail click dumps you back in
 * #general and you lose your place in the channel you were actually reading.
 * A ref (like the other module-level state above) even though nothing renders
 * it directly — that's what lets tests reach in and reset it between runs.
 */
const lastChannelIn = ref<Record<string, string>>({})

/**
 * Which categories the user has folded shut, per server — a view concern,
 * not something the server knows or cares about, so it lives in localStorage
 * rather than on the Category document. Keyed `${serverId}:${categoryId}`
 * (both ids come from Mongo and are unique on their own, but the composite
 * key keeps this file's own bookkeeping self-contained rather than leaning on
 * that).
 *
 * Follows useAppearance.ts's read/write pattern exactly: one JSON blob under
 * one key, read once into a module-level ref, written back on every change.
 */
export const COLLAPSED_CATEGORIES_KEY = 'sykord_collapsed_categories'

const readCollapsedCategories = (): Record<string, boolean> => {
  // Wrapped in try/catch for two distinct failure modes: a corrupt/foreign
  // value under this key (bad JSON), and `localStorage` not existing as a
  // global at all — true of this composable's own test environment
  // (vitest.config.mts sets `environment: 'node'`, which has no `localStorage`
  // global; referencing the bare identifier throws a ReferenceError, and this
  // catch swallows that the same way it swallows a JSON.parse failure). Either
  // way the safe degradation is "nothing collapsed" rather than throwing on boot.
  try { return JSON.parse(localStorage.getItem(COLLAPSED_CATEGORIES_KEY) || '{}') }
  catch { return {} }
}

const writeCollapsedCategories = (value: Record<string, boolean>) => {
  try { localStorage.setItem(COLLAPSED_CATEGORIES_KEY, JSON.stringify(value)) }
  catch { /* localStorage unavailable — collapse state just won't survive a reload */ }
}

const collapsedCategories = ref<Record<string, boolean>>(readCollapsedCategories())

const collapseKey = (sid: string, cid: string) => `${sid}:${cid}`

/**
 * Voice channels folded down to faces (the owner, 2026-12-07: the people in a
 * voice channel are a list again, and each channel can collapse to the avatar
 * group). A view concern stored exactly like collapsed categories, one JSON
 * blob under one key, keyed by channel id, which is unique on its own. Only
 * folded channels are kept, so the blob holds what someone chose and nothing
 * else.
 */
export const COLLAPSED_VOICE_KEY = 'sykord_collapsed_voice'

const readCollapsedVoice = (): Record<string, boolean> => {
  // Same two failure modes as readCollapsedCategories: bad JSON, or no
  // localStorage at all. Either way, nothing is folded.
  try { return JSON.parse(localStorage.getItem(COLLAPSED_VOICE_KEY) || '{}') }
  catch { return {} }
}

const writeCollapsedVoice = (value: Record<string, boolean>) => {
  try { localStorage.setItem(COLLAPSED_VOICE_KEY, JSON.stringify(value)) }
  catch { /* localStorage unavailable — the fold just won't survive a reload */ }
}

const collapsedVoice = ref<Record<string, boolean>>(readCollapsedVoice())

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

/**
 * A name made safe to draw: an unpaired surrogate becomes U+FFFD, because
 * encodeURIComponent throws on one and the server stores whatever a raw API
 * call sends. The pattern matches a whole pair first and keeps it, so only a
 * half left on its own is replaced. It is written that way rather than with a
 * lookbehind because Safari before 16.4 cannot parse one, and a regex literal
 * it cannot parse stops the whole bundle from loading.
 *
 * Control characters and the noncharacters U+FFFE and U+FFFF go, because XML
 * forbids them and the image would fail to load. Tab, newline and carriage
 * return stay — they are only word separators here.
 */
const drawable = (s: string): string => s
  .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, half => (half.length === 2 ? half : '\uFFFD'))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '')

/**
 * A server with no icon draws its initials on a colour derived from its name,
 * matching how a user with no avatar is handled in useAvatar. Same generator,
 * so a server and a user never look like they came from different apps.
 *
 * Initials are taken by code point (Array.from), not by index: w[0] splits an
 * emoji's surrogate pair, and encodeURIComponent throws on half of one. They
 * are escaped because they land inside SVG markup, where "<" or "&" would
 * leave a broken image.
 */
export const serverIconFor = (name: string, icon?: string | null): string => {
  if (icon) return icon
  const initials = (drawable(name).trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(w => Array.from(w)[0]).join('') || '?')
    .replace(/[&<>"']/g, c => XML_ESCAPES[c])
  const bg = colorForUsername(name || '?')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">` +
    `<rect width="48" height="48" fill="${bg}"/>` +
    `<text x="24" y="24" fill="#fff" font-family="sans-serif" font-size="18" ` +
    `font-weight="600" text-anchor="middle" dominant-baseline="central">${initials}</text>` +
    `</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * An <img> error handler that swaps a broken server icon for its initials
 * tile — once. Setting src starts a new load even when the value is the same,
 * so if the tile itself ever failed, re-assigning it would error again forever;
 * comparing first makes that impossible whatever the tile turns out to be.
 */
export const fallBackToInitials = (e: Event, name: string): void => {
  const img = e.target as HTMLImageElement
  const tile = serverIconFor(name)
  if (img.getAttribute('src') !== tile) img.src = tile
}

const toClientServer = (w: WireServer): Server => ({
  id:          w.id,
  name:        w.name,
  img:         serverIconFor(w.name, w.icon),
  icon:        w.icon,
  iconCrop:    w.iconCrop,
  owner:       w.owner,
  memberCount: w.memberCount,
})

const toClientChannel = (w: WireChannel): Channel => ({
  id:       w.id,
  name:     w.name,
  type:     w.type,
  serverId: w.server,
  position: w.position,
  // `?? null` rather than a bare passthrough: shapeChannel on the server
  // already normalises an absent category to null, but normalising again
  // here means this field is never literally absent on a client Channel
  // either, however it got here.
  category: w.category ?? null,
  // Carried through rather than dropped. The Edit Channel dialog reads these
  // from the sidebar's copy, and a narrow client type that silently loses wire
  // fields is exactly how a settings dialog ends up showing defaults for a
  // channel that has values — and then saving those defaults back.
  topic:     w.topic ?? null,
  slowmode:  w.slowmode ?? 0,
  userLimit: w.userLimit ?? 0,
  bitrate:   w.bitrate ?? 64,
  voiceServer: w.voiceServer ?? null,
  overwrites: w.overwrites ?? [],
  hideWhenDenied: w.hideWhenDenied ?? true,
  locked: !!w.locked,
})

const toClientCategory = (w: WireCategory): Category => ({
  id:       w.id,
  serverId: w.server,
  name:     w.name,
  position: w.position,
  overwrites: w.overwrites ?? [],
})

/**
 * A server member as the UI holds it. Unlike toClientServer/toClientChannel
 * above, there is nothing to rename or reshape — getServerMembers already
 * returns exactly the fields the panel needs.
 */
export interface ServerMember {
  id:          string
  username:    string
  displayName: string
  avatar:      string | null
  avatarCrop:  { zoom: number; x: number; y: number } | null
  /**
   * effectiveStatus() at fetch time — a snapshot, nothing more. NEVER group
   * or render a member by this field directly; always go through
   * `livePresence(id, status)` first (see `activeMembers` below). A live
   * value, once one has arrived, is the only thing allowed to win.
   */
  status:      string
  isOwner:     boolean
  /**
   * Their highest role position, or -1 when they hold none.
   *
   * -1 and not 0, matching ServerAccess.highestPosition on the server:
   * @everyone sits at 0 and the rank comparisons are strictly greater-than, so
   * somebody with no roles must not come out equal to the role everyone has.
   */
  highestPosition: number
  /** Role ids they hold, @everyone excluded. Kept live by `member:roles`. */
  roles: string[]
}

const toClientMember = (w: WireMember): ServerMember => ({
  id:          w.id,
  username:    w.username,
  displayName: w.displayName,
  avatar:      w.avatar,
  avatarCrop:  w.avatarCrop ?? null,
  status:      w.status,
  isOwner:     w.isOwner,
  // A payload from a server predating this field leaves everyone unranked,
  // which is the safe reading: no moderation row is drawn over an unknown rank.
  highestPosition: w.highestPosition ?? -1,
  // Absent on an older payload, which reads as "holds nothing" — the same
  // conservative reading as the rank above.
  roles: w.roles ?? [],
})

const byPosition = (a: Channel, b: Channel) => (a.position ?? 0) - (b.position ?? 0)
const byCategoryPosition = (a: Category, b: Category) => (a.position ?? 0) - (b.position ?? 0)

/**
 * Clear everything on the way out.
 *
 * This state is module-level, and logging out does NOT reload the page — App.vue
 * just swaps ChatApp for AuthPage. Without this, logging out and back in as a
 * different account in the same tab left the previous account's servers in the
 * rail: loadServers only upserts, so nothing removed them, and clicking one
 * found channelsByServer already cached, so openServer made no request and
 * rendered the previous account's channels and messages.
 */
export const resetServers = () => {
  account++
  // A server still opening lands nowhere.
  openSeq++
  servers.value            = []
  channelsByServer.value   = {}
  categoriesByServer.value = {}
  membersByServer.value    = {}
  myAccessByServer.value   = {}
  privateByServer.value    = {}
  voiceRestrictionsByServer.value = {}
  // Roles are per-server and module-level too: the next account must not read
  // the last one's.
  resetServerRoles()
  activeServerId.value     = null
  activeChannelId.value    = null
  viewedVoiceId.value      = null
  unreadChannels.value     = {}
  mentionChannels.value    = {}
  channelRows.value        = {}
  // A list still on its way belongs to the account that is leaving.
  countsSeq++
  changed = null
  lastChannelIn.value      = {}
  // collapsedCategories IS cleared here, unlike a true per-device preference
  // (theme, font size). Its keys are `${serverId}:${categoryId}` —
  // membership-scoped identifiers, the same kind of state as lastChannelIn
  // two lines up, not generic chrome. Leaving it would let a second account
  // on a shared device inherit the first account's folds on any server they
  // both belong to, grow the blob forever across every account that has ever
  // used the device, and leave this function inconsistent with lastChannelIn,
  // which gets the same treatment for the same reason.
  collapsedCategories.value = {}
  writeCollapsedCategories(collapsedCategories.value)
  // Folded voice channels too, for the same reason: channel ids are
  // membership-scoped, and the next account on this device should not
  // inherit the last one's folds.
  collapsedVoice.value = {}
  writeCollapsedVoice(collapsedVoice.value)
}

/**
 * For an answer folded in outside this file's loaders: remembers whose store
 * it is now, and says later whether it still is.
 */
export const sameAccount = (): (() => boolean) => {
  const asked = account
  return () => asked === account
}

export const useServers = () => {
  const api = useApi()

  // ── Pure state mutators ─────────────────────────────────────────────────

  const upsertServer = (w: WireServer) => {
    const next = toClientServer(w)
    const i = servers.value.findIndex(s => s.id === next.id)
    // Carry the unread badge across an update — a rename should not clear it.
    if (i === -1) servers.value.push(next)
    else servers.value[i] = { ...next, unread: servers.value[i].unread }
  }

  const removeServer = (sid: string) => {
    // Read the channel list before deleting it — with the server's rows, it is
    // how to know which counts belong to this server.
    const channels = channelsByServer.value[sid] ?? []
    // Same reason: read the categories before dropping them, so their
    // collapse keys can go too. Leaving a server strands one entry per
    // category it had, and nothing can ever reach them again.
    const cats = categoriesByServer.value[sid] ?? []
    servers.value = servers.value.filter(s => s.id !== sid)
    delete channelsByServer.value[sid]
    delete categoriesByServer.value[sid]
    delete membersByServer.value[sid]
    useServerRoles().forgetServerRoles(sid)
    delete lastChannelIn.value[sid]
    cats.forEach(c => { delete collapsedCategories.value[collapseKey(sid, c.id)] })
    if (cats.length) writeCollapsedCategories(collapsedCategories.value)
    channels.forEach(c => forgetCounts(c.id))
    // A server that was never opened has only its rows.
    Object.values(channelRows.value).forEach(r => { if (r.serverId === sid) forgetCounts(r.id) })
    // And a list still on its way may name channels not known here at all.
    noteChange(sid, 'gone')
    // Its voice channels' folds too, for the same reason as the category keys.
    const folded = channels.filter(c => collapsedVoice.value[c.id])
    folded.forEach(c => { delete collapsedVoice.value[c.id] })
    if (folded.length) writeCollapsedVoice(collapsedVoice.value)
    // You cannot be looking at a voice stage in a server that is gone.
    // Inert in practice today — every caller navigates away, and that clears
    // it — but that is an assumption about callers, and this is cheap to
    // clear where it is provably stale.
    if (channels.some(c => c.id === viewedVoiceId.value)) viewedVoiceId.value = null
    if (activeServerId.value === sid) {
      activeServerId.value  = null
      activeChannelId.value = null
    }
  }

  /**
   * Fold a `GET /servers/:sid`-shaped response into state.
   *
   * `cats` is optional but NOT defaulted to `[]`, and the difference is the
   * whole point. An empty array is a claim — "this server has no categories"
   * — and once written, nothing can tell it apart from the truth, so
   * `openServer` sees a populated bucket and never refetches. A caller that
   * simply has no categories field to give (a payload that predates them, or
   * one that forgot) must leave the bucket ABSENT instead, which is the state
   * `openServer` treats as "not loaded yet" and repairs with one GET.
   *
   * Callers that genuinely know the server has none — createServer, whose 201
   * describes a server too new to have any — pass `[]` on purpose. That is a
   * fact, not a default, and it correctly suppresses the refetch.
   *
   * An existing bucket is left alone rather than cleared when `cats` is
   * omitted: data already known to be good should not be thrown away by a
   * payload that simply says nothing about it.
   */
  const receiveDetail = (
    w: WireServer, chans: WireChannel[], cats?: WireCategory[],
    me?: WireMyAccess, restrictions?: WireVoiceRestriction[], privates?: string[],
  ) => {
    upsertServer(w)
    channelsByServer.value[w.id] = chans.map(toClientChannel).sort(byPosition)
    if (cats) categoriesByServer.value[w.id] = cats.map(toClientCategory).sort(byCategoryPosition)
    // Same absent-vs-empty rule as `cats` above, for the same reason: an older
    // payload that says nothing must not be recorded as "you may do nothing".
    if (me) myAccessByServer.value[w.id] = me
    if (restrictions) voiceRestrictionsByServer.value[w.id] = restrictions
    if (privates) privateByServer.value[w.id] = privates
  }

  const upsertChannel = (w: WireChannel) => {
    // A channel for a server whose detail was never fetched has nowhere to go.
    // Creating the bucket here would half-populate it — one channel where the
    // server actually has ten — and the sidebar would render that as truth.
    const list = channelsByServer.value[w.server]
    if (!list) return
    const next = toClientChannel(w)
    const i = list.findIndex(c => c.id === next.id)
    if (i === -1) list.push(next)
    else list[i] = next
    list.sort(byPosition)
  }

  const removeChannel = (sid: string, cid: string) => {
    const list = channelsByServer.value[sid]
    if (list) channelsByServer.value[sid] = list.filter(c => c.id !== cid)
    if (lastChannelIn.value[sid] === cid) delete lastChannelIn.value[sid]
    if (activeChannelId.value === cid) activeChannelId.value = null
    // Same rule as activeChannelId just above: you cannot be looking at a
    // channel that no longer exists.
    if (viewedVoiceId.value === cid) viewedVoiceId.value = null
    forgetCounts(cid)
    // A channel id is never reissued, so a fold left behind could never be
    // reached again (the same reasoning as removeCategory's collapse key).
    if (collapsedVoice.value[cid]) {
      delete collapsedVoice.value[cid]
      writeCollapsedVoice(collapsedVoice.value)
    }
  }

  const upsertCategory = (w: WireCategory) => {
    // Same rule as upsertChannel, for the same reason: a category for a
    // server whose detail was never fetched has nowhere to go.
    const list = categoriesByServer.value[w.server]
    if (!list) return
    const next = toClientCategory(w)
    const i = list.findIndex(c => c.id === next.id)
    if (i === -1) list.push(next)
    else list[i] = next
    list.sort(byCategoryPosition)
  }

  /**
   * Mirrors deleteCategory in server/controllers/categoriesController.ts
   * exactly: the server reparents the category's channels to uncategorised
   * BEFORE deleting it, and the `category:deleted` socket payload carries
   * only `categoryId` — never the channels that were in it — because the
   * client is expected to already have them cached and reparent locally.
   * If this drifted from dropping the channels instead of reparenting them,
   * a user watching another client would see those channels vanish while
   * they still exist on the server and on every other client.
   */
  const removeCategory = (sid: string, cid: string) => {
    const cats = categoriesByServer.value[sid]
    if (cats) categoriesByServer.value[sid] = cats.filter(c => c.id !== cid)

    const channels = channelsByServer.value[sid]
    if (channels) channels.forEach(c => { if (c.category === cid) c.category = null })

    // Drop the collapse entry too. Nothing else can ever reach this key once
    // the category is gone — the id is never reissued — so leaving it behind
    // grows the stored blob by one entry per category anyone ever deletes,
    // forever, on every device they used.
    delete collapsedCategories.value[collapseKey(sid, cid)]
    writeCollapsedCategories(collapsedCategories.value)
  }

  /**
   * Mirrors upsertChannel/upsertCategory's guard exactly, for the same
   * reason: a member for a server whose list hasn't been fetched has nowhere
   * to go. Creating the bucket here would half-populate it — one member
   * where the server actually has ten — the moment `server:memberJoined`
   * arrives before `loadServerMembers` ever ran.
   */
  const upsertMember = (sid: string, w: WireMember) => {
    const list = membersByServer.value[sid]
    if (!list) return
    const next = toClientMember(w)
    const i = list.findIndex(m => m.id === next.id)
    if (i === -1) list.push(next)
    else list[i] = next
  }

  const removeMember = (sid: string, uid: string) => {
    const list = membersByServer.value[sid]
    if (list) membersByServer.value[sid] = list.filter(m => m.id !== uid)
  }

  /**
   * Record a member's roles and the rank they imply.
   *
   * One mutator for the socket event, the optimistic write and its rollback,
   * so the three cannot disagree about the shape. Rank is written alongside
   * rather than recomputed here because this store does not hold role
   * positions — the server sends it with the roles for exactly that reason.
   * A member this client has not loaded is left alone rather than invented.
   */
  const applyMemberRoles = (sid: string, uid: string, roles: string[], highestPosition: number) => {
    const m = membersByServer.value[sid]?.find(x => x.id === uid)
    if (!m) return
    m.roles = [...roles]
    m.highestPosition = highestPosition
  }

  /**
   * Roles moved, so ranks moved: a member's rank is the highest position among
   * the roles they hold. Recomputed here from the positions the event carries,
   * for every member this client has loaded — the payload names every role, so
   * this needs no role list of its own. A role id the payload does not name no
   * longer exists and counts for nothing.
   */
  const applyRolePositions = (sid: string, positions: Record<string, number>) => {
    const list = membersByServer.value[sid]
    if (!list || !positions) return
    for (const m of list) {
      const held = m.roles.map(id => positions[id]).filter((p): p is number => typeof p === 'number')
      m.highestPosition = held.length ? Math.max(...held) : -1
    }
  }

  /** Fold/unfold a category in the sidebar. A view concern only — it never
   *  touches which channel is active, even if that channel sits inside the
   *  category being collapsed. */
  const toggleCategory = (sid: string, cid: string) => {
    const key = collapseKey(sid, cid)
    collapsedCategories.value[key] = !collapsedCategories.value[key]
    writeCollapsedCategories(collapsedCategories.value)
  }

  /** Fold a voice channel's people down to faces on its row, or open them
   *  back into a list. A view concern only, like toggleCategory. */
  const toggleVoiceCollapsed = (cid: string) => {
    if (collapsedVoice.value[cid]) delete collapsedVoice.value[cid]
    else collapsedVoice.value[cid] = true
    writeCollapsedVoice(collapsedVoice.value)
  }

  /**
   * The rail badge, derived rather than stored.
   *
   * `Server.unread` exists on the type and nothing has ever written to it —
   * only DMs and groups get their counter bumped — so the rail badge and any
   * "N unread" label read a field that is permanently undefined. Summing the
   * channel counters is the honest answer and cannot drift from them, which a
   * second stored counter would.
   *
   * A channel is attributed to its server by the loaded channel list, or by the
   * server's list of rows for one never opened. A loaded channel is the fresher
   * of the two, so its category is the one the muted rule sees.
   *
   * One pass for every server at once: the icons read this on a template that
   * is redrawn on every keystroke. The muted rule is not free, so it is asked
   * only about channels that have a count.
   */
  const unreadByServer = (
    muted: (c: { id: string; category?: string | null; serverId: string }) => boolean = () => false,
  ): Record<string, number> => {
    const loaded = new Map<string, Channel>()
    for (const list of Object.values(channelsByServer.value)) for (const c of list) loaded.set(c.id, c)
    const totals: Record<string, number> = {}
    for (const [id, n] of Object.entries(unreadChannels.value)) {
      if (!n) continue
      const c = loaded.get(id) ?? channelRows.value[id]
      if (c && !muted(c)) totals[c.serverId] = (totals[c.serverId] ?? 0) + n
    }
    return totals
  }
  /** One server's total, muted channels included: whether there is anything to mark read. */
  const serverUnread = (sid: string): number => unreadByServer()[sid] ?? 0

  const markUnread = (cid: string, mention = false) => {
    unreadChannels.value[cid] = (unreadChannels.value[cid] || 0) + 1
    if (mention) mentionChannels.value[cid] = (mentionChannels.value[cid] || 0) + 1
    // Counted again after being read or removed: only what is here is true.
    const was = changed?.get(cid)
    noteChange(cid, was === 'cleared' || was === 'gone' ? 'cleared' : 'counted')
  }
  const clearUnread = (cid: string) => {
    delete unreadChannels.value[cid]
    delete mentionChannels.value[cid]
    noteChange(cid, changed?.get(cid) === 'gone' ? 'gone' : 'cleared')
  }
  /**
   * Reading a whole server: every channel known here, loaded or only listed.
   * Returns them, for the caller to clear their alerts too.
   */
  const clearServerUnread = (sid: string): string[] => {
    const ids = new Set((channelsByServer.value[sid] ?? []).map(c => c.id))
    for (const r of Object.values(channelRows.value)) if (r.serverId === sid) ids.add(r.id)
    ids.forEach(clearUnread)
    return [...ids]
  }
  /** For a channel that is gone, or closed to you: its counts and its row. */
  const forgetCounts = (cid: string) => {
    clearUnread(cid)
    noteChange(cid, 'gone')
    delete channelRows.value[cid]
  }

  /** Pick which channel entering `sid` should land on. */
  const selectLanding = (sid: string) => {
    const list = channelsByServer.value[sid] ?? []
    const remembered = lastChannelIn.value[sid]
    // A locked stub names a channel that cannot be opened.
    const target = (remembered && list.some(c => c.id === remembered && !c.locked))
      ? remembered
      : list.find(c => c.type === 'text' && !c.locked)?.id ?? null
    activeChannelId.value = target
    // Entering a server — whether for the first time or by switching rails —
    // always lands you on a text channel, never mid-voice-stage. Landing does
    // not read it: on a phone the list may still be up, and only the view knows.
    viewedVoiceId.value = null
  }

  const openChannel = (cid: string) => {
    activeChannelId.value = cid
    // Opening a text channel means you are looking at text now, not voice.
    viewedVoiceId.value = null
    if (activeServerId.value) lastChannelIn.value[activeServerId.value] = cid
  }

  /**
   * Start looking at a voice channel's stage. Deliberately does not touch
   * `activeChannelId` — see the comment on `viewedVoiceId`'s declaration for
   * why joining/viewing voice and reading text are independent.
   */
  const viewVoiceChannel = (cid: string) => { viewedVoiceId.value = cid }

  // ── I/O ─────────────────────────────────────────────────────────────────

  /**
   * Fill the counts from the server. Messages keep arriving while it answers,
   * so what was counted, read or removed here in the meantime is weighed against
   * the answer (see mergeCounts). A failure changes nothing: counting carries
   * on from what is in memory. True once an answer has been taken in.
   */
  const loadChannelCounts = async (): Promise<boolean> => {
    const seq = ++countsSeq
    // An older request still out has heard things this answer may be too early
    // for, so its notes carry over. Not what was removed: this request is sent
    // after that, and you may be back in by then.
    const since = changed = new Map<string, Change>([...changed ?? []].filter(([, what]) => what !== 'gone'))
    try {
      const { channels } = await api.getChannelList()
      // A newer request, or a sign-out, has made this answer worthless.
      if (seq !== countsSeq) return false
      const next = mergeCounts(
        { unread: unreadChannels.value, mentions: mentionChannels.value }, channels, since,
      )
      unreadChannels.value  = next.unread
      mentionChannels.value = next.mentions
      channelRows.value     = Object.fromEntries(standingRows(channels, since).map(r => [r.id, r]))
      return true
    } catch (err) {
      if (seq === countsSeq) console.warn('Could not load the channel counts', err)
      return false
    } finally {
      if (seq === countsSeq) changed = null
    }
  }

  const loadServers = async () => {
    const asked = account
    const { servers: list } = await api.getMyServers()
    if (asked !== account) return
    list.forEach(upsertServer)
  }

  const loadServerMembers = async (sid: string) => {
    const asked = account
    const { members } = await api.getServerMembers(sid)
    if (asked !== account) return
    membersByServer.value[sid] = members.map(toClientMember)
  }

  /** What has been imposed on one member, or neither flag. */
  const voiceRestrictionOf = (sid: string, uid: string): { mute: boolean; deafen: boolean } => {
    const row = (voiceRestrictionsByServer.value[sid] ?? []).find(r => r.userId === uid)
    return { mute: !!row?.mute, deafen: !!row?.deafen }
  }

  /**
   * Record a restriction locally.
   *
   * Called from the socket handler and from the optimistic write, so the two
   * cannot disagree about the shape. A member with neither flag is REMOVED
   * rather than stored as false — `voiceRestrictionsByServer` is a list of what
   * is in force, and a row of two falses would make "is anyone restricted here"
   * answer yes.
   */
  const applyVoiceRestriction = (sid: string, uid: string, mute: boolean, deafen: boolean) => {
    const list = (voiceRestrictionsByServer.value[sid] ?? []).filter(r => r.userId !== uid)
    if (mute || deafen) list.push({ userId: uid, mute, deafen })
    voiceRestrictionsByServer.value = { ...voiceRestrictionsByServer.value, [sid]: list }
  }

  /** The caller's own resolved access, or null when it has not been fetched. */
  const myAccessIn = (sid: string): WireMyAccess | null => myAccessByServer.value[sid] ?? null

  /**
   * Whether this viewer holds a server-level permission here.
   *
   * Presentation only, like everything else read off `myAccessIn` — the
   * endpoints check again. Unfetched reads as no, so a surface gating on it
   * hides rather than offering something that would be refused.
   *
   * No hierarchy here on purpose: this answers "may you do this at all", not
   * "may you do this TO that person", which is canActOnMemberUI's job.
   */
  const canInServer = (sid: string | null, perm: PermissionName): boolean => {
    if (!sid) return false
    const me = myAccessIn(sid)
    if (!me) return false
    if (me.isOwner) return true
    const bit = PERMISSION_BIT[perm]
    return (parseWireBits(me.permissions) & bit) === bit
  }

  /** May the caller do this IN this channel? The server-wide answer stands in
   *  for a channel it has not described: one just created, or an older server. */
  const canInChannel = (sid: string | null, cid: string | null, perm: PermissionName): boolean => {
    if (!sid) return false
    const me = myAccessIn(sid)
    if (!me) return false
    if (me.isOwner) return true
    const bit = PERMISSION_BIT[perm]
    return (parseWireBits((cid ? me.channels?.[cid] : undefined) ?? me.permissions) & bit) === bit
  }

  const isPrivateChannel = (sid: string | null, cid: string): boolean =>
    !!sid && !!privateByServer.value[sid]?.includes(cid)

  /** False for an older server, which also cannot create a channel private. */
  const knowsPrivacy = (sid: string | null): boolean => !!sid && !!privateByServer.value[sid]

  /**
   * Apply an order to one bucket, locally.
   *
   * Rewrites `position` on the channels named, using the slots they already
   * occupy — the same rule the server applies, so the optimistic result and the
   * broadcast that follows agree instead of visibly disagreeing for a frame.
   * See `slotsFor` in reorderController.
   */
  const applyChannelOrder = (sid: string, orderedIds: string[]) => {
    const list = channelsByServer.value[sid]
    if (!list) return
    const rows = orderedIds
      .map(id => list.find(c => c.id === id))
      .filter((c): c is Channel => !!c)
    if (rows.length !== orderedIds.length) return
    const slots = rows.map(c => c.position ?? 0).sort((a, b) => a - b)
    for (let i = 1; i < slots.length; i++) {
      if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 1
    }
    rows.forEach((c, i) => { c.position = slots[i] })
    channelsByServer.value[sid] = [...list].sort(byPosition)
  }

  /** As above, for the category list. */
  const applyCategoryOrder = (sid: string, orderedIds: string[]) => {
    const list = categoriesByServer.value[sid]
    if (!list) return
    const rows = orderedIds
      .map(id => list.find(c => c.id === id))
      .filter((c): c is Category => !!c)
    if (rows.length !== orderedIds.length) return
    const slots = rows.map(c => c.position ?? 0).sort((a, b) => a - b)
    for (let i = 1; i < slots.length; i++) {
      if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 1
    }
    rows.forEach((c, i) => { c.position = slots[i] })
    categoriesByServer.value[sid] = [...list].sort(byCategoryPosition)
  }

  const loadServerDetail = async (sid: string) => {
    const asked = account
    const { server, channels, categories, me, voiceRestrictions, privateChannels } = await api.getServerDetail(sid)
    if (asked !== account) return
    receiveDetail(server, channels, categories, me, voiceRestrictions, privateChannels)
  }

  /**
   * Move a channel into a category, or (with `null`) out of every category.
   *
   * Optimistic, and that is the point: this is what a drag calls, and a
   * channel that lands where it was dropped and then visibly snaps back a
   * beat later reads as a broken drag, not as a slow one. So the local
   * `category` is rewritten first, the PATCH follows, and a failure puts the
   * old value back before rethrowing — the caller surfaces the server's own
   * message (see `doMoveChannel` in ChatApp.vue), and the sidebar is never
   * left showing a move the server refused.
   *
   * Ordering is untouched HERE, deliberately: this changes which group a
   * channel is in and nothing else, so it keeps its number across the move and
   * `upsertChannel`'s re-sort drops it into position order inside its new
   * group. Placing it at a chosen spot is `reorderChannels` below, and a drag
   * that does both calls them in that order — see `onChannelDrop` in
   * ChatApp.vue for why the move has to land first.
   *
   * The channel is looked up again after the await rather than held across
   * it: `removeChannel` and `receiveDetail` both replace the array outright,
   * so the object captured before the request can be one nothing renders any
   * more, and writing the rollback into it would restore nothing.
   */
  const moveChannel = async (sid: string, cid: string, categoryId: string | null) => {
    const channel = channelsByServer.value[sid]?.find(c => c.id === cid)
    // A channel this client does not hold. Nothing to move optimistically and
    // nothing to roll back to, so the request is not worth making blind.
    if (!channel) return
    const previous = channel.category ?? null
    // Dropping something back where it already was. The server would take it
    // (a no-op save and a broadcast), but there is nothing to tell anyone.
    if (previous === categoryId) return

    channel.category = categoryId
    try {
      const { channel: updated } = await api.moveChannel(sid, cid, categoryId)
      // Folded in rather than waiting for the `channel:updated` echo, same as
      // every other mutation here — the echo is harmless because
      // upsertChannel updates in place by id.
      upsertChannel(updated)
    } catch (e) {
      const still = channelsByServer.value[sid]?.find(c => c.id === cid)
      if (still) still.category = previous
      throw e
    }
  }

  /**
   * Order a bucket, optimistically.
   *
   * Same bargain as moveChannel: a drag that visibly snaps back reads as
   * broken, so the local order is rewritten first and restored if the server
   * refuses. The rollback captures the ids in their PREVIOUS order rather than
   * a reference to the array, because the array is replaced wholesale on every
   * refetch and holding one would restore something nothing renders.
   */
  const reorderChannels = async (
    sid: string, category: string | null, type: 'text' | 'voice', orderedIds: string[],
  ) => {
    const before = (channelsByServer.value[sid] ?? [])
      .filter(c => (c.category ?? null) === category && c.type === type)
      .map(c => c.id)
    // Nothing to say. Dropping a row back where it started is common enough
    // that it should not cost a request.
    if (before.length === orderedIds.length && before.every((id, i) => id === orderedIds[i])) return

    applyChannelOrder(sid, orderedIds)
    try {
      const { channels } = await api.reorderChannelsApi(sid, category, type, orderedIds)
      for (const w of channels) upsertChannel(w)
    } catch (e) {
      applyChannelOrder(sid, before)
      throw e
    }
  }

  const reorderCategories = async (sid: string, orderedIds: string[]) => {
    const before = (categoriesByServer.value[sid] ?? []).map(c => c.id)
    if (before.length === orderedIds.length && before.every((id, i) => id === orderedIds[i])) return

    applyCategoryOrder(sid, orderedIds)
    try {
      const { categories } = await api.reorderCategoriesApi(sid, orderedIds)
      for (const w of categories) upsertCategory(w)
    } catch (e) {
      applyCategoryOrder(sid, before)
      throw e
    }
  }

  /**
   * Enter a server. Channels are fetched once per server and then cached —
   * `channel:created` / `:updated` / `:deleted` keep the cache honest, so
   * refetching on every rail click would be a request that changes nothing.
   *
   * The guard checks BOTH buckets, not just channels. A payload that carries
   * channels but no categories — the invite-join response was exactly that —
   * populates `channelsByServer` and (see receiveDetail) leaves
   * `categoriesByServer` untouched. A channels-only guard read that as
   * "already loaded" forever: the sidebar rendered every channel flat, in the
   * headerless group, and no rail click could ever fix it because no refetch
   * was ever attempted. Gating on both means the worst a categories-less
   * payload can cost is one extra GET, rather than state that stays wrong
   * until the page is reloaded.
   *
   * This is the backstop, not the primary fix — joinViaInvite now sends its
   * categories and CreateServerModal states its empty one explicitly, so
   * neither path reaches this branch. It is here so that the NEXT payload to
   * forget them degrades into a redundant request instead of a broken sidebar.
   */
  /**
   * True only while a server's channel list is being fetched for the first
   * time. Scoped to the fetch, not the whole open: a cached server opens
   * instantly and must not flash a placeholder on its way to content that was
   * already there.
   */
  const loadingServerDetail = ref(false)

  const openServer = async (sid: string) => {
    /*
     * Which click owns the view.
     *
     * Two fast clicks on two UNCACHED servers each await a fetch, and nothing
     * says those resolve in the order they were made. The first click's tail
     * would then run last and call selectLanding for ITS server, leaving
     * activeChannelId pointing into server A while activeServerId is B — a
     * sidebar showing one server and a message pane showing another's channel.
     *
     * Same guard useVoice uses for a superseded join, and for the same reason:
     * an async tail must check whether it is still the current attempt before
     * writing anything the user can see.
     */
    const seq = ++openSeq
    activeServerId.value = sid
    // The viewer's own access is the third part of "loaded". The create and
    // invite-join payloads once filled both buckets and omitted it, and every
    // permission gate reads unknown access as "no" — so the person who had just
    // made a server could do nothing in it, and no refetch ever came.
    if (!channelsByServer.value[sid] || !categoriesByServer.value[sid] || !myAccessByServer.value[sid]) {
      loadingServerDetail.value = true
      // finally, not a trailing assignment: a failed fetch must not leave the
      // sidebar showing placeholders for a list that is never coming.
      // Guarded, so a superseded fetch cannot clear the spinner belonging to
      // the one still running.
      try { await loadServerDetail(sid) }
      finally { if (seq === openSeq) loadingServerDetail.value = false }
    }
    // Superseded. The later click has already set activeServerId and will call
    // selectLanding itself; the fetched data is still folded in above, so this
    // costs nothing but the write nobody wants.
    if (seq !== openSeq) return
    selectLanding(sid)
  }

  /**
   * The server says this viewer's access here changed: a channel locked or
   * opened, a role granted or taken. Refetch the detail, which the server
   * filters, rather than working out locally what moved — that would be a
   * second copy of the resolution rules.
   *
   * Only for a server already loaded; one never opened holds nothing stale.
   * Whatever was on screen and can no longer be opened (gone, or now a locked
   * stub) is left behind: the text channel lands somewhere else, a voice stage
   * closes, and its counts and row are dropped.
   */
  const refreshServerAccess = async (sid: string) => {
    const before = channelsByServer.value[sid]
    if (!before) return
    const had = new Set(before.map(c => c.id))
    const still = sameAccount()
    await loadServerDetail(sid)
    if (!still()) return
    const now = new Set((channelsByServer.value[sid] ?? []).filter(c => !c.locked).map(c => c.id))
    const gone = (id: string | null): id is string => !!id && had.has(id) && !now.has(id)
    for (const id of had) if (gone(id)) forgetCounts(id)
    if (gone(viewedVoiceId.value)) viewedVoiceId.value = null
    if (gone(activeChannelId.value)) selectLanding(sid)
  }

  // ── Derived ─────────────────────────────────────────────────────────────

  /**
   * Which servers have someone sitting in one of their voice channels, and
   * where. Keyed by server id; **a server with no voice activity is ABSENT**,
   * not present with an empty array — so `voiceActivityByServer[sid]` is
   * directly usable as the "does this server get a badge?" test and there is
   * no second, emptier way to say "nothing here".
   *
   * Attribution comes from the `serverId` the server puts on `call:state`
   * (`voiceRoomServers`) FIRST, and only falls back to the local channel list.
   * That ordering is the whole reason the rail badge works on a cold load:
   * `channelsByServer` is populated per server as you open it, so a
   * channel-list-only derivation would light up a badge for the one server you
   * happened to visit and stay dark for the other nine you belong to — even
   * though the connect-time catch-up already told us about every one of them.
   * The fallback still earns its place: it covers a room whose channel the
   * server could not attribute (`serverId` omitted) but whose channel WE hold.
   *
   * `channelName` is null when the channel list for that server has not been
   * fetched. Occupancy is known server-wide; names are not, and inventing one
   * or hiding the row would both be worse than saying so — see the rail hover
   * preview in ChatApp.vue, which renders the null case as an unnamed row.
   *
   * A room with zero occupants is not activity. The socket layer deletes such
   * rooms outright, so this is belt-and-braces against a payload that reports
   * an empty list some other way.
   */
  const voiceActivityByServer = computed<Record<string, VoiceActivity[]>>(() => {
    // channelId -> its server and name, for everything we have actually
    // fetched. Built once per recompute rather than re-scanned per room.
    const known: Record<string, { serverId: string; name: string }> = {}
    for (const [sid, list] of Object.entries(channelsByServer.value))
      for (const ch of list) if (ch.type === 'voice') known[ch.id] = { serverId: sid, name: ch.name }

    const out: Record<string, VoiceActivity[]> = {}
    for (const [room, userIds] of Object.entries(activeCalls.value)) {
      if (!room.startsWith('voice:')) continue      // dm:/group: calls are not server activity
      if (!userIds?.length) continue                // an empty room is not activity
      const channelId = room.slice(6)
      const local     = known[channelId]
      const serverId  = voiceRoomServers.value[room] ?? local?.serverId
      // Neither source can name a server for this room. There is no rail icon
      // to hang it on, so it is dropped rather than bucketed under a made-up key.
      if (!serverId) continue
      if (!out[serverId]) out[serverId] = []
      out[serverId].push({ channelId, channelName: local?.name ?? null, userIds })
    }

    // Deterministic order, so the hover preview does not reshuffle its rows
    // every time an unrelated room's occupancy changes. Named channels sort
    // alphabetically; the ones we cannot name go last, ordered by id.
    for (const list of Object.values(out))
      list.sort((a, b) =>
        a.channelName === null || b.channelName === null
          ? (a.channelName === null ? 1 : 0) - (b.channelName === null ? 1 : 0) ||
            a.channelId.localeCompare(b.channelId)
          : a.channelName.localeCompare(b.channelName))

    return out
  })

  const activeServer     = computed(() => servers.value.find(s => s.id === activeServerId.value) ?? null)
  const activeChannels   = computed(() =>
    activeServerId.value ? channelsByServer.value[activeServerId.value] ?? [] : [])
  const activeCategories = computed(() =>
    activeServerId.value ? categoriesByServer.value[activeServerId.value] ?? [] : [])
  const activeChannel    = computed(() => activeChannels.value.find(c => c.id === activeChannelId.value) ?? null)

  /**
   * What the members panel renders: the active server's members split into
   * Online and Offline, owner first among the online.
   *
   * Grouped by `livePresence(id, status)`, NEVER by the `status` a member
   * carries from the fetch. That field is a snapshot from whenever
   * loadServerMembers (or the last upsertMember) ran; reading it directly
   * here is exactly the bug this project's presence work already fixed on
   * three other surfaces — a member would show one status in the dot next to
   * their name (which every surface already draws via livePresence) while
   * this list quietly grouped them under a different, stale one.
   * `livePresence` is the single place that knows which value is current, so
   * this asks it too, the same as everyone else.
   *
   * `.sort` is stable (guaranteed since ES2019), so the owner-first sort
   * below only ever moves the owner to the front — everyone else keeps
   * whatever order the list was already in.
   */
  const activeMembers = computed(() => {
    const list = activeServerId.value ? membersByServer.value[activeServerId.value] ?? [] : []
    const online: ServerMember[] = []
    const offline: ServerMember[] = []
    for (const m of list) {
      (livePresence(m.id, m.status) === 'offline' ? offline : online).push(m)
    }
    online.sort((a, b) => (a.isOwner === b.isOwner ? 0 : a.isOwner ? -1 : 1))
    return { online, offline }
  })

  /**
   * What the sidebar renders: uncategorised first (category: null), then
   * every category in `position` order, text before voice within each and
   * each of those in `position` order too. A category with no channels still
   * comes out as a group with two empty arrays — you have to be able to see
   * an empty category to drag something into it.
   *
   * `channels` is already sorted by `byPosition` (receiveDetail/upsertChannel
   * keep that invariant), so filtering it preserves per-type position order
   * without re-sorting here.
   *
   * Bucketed with `?? null`, never `c.category === null`: a channel that
   * predates categories carries no `category` key on the raw DB row at all,
   * and while shapeChannel on the server already normalises that to null
   * before it reaches the wire, this composable's own grouping does not lean
   * on that guarantee holding forever.
   */
  const groupedChannels = computed<ChannelGroup[]>(() => {
    const channels   = activeChannels.value
    const categories = activeCategories.value // already position-sorted by receiveDetail/upsertCategory
    const knownCategoryIds = new Set(categories.map(c => c.id))

    // One pass over the channel list rather than filtering it once per
    // category (which was the previous shape: O(categories × channels)).
    // A channel routes into the bucket for its category id, EXCEPT when that
    // id is non-null but doesn't resolve to a category this server actually
    // has — a dangling reference, reachable when category:deleted (which
    // carries only ids and expects the client to reparent locally, see
    // removeCategory above) races a channel:created/:updated naming that
    // category, or when a channel:created arrives for a category the client
    // hasn't fetched yet. That channel falls back into the leading
    // uncategorised bucket instead of being dropped: a channel the user
    // cannot see is worse than one sitting in the wrong group, because there
    // is no way to discover or fix a vanished channel from the UI, while a
    // misplaced one is still visible, still joinable, and self-corrects the
    // moment the category catches up.
    const buckets = new Map<string | null, { text: Channel[]; voice: Channel[] }>()
    buckets.set(null, { text: [], voice: [] })
    for (const category of categories) buckets.set(category.id, { text: [], voice: [] })

    for (const c of channels) {
      const cid = c.category ?? null
      const target = (cid !== null && knownCategoryIds.has(cid)) ? buckets.get(cid)! : buckets.get(null)!
      target[c.type === 'voice' ? 'voice' : 'text'].push(c)
    }

    const groups: ChannelGroup[] = [{ category: null, ...buckets.get(null)! }]
    for (const category of categories) groups.push({ category, ...buckets.get(category.id)! })
    return groups
  })

  return {
    resetServers,
    servers, channelsByServer, categoriesByServer, membersByServer, activeServerId, activeChannelId,
    viewedVoiceId,
    unreadChannels, mentionChannels, channelRows, lastChannelIn, collapsedCategories, collapsedVoice,
    // No flat `textChannels`/`voiceChannels` any more: the sidebar renders
    // `groupedChannels`, which already splits each group into text and voice,
    // and a whole-server flat list alongside it could only ever draw every
    // channel a second time outside its group.
    activeServer, activeChannel, activeCategories, groupedChannels, activeMembers,
    voiceActivityByServer,
    upsertServer, removeServer, receiveDetail, upsertChannel, removeChannel,
    upsertCategory, removeCategory, toggleCategory, toggleVoiceCollapsed,
    upsertMember, removeMember,
    markUnread, clearUnread, clearServerUnread, serverUnread, unreadByServer, selectLanding, openChannel, viewVoiceChannel,
    canInChannel, isPrivateChannel, knowsPrivacy,
    loadingServerDetail,
    loadChannelCounts,
    loadServers, loadServerDetail, loadServerMembers, openServer, refreshServerAccess, moveChannel,
    myAccessIn, canInServer, voiceRestrictionOf, applyVoiceRestriction,
    applyChannelOrder, applyCategoryOrder, reorderChannels, reorderCategories,
    applyMemberRoles, applyRolePositions,
  }
}

/**
 * For the sidebar: one render group per category (plus a leading
 * uncategorised group), each already split into text/voice and sorted by
 * position. See `groupedChannels` above for the exact ordering contract.
 */
export interface ChannelGroup {
  /** null for the leading uncategorised group. */
  category: Category | null
  text:     Channel[]
  voice:    Channel[]
}

/**
 * One occupied voice channel, as `voiceActivityByServer` reports it. See that
 * computed for why `channelName` is nullable — the short version is that the
 * server tells us WHERE someone is talking for every server you belong to, but
 * only a server whose detail you have fetched can tell us what to call it.
 */
export interface VoiceActivity {
  channelId:   string
  /** null when this server's channel list has never been fetched. */
  channelName: string | null
  /** Never empty — an unoccupied room is not activity and is filtered out. */
  userIds:     string[]
}
