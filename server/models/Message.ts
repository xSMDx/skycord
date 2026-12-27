import mongoose, { Document, Schema, Types } from 'mongoose'
import { classifyHas, mentionNames, resolveMentions, roleMentionNames, SEARCH_HAS, type SearchHas } from '../utils/searchFields'
import { holdersOf } from '../utils/roleMentions'
import { Channel } from './Channel'
import { Role } from './Role'
import { mentionCandidates } from '../utils/searchMembers'
import { searchWords } from '../utils/searchWords'
import type { EmbeddedAttachment } from './Attachment'
import { messageSaved } from '../previews/hook'
import { wirePreviews, type LinkPreview } from '../previews/types'

export type SystemType = 'rename' | 'icon' | 'add' | 'join' | 'leave' | 'call'

export interface IMessage extends Document {
  _id:        Types.ObjectId
  conversationId: string   // dmId (sorted userIds joined) or channelId
  kind:       'dm' | 'group' | 'channel' | 'system'
  authorId:   Types.ObjectId
  authorName: string
  authorAvatar: string | null
  /** Framing for an animated authorAvatar. Static avatars are cropped at
   *  upload, so this is null for all but GIFs. */
  authorAvatarCrop: { zoom: number; x: number; y: number } | null
  /** May be empty when the message carries attachments; never otherwise. */
  content:    string
  /**
   * Files sent with the message, copied from their Attachment documents when
   * the send claimed them (server/services/attachments). Copied rather than
   * referenced so reading history is one query, and so a message shows what
   * it was sent with even if a sweep has since removed an orphaned upload.
   */
  attachments: EmbeddedAttachment[]
  systemType: SystemType | null
  reactions:  { emoji: string; userIds: Types.ObjectId[] }[]
  pinned:     boolean
  /**
   * Whether this message's `@everyone` is a real mention.
   *
   * Decided by the SERVER at send time, from the author's Mention @everyone
   * permission, and stored — because the alternative is what the client used to
   * do: regex the content and highlight on a match. That made the permission
   * unenforceable by construction. Anyone could type the word and every client
   * would light the row up, and re-deciding it on read would also mean an old
   * message changing meaning whenever a role was edited.
   *
   * False on every message written before this existed, which is correct:
   * nothing was enforcing it, so nothing should retroactively claim it was.
   */
  mentionsEveryone: boolean
  /** What the message contains, for `has:` search. Derived from `content`. */
  has:        SearchHas[]
  /** Whom it mentions, for `mentions:` search. Resolved from `<@Name>` tokens. */
  mentions:   Types.ObjectId[]
  /**
   * The roles this message pings, as the server resolved them at send: named by
   * a `<@&Name>` token AND pingable by the author. Their holders at that moment
   * are folded into `mentions`. Kept so an edit can tell which pings it may
   * keep; narrowed on an edit, never widened. A deleted role's id lingers here
   * and is harmless — it has no holders.
   */
  mentionRoles: Types.ObjectId[]
  /** Its words as search reads them, for whole-word matching. Never sent to clients. */
  words:      string[]
  /** Cards for links in the text, written after the send by server/previews. */
  previews:   LinkPreview[]
  /** Links whose card was removed, so it is not made again. Never sent to clients. */
  previewsRemoved?: string[]
  edited:     boolean
  replyTo:    Types.ObjectId | null   // legacy single parent (read-only back-compat)
  replyToIds: Types.ObjectId[]        // new: a reply can target multiple messages
  createdAt:  Date
  updatedAt:  Date
}

const AttachmentSubSchema = new Schema<EmbeddedAttachment>(
  {
    key:    { type: String, required: true },
    name:   { type: String, required: true },
    size:   { type: Number, required: true },
    mime:   { type: String, required: true },
    kind:   { type: String, enum: ['image', 'video', 'file'], required: true },
    width:  { type: Number, default: null },
    height: { type: Number, default: null },
    snippet: { type: String, default: null },
  },
  { _id: false },
)

// A link preview as stored. Nothing is required: the server writes these whole,
// and a later save of the message must never fail on one. The optional parts
// default to absent, not to an empty object.
const sub = (fields: Record<string, unknown>) => new Schema(fields as never, { _id: false })
const text = { type: String, default: null }
const count = { type: Number, default: null }

const PreviewSubSchema = sub({
  id: String, url: String, kind: String,
  site: text, title: text, description: text, author: text,
  picture: { type: sub({ key: String, width: Number, height: Number }), default: null },
  adult: { type: Boolean, default: false },
  youtube: {
    type: sub({ type: { type: String }, videoId: text, listId: text, start: Number, playable: Boolean }),
    default: undefined,
  },
  steam: {
    type: sub({
      appId: Number, type: { type: String }, free: Boolean, ageLimit: Number,
      price: { type: sub({ now: String, before: text, discount: Number, at: Date }), default: null },
      platforms: [String],
      release: sub({ soon: Boolean, date: text }),
    }),
    default: undefined,
  },
  media: { type: sub({ mime: String, width: count, height: count, size: count }), default: undefined },
})

const MessageSchema = new Schema<IMessage>(
  {
    conversationId: { type: String, required: true, index: true },
    kind:           { type: String, enum: ['dm','group','channel','system'], required: true },
    authorId:       { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorName:     { type: String, required: true },
    authorAvatar:   { type: String, default: null },
    authorAvatarCrop: { type: { zoom: Number, x: Number, y: Number }, default: null, _id: false },
    // Not `required`: an attachments-only message has no text. The validator
    // keeps the old rule — no empty messages — for everything else.
    content:        {
      type: String, default: '', maxlength: 4000,
      validate: {
        validator(this: IMessage, v: string) { return !!v?.trim() || (this.attachments?.length ?? 0) > 0 },
        message: 'Content required',
      },
    },
    attachments:    { type: [AttachmentSubSchema], default: [] },
    systemType:     { type: String, enum: ['rename','icon','add','join','leave','call'], default: null },
    reactions:      [{ emoji: String, userIds: [{ type: Schema.Types.ObjectId, ref: 'User' }] }],
    pinned:         { type: Boolean, default: false },
    mentionsEveryone: { type: Boolean, default: false },
    has:            [{ type: String, enum: SEARCH_HAS }],
    mentions:       [{ type: Schema.Types.ObjectId, ref: 'User' }],
    mentionRoles:   { type: [{ type: Schema.Types.ObjectId, ref: 'Role' }], default: [] },
    words:          { type: [String], select: false },
    // Only a new message starts with an empty list. A message from before
    // previews has none at all, which is how the app knows its GIFs, and a
    // plain default would be written onto it by the next pin or reaction.
    previews:        {
      type: [PreviewSubSchema],
      default: function (this: { isNew: boolean }) { return this.isNew ? [] : undefined },
    },
    previewsRemoved: { type: [String], select: false, default: undefined },
    edited:         { type: Boolean, default: false },
    replyTo:        { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    replyToIds:     [{ type: Schema.Types.ObjectId, ref: 'Message' }],
  },
  {
    timestamps: true, versionKey: false,
    // `words` is there to be searched, not read: `select: false` keeps it out
    // of queries, and this keeps it out of a document just created or edited
    // when that document is sent as it is. The same for `previewsRemoved`, and
    // previews leave with picture addresses on this server, not storage keys.
    toJSON: {
      transform: (_doc, ret) => {
        const out = ret as unknown as { words?: unknown; previewsRemoved?: unknown; previews?: unknown }
        delete out.words
        delete out.previewsRemoved
        out.previews = wirePreviews(out.previews as LinkPreview[] | undefined)
        return ret
      },
    },
  }
)

// Efficient pagination: fetch last N messages in a conversation
MessageSchema.index({ conversationId: 1, createdAt: -1 })
// Slowmode asks one question on every send: when did THIS person last post
// HERE. The index above is conversation-wide, so answering it would mean
// walking back through everyone else's messages — in a busy channel, past
// hundreds of them — to find one author's most recent. This makes it a single
// index seek.
MessageSchema.index({ conversationId: 1, authorId: 1, createdAt: -1 })

/**
 * Keep `has`, `mentions` and `words` in step with the text on every path that saves a
 * message — channel, DM and group sends, both edit paths — without each of
 * them having to remember. `validate` runs for create(), insertMany() and
 * doc.save() alike. A member lookup happens only when the text has a mention.
 */
MessageSchema.pre('validate', async function () {
  // What post('save') tells the preview service. Cleared first, so a note from
  // an earlier save of this document is never acted on again.
  this.$locals.textSaved = undefined
  if (!this.isNew && !this.isModified('content')) return
  if (this.kind === 'system') { this.has = []; this.mentions = []; this.mentionRoles = []; this.words = []; return }
  this.$locals.textSaved = this.isNew ? 'new' : 'edit'
  this.has = classifyHas(this.content, this.attachments ?? [])
  if (this.previews?.length && !this.has.includes('embed')) this.has.push('embed')
  this.words = searchWords(this.content)
  // Read before it is overwritten below: on an edit these are the people the
  // message already pinged, which is the most a role ping may keep.
  const previous = new Set((this.mentions ?? []).map(String))
  const names = mentionNames(this.content)
  const people = names.length ? await mentionCandidates(this.kind, this.conversationId, names) : []
  const mentioned = new Set(resolveMentions(names, people))

  /*
   * Role pings. `mentionRoles` is decided by the controller at send, from the
   * author's permission; here it only becomes people.
   *
   * New message: the holders of those roles, except the author, join `mentions`.
   *
   * Edit: an edit can drop a ping but never add one. The roles narrow to the
   * ones the new text still names; their holders are taken only if the message
   * already pinged them. So nobody new is reached — not someone who got the
   * role after the send, and not anyone via a role token typed into an edit.
   * Holders who cannot read the channel are stored like any `@person` who
   * cannot: nothing delivers to them (live goes to the channel's room, the
   * catch-up and search are scoped to readable channels).
   */
  if (this.mentionRoles?.length) {
    const channel = this.kind === 'channel'
      ? await Channel.findById(this.conversationId).select('server').lean()
      : null
    if (!channel) {
      this.mentionRoles = []
    } else {
      if (!this.isNew) {
        const named = new Set(roleMentionNames(this.content).map(n => n.toLowerCase()))
        const stillThere = await Role.find({ _id: { $in: this.mentionRoles }, server: channel.server })
          .select('name').lean()
        this.mentionRoles = stillThere.filter(r => named.has(r.name.toLowerCase())).map(r => r._id)
      }
      const author = this.authorId.toString()
      for (const id of await holdersOf(channel.server, this.mentionRoles)) {
        if (id !== author && (this.isNew || previous.has(id))) mentioned.add(id)
      }
    }
  }
  this.mentions = [...mentioned].map(id => new Types.ObjectId(id))
})

// The text is new or changed: link previews are made after the save, so nothing
// waits for another site. Pins and reactions save too and leave no note.
MessageSchema.post('save', function () {
  const how = this.$locals.textSaved as 'new' | 'edit' | undefined
  this.$locals.textSaved = undefined
  if (how) messageSaved(this, how)
})

/**
 * Search. `none` tokenises on whitespace and punctuation in any language
 * instead of stemming everything as English: "running" does not find "run",
 * but Arabic, Persian and every other script are searchable at all.
 */
MessageSchema.index({ content: 'text' }, { default_language: 'none', name: 'content_text' })
MessageSchema.index({ conversationId: 1, mentions: 1, createdAt: -1 })
MessageSchema.index({ conversationId: 1, has: 1, createdAt: -1 })
// The catch-up for a phone (GET /users/me/missed) asks a quiet channel for
// "mentions me, OR is an @everyone". Mongo can only union the two if each side
// has an index; with just the mentions one above it fetched every message in
// the window to test the other. Additive, built in the background at startup.
MessageSchema.index({ conversationId: 1, mentionsEveryone: 1, createdAt: -1 })
// The picture sweep asks which stored pictures a message still uses.
MessageSchema.index({ 'previews.picture.key': 1 }, { sparse: true })

export const Message = mongoose.model<IMessage>('Message', MessageSchema)