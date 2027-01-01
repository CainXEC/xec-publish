'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { extractArticleRef } from '@/lib/articleLinks'
import { articlePreview } from '@/lib/articlePreview'
import { formatReadingTimeLabel } from '@/lib/getReadingTime'

// Longer teasers are clamped inside the card; the full article is one tap away.
const TEASER_CLAMP_CHARS = 160

function priceLabel(priceXec) {
  const n = Number(priceXec)
  if (!Number.isFinite(n) || n <= 0) return 'Free'
  return `${n.toLocaleString()} XEC`
}

/**
 * The article card for a post. A server-resolved `card` is used as is; for a
 * just-posted (optimistic) entry that only carries the raw text, the article is found
 * from `content` and hydrated from /api/feed/article-card. Null until (and unless) a
 * real published article resolves. A hook so the post can also hide the link's raw URL
 * once its card is there (articleTextWithoutLink).
 */
export function useArticleCard(card = null, content = '') {
  // A server-decorated post carries `card`; a just-posted (optimistic) one only
  // has the raw text, so we hydrate from the slug. Deriving `resolved` from the
  // prop (rather than mirroring it into state) keeps the only setState in the
  // async fetch callback.
  const [fetched, setFetched] = useState(null)

  useEffect(() => {
    if (card) return
    const ref = extractArticleRef(content)
    if (!ref) return
    let alive = true
    fetch(`/api/feed/article-card?slug=${encodeURIComponent(ref.slug)}${ref.legacy ? '&legacy=1' : ''}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive && j?.ok && j.card) setFetched(j.card)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [card, content])

  return card ?? fetched
}

// The headline and opening lines set like the front page, with no box around them.
// `sharedBy` is who posted it, so the writer is only named when it's someone else.
function Story({ card, sharedBy }) {
  const preview = articlePreview(card.teaser)
  const facts = [
    card.author && `@${card.author}`.toLowerCase() !== String(sharedBy ?? '').toLowerCase() ? `by @${card.author}` : null,
    formatReadingTimeLabel(card.readingTimeMinutes),
  ].filter(Boolean)
  return (
    <Link href={card.href ?? `/posts/${card.slug}`} className="storypost">
      <span className="storypost-title">{card.title || 'Read the article'}</span>
      {preview ? <span className="storypost-teaser">{preview}</span> : null}
      <span className="storypost-meta">
        <span className="storypost-go">{preview ? 'Keep reading' : 'Read the story'}</span>
        {facts.map((f) => ` · ${f}`).join('')} · {priceLabel(card.priceXec)}
      </span>
    </Link>
  )
}

/**
 * A compact preview card for an on-site article linked from a feed post. Pass the
 * resolved `card`, or the post's `content` to have it looked up (useArticleCard).
 * `story` is for a post's own article: the story itself, not a card about it.
 */
export default function ArticleCard({ card = null, content = '', story = false, sharedBy = '' }) {
  const resolved = useArticleCard(card, content)
  if (!resolved) return null
  if (story) return <Story card={resolved} sharedBy={sharedBy} />

  const readingLabel = formatReadingTimeLabel(resolved.readingTimeMinutes)
  const infoParts = [
    resolved.author ? `@${resolved.author}` : null,
    readingLabel,
  ].filter(Boolean)

  return (
    <Link href={resolved.href ?? `/posts/${resolved.slug}`} className="artcard">
      <span className="artcard-tag">Article</span>
      <span className="artcard-title">{resolved.title || 'Read the article'}</span>
      {resolved.teaser ? (
        <span className="artcard-teaser">
          {resolved.teaser.length > TEASER_CLAMP_CHARS
            ? `${resolved.teaser.slice(0, TEASER_CLAMP_CHARS).trimEnd()}…`
            : resolved.teaser}
        </span>
      ) : null}
      <span className="artcard-meta">
        {infoParts.length > 0 ? `${infoParts.join(' · ')} · ` : ''}
        <span className="artcard-price">{priceLabel(resolved.priceXec)}</span>
      </span>
    </Link>
  )
}
