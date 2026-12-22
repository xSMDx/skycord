/**
 * What this member downloads from a call, decided in one place.
 *
 * The room connects with autoSubscribe off, so nothing arrives that this
 * policy did not ask for. That used to be the other way round: everything
 * arrived, and a music-only sweep took back what was not wanted — except the
 * sweep ran before the room was registered, found nothing, and anyone who
 * joined a call with a song on heard it. Taking back after the fact is a race
 * by construction. Never asking is not.
 *
 * The price is that a voice is no longer automatic either: a mic nobody
 * subscribes is a person nobody can hear. So mic and camera are asked for
 * without any opting in, and useVoice applies the policy at every point a
 * publication can appear — connect, reconnect, a participant arriving, a
 * track being published — as well as whenever a choice changes.
 *
 * The one thing that takes a voice back is Deafen (your own, or a
 * moderator's): deafened, nothing with sound is downloaded at all. Muting
 * what had arrived left every copy of it as something that could still play,
 * and twice some of it did. What never arrives cannot.
 *
 * Pure: no room state of its own. useVoice owns the room and the choices
 * (`music.listeningTo`, `joinedStreams`) and passes them in.
 */
import { Track, type Room } from 'livekit-client'
import { MUSIC_IDENTITY } from './musicIdentity'

export type PubKind = 'mic' | 'camera' | 'screen' | 'screen-audio' | 'music'

/**
 * Which kind of thing a publication is.
 *
 * Identity first: the music service publishes every channel as a microphone
 * (music/src/publisher.ts), so read by source alone each song would count as
 * a voice and be subscribed for everyone.
 *
 * Anything a person publishes without a known source counts as their voice.
 * Nothing in Skycord does that today, but if something ever does, the side
 * to fail on is hearing it — not a person nobody can hear.
 */
export const kindOf = (pub: { source: Track.Source; trackName?: string }, identity: string): PubKind => {
  if (identity === MUSIC_IDENTITY) return 'music'
  switch (pub.source) {
    case Track.Source.Camera:           return 'camera'
    case Track.Source.ScreenShare:      return 'screen'
    case Track.Source.ScreenShareAudio: return 'screen-audio'
    default:                            return 'mic'
  }
}

/** The member's choices: which music channel they are tuned into, whose streams they joined, and whether they hear at all. */
export interface SubscriptionChoices {
  listeningTo: string | null
  /** Identities whose screen share this member chose to watch (Join stream). */
  joinedStreams: ReadonlySet<string>
  /** Deafened, by yourself or by a moderator. */
  deafened: boolean
}

/**
 * Whether to download one publication.
 *
 * - deafened: nothing that makes a sound — voices, music, a screen's audio.
 *   The choices behind them are kept, so undeafening brings back the same
 *   channel and the same streams. Pictures are not affected.
 * - mic and camera: otherwise always. A person in the call is heard and seen.
 * - music: only the channel you are tuned into. A music track's name is its
 *   channel id. An empty name can never match, so "tuned into nothing" and
 *   "a track with no name" are not mistaken for each other.
 * - a screen and its audio: only after Join stream on that person's tile.
 *   They travel together; you join someone's stream, not half of it (deafened,
 *   you watch it without its sound).
 */
export const shouldSubscribe = (
  kind: PubKind,
  ctx: SubscriptionChoices & { identity: string; trackName?: string },
): boolean => {
  switch (kind) {
    case 'mic':          return !ctx.deafened
    case 'camera':       return true
    case 'music':        return !ctx.deafened && !!ctx.listeningTo && ctx.trackName === ctx.listeningTo
    case 'screen':       return ctx.joinedStreams.has(ctx.identity)
    case 'screen-audio': return !ctx.deafened && ctx.joinedStreams.has(ctx.identity)
  }
}

/**
 * Set every remote publication in the room to what the policy wants.
 *
 * A sweep rather than one publication at a time, because the events that
 * call it do not all name a publication: Connected and Reconnected bring a
 * whole room of them at once, with no per-track event.
 *
 * Only a change is sent. `isDesired` is LiveKit's own record of what this
 * client last asked for, and with autoSubscribe off every publication starts
 * at false — so a song nobody tunes into never gets a request of any kind,
 * and the repeated sweeps cost nothing on the wire.
 */
export const applySubscriptions = (room: Room, ctx: SubscriptionChoices): void => {
  room.remoteParticipants.forEach((p) => {
    p.trackPublications.forEach((pub) => {
      const want = shouldSubscribe(kindOf(pub, p.identity), { ...ctx, identity: p.identity, trackName: pub.trackName })
      if (pub.isDesired !== want) pub.setSubscribed(want)
    })
  })
}
