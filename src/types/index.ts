export type Status = 'online' | 'idle' | 'dnd' | 'offline'
export type Role   = 'owner' | 'admin' | 'mod' | 'vip' | 'member'
 
export interface Reaction {
  emoji:   string
  count:   number
  reacted: boolean
}
 
export type SystemType = 'rename' | 'icon' | 'add' | 'join' | 'leave' | 'call'

/**
 * Framing for an animated avatar, as a percentage of the box it is drawn in.
 * A static avatar is cropped by canvas at upload and needs none, so this is
 * null for everything but GIFs — and it has to ride along with the avatar
 * itself, because a GIF drawn without it is framed from its centre.
 */
export interface AvatarCrop { zoom: number; x: number; y: number }

/**
 * A file sent with a message, as the server describes it. `kind` and `mime`
 * come from the file's bytes, not its name: only `image` and `video` are ever
 * shown inline. `width`/`height` are an image's own, for reserving its box.
 */
export interface Attachment {
  key:    string
  name:   string
  size:   number
  mime:   string
  kind:   'image' | 'video' | 'file'
  width:  number | null
  height: number | null
  url:    string
  /** The first lines of a text file, read by the server at upload. */
  snippet?: string | null
}

/** Enough to describe a message's files in one line where they aren't shown. */
export interface AttachmentSummary {
  count: number
  kind:  'image' | 'video' | 'file'
  name:  string
  mime:  string
}

// Link previews, as the server sends them (WirePreview in server/previews/types.ts),
// written out again here because the app does not import server code.

export type PreviewKind = 'youtube' | 'steam' | 'page' | 'image' | 'gif' | 'video' | 'audio' | 'file'

export interface YouTubeInfo {
  type:     'video' | 'short' | 'playlist'
  videoId:  string | null
  listId:   string | null
  /** Seconds. */
  start:    number
  /** False when YouTube only lets it play on its own site. */
  playable: boolean
}

export interface SteamInfo {
  appId:     number
  type:      string
  free:      boolean
  ageLimit:  number
  /** `at` is when the price was true; an old one is not shown. */
  price:     { now: string; before: string | null; discount: number; at: string } | null
  platforms: ('windows' | 'mac' | 'linux')[]
  release:   { soon: boolean; date: string | null }
}

export interface MediaInfo { mime: string; width: number | null; height: number | null; size: number | null }

export interface LinkPreview {
  /** What it is removed by. */
  id:          string
  /** The link as it stands in the message; what a click opens. */
  url:         string
  kind:        PreviewKind
  site:        string | null
  title:       string | null
  description: string | null
  /** YouTube channel, Steam developer. */
  author:      string | null
  /** A copy on this server, never an address on the linked site. */
  picture:     { url: string; width: number; height: number } | null
  adult:       boolean
  youtube?:    YouTubeInfo
  steam?:      SteamInfo
  media?:      MediaInfo
}

export interface Message {
  id:          number
  author:      string
  authorId:    string
  content:     string
  time:        string
  timestamp:   number
  avatar:      string
  avatarCrop?: AvatarCrop | null
  kind?:       'dm' | 'group' | 'channel' | 'system'
  systemType?: SystemType
  reactions:   Reaction[]
  pinned?:     boolean
  edited?:     boolean
  // FIX: id is a MongoDB ObjectId string (24-char hex), not a number.
  // parseInt() on an ObjectId truncates it to garbage (e.g. "674a1b2c..." -> 674),
  // which breaks Copy Message ID on replies and any future "jump to original" feature.
  // A reply can target multiple parent messages (multi-parent). Empty/undefined
  // means it's not a reply.
  replyTo?:    { id: string; author: string; content: string; attachments?: AttachmentSummary }[]
  /** Files sent with the message. Absent when there are none. */
  attachments?: Attachment[]
  /** Cards for the links in the message. Absent when there are none. */
  previews?:   LinkPreview[]
  /** Saved before link previews existed: its GIF may load from its own site. */
  beforePreviews?: true
  dbId?:       string
  /** Whether this message pings everyone. The server's verdict, stored at send
   *  time; the client never works it out from the text. */
  mentionsEveryone?: boolean
}
 
export interface DM {
  id:      string
  name:    string
  avatar:  string
  avatarCrop?: AvatarCrop | null
  status:  Status
  lastMsg: string
  /** Who wrote `lastMsg`; null for a call line. */
  lastAuthorId?: string | null
  unread?: number
  lastActiveAt?: number
}
 
export interface Friend {
  id:        string
  name:      string
  username?: string
  avatar:    string
  avatarCrop?: AvatarCrop | null
  status:    Status
  activity?: string
}

export interface GroupMember {
  id:          string
  username:    string
  displayName: string
  avatar:      string | null
  avatarCrop?: AvatarCrop | null
  status:      Status
  isOwner?:    boolean
}

export interface Group {
  id:            string
  name:          string | null
  avatar:        string | null
  owner:         string
  memberCount:   number
  members:       GroupMember[]
  lastMessageAt: string
  lastMsg?:      string
  /** Who wrote `lastMsg`, and the name they had then; null for a system line. */
  lastAuthorId?:   string | null
  lastAuthorName?: string | null
  /** Which kind of system line `lastMsg` is (a call, a rename, someone joining); null for a message. */
  lastSystem?:     string | null
  unread?:       number
  /** How many of the unread mention you. */
  mentions?:     number
}
 
export interface Member {
  id:          string
  name:        string
  avatar:      string
  avatarCrop?: AvatarCrop | null
  status:      Status
  role?:       Role
  joinedAt?:   string
  bio?:        string
}
 
export interface Server {
  id:     string
  name:   string
  /** Renderable icon: the stored icon when there is one, else a generated initials data-URI. */
  img:    string
  /** The raw stored icon, null when the user has never set one. */
  icon?:       string | null
  iconCrop?:   AvatarCrop | null
  owner?:      string
  memberCount?: number
  unread?: number
}

export interface Channel {
  id:       string
  name:     string
  type:     'text' | 'voice'
  serverId: string
  position?: number
  /** The category this channel is grouped under. null/undefined both mean
   *  uncategorised — a channel created before categories existed carries no
   *  key at all in the raw DB row, and callers must treat that the same as
   *  an explicit null rather than testing `=== null`. */
  category?: string | null
  /** Overview settings, carried through from the wire. Optional because a
   *  Channel can be built from a socket payload predating them; every reader
   *  must default rather than assume. */
  topic?:     string | null
  slowmode?:  number
  userLimit?: number
  bitrate?:   number
  voiceServer?: string | null
  /** Per-role and per-member allow/deny on THIS channel. Empty means "follow
   *  my category" — the absence IS what the reference calls synced. */
  overwrites?: import('@/composables/useApi').WireOverwrite[]
  /** Whether a member who cannot View it sees nothing, or a locked row. */
  hideWhenDenied?: boolean
  unread?:  number
  locked?:  boolean
}

export interface Category {
  id:        string
  serverId:  string
  name:      string
  position?: number
  /** Per-role and per-member allow/deny. Reaches every channel filed under
   *  this category that has not overridden it — inheritance is live. */
  overwrites?: import('@/composables/useApi').WireOverwrite[]
}
 
export interface EmojiData {
  emoji: string
  name:  string
  category: string
}
 
// A branching node in a reply tree: a message plus every reply variant that
// targets it. Used by the hold-to-view reply tree modal — one message can be
// the target of several different replies, each of which can branch further.
export interface ReplyTreeNode {
  msg:      Message
  children: ReplyTreeNode[]
  isTarget: boolean   // true for the message the user actually held on
}

// Multi-parent replies make the reply view a DAG, not a tree: a flat node set
// plus parent→child edges (keyed by message dbId / local id).
export interface ReplyGraph {
  nodes:    Message[]
  edges:    { from: string; to: string }[]
  targetId: string | null
}