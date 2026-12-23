import mongoose, { Schema } from 'mongoose'

/**
 * What MusicBrainz and ListenBrainz said about singers, so that Autoplay need
 * not ask again after a restart. Public facts only: not who asked, not where.
 *
 * Three kinds of record in one place, told apart by their key:
 *   singer:<folded name>  `mbid`, the singer's public id, or null for nobody
 *   near:<mbid>           `similar`, who goes with them, with a few song titles
 *   names:<mbid>          `names`, what they are also known as
 *
 * The key is the _id, so two lookups that finish together cannot leave two.
 * How old an answer may be before it is asked for again is similarMusic.ts's
 * to say; here a record goes when nothing has renewed it for half a year.
 */
export interface ISimilarSingers {
  _id: string
  mbid?: string | null
  similar?: { mbid: string; name: string; titles: string[] }[]
  names?: string[]
  checkedAt: Date
}

const HALF_A_YEAR_SEC = 180 * 24 * 60 * 60

const SimilarSingersSchema = new Schema<ISimilarSingers>(
  {
    _id:       { type: String, required: true },
    // No defaults: a record holds the one field its kind has.
    mbid:      { type: String },
    similar:   { type: [new Schema({ mbid: String, name: String, titles: [String] }, { _id: false })], default: undefined },
    names:     { type: [String], default: undefined },
    checkedAt: { type: Date, required: true },
  },
  { versionKey: false }
)
SimilarSingersSchema.index({ checkedAt: 1 }, { expireAfterSeconds: HALF_A_YEAR_SEC })

export const SimilarSingers = mongoose.model<ISimilarSingers>('SimilarSingers', SimilarSingersSchema)
