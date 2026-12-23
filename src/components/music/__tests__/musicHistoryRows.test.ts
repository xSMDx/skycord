import { describe, it, expect } from 'vitest'
import { replaySource, personOf } from '../historyReplay'
import card from '../MusicChannelCard.vue?raw'
import queue from '../MusicQueueList.vue?raw'
import control from '../../../composables/musicControl.ts?raw'

const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string => /<style scoped>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? ''
const tpl = templateOf(card)

describe('what a History row can put back in the queue', () => {
  const me = 'u1'
  it('a private music db song, by its catalog id, whoever added it', () => {
    expect(replaySource({ kind: 'catalog', ref: 'h-1', addedBy: 'u2' }, me)).toEqual({ source: { kind: 'catalog', id: 'h-1' } })
  })
  it('my own upload; another member\'s is refused by the server, so it has no arrow', () => {
    expect(replaySource({ kind: 'library', ref: 't1', addedBy: me }, me)).toEqual({ trackId: 't1' })
    expect(replaySource({ kind: 'library', ref: 't1', addedBy: 'u2' }, me)).toBeNull()
  })
  it('not a link, whose address is never kept, nor an entry without an id', () => {
    expect(replaySource({ kind: 'link', ref: null, addedBy: me }, me)).toBeNull()
    expect(replaySource({ kind: 'catalog', ref: null, addedBy: me }, me)).toBeNull()
  })
})

describe('who added it', () => {
  const people = [{ id: 'u1', name: 'Mira' }]
  it('a name and a picture for someone in the call', () => {
    const p = personOf('u1', people)!
    expect(p.name).toBe('Mira')
    expect(p.src).toBeTruthy()
  })
  it('nothing, and so no broken picture, for someone who left', () => {
    expect(personOf('gone', people)).toBeNull()
    expect(personOf(undefined, people)).toBeNull()
  })
  it('is drawn small and still beside Added by (14), the banner (20), Up next (16) and History (14)', () => {
    expect(tpl).toMatch(/class="mc-by"[\s\S]{0,200}<Avatar :src="addedBy\.src" :size="14" still/)
    expect(tpl).toMatch(/class="mc-vote"[\s\S]{0,200}<Avatar v-if="voter" :src="voter\.src" :size="20" still/)
    expect(tpl).toMatch(/class="mc-ha"[\s\S]{0,300}<Avatar :src="r\.who\.src" :size="14" still/)
    expect(templateOf(queue)).toMatch(/class="mq-who"[\s\S]{0,200}<Avatar :src="[^"]+" :size="16" still/)
  })
})

describe('card: History replay (owner\'s pick replay=always)', () => {
  it('draws the arrow for people who may control, on every row that can be replayed, not only on hover', () => {
    expect(tpl).toMatch(/<template v-if="canControl">/)
    expect(tpl).toMatch(/v-if="r\.again"[^>]*class="mc-again"/)
    const again = /\.mc-again[^{]*\{[^}]*\}/g
    for (const rule of styleOf(card).match(again) ?? []) expect(rule).not.toMatch(/opacity:\s*0|visibility:\s*hidden/)
    expect(tpl).toMatch(/:aria-label="`Play \$\{r\.title\} again`"/)
  })
  it('queues it at the end, and a refusal is shown by the card', () => {
    expect(card).toMatch(/const replay = [\s\S]{0,200}clearMusicError\(\); refusals\.sent\('card'\)[\s\S]{0,80}queueMusic\(props\.channelId, [^,]+, 'end'\)/)
  })
  it("has no dots and no row menu: the arrow is Play again, at the row's right end", () => {
    expect(card).not.toMatch(/openMenu|historyMenu|Ellipsis|mc-hmore/)
    expect(tpl).not.toMatch(/class="mc-hrow"[^>]*@contextmenu/)
    expect(tpl).toMatch(/class="mc-hend"[\s\S]*?<\/span>\s*<template v-if="canControl">\s*<button\s+v-if="r\.again"[\s\S]{0,200}class="mc-again"[\s\S]{0,200}<span v-else class="mc-again" aria-hidden="true" \/>\s*<\/template>\s*<\/li>/)
  })
  it('gives 40px targets on phones', () => {
    const phone = /@media \(max-width: 768px\), \(hover: none\) \{([\s\S]*?)\n\}/.exec(styleOf(card))?.[1] ?? ''
    expect(phone).toMatch(/width: 40px; height: 40px/)
  })
  it('lights History rows with the one shared surface', () => {
    expect(card).toMatch(/useSharedHighlight\(histEl, '\.mc-hrow'\)/)
  })
})

describe("card: History covers and long titles", () => {
  it("keeps the adder's name whole beside a long artist, which is what gives way", () => {
    expect(styleOf(card)).toMatch(/\.mc-hwho \{ flex: none; max-width: 45%; \}/)
  })
  it("draws each row's cover from what the server sends", () => {
    expect(tpl).toMatch(/<SongCover :cover="r\.cover" :path="r\.coverPath" :size="32" \/>/)
    expect(card).toMatch(/cover: e\.cover \?\? null,\s*coverPath: e\.coverPath \?\? null/)
  })
  it("has the two optional fields on the history type", () => {
    const type = /export interface HistoryEntry \{([\s\S]*?)\n\}/.exec(control)?.[1] ?? ""
    expect(type).toMatch(/cover\?: string \| null/)
    expect(type).toMatch(/coverPath\?: string \| null/)
  })
  it("slides a long title and artist while the row is hovered or focused", () => {
    expect(tpl).toMatch(/class="mc-hrow" data-pingpong/)
    expect(tpl).toMatch(/<PingPongText class="mc-ht" :text="r\.title" \/>/)
    expect(tpl).toMatch(/<PingPongText v-if="r\.artist" class="mc-hart" :text="r\.artist" \/>/)
  })
})
