import { describe, it, expect } from 'vitest'
import { createJoinWait, joinable } from '../joinWait'

/** As claimCall in useVoice: each claim ends the ones before it. */
const calls = () => {
  let choice = 0
  return () => { const mine = ++choice; return () => mine === choice }
}
const setup = () => {
  const claim = calls()
  const wait = createJoinWait(claim)
  const start = (id: string) => {
    const stillWanted = claim()
    return { stillWanted, done: wait.begin(id, stillWanted) }
  }
  return { claim, wait, start }
}

describe('a join that is waiting', () => {
  it('names its room until it is over', () => {
    const { wait, start } = setup()
    const a = start('a')
    expect(wait.roomId.value).toBe('a')
    a.done()
    expect(wait.roomId.value).toBeNull()
  })

  it('knows a second tap on the same room, and no other', () => {
    const { wait, start } = setup()
    start('a')
    expect(wait.isWaiting('a')).toBe(true)
    expect(wait.isWaiting('b')).toBe(false)
  })

  it('takes another tap on its room once something else was chosen', () => {
    const { claim, wait, start } = setup()
    start('a')
    claim()   // a DM call, say
    expect(wait.isWaiting('a')).toBe(false)
  })

  it('gives its place to the room picked after it, and ending late changes nothing', () => {
    const { wait, start } = setup()
    const a = start('a')
    start('b')
    a.done()
    expect(wait.roomId.value).toBe('b')
  })

  it('is ended by the person going elsewhere', () => {
    const { wait, start } = setup()
    const a = start('a')
    wait.drop()
    expect(a.stillWanted()).toBe(false)
    expect(wait.roomId.value).toBeNull()
  })

  it('leaves other claims alone when nothing is waiting', () => {
    const { claim, wait } = setup()
    const invite = claim()
    wait.drop()
    expect(invite()).toBe(true)
  })

  it('stops naming its room when another call ends its claim', () => {
    const { claim, wait, start } = setup()
    start('a')
    wait.check()
    expect(wait.roomId.value).toBe('a')
    claim()
    wait.check()
    expect(wait.roomId.value).toBeNull()
  })
})

describe('the room after the wait', () => {
  const room: { id: string; locked?: boolean } = { id: 'a' }
  it('is joined when it is still there', () => expect(joinable(room, false)).toBe(room))
  it('is not when it is gone', () => expect(joinable(undefined, false)).toBeNull())
  it('is not when it was locked meanwhile', () => expect(joinable({ id: 'a', locked: true }, false)).toBeNull())
  it('is not when its server did not open', () => expect(joinable(room, true)).toBeNull())
})
