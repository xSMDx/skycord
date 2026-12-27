import { describe, it, expect } from 'vitest'
import row from '../FileRow.vue?raw'
import text from '../TextPreview.vue?raw'
import list from '../AttachmentList.vue?raw'

/**
 * A file under a message: its row, and what can be shown of it. vitest runs in
 * node, so the wiring is read from source; the pure parts are tested in
 * src/utils and src/composables.
 */
const templateOf = (src: string): string => /<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? ''
const scriptOf = (src: string): string => /<script setup[^>]*>([\s\S]*?)<\/script>/.exec(src)?.[1] ?? ''
const styleOf = (src: string): string =>
  [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')

describe('FileRow', () => {
  const t = templateOf(row)
  const s = scriptOf(row)
  const css = styleOf(row)

  it('downloads when asked to, and otherwise opens the file in a new tab', () => {
    expect(s).not.toMatch(/download:\s*true/)
    expect(t).toMatch(/:target="download \? undefined : '_blank'"/)
    expect(t).toMatch(/:rel="download \? undefined : 'noopener noreferrer'"/)
  })

  it('keeps the ending in sight however long or padded the name: only the stem shrinks', () => {
    expect(t).toMatch(/class="stem">\{\{ parts\.stem \}\}<\/span><span class="ext">\{\{ parts\.ext \}\}/)
    expect(s).toMatch(/splitName\(props\.name\)/)
    expect(css).toMatch(/\.stem\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis/)
    expect(css).toMatch(/\.ext\s*\{[^}]*flex-shrink:\s*0/)
  })

  it('plays through the composable, and the button says Play or Pause', () => {
    expect(s).toMatch(/useAudioRow\(/)
    expect(t).toMatch(/'Pause' : 'Play'/)
    expect(t).toMatch(/v-press="0\.94"/)
    expect(t).not.toMatch(/<audio/)
  })

  // The app's one slider: a native range input inside, filled with --accent.
  it('has a named seek bar, which a long press does not turn into the message menu', () => {
    expect(t).toMatch(/<SpringSlider[^>]*class="seek"/)
    expect(t).toMatch(/:aria-label="`Seek in \$\{name\}`"/)
    // On the line around it: the slider passes attributes to its hidden input.
    expect(t).toMatch(/class="fsub" data-no-longpress/)
    expect(css).toMatch(/tabular-nums/)
  })

  it('keeps the card\'s own box sizing, which no longer comes from the list', () => {
    expect(css).toMatch(/box-sizing:\s*border-box/)
    expect(css).toMatch(/\.file\s*\{[^}]*width:\s*420px;[^}]*max-width:\s*100%/)
  })

  it('draws text only as text', () => expect(row + text).not.toMatch(/v-html/))
})

describe('TextPreview', () => {
  const s = scriptOf(text)
  const css = styleOf(text)

  it('asks for the first 100 KB only, and only when pressed', () => {
    expect(s).toMatch(/Range:\s*`bytes=0-\$\{PREVIEW_LIMIT - 1\}`/)
    expect(s).not.toMatch(/onMounted/)
  })

  it('offers nothing for an empty file, which the server cannot give a part of', () => {
    expect(s).toMatch(/props\.size > 0 &&/)
  })

  it('cleans both the lines sent with the message and the longer text', () => {
    expect(s).toMatch(/cleanPreviewText\(props\.snippet/)
    expect(s).toMatch(/decodePreview\(/)
  })

  it('has the exact words', () => {
    for (const words of ['Show more', 'Show less', 'Show preview', 'First 100 KB. Download the file for the rest.'])
      expect(text).toContain(words)
  })

  it('wraps long lines in a box that scrolls at 400px', () => {
    expect(css).toMatch(/var\(--font-mono\)/)
    expect(css).toMatch(/font-size:\s*12\.5px/)
    expect(css).toMatch(/var\(--bg-input\)/)
    expect(css).toMatch(/pre-wrap/)
    expect(css).toMatch(/max-height:\s*400px/)
  })
})

describe('AttachmentList hands files to the row', () => {
  const t = templateOf(list)
  const s = scriptOf(list)

  it('gives each its name, address, sound and Open', () => {
    expect(t).toMatch(/<FileRow[^>]*v-for="a in files"/)
    expect(t).toMatch(/:name="a\.name"/)
    expect(t).toMatch(/:href="a\.url"/)
    expect(t).toMatch(/:audio="filePreviewFor\(a\.name\) === 'audio' \? a\.url : null"/)
    expect(t).toMatch(/<TextPreview[^>]*:snippet="a\.snippet \?\? null"/)
  })

  it('offers Open for a PDF only in a browser that can show one', () => {
    expect(s).toMatch(/appBridge\(\) === null/)
    expect(s).toMatch(/pdfViewerEnabled/)
  })

  it('opens the tab before fetching, types the blob itself, and falls back to downloading', () => {
    expect(s.indexOf("window.open('', '_blank')")).toBeGreaterThan(-1)
    expect(s.indexOf("window.open('', '_blank')")).toBeLessThan(s.indexOf('await fetch('))
    expect(s).toMatch(/tab\.opener = null/)
    expect(s).toMatch(/type: 'application\/pdf'/)
    expect(s).toMatch(/revokeObjectURL/)
    expect(s).toMatch(/tab\.close\(\)/)
  })
})
