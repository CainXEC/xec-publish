// =============================================================================
//  articleLinks.js — detect links to on-site articles inside feed post content.
//  Feed posts are plain text (see feedProtocol); when an author pastes a link to
//  one of their published articles (/posts/<slug>), the feed renders a preview
//  card for it. This module is the single source of truth for what counts as an
//  article link and how to pull the slug out — shared by the server-side card
//  attach (getFeed) and the client-side optimistic hydrate (ArticleCard).
//
//  Imported archive articles (posts.legacy) live at the site root instead:
//  proofofwriting.com/<slug> (app/[slug]/page.js). Such a link only MIGHT be an
//  article — /<slug> could be a typo or any future page — so, unlike /posts/<slug>,
//  its URL is hidden from the text only once a real article has resolved
//  (articleTextWithoutLink takes the resolved card for exactly that).
// =============================================================================

import { tokenizeUrls } from '@/lib/contentLinks'

// Root paths that are pages of the site, never an archive article. Keep in step with
// the folders in app/ (tests/unit/articleLinks.test.js fails when one is missing).
const SITE_ROOT_PATHS = new Set([
  'admin', 'api', 'claim-handle', 'dashboard', 'dev', 'f', 'feed', 'live', 'login',
  'marketplace', 'notifications', 'paper', 'pocket', 'posts', 'profile', 'search', 'u',
])

// Matches an article URL whether absolute (any host) or root-relative, e.g.
//   https://www.proofofwriting.com/posts/my-slug
//   http://localhost:3000/posts/my-slug?ref=x
//   /posts/my-slug
// The slug is everything up to the next slash, whitespace, or query/hash.
const ARTICLE_LINK_RE = /(?:https?:\/\/[^\s/]+)?\/posts\/([^\s/?#]+)/i

// Like ARTICLE_LINK_RE but consumes the whole URL token (slug + any query/hash)
// so it can be spliced out of displayed post text.
const ARTICLE_LINK_STRIP_RE = /(?:https?:\/\/[^\s/]+)?\/posts\/[^\s]*/i

/** Trailing punctuation that commonly abuts a pasted URL but isn't part of the slug. */
function trimTrailingPunctuation(slug) {
  return slug.replace(/[.,;:!?)\]}'"]+$/, '')
}

/**
 * Return the first on-site article slug referenced in `content`, or null.
 * Slugs are URL-decoded to match how getPublishedPostBySlug looks them up.
 */
export function extractArticleSlug(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text) return null
  const m = ARTICLE_LINK_RE.exec(text)
  if (!m) return null
  const raw = trimTrailingPunctuation(m[1])
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/**
 * Remove the first on-site article URL from `content` for display — the feed
 * renders a preview card that is itself the link, so the raw URL is redundant.
 * Collapses the whitespace the removed token leaves behind and trims the ends.
 */
export function stripArticleLink(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text) return text
  return text
    .replace(ARTICLE_LINK_STRIP_RE, '')
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The first possible archive-article link in `content`: { slug, start, end }, or null. */
function findLegacyArticleLink(content) {
  let at = 0
  for (const tok of tokenizeUrls(content)) {
    const start = at
    at += tok.value.length
    if (tok.type !== 'link') continue // only links to our own host
    const m = /^\/([^/?#]+)\/?(?:[?#].*)?$/.exec(tok.href)
    if (!m || m[1].startsWith('@') || SITE_ROOT_PATHS.has(m[1].toLowerCase())) continue
    let slug = m[1]
    try {
      slug = decodeURIComponent(slug)
    } catch {
      /* keep it as written */
    }
    return { slug, start, end: at }
  }
  return null
}

/**
 * The article `content` links to, as { slug, legacy }, or null. A /posts/<slug> link
 * wins over a root one. `legacy: true` means "look it up among the archive articles";
 * it may well not be one.
 */
export function extractArticleRef(content) {
  const slug = extractArticleSlug(content)
  if (slug) return { slug, legacy: false }
  const link = findLegacyArticleLink(content)
  return link ? { slug: link.slug, legacy: true } : null
}

/**
 * Post text as shown beside its article card: the card is itself the link, so the raw
 * URL goes. `card` is the resolved card, or null while there is none.
 */
export function articleTextWithoutLink(content, card = null) {
  const text = typeof content === 'string' ? content : ''
  if (extractArticleSlug(text)) return stripArticleLink(text)
  if (!card?.legacy) return text
  const link = findLegacyArticleLink(text)
  if (!link) return text
  const rest = text.slice(link.end).replace(/^[^\s]+/, '') // punctuation glued to the URL
  return `${text.slice(0, link.start)}${rest}`
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
