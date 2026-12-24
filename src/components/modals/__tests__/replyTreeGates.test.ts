import { describe, it, expect } from 'vitest'
import source from '../ReplyTreeModal.vue?raw'

// Editing a message needs Send Messages; the server refuses it otherwise.
describe('ReplyTreeModal', () => {
  it('offers Edit only to somebody who may send here', () => {
    expect(source).toContain('v-if="isOwn(ctx.msg) && canSend"')
    expect(source).toContain('canSend: true')
  })
})
