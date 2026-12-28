import { describe, expect, it } from 'vitest'
import {
  MORE_FROM_AUTHOR,
  MORE_FROM_OTHERS_ALONE,
  RECENT,
  pickMoreStories,
} from '@/lib/moreStories'

// Newest first, the way rankRail('latest') hands it over.
const story = (id, by) => ({ id, by, at: 0, count: 0 })
const ids = (list) => list.map((e) => e.id)

describe('what to read next', () => {
  const newest = [
    story('a5', 'ann'),
    story('b2', 'bob'),
    story('a4', 'ann'),
    story('b1', 'bob'),
    story('c1', 'cat'),
    story('a3', 'ann'),
    story('a2', 'ann'),
    story('a1', 'ann'),
  ]

  it("offers the writer's newest others, never the story being read", () => {
    const { author } = pickMoreStories('a4', newest, [])
    expect(ids(author)).toEqual(['a5', 'a3', 'a2'])
    expect(author).toHaveLength(MORE_FROM_AUTHOR)
  })

  it('offers each other writer\'s most unlocked recent story, best first', () => {
    const unlocked = [{ ...story('b1', 'bob'), count: 5 }, { ...story('c1', 'cat'), count: 3 }]
    const { others } = pickMoreStories('a4', newest, unlocked)
    expect(ids(others)).toEqual(['b1', 'c1'])
  })

  it('falls back to the newest where nothing has been unlocked', () => {
    const { others } = pickMoreStories('a4', newest, [])
    expect(ids(others)).toEqual(['b2', 'c1'])
  })

  it("leaves an old favourite alone: it's about what's recent", () => {
    const long = Array.from({ length: RECENT }, (_, n) => story(`n${n}`, `w${n}`))
    const old = { ...story('classic', 'zoe'), count: 500 }
    const { others } = pickMoreStories('n0', [...long, old], [old])
    expect(ids(others)).not.toContain('classic')
  })

  it('still has something to offer when the writer has only this one', () => {
    const { author, others } = pickMoreStories('c1', newest, [])
    expect(author).toEqual([])
    expect(ids(others)).toEqual(['a5', 'b2'])
  })

  it("doesn't treat articles with no writer on file as one writer", () => {
    const orphans = [story('x', null), story('y', null), story('z', null)]
    const { author, others } = pickMoreStories('x', orphans, [])
    expect(author).toEqual([])
    expect(ids(others)).toEqual(['y', 'z'])
  })

  it('picks a few spare, so blocked writers can be dropped without a gap', () => {
    const many = Array.from({ length: 40 }, (_, n) => story(`s${n}`, `w${n}`))
    const { others } = pickMoreStories('s0', many, [])
    expect(others.length).toBeGreaterThan(MORE_FROM_OTHERS_ALONE)
    expect(others.length).toBeLessThan(20)
  })
})
