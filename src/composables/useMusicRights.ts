/**
 * Who in this call may change a music channel, worked out once.
 *
 * The card, the call flyout, the phone sheet and the Your music rail all
 * decide what to disable from the same two facts: who I am, and whether I hold
 * Manage music in the server that owns the call's voice channel. They read
 * them here so the four cannot disagree. The rules themselves are the pure
 * functions in musicControl (`canControlMusic`, `canSkipMusic`,
 * `canCloseMusic`).
 */
import { computed } from 'vue'
import { voice } from './useVoice'
import { useAuth } from './useAuth'
import { useServers } from './useServers'

export const useMusicRights = () => {
  const { user } = useAuth()
  const me = computed(() => user.value?.id ?? '')

  const { channelsByServer, canInServer } = useServers()
  /** The server that owns the call's voice channel; null for a DM or group call. */
  const serverId = computed(() => {
    if (voice.activeKind !== 'channel' || !voice.activeConvId) return null
    for (const [sid, list] of Object.entries(channelsByServer.value)) {
      if (list.some(ch => ch.id === voice.activeConvId)) return sid
    }
    return null
  })
  const manageMusic = computed(() => canInServer(serverId.value, 'ManageMusic'))

  return { me, serverId, manageMusic }
}
