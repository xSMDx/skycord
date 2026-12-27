import { describe, it, expect, vi } from 'vitest'

// richText reads the emoji pack from useAppearance, whose colour library does
// not load under Node. Only the pack name is read, so a stand-in is enough.
vi.mock('@/composables/useAppearance', () => ({ appearance: { emojiPack: 'native' } }))

const { renderMessage, stripMarkers } = await import('../richText')

// The line break either side of a block element is dropped: the block already
// breaks the line, and a <br> beside it renders as an empty line. The rule
// after a closing block used to be a lookbehind, which Safari before 16.4
// cannot parse; these hold its behaviour now that it is written without one.
describe('renderMessage: line breaks around blocks', () => {
  it('drops the break after a code block', () => {
    const html = renderMessage('```\ncode\n```\nafter')
    expect(html).not.toMatch(/<\/pre><br>/)
    expect(html).toMatch(/<\/pre>after/)
  })

  it('drops the break after a quote', () => {
    const html = renderMessage('> quoted\nafter')
    expect(html).not.toMatch(/<\/blockquote><br>/)
    expect(html).toContain('after')
  })

  it('drops the break before a block', () => {
    expect(renderMessage('before\n```\ncode\n```')).not.toMatch(/<br><pre/)
  })

  it('keeps an ordinary break between two lines', () => {
    expect(renderMessage('one\ntwo')).toContain('one<br>two')
  })

  it('drops only the one break beside the block: a blank line after it stays', () => {
    expect(renderMessage('```\ncode\n```\n\nafter')).toMatch(/<\/pre><br>after/)
  })
})

describe('renderMessage: role mentions', () => {
  const green = () => ({ color: '#2ecc71' as string | null })

  it('a known role is a coloured pill', () => {
    const html = renderMessage('hey <@&Mods> look', { role: green })
    expect(html).toContain('<span class="mention mention-role" style="color:#2ecc71">@Mods</span>')
    expect(html).not.toContain('&lt;@&amp;')
  })

  it('a role without a colour is a pill with no style', () => {
    const html = renderMessage('<@&Mods>', { role: () => ({ color: null }) })
    expect(html).toBe('<span class="mention mention-role">@Mods</span>')
  })

  it('an unknown or deleted role is plain text, no span', () => {
    const html = renderMessage('<@&Mods>', { role: () => null })
    expect(html).toBe('@Mods')
    expect(renderMessage('<@&Mods>')).toBe('@Mods')
  })

  it('a colour that is not #rrggbb never reaches the style', () => {
    for (const color of ['url(x)', 'red', '#fff', '#12345g', '#2ecc71;background:url(x)', '#2ecc71" onmouseover="x']) {
      const html = renderMessage('<@&Mods>', { role: () => ({ color }) })
      expect(html).toBe('<span class="mention mention-role">@Mods</span>')
    }
  })

  it('a hostile role name is escaped and cannot open an attribute or tag', () => {
    const html = renderMessage('<@&"><img src=x onerror=alert(1)>>', { role: green })
    expect(html).not.toMatch(/<img/i)
    expect(html).not.toContain('"><')
    const plain = renderMessage('<@&a"b>', { role: () => null })
    expect(plain).toBe('@a&quot;b')
    const pill = renderMessage('<@&a"b onmouseover=x>', { role: green })
    expect(pill).toContain('@a&quot;b onmouseover=x</span>')
    expect(pill).not.toMatch(/<span[^>]*onmouseover/)
  })

  it('a role name is not read as markdown', () => {
    expect(renderMessage('<@&*bold*>', { role: () => null })).toBe('@*bold*')
  })

  it('asks the resolver with the name as written', () => {
    const seen: string[] = []
    renderMessage('<@&Mods> <@&Dev Team>', { role: n => { seen.push(n); return null } })
    expect(seen).toEqual(['Mods', 'Dev Team'])
  })

  it('a person mention is unchanged, and never asks for a role', () => {
    let asked = false
    const html = renderMessage('<@Bea> hi', { role: () => { asked = true; return { color: '#2ecc71' } } })
    expect(html).toBe('<span class="mention">@Bea</span> hi')
    expect(asked).toBe(false)
  })

  it('a role and a person side by side stay separate', () => {
    const html = renderMessage('<@&Mods> <@Bea>', { role: green })
    expect(html).toContain('mention-role')
    expect(html).toContain('<span class="mention">@Bea</span>')
  })

  it('stripMarkers gives @Name for a role and for a person', async () => {
    const { stripMarkers } = await import('../richText')
    expect(stripMarkers('hey <@&Mods> and <@Bea>')).toBe('hey @Mods and @Bea')
  })
})

// Angle brackets around a link ask for no preview; they are not part of the text.
describe('a link in angle brackets', () => {
  it('is drawn as the link alone', () => {
    const html = renderMessage('see <https://a.example/x> now')
    expect(html).toBe('see <a href="https://a.example/x" target="_blank" rel="noopener noreferrer" class="msg-link">https://a.example/x</a> now')
    expect(stripMarkers('see <https://a.example/x> now')).toBe('see https://a.example/x now')
  })

  it('is still escaped', () => {
    const html = renderMessage('<https://a.example/?a=1&b=2>')
    expect(html).toContain('href="https://a.example/?a=1&amp;b=2"')
    expect(html).toContain('>https://a.example/?a=1&amp;b=2</a>')
    expect(renderMessage('<https://a.example/"onmouseover=alert(1)>')).not.toContain('"onmouseover')
  })

  it('leaves mentions, time tokens and a spaced bracket alone', () => {
    expect(renderMessage('<@Name>')).toBe('<span class="mention">@Name</span>')
    expect(renderMessage('<t:1:R>')).toContain('msg-time-token')
    const html = renderMessage('a < b https://a.example >')
    expect(html).toContain('a &lt; b ')
    expect(html).toMatch(/<\/a> &gt;$/)
    expect(stripMarkers('a < b https://a.example >')).toBe('a < b https://a.example >')
  })
})
