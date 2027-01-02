import { describe, expect, it } from 'vitest'
import { FEATURED, forYouPage, parseRailCursor, railPage, rankRail, RAIL_PAGE_SIZE } from '@/lib/articleRailPaging'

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

describe('For you', () => {
  // 90 stories, newest first; every third one is a story, the rest eCash.
  const ranked = rankRail(
    Array.from({ length: 90 }, (_, n) => ({ ...entry(n), topic: n % 3 === 0 ? 'stories' : 'ecash' })),
    'latest',
  )
  const readForYou = (topics) => {
    const pages = []
    let cursor = null
    do {
      const page = forYouPage(ranked, 'latest', parseRailCursor(cursor), topics)
      pages.push(page)
      cursor = page.nextCursor
    } while (cursor && pages.length < 100)
    return pages
  }

  it('leads with the newest few on the reader’s topics, then everything else in order', () => {
    const [first] = readForYou(['stories'])
    const lead = first.entries.slice(0, FEATURED)
    expect(lead.every((e) => e.topic === 'stories' && first.featured.has(e.id))).toBe(true)
    expect(ids(lead)).toEqual(ids(ranked.filter((e) => e.topic === 'stories').slice(0, FEATURED)))
    expect(first.entries).toHaveLength(RAIL_PAGE_SIZE)
    // The newest story of all isn't on their topic, and is still on page one.
    expect(first.entries[FEATURED].id).toBe(ranked[0].id)
  })

  it('shows every story exactly once, hiding nothing', () => {
    const shown = readForYou(['stories']).flatMap((p) => ids(p.entries))
    expect(shown).toHaveLength(ranked.length)
    expect([...shown].sort()).toEqual(ids(ranked).sort())
  })

  it('is the ordinary front page when nothing matches or nothing is picked', () => {
    for (const topics of [[], ['culture']]) {
      expect(readForYou(topics).flatMap((p) => ids(p.entries))).toEqual(ids(ranked))
    }
  })
})
