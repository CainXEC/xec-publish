'use client'
// =============================================================================
//  MoreStories.js — somewhere to go after an article, paid for or not.
//
//  Sits at the very end of both article views (the article page and the reading
//  pane): more from the same writer, then stories from other people. Fails to
//  nothing: an article without it is simply an article.
//
//  `onOpenStory` opens the story in the reading pane instead of leaving the page.
//  Styles are .keep-* in articleTheme.js, which both views load.
// =============================================================================

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { articleRouteFor } from '@/lib/searchResults'
import { formatReadingTimeLabel } from '@/lib/getReadingTime'
import { prefetchReader } from '@/lib/readerPrefetch'

function Story({ story, showAuthor, onOpenStory }) {
  // One short line, so it fits a narrow column. A zero says nothing useful about
  // a story, so it isn't shown.
  const facts = [
    showAuthor ? story.author : null,
    formatReadingTimeLabel(story.readMinutes),
    story.count > 0
      ? `${story.count.toLocaleString('en-US')} unlock${story.count === 1 ? '' : 's'}`
      : null,
  ].filter(Boolean)
  const warm = onOpenStory ? () => prefetchReader(story.slug) : undefined
  const open = onOpenStory
    ? (e) => {
        // Modifier clicks (new tab, etc.) fall through to the story's own page.
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        onOpenStory(story.slug)
      }
    : undefined
  return (
    <li>
      <Link
        className="keep-story"
        href={articleRouteFor(story.slug, story.legacy)}
        onClick={open}
        onPointerEnter={warm}
        onPointerDown={warm}
        data-no-navprogress={open ? '' : undefined}
      >
        <span className="keep-title">{story.title}</span>
        {facts.length > 0 ? <span className="keep-facts">{facts.join(' · ')}</span> : null}
      </Link>
    </li>
  )
}

function List({ heading, stories, ...rest }) {
  if (stories.length === 0) return null
  return (
    <section className="keep-group">
      <h2 className="keep-head">{heading}</h2>
      <ul className="keep-list">
        {stories.map((s) => (
          <Story key={s.id} story={s} {...rest} />
        ))}
      </ul>
    </section>
  )
}

export default function MoreStories({ postId, onOpenStory = null }) {
  const [more, setMore] = useState(null)

  useEffect(() => {
    if (!postId) return undefined
    let alive = true
    fetch(`/api/articles/more?post=${encodeURIComponent(postId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.ok) setMore({ postId, author: j.author, others: j.others })
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [postId])

  if (!more || more.postId !== postId || more.author.length + more.others.length === 0) return null
  return (
    <aside className="keep" aria-label="More stories">
      <List
        heading={`More from ${more.author[0]?.author}`}
        stories={more.author}
        onOpenStory={onOpenStory}
      />
      <List
        heading={more.author.length > 0 ? 'From other writers' : 'More stories'}
        stories={more.others}
        showAuthor
        onOpenStory={onOpenStory}
      />
    </aside>
  )
}
