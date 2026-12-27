import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createCountAsker, readElsewhere } from '../countAsker'

describe('createCountAsker: asking for the channel counts', () => {
  /** Each request waits for the test to answer it: true applied, false failed or overtaken. */
  let sends: ((answered: boolean) => void)[]
  let rows: Set<string>
  let askedAbout: Set<string>
  const load = vi.fn(() => new Promise<boolean>(done => { sends.push(done) }))
  const make = () => createCountAsker({
    load,
    listed: id => rows.has(id),
    first: id => !askedAbout.has(id) && !!askedAbout.add(id),
  })
  let asker: ReturnType<typeof make>
  const send = async (n: number, answered = true) => { sends[n](answered); await Promise.resolve(); await Promise.resolve() }
  /** One list already answered since sign-in. */
  const answeredOnce = async () => { void asker.ask(); await send(0); load.mockClear(); sends = [] }

  beforeEach(() => { sends = []; rows = new Set(); askedAbout = new Set(); load.mockClear(); asker = make() })

  it('asks for a channel it does not know, once', async () => {
    await answeredOnce()
    asker.unknown('a')
    expect(load).toHaveBeenCalledTimes(1)
    await send(0)
    asker.unknown('a')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('does not ask while a request is out, and asks once for all of them when the answer lacks them', async () => {
    void asker.ask()
    asker.unknown('a')
    asker.unknown('b')
    asker.unknown('listed')
    expect(load).toHaveBeenCalledTimes(1)
    rows.add('listed')
    await send(0)
    expect(load).toHaveBeenCalledTimes(2)
    // Still not there after that: asked about already, so no third.
    await send(1)
    asker.unknown('a')
    asker.unknown('b')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('asks nothing more when the answer has them all', async () => {
    void asker.ask()
    asker.unknown('a')
    rows.add('a')
    await send(0)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('never asks for a channel before a list has been answered', async () => {
    // A server without the route would get one request and one warning per channel.
    asker.unknown('a')
    expect(load).not.toHaveBeenCalled()
    void asker.ask()
    asker.unknown('b')
    await send(0, false)
    asker.unknown('c')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('does not ask again after a request that failed', async () => {
    await answeredOnce()
    void asker.ask()
    asker.unknown('a')
    await send(0, false)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('waits for the newest request, not an older one it overtook', async () => {
    await answeredOnce()
    void asker.ask()
    void asker.ask()
    await send(0, false)
    asker.unknown('a')
    expect(load).toHaveBeenCalledTimes(2)
    await send(1)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('keeps what was noted when the overtaken request comes back first', async () => {
    void asker.ask()
    void asker.ask()
    asker.unknown('a')
    await send(0, false)
    await send(1)
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('does not stay waiting for an older request once the newest has answered', async () => {
    void asker.ask()
    void asker.ask()
    await send(1)
    asker.unknown('a')
    expect(load).toHaveBeenCalledTimes(3)
  })
})

describe('readElsewhere: alerts for channels with nothing left to read', () => {
  it('gives the alerted channels that are in the list and have no count here', () => {
    expect(readElsewhere(new Set(['read', 'unread', 'unlisted']), { read: {}, unread: {}, quiet: {} }, { unread: 2 }))
      .toEqual(['read'])
  })
})
