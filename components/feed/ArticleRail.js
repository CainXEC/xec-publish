'use client'
// =============================================================================
//  ArticleRail.js — the front page rail (desktop side column, the mobile Paper
//  tab, and the narrow-desktop reflow).
//
//  ONE filtered list of every story, 25 at a time: the next page loads as you
//  near the end of the last, and the rail keeps your place while you move around
//  the site (both in useArticleRail.js). A dropdown picks the lens:
//    Most read · 24h / 7d / all time  → ranked by verified on-chain unlock
//        volume over that window; an old/legacy piece unlocked a lot right now
//        resurfaces regardless of age. #1 is the hero.
//    Latest                           → newest published first, plain
//        chronology, no read filter.
//  Beside or under it, TopicBar narrows that to a topic, or puts the reader's own
//  topics first. The slim side column puts both on one line of words.
//  The feed is social time; this rail is editorial time. Newspaper-ness comes from
//  STRUCTURE (masthead, dateline folio, a hero lead, hairline entries) — serif
//  headlines (serif = writing, mono = machinery, neon = money).
//
//  Interactions: a headline opens the story; on the home page it opens a center
//  reading pane, elsewhere it navigates. Fresh stories (<24h being read) get the
//  live dot. With no stories the rail becomes a house ad.
// =============================================================================

import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { WIDE_RAIL_MIN } from '@/components/feed/feedTheme'
import TextMenu from '@/components/feed/TextMenu'
import TopicBar from '@/components/feed/TopicBar'
import { useArticleRail } from '@/components/feed/useArticleRail'
import { DESKTOP_MIN } from '@/lib/liveRail'
import { useLiveRailOpen } from '@/lib/useLiveRailOpen'
import { articlePreview } from '@/lib/articlePreview'
import { formatReadingTimeLabel } from '@/lib/getReadingTime'
import { articleRouteFor } from '@/lib/searchResults'
import { topicLabel } from '@/lib/topics'
import { getAllArticleIntents, ARTICLE_INTENTS_EVENT } from '@/lib/translateStore'
import CopyLinkButton from '@/components/feed/CopyLinkButton'
import { FRONT_PAGE_PATH } from '@/lib/frontPageLink'
import LineIcon from '@/components/LineIcon'
import { prefetchReader } from '@/lib/readerPrefetch'

// Warm the reading pane's payload on hover/press so a click opens it instantly
// instead of showing "Turning the page…". Cheap + deduped in prefetchReader.
const warm = (slug) => ({
  onPointerEnter: () => prefetchReader(slug),
  onPointerDown: () => prefetchReader(slug),
})

// The filter lenses. `unlocksWhen` is the window a lens's unlock counts cover,
// for the count's tooltip ('' = all time); `short` is its name in the side column.
const RANGES = [
  { key: '24h', label: 'Most read · 24h', short: 'Most read 24h', unlocksWhen: ' in the last 24 hours' },
  { key: '7d', label: 'Most read · 7d', short: 'Most read 7d', unlocksWhen: ' in the last 7 days' },
  { key: 'all', label: 'Most read · all time', short: 'Most read', unlocksWhen: '' },
  { key: 'latest', label: 'Latest', short: 'Latest', unlocksWhen: '' },
]
// Opens on the newest article, not a most-read ranking — a fresh visitor's
// first view of the front page is what just got published, not what's popular.
const DEFAULT_RANGE = 'latest'
const RANGE_BY_KEY = Object.fromEntries(RANGES.map((r) => [r.key, r]))

// Live masthead dateline: the date plus a ticking clock (with seconds). Its own
// component so only this line re-renders each second, not the whole rail.
function FrontPageClock() {
  const [now, setNow] = useState(null)

  useEffect(() => {
    const prime = setTimeout(() => setNow(new Date()), 0)
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => {
      clearTimeout(prime)
      clearInterval(id)
    }
  }, [])

  if (!now) return <div className="np-date">&nbsp;</div>

  let date = ''
  let time = ''
  try {
    date = now
      .toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
      .toUpperCase()
    time = now.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    /* leave blank */
  }

  return (
    <div className="np-date">
      {date}
      {time ? (
        <>
          {date ? ' · ' : ''}
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{time}</span>
        </>
      ) : null}
    </div>
  )
}

// One count in a byline: the icon the article page uses for it, spelled out for
// the tooltip and for screen readers.
function Stat({ icon, n, noun, when = '' }) {
  const count = Number(n) || 0
  const label = `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}${when}`
  return (
    <span className="np-stat" title={label}>
      <span aria-hidden="true">
        {icon} {count.toLocaleString()}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

// Under every headline, in every lens: who wrote it, then how many unlocks,
// comments and views it has. Unlocks follow the lens (they're what it ranks by), so "Most
// read · 7d" shows the last 7 days; comments and views are always the full total.
function Byline({ story, unlocksWhen, className = '' }) {
  return (
    <span className={`np-by ${className}`}>
      <span className="np-by-name">{story.author}</span>
      <Stat icon={<LineIcon name="unlock" />} n={story.count} noun="unlock" when={unlocksWhen} />
      <Stat icon={<LineIcon name="comment" />} n={story.comments} noun="comment" />
      {story.views != null ? <Stat icon={<LineIcon name="views" />} n={story.views} noun="view" /> : null}
    </span>
  )
}

// The story's topic, where the list mixes them.
function Topic({ story, className = '' }) {
  const label = topicLabel(story.topic)
  return label ? <span className={`np-topic ${className}`}>{label}</span> : null
}

// Stands in for the opening lines of a story that has none to show, so its box
// isn't blank: how long it is and what it costs.
function storyFacts(story) {
  const facts = [formatReadingTimeLabel(story.readMinutes)]
  if (story.priceXec > 0) facts.push(`${Number(story.priceXec).toLocaleString()} XEC${story.locked ? ' to unlock' : ''}`)
  return facts.filter(Boolean).join(' · ')
}

// The first story: headline, byline, then a teaser. With a `label` it's the one in
// the big spot (`np-top`), set large on the full page and the Paper tab and small in
// the side column. `rank` is null for the top story above "Latest", which isn't part
// of the numbered list.
function Lead({ story, rank = null, label = '', now, onOpen, unlocksWhen, showTopic }) {
  const href = articleRouteFor(story.slug, story.legacy)
  const open = onOpen ? (e) => onOpen(e, story.slug) : undefined
  const preview = articlePreview(story.teaser)
  return (
    <div className={`np-lead${now ? ' now' : ''}${label ? ' np-top' : ''}${label && rank ? ' np-top-ranked' : ''}`} data-story={story.slug}>
      <Link
        className="np-lead-hl"
        href={href}
        onClick={open}
        {...(open ? warm(story.slug) : {})}
        data-no-navprogress={open ? '' : undefined}
      >
        {label ? <span className="np-top-label">{label}</span> : null}
        <span className="np-lead-hrow">
          {rank ? <span className="np-lead-n">{rank}</span> : null}
          <span className="np-serif np-lead-h">{story.title}</span>
        </span>
        {showTopic ? <Topic story={story} className="np-lead-by" /> : null}
        <Byline story={story} unlocksWhen={unlocksWhen} className="np-lead-by" />
      </Link>
      {preview || storyFacts(story) ? (
        <Link
          className="np-lead-teaser-link"
          href={href}
          onClick={open}
          {...(open ? warm(story.slug) : {})}
          data-no-navprogress={open ? '' : undefined}
        >
          <p className={`np-lead-teaser${preview ? '' : ' np-facts'}`}>{preview ?? storyFacts(story)}</p>
          {label && preview ? (
            <p className="np-top-go">
              <span>Keep reading</span>
              {storyFacts(story) ? ` · ${storyFacts(story)}` : ''}
            </p>
          ) : null}
        </Link>
      ) : null}
    </div>
  )
}

// A ranked row: rank · serif headline, with the byline and its counts stacked
// BELOW the headline instead of competing for room beside it, then the story's
// opening lines. CSS shows that preview only where the paper is wide enough for
// it (see .np-rank-teaser).
function StoryRow({ story, rank, now, onOpen, unlocksWhen, showTopic }) {
  const href = articleRouteFor(story.slug, story.legacy)
  const open = onOpen ? (e) => onOpen(e, story.slug) : undefined
  const preview = articlePreview(story.teaser)
  return (
    <Link
      className={`np-rank${now ? ' now' : ''}`}
      data-story={story.slug}
      href={href}
      onClick={open}
      {...(open ? warm(story.slug) : {})}
      data-no-navprogress={open ? '' : undefined}
    >
      <span className={`np-rank-n${rank > 99 ? ' np-rank-long' : ''}`}>{rank}</span>
      <span className="np-rank-body">
        <span className="np-serif np-rank-h">{story.title}</span>
        {showTopic ? <Topic story={story} /> : null}
        <Byline story={story} unlocksWhen={unlocksWhen} />
        <span className={`np-rank-teaser${preview ? '' : ' np-facts'}`}>{preview ?? storyFacts(story)}</span>
      </span>
    </Link>
  )
}

// Home page, desktop: the front page on its own, filling the screen, and back.
function ExpandButton({ expanded, onToggle }) {
  const action = expanded ? 'Back to the feed' : 'Expand the front page'
  return (
    <button type="button" className="np-expand" onClick={onToggle} aria-expanded={expanded} aria-label={action} title={action}>
      <span className="np-expand-word">{expanded ? 'Back to feed' : 'Expand'}</span>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={expanded ? 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7' : 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7'} />
      </svg>
    </button>
  )
}

export default function ArticleRail({
  minWidth = WIDE_RAIL_MIN,
  // With the live rail closed there's room for the front page at a narrower
  // width than `minWidth`. Set on pages whose top bar carries the live pill.
  closedMinWidth = null,
  currentSlug = null,
  onOpenStory = null,
  // 'rail' = the desktop side column (≥ minWidth); also the mobile Paper tab
  // (rendered with minWidth=0 so it's always active + full width). 'top' = the
  // compact reflow in the 1100–1279 band while the live rail is open: neither the
  // side column nor the mobile Paper tab, so the front page would otherwise vanish.
  variant = 'rail',
  // Home page only: whether the front page is filling the screen, and the button's
  // action (no button without it). See useWideFrontPage.js.
  expanded = false,
  onToggleExpanded = null,
  // The Paper tab: a whole page to itself, so the top story is set large, with the
  // filter under it beside the list it controls.
  roomy = false,
}) {
  // The front page only fetches where it can actually show — the rail above its
  // breakpoint, the compact reflow in the gap band below it.
  const [active, setActive] = useState(false)
  const liveRailOpen = useLiveRailOpen()
  const {
    stories: loaded, lead: leadRaw, range, changeRange, topic, changeTopic, favorites,
    hasMore, more, loadMore, rootRef, moreRef,
  } = useArticleRail({ active, compact: variant === 'top', defaultRange: DEFAULT_RANGE })
  // Filling the screen, it has the whole desktop width to itself.
  const railMin = expanded ? DESKTOP_MIN : closedMinWidth != null && !liveRailOpen ? closedMinWidth : minWidth

  useEffect(() => {
    // Live rail closed → railMin is 1100, so 'top' asks for an empty range and
    // never matches: the side column already covers the whole band.
    const query =
      variant === 'top'
        ? `(min-width: ${DESKTOP_MIN}px) and (max-width: ${railMin - 1}px)`
        : `(min-width: ${railMin}px)`
    const mq = window.matchMedia(query)
    const update = () => setActive(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [railMin, variant])

  // On an article page, mark the story being read wherever it appears.
  const isNow = (s) => Boolean(currentSlug) && s.slug === currentSlug

  // Home page: stories open in the center reading pane instead of navigating.
  // Modifier clicks (new tab, etc.) fall through to the real /posts/… URL.
  const interceptOpen = onOpenStory
    ? (e, slug) => {
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return
        e.preventDefault()
        onOpenStory(slug)
      }
    : null

  // An article you've translated stays translated for you here too: show its
  // stored translated title in the rail. Read on mount and kept live.
  const [titleOverrides, setTitleOverrides] = useState({})
  useEffect(() => {
    const sync = () => setTitleOverrides(getAllArticleIntents())
    sync()
    window.addEventListener(ARTICLE_INTENTS_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(ARTICLE_INTENTS_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const withTitle = (s) => {
    const t = s && titleOverrides[s.slug]?.title
    return t ? { ...s, title: t } : s
  }

  const lead = leadRaw ? { ...leadRaw, story: withTitle(leadRaw.story) } : null
  // The numbered list. The top story above "Latest" isn't repeated in it.
  const stories = (loaded ?? []).map(withTitle).filter((s) => !lead || lead.ranked || s.id !== lead.story.id)
  const unlocksWhen = RANGE_BY_KEY[range]?.unlocksWhen ?? ''
  const topicName = topicLabel(topic) // null on "All" and "For you"

  const rangeOptions = RANGES.map((r) => (
    <option key={r.key} value={r.key}>
      {r.label}
    </option>
  ))
  const Filter = (
    <select className="np-filter" value={range} onChange={(e) => changeRange(e.target.value)} aria-label="Front page filter">
      {rangeOptions}
    </select>
  )

  // The side column has room for one line: the sort menu joins the topics on it.
  const slim = variant === 'rail' && !roomy && !expanded
  const sortMenu = slim ? (
    <TextMenu name="Front page filter" label={RANGE_BY_KEY[range]?.short} value={range} onChange={changeRange} className="np-sort">
      {rangeOptions}
    </TextMenu>
  ) : null
  const Topics = <TopicBar topic={topic} favorites={favorites} onPick={changeTopic} sort={sortMenu} />

  // The end of the list: loads itself as it comes into view. It's a real button,
  // so it still works if that doesn't fire, or to retry after a failed load.
  const LoadMore = hasMore ? (
    <div className="np-next" ref={moreRef}>
      {more === 'loading' ? (
        <span>Loading more…</span>
      ) : (
        <button type="button" onClick={() => void loadMore()}>
          {more === 'failed' ? 'Couldn’t load more. Try again' : 'Load more'}
        </button>
      )}
    </div>
  ) : null

  const onOpen = variant === 'top' ? null : interceptOpen
  const Top = lead ? (
    <Lead
      story={lead.story}
      rank={lead.ranked ? 1 : null}
      label={lead.label}
      now={isNow(lead.story)}
      onOpen={onOpen}
      unlocksWhen={unlocksWhen}
      showTopic={!topicName}
    />
  ) : null

  // The list under the lead. `compact` (the narrow reflow) shows a few rows then tucks
  // the rest behind a native <details> so it doesn't run long above the feed.
  const renderList = ({ compact = false } = {}) => {
    const first = lead ? null : stories[0]
    const rest = lead && !lead.ranked ? stories : stories.slice(1)
    const from = lead && !lead.ranked ? 1 : 2
    const visibleRest = compact ? rest.slice(0, 5) : rest
    const hiddenRest = compact ? rest.slice(5) : []
    // "For you": where the reader's own topics end.
    const others = stories.some((s) => s.featured) ? rest.find((s) => !s.featured)?.id : null
    const row = (s, i) => (
      <Fragment key={s.id}>
        {s.id === others ? <div className="np-sec np-others">Everything else</div> : null}
        <StoryRow
          story={s}
          rank={i + from}
          now={isNow(s)}
          onOpen={onOpen}
          unlocksWhen={unlocksWhen}
          showTopic={!topicName}
        />
      </Fragment>
    )
    return (
      <>
        {first ? (
          <Lead story={first} rank={1} now={isNow(first)} onOpen={onOpen} unlocksWhen={unlocksWhen} showTopic={!topicName} />
        ) : null}
        {visibleRest.map(row)}
        {hiddenRest.length > 0 ? (
          <details className="np-more">
            <summary className="np-sec np-more-sum">
              More stories <span className="np-more-n">(+{hiddenRest.length})</span>
            </summary>
            <div className="np-more-body">
              {hiddenRest.map((s, i) => row(s, i + visibleRest.length))}
              {LoadMore}
            </div>
          </details>
        ) : (
          LoadMore
        )}
      </>
    )
  }

  const emptyNote = range === 'latest'
    ? `No stories${topicName ? ` in ${topicName}` : ''} yet.`
    : `Nothing ${topicName ? `in ${topicName} ` : ''}unlocked in this window yet. Try “all time” or “Latest”.`

  const note = loaded === null ? 'Setting the type…' : stories.length === 0 && !lead ? emptyNote : null
  const list = note ? <p className="np-empty">{note}</p> : renderList({ compact: variant === 'top' })

  const expandButton = onToggleExpanded ? <ExpandButton expanded={expanded} onToggle={onToggleExpanded} /> : null

  if (variant === 'top') {
    return (
      <div className="npaper npaper-top" ref={rootRef}>
        <div className="np-head">
          <div className="np-mast">The front page</div>
          {expandButton}
        </div>
        <div className="np-filterbar">{Filter}</div>
        {Topics}
        {note ? null : Top}
        {list}
        <div className="np-foot">
          <Link href="/dashboard">Write and Publish for 1,000 XEC</Link>
        </div>
      </div>
    )
  }

  return (
    <div className={`npaper${roomy ? ' npaper-roomy' : ''}`} ref={rootRef}>
      <div className="np-head">
        {/* Two halves when it fills the screen: the second sits over the last column. */}
        <div className="np-head-l">
          <div className="np-mast">The front page</div>
          <FrontPageClock />
          {expanded ? <CopyLinkButton path={FRONT_PAGE_PATH} /> : null}
        </div>
        <div className="np-head-r">
          {roomy || slim ? null : <div className="np-filterbar">{Filter}</div>}
          {expandButton}
        </div>
        {roomy ? null : Topics}
      </div>
      {roomy ? (
        <>
          {Top}
          <div className="np-filterbar">{Filter}</div>
          {Topics}
        </>
      ) : null}
      <div className="np-list">
        {roomy || note ? null : Top}
        {list}
      </div>
      <div className="np-foot">
        <Link href="/dashboard">Write and Publish for 1,000 XEC</Link>
      </div>
    </div>
  )
}
