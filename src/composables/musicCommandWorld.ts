/**
 * The real app, as the music commands see it.
 *
 * musicCommands.ts holds the rules and takes everything it touches as an
 * argument; this is the one place that argument is built from the live
 * composables. Built fresh per command, so a command always reads the state
 * at the moment it runs rather than whatever it was when the chat box
 * mounted.
 */
import type { CommandWorld } from './musicCommands'
import {
  music, musicAvailable, musicChannel, channelElapsed, queueMusic, createMusicChannel,
  listenToMusic, skipMusic, previousMusic, closeMusicChannel, seekMusic, pauseMusic, resumeMusic,
} from './useMusic'
import {
  player, queueView, playSong, playNext, next, previous, toggle, pause, stop, seek, setVolume,
  toggleShuffle, cycleRepeat,
} from './useMusicPlayer'
import { voice } from './useVoice'
import { useAuth } from './useAuth'
import { useApi } from './useApi'
import type { LibTrack } from './useMusicLibrary'

/**
 * The whole library, fetched for the command rather than read from the
 * music room: the room's list may be a search result or a playlist, and
 * "/play blue" means your library, not whatever the room last showed.
 */
const wholeLibrary = async (): Promise<LibTrack[]> => (await useApi().listMusicTracks('')).tracks

export const musicWorld = (): CommandWorld => {
  const { user } = useAuth()
  let mine: Promise<LibTrack[]> | null = null
  return {
    inCall: voice.connected && !!voice.activeConvId,
    available: musicAvailable.value,
    channels: music.channels,
    tuned: musicChannel.value,
    elapsed: c => channelElapsed(c, Date.now()),
    nameOf: id => id === user.value?.id
      ? 'you'
      : voice.participants.find(p => p.id === id)?.name ?? 'someone',
    me: { id: user.value?.id, name: user.value?.displayName || user.value?.username || 'Shared' },
    library: () => (mine ??= wholeLibrary()),
    search: q => useApi().searchMusic(q),
    solo: {
      current: player.current,
      paused: player.paused,
      at: player.at,
      duration: player.duration,
      upNext: () => [...queueView.value.manual, ...queueView.value.context.map(e => e.track)],
      shuffle: player.shuffle,
      repeat: player.repeat,
    },
    act: {
      queue: queueMusic,
      queueAt: queueMusic,
      create: (name, src) => createMusicChannel(name, src),
      listen: listenToMusic,
      skip: skipMusic,
      previous: previousMusic,
      close: closeMusicChannel,
      seek: seekMusic,
      pause: pauseMusic,
      resume: resumeMusic,
      setChannelVolume: v => { music.volume = v },
      // The same context the room uses for the library, so the queue drawer
      // reads the same either way and a click in the room toggles this song.
      // A search hit is no part of the library, and needs a context of its
      // own: the player tells songs apart by context and place, so a hit
      // played as the library's first would be taken for the song that is.
      playSolo: (tracks, index) => playSong(tracks, index, tracks[index]?.hit
        ? { key: `catalog:${tracks[index].id}`, label: 'Private music db' }
        : { key: 'library', label: 'All tracks' }),
      soloPlayNext: playNext,
      soloNext: next,
      soloPrevious: previous,
      soloToggle: toggle,
      soloPause: pause,
      soloStop: stop,
      soloSeek: seek,
      soloVolume: setVolume,
      soloShuffle: toggleShuffle,
      soloRepeat: cycleRepeat,
    },
  }
}
