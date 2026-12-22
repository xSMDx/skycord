import { describe, it, expect } from 'vitest'
import cover from '../SongCover.vue?raw'
import card from '../MusicChannelCard.vue?raw'
import queue from '../MusicQueueList.vue?raw'
import mini from '../MiniPlayer.vue?raw'
import search from '../MusicSearch.vue?raw'
import flyout from '../../voice/MusicFlyout.vue?raw'
import sheet from '../../voice/phone/PhoneMusicSheet.vue?raw'

const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(code(src))?.[1] ?? ''

describe('SongCover: the one cover', () => {
  const c = code(cover)
  it('loads through useAuthedImage, only once on screen, by the shared rules', () => {
    expect(c).toMatch(/useAuthedImage\(\(\) => coverPathToLoad\(seen\.value, props\.cover, props\.path\)\)/)
    expect(c).toMatch(/coverToShow\(props\.cover, src\.value, state\.value\)/)
    expect(c).toMatch(/new IntersectionObserver/)
    expect(c).toMatch(/io\?\.disconnect\(\)/)
  })
  it('takes cover, path, size and live, and has a glyph when there is no picture', () => {
    expect(c).toMatch(/cover: string \| null[\s\S]*path: string \| null[\s\S]*size\?: number[\s\S]*live\?: boolean/)
    expect(c).toMatch(/<slot v-else><Music :size="16" :stroke-width="2\.25" \/><\/slot>/)
    expect(c).toMatch(/<img v-if="shown" :src="shown" alt="" draggable="false"/)
  })
})

describe('where covers are drawn', () => {
  it('the card, at 72', () => {
    expect(templateOf(card)).toMatch(/<SongCover[\s\S]{0,200}class="mc-cover"[\s\S]{0,200}:size="phone \? 168 : 72"/)
  })
  it('Up next, with each entry\'s coverPath, at 32', () => {
    expect(templateOf(queue)).toMatch(/<SongCover class="mq-art" :cover="null" :path="e\.coverPath \?\? null" :size="32"/)
  })
  it('History, at 32, with what the server sends for the entry', () => {
    expect(card).toMatch(/class="mc-hrow"[\s\S]{0,200}<SongCover :cover="r\.cover" :path="r\.coverPath" :size="32"/)
  })

  it('the mini player, all three strips, with the playing song\'s cover', () => {
    const t = templateOf(mini)
    expect(t.match(/<SongCover/g)?.length).toBe(3)
    for (const who of ['live.now', 'nearby.now']) {
      expect(t).toContain(`:cover="${who}?.cover ?? null" :path="${who}?.coverPath ?? null"`)
    }
    expect(t).toContain(':cover="local.cover ?? null" :path="local.coverPath ?? null"')
  })
  it('imports the glyph it hands the cover', () => {
    for (const f of [flyout, sheet]) expect(f).toMatch(/import \{[^}]*\bMusic2\b[^}]*\} from 'lucide-vue-next'/)
  })
  it('search rows, the flyout and the phone sheet; the two old ones are gone', () => {
    expect(templateOf(search)).toMatch(/<SongCover :cover="h\.cover" :path="h\.coverPath"/)
    for (const f of [flyout, sheet]) expect(templateOf(f)).toMatch(/<SongCover[\s\S]{0,200}class="mf-badge"/)
    for (const f of [search, flyout, sheet]) expect(f).not.toMatch(/SearchCover|MusicFlyoutCover/)
  })
})
