'use client'
// =============================================================================
//  useArticleRail — the front page's stories: which lens, how many so far, and
//  getting the next page. ArticleRail.js draws them.
//
//  Attach `rootRef` to the rail and `moreRef` to whatever sits at the end of the
//  list while there's more; the next page loads as that comes into view.
//  `compact` is the short front page above the feed: it only loads more when
//  asked, since growing by itself would push the feed away for good.
// =============================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { recallRail, rememberRail, rememberRailScroll, TOP_STORY_CHANGED } from '@/lib/articleRailMemory'

const REFRESH_MS = 5 * 60_000 // publishes are rare; the ticker announces them live

// On a desktop the front page scrolls in its own column; on the Paper tab it's the
// page itself that scrolls, and this is null.
const columnOf = (el) => el?.closest('.feed-paper,.art-paper') ?? null
const isAtTop = (column) => (column ? column.scrollTop : window.scrollY) < 40

async function fetchStories(range, cursor = null) {
  const at = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  const res = await fetch(`/api/articles/rail?range=${range}${at}`, { cache: 'no-store' })
  const j = await res.json()
  if (!j.ok) throw new Error(j.error || 'Failed to load articles')
  return { range, stories: j.stories, nextCursor: j.nextCursor ?? null, pagedOn: cursor !== null, top: j.top ?? null }
}

const RANKED = {
  '24h': 'Most unlocked in 24 hours',
  '7d': 'Most unlocked in 7 days',
  all: 'Most unlocked of all time',
}

/** The story for the big spot: above "Latest" it's the top story an admin
 *  picked, if any; on a most-read list it's simply #1. */
function leadOf({ range, top, stories }) {
  if (range !== 'latest') {
    return stories[0] ? { story: stories[0], ranked: true, label: RANKED[range] } : null
  }
  return top ? { story: top, ranked: false, label: 'Top story' } : null
}

export function useArticleRail({ active, compact, defaultRange }) {
  // Only the one main list keeps its place; the compact reflow always starts over.
  const [recalled] = useState(() => (compact ? null : recallRail()))
  // { range, stories, nextCursor, pagedOn: loaded past page one? }
  const [data, setData] = useState(recalled)
  const [range, setRange] = useState(recalled?.range ?? defaultRange)
  const [more, setMore] = useState('idle') // the next page: idle | loading | failed
  const rootRef = useRef(null)
  const moreRef = useRef(null)

  // Page one, then again every few minutes. That puts the list back to its first
  // page, so once a reader has scrolled on to later ones it waits until they're
  // back at the top — never pulling the list out from under them.
  const pagedOnRef = useRef(false)
  useEffect(() => {
    pagedOnRef.current = data?.pagedOn === true
  }, [data])
  useEffect(() => {
    if (!active) return
    let alive = true
    const midList = () => pagedOnRef.current && !isAtTop(columnOf(rootRef.current))
    const load = async () => {
      if (midList()) return
      try {
        const page = await fetchStories(range)
        if (alive && !midList()) setData(page)
      } catch {
        /* the rail just stays as it was */
      }
    }
    // Coming back to a long list: give the browser a moment to scroll back to
    // where the reader was before asking whether they're at the top.
    const first = setTimeout(load, pagedOnRef.current ? 1500 : 0)
    const id = setInterval(load, REFRESH_MS)
    window.addEventListener(TOP_STORY_CHANGED, load)
    return () => {
      alive = false
      clearTimeout(first)
      clearInterval(id)
      window.removeEventListener(TOP_STORY_CHANGED, load)
    }
  }, [active, range])

  // The next page, added to the end. Dropped if the list has moved on (another
  // lens, or a refresh back to page one) while it was loading.
  const nextCursor = data?.nextCursor ?? null
  const loadMore = useCallback(async () => {
    if (!nextCursor) return
    setMore('loading')
    try {
      const page = await fetchStories(range, nextCursor)
      setData((prev) => {
        if (prev?.range !== range || prev.nextCursor !== nextCursor) return prev
        const have = new Set(prev.stories.map((s) => s.id))
        return { ...page, top: prev.top, stories: [...prev.stories, ...page.stories.filter((s) => !have.has(s.id))] }
      })
      setMore('idle')
    } catch {
      setMore('failed') // stops here; the button is the way to try again
    }
  }, [range, nextCursor])

  // Endless scroll: load on as the end of the list comes near. Re-attached after
  // every page, because an observer only reports changes — a short page that leaves
  // the end still in sight would otherwise never ask for the next one.
  useEffect(() => {
    const end = moreRef.current
    if (!end || compact || more !== 'idle') return
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore()
      },
      { root: columnOf(end), rootMargin: '300px 0px' },
    )
    seen.observe(end)
    return () => seen.disconnect()
  }, [compact, more, loadMore])

  // Keep the reader's place for the next page they open (lib/articleRailMemory).
  useLayoutEffect(() => {
    const column = columnOf(rootRef.current)
    if (column && recalled?.scrollTop) column.scrollTop = recalled.scrollTop
  }, [recalled])
  useEffect(() => {
    if (!compact && active && data?.stories) rememberRail(data)
  }, [compact, active, data])
  useEffect(() => {
    const column = columnOf(rootRef.current)
    if (!column || !active) return
    const save = () => rememberRailScroll(column.scrollTop)
    column.addEventListener('scroll', save, { passive: true })
    return () => column.removeEventListener('scroll', save)
  }, [active])

  const changeRange = (next) => {
    setRange(next)
    // Show the skeleton instantly while the new lens loads. The old lead is kept for
    // the Paper tab, where the filter sits under it and would otherwise jump.
    setData((prev) => (prev ? { range: next, stories: null, nextCursor: null, oldLead: prev.stories ? leadOf(prev) : prev.oldLead } : null))
    setMore('idle')
  }

  return {
    stories: data?.stories ?? null, // null until the first page is in
    lead: data?.stories ? leadOf(data) : (data?.oldLead ?? null),
    range,
    changeRange,
    hasMore: nextCursor !== null,
    more,
    loadMore,
    rootRef,
    moreRef,
  }
}
