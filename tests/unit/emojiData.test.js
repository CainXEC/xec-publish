import { describe, it, expect } from 'vitest'
import { EMOJI_CATEGORIES, searchEmoji } from '@/lib/emojiData'

const all = EMOJI_CATEGORIES.flatMap((c) => c.items)
const found = (query) => searchEmoji(query).map(([char]) => char)

describe('the emoji picker’s list', () => {
  it('holds the full standard set, each once, all searchable', () => {
    expect(all.length).toBeGreaterThan(1900)
    expect(new Set(all.map(([char]) => char)).size).toBe(all.length)
    for (const [char, words] of all) {
      expect(char, words).toMatch(/^\p{RGI_Emoji}$/v)
      expect(words, char).toMatch(/^[^A-Z]{2,}$/)
    }
  })

  it.each([
    ['black heart', '🖤'],
    ['salute', '🫡'],
    ['facepalm', '🤦'],
    ['100', '💯'],
    ['usa', '🇺🇸'],
    ['  Rocket ', '🚀'],
    ['cat', '🐈'],
    ['🔥', '🔥'],
  ])('finds %s', (query, char) => {
    expect(found(query)).toContain(char)
  })

  it('puts words that start the way you typed first, and finds nothing for nonsense', () => {
    const cats = found('cat')
    expect(cats.indexOf('🐈')).toBeLessThan(cats.indexOf('🪪')) // identifiCATion card
    expect(found('qqzz')).toEqual([])
  })
})
