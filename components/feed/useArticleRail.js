'use client'
// =============================================================================
//  useArticleRail — the front page's stories: which lens, how many so far, and
//  getting the next page. ArticleRail.js draws them.
//
//  A lens is a sort (`range`) and a topic together. Until the reader taps a topic
//  they get "For you" if they have favorite topics (lib/favoriteTopics), else
//  everything.
//
//  Attach `rootRef` to the rail and `moreRef` to whatever sits at the end of the
//  list while there's more; the next page loads as that comes into view.
//  `compact` is the short front page above the feed: it only loads more when
//  asked, since growing by itself would push the feed away for good.
// =============================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RAIL_CHANGED, recallRail, rememberRail, rememberRailScroll } from '@/lib/articleRailMemory'
import { favoriteTopicsVersion, keepFavoriteTopics, useFavoriteTopics } from '@/lib/favoriteTopics'
import { ALL_TOPICS, FOR_YOU, topicLabel } from '@/lib/topics'

const REFRESH_MS = 5 * 60_000 // publishes are rare; the ticker announces them live

// On a desktop the front page scrolls in its own column; on the Paper tab it's the
// page itself that scrolls, and this is null.
const columnOf = (el) => el?.closest('.feed-paper,.art-paper') ?? null
const isAtTop = (column) => (column ? column.scrollTop : window.scrollY) < 40

/** `lens` is the query string that asks for it: "range=latest&topic=life". */
async function fetchStories(lens, cursor = null) {
  const at = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
  const res = await fetch(`/api/articles/rail?${lens}${at}`, { cache: 'no-store' })
  const j = await res.json()
  if (!j.ok) throw new Error(j.error || 'Failed to load articles')
  return {
    lens, stories: j.stories, nextCursor: j.nextCursor ?? null, pagedOn: cursor !== null, top: j.top ?? null,
    favorites: j.favorites ?? null,
  }
}

const RANKED = {
  '24h': 'Most unlocked in 24 hours',
  '7d': 'Most unlocked in 7 days',
  all: 'Most unlocked of all time',
}

/** The story for the big spot: above "Latest" it's the top story an admin
 *  picked, if any (and if it's on the topic being read); on a most-read list, or a
 *  topic without the top story, it's simply #1. */
function leadOf({ range, topic, top, stories }) {
  if (range === 'latest' && top) return { story: top, ranked: false, label: 'Top story' }
  if (!stories[0]) return null
  const on = topicLabel(topic)
  if (range === 'latest') return on ? { story: stories[0], ranked: true, label: `Newest in ${on}` } : null
  const where = on ? ` in ${on}` : stories[0].featured ? ' in your topics' : ''
  return { story: stories[0], ranked: true, label: `${RANKED[range]}${where}` }
}

export function useArticleRail({ active, compact, defaultRange }) {
  // Only the one main list keeps its place; the compact reflow always starts over.
  const [recalled] = useState(() => (compact ? null : recallRail()))
  // The last list to load: { lens, range, topic, picked, stories, nextCursor, pagedOn:
  // loaded past page one? }. While another lens loads, it's still the old one.
  const [data, setData] = useState(recalled)
  const [range, setRange] = useState(recalled?.range ?? defaultRange)
  const favorites = useFavoriteTopics()
  const [picked, setPicked] = useState(recalled?.picked ?? null) // null = "For you"
  const topic = picked ?? (favorites.length ? FOR_YOU : ALL_TOPICS)
  const lens =
    `range=${range}` +
    (topic === ALL_TOPICS ? '' : `&topic=${topic}`) +
    (topic === FOR_YOU ? `&likes=${favorites.join()}` : '')
  const current = data?.lens === lens ? data : null
  const [more, setMore] = useState('idle') // the next page: idle | loading | failed
  const rootRef = useRef(null)
  const moreRef = useRef(null)

  // Page one, then again every few minutes. That puts the list back to its first
  // page, so once a reader has scrolled on to later ones it waits until they're
  // back at the top — never pulling the list out from under them.
  const pagedOnRef = useRef(false)
  useEffect(() => {
    pagedOnRef.current = current?.pagedOn === true
  }, [current])
  useEffect(() => {
    if (!active) return
    let alive = true
    const midList = () => pagedOnRef.current && !isAtTop(columnOf(rootRef.current))
    const load = async () => {
      if (midList()) return
      const version = favoriteTopicsVersion()
      try {
        const page = await fetchStories(lens)
        if (!alive) return
        // Topics picked on another device. If that changes the lens, this runs again.
        if (page.favorites && version === favoriteTopicsVersion()) keepFavoriteTopics(page.favorites)
        if (!midList()) setData({ ...page, range, topic, picked })
      } catch {
        /* the rail just stays as it was */
      }
    }
    // Coming back to a long list: give the browser a moment to scroll back to
    // where the reader was before asking whether they're at the top.
    const first = setTimeout(load, pagedOnRef.current ? 1500 : 0)
    const id = setInterval(load, REFRESH_MS)
    window.addEventListener(RAIL_CHANGED, load)
    return () => {
      alive = false
      clearTimeout(first)
      clearInterval(id)
      window.removeEventListener(RAIL_CHANGED, load)
    }
  }, [active, lens, range, topic, picked])

  // The next page, added to the end. Dropped if the list has moved on (another
  // lens, or a refresh back to page one) while it was loading.
  const nextCursor = current?.nextCursor ?? null
  const loadMore = useCallback(async () => {
    if (!nextCursor) return
    setMore('loading')
    try {
      const page = await fetchStories(lens, nextCursor)
      setData((prev) => {
        if (prev?.lens !== lens || prev.nextCursor !== nextCursor) return prev
        const have = new Set(prev.stories.map((s) => s.id))
        return {
          ...prev,
          nextCursor: page.nextCursor,
          pagedOn: true,
          stories: [...prev.stories, ...page.stories.filter((s) => !have.has(s.id))],
        }
      })
      setMore('idle')
    } catch {
      setMore('failed') // stops here; the button is the way to try again
    }
  }, [lens, nextCursor])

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
    setMore('idle')
  }
  const changeTopic = (next) => {
    setPicked(next === FOR_YOU ? null : next)
    setMore('idle')
  }

  return {
    stories: current?.stories ?? null, // null until the first page is in
    // While another lens loads, the old lead is kept for the Paper tab, where the
    // filters sit under it and would otherwise jump.
    lead: data ? leadOf(data) : null,
    range,
    changeRange,
    topic,
    changeTopic,
    favorites,
    hasMore: nextCursor !== null,
    more,
    loadMore,
    rootRef,
    moreRef,
  }
}
