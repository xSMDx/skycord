/**
 * Creating a server and joining one by invite hand the app its whole detail,
 * and nothing fetches it again. What they leave out stays unknown: without the
 * private list there are no lock marks and no Private switch until a reload.
 *
 * Read from the source, because each is one argument at one call.
 */
import { describe, it, expect } from 'vitest'
import created from '../modals/CreateServerModal.vue?raw'
import joined from '../chat/ServerInviteCard.vue?raw'

describe('entering a server without a fetch', () => {
  it.each([['creating it', created], ['joining by invite', joined]])(
    'passes the private list on when %s', (_, source) => {
      expect(source).toMatch(/receiveDetail\([^)]*privateChannels\)/)
    })
})
