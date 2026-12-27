/**
 * When to ask the server for the channel counts, and what an answer settles.
 * Free of Vue and of the network, so it is tested without either.
 */

/**
 * Every request for the list goes through `ask`. A newer one voids the one on
 * its way, so a channel nobody knows does not ask while a request is out: until
 * the first answer every server not opened yet looks unknown. It is noted, and
 * if the answer still lacks it, one more request is sent for all of them. Made
 * anew with each sign-in.
 */
export const createCountAsker = (d: {
  /** Ask, and take the answer in. False: it failed, or was overtaken. */
  load: () => Promise<boolean>
  /** Whether a server icon can count this channel. */
  listed: (channelId: string) => boolean
  /** True the first time on this connection that this channel is asked about. */
  first: (channelId: string) => boolean
}) => {
  let sent = 0
  let out = false
  /** A server without this route never answers: it gets no request per channel. */
  let answered = false
  const wanted = new Set<string>()

  const ask = async (): Promise<void> => {
    const mine = ++sent
    out = true
    let ok = false
    try { ok = await d.load() }
    finally { if (mine === sent) out = false }
    if (mine !== sent) return
    const missing = [...wanted].filter(id => !d.listed(id))
    wanted.clear()
    if (!ok) return
    answered = true
    // Filtered, not searched: each one counts as asked about.
    if (missing.filter(id => d.first(id)).length) await ask()
  }

  return {
    ask,
    /** A message for a channel that no server icon can count. */
    unknown(channelId: string): void {
      if (out) wanted.add(channelId)
      else if (answered && d.first(channelId)) void ask()
    },
  }
}

/**
 * The alerted channels that the list has and that have nothing unread here:
 * they were read on another device.
 */
export const readElsewhere = (
  alerted: Iterable<string>, listed: Record<string, unknown>, unread: Record<string, number>,
): string[] => [...alerted].filter(id => id in listed && !unread[id])
