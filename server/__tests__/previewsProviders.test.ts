import { describe, expect, it } from 'vitest'
import { parseSteam, steamAnswerUrl, steamDraft } from '../previews/steam'
import { parseYouTube, youtubeAnswerUrl, youtubeDraft, type YouTubeLink } from '../previews/youtube'

const ID = 'aaaBBB11_-x'
const yt = (s: string) => parseYouTube(new URL(s))
const video: YouTubeLink = { type: 'video', videoId: ID, listId: null, start: 0 }
const list: YouTubeLink = { type: 'playlist', videoId: null, listId: 'PLabc123', start: 0 }

describe('parseYouTube', () => {
  it.each([
    `https://youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?feature=x&v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/v/${ID}`,
    `https://youtube-nocookie.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}/`,
  ])('reads the video of %s', url => {
    expect(yt(url)).toEqual(video)
  })

  it('knows a Short and a playlist', () => {
    expect(yt(`https://www.youtube.com/shorts/${ID}`)).toEqual({ ...video, type: 'short' })
    expect(yt('https://www.youtube.com/playlist?list=PLabc123')).toEqual(list)
    expect(yt('https://www.youtube.com/embed/videoseries?list=PLabc123')).toEqual(list)
  })

  it('a video in a list is a video', () => {
    expect(yt(`https://www.youtube.com/watch?v=${ID}&list=PLabc123`)).toEqual(video)
  })

  it.each([
    ['t=72', 72], ['t=72s', 72], ['start=72', 72], ['t=1m12s', 72], ['t=1h2m3s', 3723], ['t=2m', 120],
    ['t=abc', 0], ['t=-5', 0], ['t=', 0], ['t=360000', 360000], ['t=360001', 0], ['t=1s2m', 0],
  ])('starts at %s', (query, seconds) => {
    expect(yt(`https://youtu.be/${ID}?${query}`)?.start).toBe(seconds)
  })

  it.each([
    `https://youtube.com.evil.example/watch?v=${ID}`,
    `https://evilyoutube.com/watch?v=${ID}`,
    `https://consent.youtube.com/watch?v=${ID}`,
    'https://www.youtube.com/',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=short',
    `https://www.youtube.com/watch?v=${ID}x`,
    'https://www.youtube.com/playlist?list=a',
    'https://www.youtube.com/playlist?list=has%20space',
    `https://www.youtube.com/channel/${ID}`,
    `https://youtu.be/${ID}/more`,
  ])('is not fooled by %s', url => {
    expect(yt(url)).toBeNull()
  })
})

describe('youtubeAnswerUrl', () => {
  it('asks about the canonical address', () => {
    expect(youtubeAnswerUrl(video))
      .toBe(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ID}`)}`)
    expect(youtubeAnswerUrl(list))
      .toBe(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/playlist?list=PLabc123')}`)
  })
})

describe('youtubeDraft', () => {
  const answer = { title: 'Lanternwake \u202Etrailer', author_name: 'Copperhill  Crew', thumbnail_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg' }

  it('makes a video card with four picture addresses', () => {
    expect(youtubeDraft({ ...video, start: 9 }, answer)).toEqual({
      kind: 'youtube', site: 'YouTube', title: 'Lanternwake trailer', description: null, author: 'Copperhill Crew', adult: false,
      youtube: { type: 'video', videoId: ID, listId: null, start: 9, playable: true },
      pictures: ['hq720', 'maxresdefault', 'mqdefault', 'hqdefault'].map(n => `https://i.ytimg.com/vi/${ID}/${n}.jpg`),
    })
  })

  it('takes a list picture only from ytimg', () => {
    expect(youtubeDraft(list, answer)?.pictures).toEqual(['https://i.ytimg.com/vi/x/hqdefault.jpg'])
    for (const thumbnail_url of ['https://ytimg.com.evil.example/a.jpg', 'https://evilytimg.com/a.jpg', 'nonsense', 5]) {
      expect(youtubeDraft(list, { ...answer, thumbnail_url })?.pictures).toEqual([])
    }
  })

  it.each([null, [], 'text', {}, { title: 5 }, { title: ' ' }, undefined, 7])('gives nothing for %o', bad => {
    expect(youtubeDraft(video, bad)).toBeNull()
  })
})

describe('parseSteam', () => {
  it.each([
    'https://store.steampowered.com/app/4242',
    'https://store.steampowered.com/app/4242/Lanternwake/?l=x',
    'https://store.steampowered.com/agecheck/app/4242/',
    'https://s.team/a/4242',
  ])('reads %s', url => {
    expect(parseSteam(new URL(url))).toBe(4242)
  })

  it.each([
    'https://store.steampowered.com/app/0',
    'https://store.steampowered.com/app/4294967296',
    'https://store.steampowered.com/app/12abc',
    'https://store.steampowered.com/bundle/4242',
    'https://store.steampowered.com.evil.example/app/4242',
    'https://steamcommunity.com/app/4242',
    'https://s.team/p/4242',
  ])('ignores %s', url => {
    expect(parseSteam(new URL(url))).toBeNull()
  })

  it('takes the largest id', () => {
    expect(parseSteam(new URL('https://store.steampowered.com/app/4294967295'))).toBe(4294967295)
  })
})

describe('steamDraft', () => {
  const now = new Date('2030-01-02T03:04:05Z')
  const data = {
    type: 'game', name: 'Lanternwake', required_age: 0, is_free: false,
    short_description: 'Light the &quot;old&quot; road &amp; go.',
    header_image: 'https://shared.steamstatic.com/h.jpg',
    developers: ['Copperhill Crew', 'Other'],
    price_overview: { discount_percent: 0, initial_formatted: '', final_formatted: '$9.99' },
    platforms: { linux: true, mac: false, windows: true },
    release_date: { coming_soon: false, date: '2 Jan, 2030' },
    content_descriptors: { ids: [], notes: null },
  }
  const draft = (over: object = {}) => steamDraft(4242, { 4242: { success: true, data: { ...data, ...over } } }, now)

  it('makes a game card', () => {
    expect(draft()).toEqual({
      kind: 'steam', site: 'Steam', title: 'Lanternwake', description: 'Light the "old" road & go.',
      author: 'Copperhill Crew', adult: false, pictures: ['https://shared.steamstatic.com/h.jpg'],
      steam: {
        appId: 4242, type: 'game', free: false, ageLimit: 0,
        price: { now: '$9.99', before: null, discount: 0, at: now },
        platforms: ['windows', 'linux'], release: { soon: false, date: '2 Jan, 2030' },
      },
    })
  })

  it.each([[0, 0], ['17', 17], [17, 17], ['x', 0], [-1, 0], [1.5, 0], [null, 0]])('reads required_age %o as %i', (value, age) => {
    expect(draft({ required_age: value })?.steam?.ageLimit).toBe(age)
  })

  it('has no price for a free game or a missing price', () => {
    expect(draft({ is_free: true, price_overview: undefined })?.steam).toMatchObject({ free: true, price: null })
    expect(draft({ is_free: true })?.steam?.price).toBeNull()
    expect(draft({ price_overview: undefined })?.steam?.price).toBeNull()
  })

  it('shows the old price only with a discount', () => {
    const price = { discount_percent: 60, initial_formatted: '$24.99', final_formatted: '$9.99' }
    expect(draft({ price_overview: price })?.steam?.price).toEqual({ now: '$9.99', before: '$24.99', discount: 60, at: now })
  })

  it.each([[[3], true], [[1, 4], true], [[1, 2, 5], false]])('content descriptors %o', (ids, adult) => {
    expect(draft({ content_descriptors: { ids } })?.adult).toBe(adult)
  })

  it('turns wrong types into empty values', () => {
    expect(draft({
      type: 5, short_description: {}, developers: 'x', header_image: 'javascript:alert(1)', price_overview: 'free',
      platforms: null, release_date: [], content_descriptors: { ids: '3' }, is_free: 'yes',
    })).toMatchObject({
      description: null, author: null, pictures: [], adult: false,
      steam: { type: '', free: false, price: null, platforms: [], release: { soon: false, date: null } },
    })
  })

  it.each([
    null, [], 'text', {}, { 4242: { success: false } }, { 4242: { success: true } },
    { 4242: { success: true, data: { name: 5 } } }, { 1: { success: true, data: { name: 'Other' } } },
  ])('gives nothing for %o', answer => {
    expect(steamDraft(4242, answer, now)).toBeNull()
  })

  it('asks in the host country', () => {
    expect(steamAnswerUrl(4242, 'nl'))
      .toBe('https://store.steampowered.com/api/appdetails?appids=4242&cc=nl&l=english')
  })
})
