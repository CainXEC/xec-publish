import { articleRouteFor } from '@/lib/searchResults'

/** The posts columns a feed article card needs (plus `legacy`, to match the link). */
export const ARTICLE_CARD_COLUMNS =
  'slug, title, teaser, price_xec, reading_time_minutes, author_id, legacy, authors(username)'

/**
 * A posts row → the shallow preview card the feed renders for a linked article.
 * Shared by getFeed and /api/feed/article-card so the two can't drift.
 *
 * The byline follows the author's CURRENT handle (accounts.display_handle), not the
 * frozen authors.username — otherwise an author who has since rebound their handle
 * (e.g. @founder -> @beep) keeps showing the old name. This is the same live source
 * the article page uses; username is only the fallback for authors who never bound one.
 *
 * @param {object} row        a posts row with ARTICLE_CARD_COLUMNS
 * @param {object} handleMap  displayHandlesByAuthorId result
 */
export function articleCardFromRow(row, handleMap) {
  const author = Array.isArray(row.authors) ? row.authors[0] : row.authors
  const legacy = row.legacy === true
  return {
    slug: row.slug,
    legacy,
    href: articleRouteFor(row.slug, legacy),
    title: row.title ?? '',
    teaser: row.teaser ?? '',
    priceXec: row.price_xec ?? null,
    readingTimeMinutes: row.reading_time_minutes ?? null,
    author: handleMap[row.author_id]?.handle ?? author?.username ?? null,
  }
}
