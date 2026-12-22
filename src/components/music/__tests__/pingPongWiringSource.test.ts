import { describe, it, expect } from 'vitest'
import mini from '../MiniPlayer.vue?raw'
import queue from '../MusicQueueList.vue?raw'

describe('mini player', () => {
  it('moves long titles, artists and channel lines, and each button is the hover target', () => {
    expect(mini).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    expect(mini.match(/<PingPongText class="mp-title"/g)).toHaveLength(3)
    expect(mini.match(/<PingPongText class="mp-where"/g)).toHaveLength(3)
    expect(mini.match(/<button class="mp-open" data-pingpong /g)).toHaveLength(3)
  })
  it('no longer draws a title or artist as plain clipped text', () => {
    expect(mini).not.toMatch(/<span class="mp-title">/)
    expect(mini).not.toMatch(/<span class="mp-where">/)
  })
})

describe('queue rows', () => {
  it('move the title and artist, with the row as the hover target', () => {
    expect(queue).toMatch(/import PingPongText from '@\/components\/ui\/PingPongText\.vue'/)
    expect(queue).toMatch(/class="mq-row"[^>]*role="listitem" data-pingpong /)
    expect(queue).toMatch(/<PingPongText class="mq-t" :text="e\.title \?\? 'Untitled'" \/>/)
    expect(queue).toMatch(/<PingPongText class="mq-a" :text="e\.artist \?\? ''" \/>/)
  })
})
