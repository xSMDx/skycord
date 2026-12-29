import { describe, it, expect } from 'vitest'
import { noteFor } from '../useConnectionStrip'

describe('what the strip says', () => {
  it('nothing while all is well', () => {
    expect(noteFor('connected', false)).toBeNull()
  })

  it('that it is back, for as long as that is news', () => {
    expect(noteFor('connected', true)).toEqual({ tone: 'ok', text: 'Back online' })
  })

  it('that it is trying, or that it cannot get through', () => {
    expect(noteFor('connecting', false)).toEqual({ tone: 'wait', text: 'Reconnecting…' })
    expect(noteFor('offline', false)).toEqual({ tone: 'bad', text: 'Can’t reach Skycord' })
  })
})
