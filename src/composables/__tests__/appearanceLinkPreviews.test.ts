/**
 * The "Show link previews" setting: on unless saved off, and about the person,
 * so it never travels in a shared theme. The module reads localStorage as it
 * loads, so each case loads it again.
 */
import { describe, it, expect, vi } from 'vitest'

// Same reason as themeCode.test.ts: the colour library does not load in Node.
vi.mock('../materialScheme', () => ({
  SCHEME_TOKEN_KEYS: [],
  buildSchemeTokens: () => ({}),
}))

const withSaved = async (saved: Record<string, unknown>) => {
  vi.resetModules()
  globalThis.localStorage = { getItem: () => JSON.stringify(saved), setItem: () => {} } as unknown as Storage
  return import('../useAppearance')
}

describe('appearance.linkPreviews', () => {
  it('is on by default', async () => {
    expect((await withSaved({})).appearance.linkPreviews).toBe(true)
  })

  it('keeps a saved off', async () => {
    expect((await withSaved({ linkPreviews: false })).appearance.linkPreviews).toBe(false)
  })

  it('ignores a saved value that is not a switch', async () => {
    for (const bad of ['no', 0, null, {}]) {
      expect((await withSaved({ linkPreviews: bad })).appearance.linkPreviews, String(bad)).toBe(true)
    }
  })

  it('does not travel in a theme', async () => {
    const m = await withSaved({ linkPreviews: false })
    expect(m.THEME_FIELDS).not.toContain('linkPreviews')
    expect(m.sanitizeTheme({ linkPreviews: false })).toEqual({})
    expect(Object.keys(m.parseTheme(m.serializeTheme())!)).not.toContain('linkPreviews')
  })
})
