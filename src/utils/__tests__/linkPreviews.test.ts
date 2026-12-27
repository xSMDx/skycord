/**
 * The rules a link card is drawn by, without a component. What comes in is
 * from another site by way of the server, so the refusals matter as much as
 * the happy cases.
 */
import { describe, it, expect } from 'vitest'
import {
  cardShape, safeLink, hidesText, steamLine, videoChip, playerUrl, cardName, fitBox,
} from '../linkPreviews'
import type { LinkPreview, SteamInfo, YouTubeInfo, PreviewKind } from '@/types'

const picture = { url: '/messages/previews/k', width: 640, height: 360 }
const card = (kind: PreviewKind, more: Partial<LinkPreview> = {}): LinkPreview => ({
  id: 'p1', url: 'https://a.example/x', kind, site: 'Site', title: 'Title', description: null,
  author: null, picture, adult: false, ...more,
})

describe('cardShape', () => {
  it.each([
    ['gif', 'gif', 'gif'], ['image', 'photo', 'photo'], ['file', 'file', 'file'], ['audio', 'file', 'file'],
    ['page', 'row', 'row'], ['youtube', 'video', 'row'], ['steam', 'game', 'row'], ['video', 'tile', 'row'],
  ] as const)('%s is %s alone and %s among several', (kind, alone, many) => {
    expect(cardShape(card(kind), false)).toBe(alone)
    expect(cardShape(card(kind), true)).toBe(many)
  })

  it('draws a GIF or a picture that has no picture as a row', () => {
    expect(cardShape(card('gif', { picture: null }), false)).toBe('row')
    expect(cardShape(card('image', { picture: null }), false)).toBe('row')
  })
})

describe('safeLink', () => {
  it('passes web addresses', () => {
    expect(safeLink('https://a.example/x?y=1')).toBe('https://a.example/x?y=1')
    expect(safeLink('HTTP://a.example/')).toBe('HTTP://a.example/')
  })

  it('refuses everything else', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd',
      'nonsense', '//a.example/x', '/messages/x', '']) {
      expect(safeLink(bad)).toBeNull()
    }
    expect(safeLink(undefined as unknown as string)).toBeNull()
  })
})

describe('hidesText', () => {
  const gif = card('gif', { url: 'https://a.example/g.gif' })
  it('hides a message that is only the link of a GIF that has a picture', () => {
    expect(hidesText('  https://a.example/g.gif\n', [gif])).toBe(true)
  })

  it('shows the text otherwise', () => {
    expect(hidesText('https://a.example/g.gif', [{ ...gif, kind: 'image' }])).toBe(false)
    expect(hidesText('https://a.example/g.gif', [{ ...gif, picture: null }])).toBe(false)
    expect(hidesText('look https://a.example/g.gif', [gif])).toBe(false)
    expect(hidesText('https://a.example/g.gif https://a.example/g.gif', [gif])).toBe(false)
    expect(hidesText('https://a.example/other.gif', [gif])).toBe(false)
    expect(hidesText('https://a.example/g.gif', [])).toBe(false)
    expect(hidesText('https://a.example/g.gif', undefined)).toBe(false)
  })
})

describe('steamLine', () => {
  const now = Date.UTC(2026, 11, 27, 12)
  const DAY = 86_400_000
  const game = (more: Partial<SteamInfo> = {}, age = 0): SteamInfo => ({
    appId: 1, type: 'game', free: false, ageLimit: 0,
    price: { now: '8,00€', before: '19,99€', discount: 60, at: new Date(now - age).toISOString() },
    platforms: ['windows', 'mac', 'linux'], release: { soon: false, date: '1 Jan, 2020' }, ...more,
  })

  it('shows a price for three days', () => {
    expect(steamLine(game({}, 3 * DAY), now))
      .toEqual({ off: '-60%', before: '19,99€', now: '8,00€', platforms: 'Windows, Mac, Linux' })
  })

  it('drops a price one millisecond older, or with no readable date', () => {
    expect(steamLine(game({}, 3 * DAY + 1), now))
      .toEqual({ off: null, before: null, now: null, platforms: 'Windows, Mac, Linux' })
    const g = game()
    expect(steamLine({ ...g, price: { ...g.price!, at: 'soon' } }, now).now).toBeNull()
  })

  it('has no discount chip or old price without a discount', () => {
    const g = game()
    expect(steamLine({ ...g, price: { ...g.price!, discount: 0, before: null } }, now))
      .toEqual({ off: null, before: null, now: '8,00€', platforms: 'Windows, Mac, Linux' })
  })

  it('says Free', () => {
    expect(steamLine(game({ free: true, price: null }), now).now).toBe('Free')
  })

  it('says when a game is coming, ahead of price and free', () => {
    const soon = (date: string | null) => steamLine(game({ free: true, release: { soon: true, date } }), now)
    expect(soon('14 Mar, 2027')).toEqual({ off: null, before: null, now: 'Coming 14 Mar, 2027', platforms: 'Windows, Mac, Linux' })
    expect(soon('Q1 2027').now).toBe('Coming Q1 2027')
    expect(soon('To be announced').now).toBe('Coming soon')
    expect(soon(null).now).toBe('Coming soon')
  })

  it('is whole with nothing to say', () => {
    expect(steamLine(game({ price: null, platforms: [] }), now)).toEqual({ off: null, before: null, now: null, platforms: '' })
  })
})

const yt = (more: Partial<YouTubeInfo> = {}): YouTubeInfo =>
  ({ type: 'video', videoId: 'abc-_1', listId: null, start: 0, playable: true, ...more })

describe('videoChip', () => {
  it('names what is worth naming', () => {
    expect(videoChip(yt({ type: 'playlist', videoId: null, listId: 'PL1' }))).toBe('Playlist')
    expect(videoChip(yt({ playable: false, start: 72 }))).toBe('Plays on YouTube')
    expect(videoChip(yt({ start: 72 }))).toBe('Starts at 1:12')
    expect(videoChip(yt({ start: 3672 }))).toBe('Starts at 1:01:12')
    expect(videoChip(yt({ type: 'short' }))).toBe('Short')
    expect(videoChip(yt())).toBeNull()
  })
})

describe('playerUrl', () => {
  const base = 'https://www.youtube-nocookie.com/embed/'
  it('builds the address of the player', () => {
    expect(playerUrl(yt({ start: 72 }))).toBe(`${base}abc-_1?autoplay=1&rel=0&start=72`)
    expect(playerUrl(yt())).toBe(`${base}abc-_1?autoplay=1&rel=0`)
    expect(playerUrl(yt({ type: 'playlist', videoId: null, listId: 'PL1' }))).toBe(`${base}videoseries?list=PL1&autoplay=1&rel=0`)
    expect(playerUrl(yt({ listId: 'PL1' }))).toBe(`${base}abc-_1?autoplay=1&rel=0&list=PL1`)
  })

  it('refuses what it cannot vouch for', () => {
    expect(playerUrl(yt({ playable: false }))).toBeNull()
    expect(playerUrl(yt({ videoId: 'a/../b' }))).toBeNull()
    expect(playerUrl(yt({ videoId: 'a?x=1' }))).toBeNull()
    expect(playerUrl(yt({ listId: 'PL1&autoplay=0' }))).toBeNull()
    expect(playerUrl(yt({ videoId: null }))).toBeNull()
    expect(playerUrl(yt({ start: '5&x=1' as unknown as number }))).toBe(`${base}abc-_1?autoplay=1&rel=0`)
  })
})

describe('cardName', () => {
  it('is the title and the site', () => {
    expect(cardName(card('page'))).toBe('Title, on Site')
  })

  it('falls back to the host of the link', () => {
    expect(cardName(card('page', { title: null }))).toBe('a.example')
    expect(cardName(card('page', { site: null }))).toBe('Title, on a.example')
    expect(cardName(card('page', { title: null, url: 'nonsense' }))).toBe('nonsense')
  })
})

describe('fitBox', () => {
  it('fits a picture into the box and keeps its shape', () => {
    expect(fitBox(1600, 900, 400, 300)).toEqual({ width: '400px', aspectRatio: '1600 / 900' })
    expect(fitBox(600, 1200, 400, 300)).toEqual({ width: '150px', aspectRatio: '600 / 1200' })
  })

  it('does not enlarge a smaller picture', () => {
    expect(fitBox(120, 80, 400, 300)).toEqual({ width: '120px', aspectRatio: '120 / 80' })
  })

  it('takes the whole box when the size is unknown', () => {
    for (const [w, h] of [[0, 0], [-1, 10], [NaN, 10]]) {
      expect(fitBox(w, h, 400, 300)).toEqual({ width: '400px', aspectRatio: '400 / 300' })
    }
  })
})
