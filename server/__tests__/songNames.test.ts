/**
 * Whether two spellings are one singer, and what is left of a title once the
 * notes in it are gone. Invented or well-known names; no network, no database.
 */
import { describe, expect, it } from 'vitest'
import { cleanTitle, foldName, isVersion, sameName, songKey } from '../utils/songNames'

describe('sameName', () => {
  it.each([
    ['Mohsen Yeganeh', 'Mohsen Yeganeh'],
    ['Ghomayshi', 'Qomeyshi'],
    ['Khosravi', 'Xosravi'],
    ['Beyoncé', 'Beyonce'],
    ['Forooghi', 'Foroughi'],
    ['ابي', 'ابی'],
    ['The Weeknd', 'the weeknd'],
    ['Shadmehr Aghili', 'Shadmehr Aghily'],
    ['AC/DC', 'ACDC'],
    ['Ｅｂｉ', 'Ebi'],
  ])('%s is %s', (a, b) => {
    expect(sameName(a, b)).toBe(true)
    expect(sameName(b, a)).toBe(true)
  })

  it.each([
    ['Sia', 'Sam'],
    ['Ebi', 'Abi'],
    ['Moein', 'Mohsen'],
    ['Dariush', 'Dariush Rafiei'],
    ['Adele', 'Adela Popescu'],
    ['Drake', 'Brake'],
    ['Mohsen Yeganeh', 'Mohsen Chavoshi'],
    ['Alireza Ghorbani', 'Alireza Talischi'],
  ])('%s is not %s', (a, b) => {
    expect(sameName(a, b)).toBe(false)
    expect(sameName(b, a)).toBe(false)
  })

  it('a name with nothing to compare in it is nobody, not everybody', () => {
    for (const empty of ['', '   ', '🎵🎶', '!!!', '‌']) {
      expect(foldName(empty)).toBe('')
      expect(sameName(empty, empty)).toBe(false)
      expect(sameName(empty, 'Ebi')).toBe(false)
    }
  })

  it('takes a very long name without taking long', () => {
    const at = Date.now()
    expect(sameName('ab'.repeat(5_000), 'ba'.repeat(5_000))).toBe(false)
    expect(Date.now() - at).toBeLessThan(200)
  })
})

describe('cleanTitle', () => {
  it.each([
    ['Pretty Please (live from the Royal Albert Hall)', 'Pretty Please'],
    ['Song [Remix]', 'Song'],
    ['Song feat. Someone', 'Song'],
    ['Song ft Someone Else', 'Song'],
    ['Song (feat. A) [Official Video]', 'Song'],
    ['Cold Heart - PNAU Remix', 'Cold Heart'],
    ['Song – 2011 Remaster', 'Song'],
    ['Gole Yakh', 'Gole Yakh'],
    ['Twenty-One', 'Twenty-One'],
    ['Soltane  Ghalbha ', 'Soltane Ghalbha'],
    ['(Intro)', ''],
    ['Defeat', 'Defeat'],
    ['Left (unclosed', 'Left (unclosed'],
  ])('%s → %s', (title, clean) => { expect(cleanTitle(title)).toBe(clean) })
})

describe('songKey', () => {
  it('is one for every copy of a song', () => {
    const key = songKey('Gole Yakh', 'Dara')
    expect(key).not.toBe('')
    for (const [title, artist] of [['Gol-e Yakh (Remastered)', 'DARA'], ['gole yax', 'Dara & Mina'], ['Gole Yakh - Live', 'Dara feat. Mina']]) {
      expect(songKey(title, artist), title).toBe(key)
    }
  })
  it('tells songs apart by title and by singer, keeps a title that is all in brackets, and is nothing without one', () => {
    expect(new Set([songKey('A Song', 'Dara'), songKey('B Song', 'Dara'), songKey('A Song', 'Mina'), songKey('(Intro)', 'Dara'), songKey('(Outro)', 'Dara')]).size).toBe(5)
    expect(songKey('…', 'Dara')).toBe('')
  })
})

describe('isVersion', () => {
  it.each(['Song (Remix)', 'Song - Live', 'Song [Unplugged]', 'Song (Instrumental)', 'Song Karaoke', 'SONG LIVE AT HOME',
    'آهنگ ریمیکس', 'آهنگ (اجرای زنده)', 'آهنگ بی کلام', 'آهنگ بی‌کلام'])('%s is one', t => { expect(isVersion(t)).toBe(true) })
  it.each(['Olive', 'Alive', 'Delivery', 'Song', '', 'سازنده'])('%s is not', t => { expect(isVersion(t)).toBe(false) })
})
