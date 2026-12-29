import { describe, it, expect } from 'vitest'
import { inviteCode } from '../inviteCode'

describe('the code in what was pasted', () => {
  it.each([
    ['the link of this address', 'http://localhost:4511/join/aB3_-x9Q'],
    ['the link of another address', 'https://chat.example.org/join/aB3_-x9Q'],
    ['a trailing slash', 'https://skycord.example/join/aB3_-x9Q/'],
    ['a query', 'https://skycord.example/join/aB3_-x9Q?from=sam'],
    ['a hash', 'https://skycord.example/join/aB3_-x9Q#x'],
    ['spaces and a line break around it', '  https://skycord.example/join/aB3_-x9Q \n'],
    ['a link typed without http', 'skycord.example/join/aB3_-x9Q'],
    ['the bare code', ' aB3_-x9Q '],
  ])('takes %s', (_, text) => { expect(inviteCode(text)).toBe('aB3_-x9Q') })

  it.each([
    ['nothing', '   '],
    ['words', 'come and join us'],
    ['too short a word', 'hello'],
    ['another page of the app', 'https://skycord.example/theme/aB3_-x9Q'],
    // Group links are /invite/<code>, which the server invite card cannot open.
    ["a group's invite", 'https://skycord.example/invite/aB3_-x9Q'],
    ['a link with no code', 'https://skycord.example/join/'],
    ['a link with more after the code', 'https://skycord.example/join/aB3_-x9Q/more'],
    ['a sentence holding a link', 'here: https://skycord.example/join/aB3_-x9Q'],
  ])('is null for %s', (_, text) => { expect(inviteCode(text)).toBeNull() })
})
