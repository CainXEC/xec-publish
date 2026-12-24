import { describe, expect, it } from 'vitest'
import { parseRailCursor, railPage, rankRail, RAIL_PAGE_SIZE } from '@/lib/articleRailPaging'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const entry = (n, { at = n * 1000, count = 0 } = {}) => ({ id: id(n), at, count })
const ids = (entries) => entries.map((e) => e.id)

// Read a lens to its end, one page at a time, the way a reader scrolling does.
function readAll(ranked, range, size) {
  const pages = []
  let cursor = null
  do {
    const page = railPage(ranked, range, parseRailCursor(cursor), size)
    pages.push(page.entries)
    cursor = page.nextCursor
  } while (cursor && pages.length < 1000)
  return pages
}

describe('front page order', () => {
  it('puts the newest first in Latest, unlocked or not', () => {
    const list = rankRail([entry(1, { count: 9 }), entry(3), entry(2)], 'latest')
    expect(ids(list)).toEqual([id(3), id(2), id(1)])
  })

  it('ranks the most-read lenses by unlocks, newer first on a tie, and drops the unread', () => {
    const list = rankRail(
      [entry(1, { count: 2 }), entry(2, { count: 5 }), entry(3, { count: 2 }), entry(4)],
      '7d',
    )
    expect(ids(list)).toEqual([id(2), id(3), id(1)])
  })
})

describe('front page paging', () => {
  it.each(['latest', '24h', '7d', 'all'])('reads every %s story exactly once, in order', (range) => {
    // Plenty of ties on both date and count, which is where a cursor could slip.
    const entries = Array.from({ length: 137 }, (_, n) =>
      entry(n, { at: Math.floor(n / 5) * 1000, count: (n % 4) + 1 }),
    )
    const ranked = rankRail(entries, range)
    const pages = readAll(ranked, range)
    expect(pages.map((p) => p.length)).toEqual([25, 25, 25, 25, 25, 12])
    expect(ids(pages.flat())).toEqual(ids(ranked))
  })

  it('ends without an empty page when the last one is exactly full', () => {
    const ranked = rankRail(Array.from({ length: RAIL_PAGE_SIZE * 2 }, (_, n) => entry(n)), 'latest')
    expect(readAll(ranked, 'latest')).toHaveLength(2)
  })

  it('has nothing to load in an empty lens', () => {
    expect(railPage([], '24h', null)).toEqual({ entries: [], nextCursor: null })
  })

  it('neither repeats nor skips a story when articles are published or deleted mid-scroll', () => {
    const before = rankRail([1, 2, 3, 4, 5, 6].map((n) => entry(n)), 'latest')
    const first = railPage(before, 'latest', null, 3) // 6 5 4
    // 7 is published, and 4 — the story the cursor points at — is deleted.
    const after = rankRail([1, 2, 3, 5, 6, 7].map((n) => entry(n)), 'latest')
    const second = railPage(after, 'latest', parseRailCursor(first.nextCursor), 3)
    expect(ids(second.entries)).toEqual([id(3), id(2), id(1)])
  })

  it('rejects anything that is not a cursor', () => {
    for (const bad of [null, '', 'x', '1_2', '1_2_3', `-1_2_${id(1)}`, `1_2_${id(1)}'`, `1_2_${id(1)}_4`]) {
      expect(parseRailCursor(bad)).toBeNull()
    }
  })
})
