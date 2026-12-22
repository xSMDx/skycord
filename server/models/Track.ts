import mongoose, { Document, Schema, Types } from 'mongoose'

/**
 * One piece of audio somebody owns.
 *
 * The audio itself is NOT here. Every other media type in this app lives in
 * its document as a base64 data URI — see Sticker.image.data — and that works
 * because an avatar is 40KB. One four-minute track is 5–10MB, base64 adds a
 * third, and Mongo refuses a document over 16MB, so a library of them is not
 * expressible that way. The bytes go to GridFS; this is the card in the index.
 *
 * What is stored is also not what was uploaded. Ingest re-encodes everything
 * to Opus, so `store` points at bytes our own encoder wrote — see
 * docs/music-phase-2.md for why that is the load-bearing part of the pipeline
 * rather than the virus scan.
 *
 * A song saved from the catalog is the exception: a reference. It has no audio
 * here at all (`bytes` 0, nothing scanned), only the catalog's id for it and
 * what a list needs to show it, so anything that opens a stored file has to
 * look at `store.kind` first. The provider's opaque `data` is not kept: it is
 * asked for again when the song is played.
 */
export interface ITrackDocument extends Document {
  _id:     Types.ObjectId
  ownerId: Types.ObjectId

  /** Tag text, already clamped and stripped of control characters by ingest. */
  title:  string
  artist: string
  album:  string

  durationSec: number
  /** Size of the normalised audio, not of the original upload. */
  bytes:       number

  /**
   * Cover art, re-encoded small. Inline because it is thumbnail-sized and
   * every list view wants it — the reasoning that rules out inline audio is
   * about megabytes, and this is kilobytes.
   */
  coverWebp?: string

  store:
    | { kind: 'gridfs';  id: Types.ObjectId }
    | { kind: 'catalog'; id: string }

  source:    'upload' | 'link' | 'catalog'
  /** Kept for "where did this come from", never re-fetched. */
  sourceUrl?: string

  /**
   * `skipped` means no scanner was configured, and is honest rather than
   * reassuring: it is not a claim the file is clean. A scanner that is
   * configured and failing yields `error`, and ingest refuses the file —
   * nothing reaches here in that state except by a later scanner change.
   */
  scan: 'clean' | 'skipped' | 'infected' | 'error'

  /** The catalog's id for the artist of a reference, when it gave one. */
  artistId?: string
  /** When the member marked it with the heart; absent (never null) when not. */
  likedAt?: Date

  createdAt: Date
  updatedAt: Date
}

const TrackSchema = new Schema<ITrackDocument>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    title:  { type: String, required: true, trim: true, maxlength: 200 },
    artist: { type: String, default: '', trim: true, maxlength: 200 },
    album:  { type: String, default: '', trim: true, maxlength: 200 },

    durationSec: { type: Number, required: true, min: 0 },
    bytes:       { type: Number, required: true, min: 0 },
    coverWebp:   { type: String },

    store: {
      kind: { type: String, enum: ['gridfs', 'catalog'], required: true },
      // Mixed because a stored file is named by an ObjectId and a catalog song
      // by the catalog's own text. So nothing casts it: whoever filters on it
      // must pass the right type, and never a client's value unchecked.
      id:   { type: Schema.Types.Mixed, required: true },
    },

    source:    { type: String, enum: ['upload', 'link', 'catalog'], required: true },
    sourceUrl: { type: String, maxlength: 2048 },

    scan: { type: String, enum: ['clean', 'skipped', 'infected', 'error'], required: true },

    artistId: { type: String, maxlength: 300 },
    likedAt:  { type: Date },
  },
  { timestamps: true, versionKey: false }
)

/** The library view: one member's tracks, newest first. */
TrackSchema.index({ ownerId: 1, createdAt: -1 })

/**
 * One reference per member per catalog song, so two saves at once cannot make
 * two. References only: stored files are not in this index.
 */
TrackSchema.index(
  { ownerId: 1, 'store.id': 1 },
  { unique: true, partialFilterExpression: { 'store.kind': 'catalog' } },
)

/**
 * Library search. A text index rather than a regex scan because the field it
 * searches is the one people type into, and a leading-wildcard regex cannot
 * use an index at all.
 */
TrackSchema.index({ title: 'text', artist: 'text', album: 'text' })

export const Track = mongoose.model<ITrackDocument>('Track', TrackSchema)
