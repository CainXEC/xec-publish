// =============================================================================
//  egiftLinks.js — detect an eGift link (egift.cash: XEC wrapped into a link) in
//  plain text so it can render as a card with that gift's own preview picture.
//
//    https://egift.cash/terminal/#1.92.<secret>.terminal.<message>…
//                       design^   ^everything after "#" is the KEY TO THE MONEY
//
//  The part after "#" never reaches egift.cash's server, and it must not be
//  altered here by a single character: a damaged link is a lost gift. So the card
//  links to the exact link the author pasted, Translate never gets to retype it
//  (shieldEgiftLinks), and short previews and share cards — which only have room
//  for a piece of it, or would copy it into a URL — say "🎁 eGift" instead
//  (labelEgiftLinks).
//
//  Same surfaces and the same "first link becomes the card" rule as lib/xLinks,
//  but no surcharge: it's one small picture, not a player or a post. A link with
//  no gift in it (egift.cash, egift.cash/terminal/) is just an ordinary
//  whitelisted link (lib/contentLinks EXTERNAL_LINK_DOMAINS).
// =============================================================================

// Start, whitespace, or an opening bracket/quote (">" for a link in HTML), so a
// link buried inside another site's URL never counts. Captured, not a
// lookbehind, so older Safari can parse it.
const LEFT = '(^|[\\s(\\[{<>"\'«])'
// Version, options, secret, design, then up to a dozen optional parts — all
// base64url, so a sentence's closing punctuation is never swallowed.
const KEY = '\\d{1,3}(?:\\.[A-Za-z0-9_-]+){3,16}'
const GIFT =
  `${LEFT}(?:https?:\\/\\/)?(?:www\\.)?egift\\.cash\\/(?:([a-z0-9-]{1,40})\\/?)?(?:\\?[^\\s#]*)?#(${KEY})`

const FIRST_GIFT_RE = new RegExp(GIFT, 'i')
const ALL_GIFTS_RE = new RegExp(GIFT, 'gi')
const DESIGN_RE = /^[a-z0-9-]{1,40}$/

const hrefOf = (design, key) => `https://egift.cash/${design ? `${design.toLowerCase()}/` : ''}#${key}`

/** The first gift link in `content`, as a full https URL, or null. */
export function extractEgiftHref(content) {
  const m = typeof content === 'string' ? FIRST_GIFT_RE.exec(content) : null
  return m ? hrefOf(m[2], m[3]) : null
}

/** The gift link a feed post / comment should show as a card, or null. */
export function egiftHrefForPost(post) {
  return post && !post.deleted ? extractEgiftHref(post.content) : null
}

/** Which design a gift link uses ("terminal") — names its preview picture. */
export function egiftDesign(href) {
  const m = typeof href === 'string' ? FIRST_GIFT_RE.exec(href) : null
  if (!m) return null
  const design = m[2]?.toLowerCase() ?? m[3].split('.')[3]
  return DESIGN_RE.test(design) ? design : null
}

/**
 * Remove the first gift link from `content`: the card is the link. Tidies the
 * whitespace left behind unless `tidy: false` (a text node in the middle of
 * article HTML — see stripXPostLink).
 */
export function stripEgiftLink(content, { tidy = true } = {}) {
  const text = typeof content === 'string' ? content : ''
  const removed = text.replace(FIRST_GIFT_RE, '$1')
  if (!tidy || removed === text) return removed
  return removed
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** `content` with every gift link shown as "🎁 eGift", for previews and share cards. */
export function labelEgiftLinks(content) {
  return typeof content === 'string' ? content.replace(ALL_GIFTS_RE, '$1🎁 eGift') : ''
}

/** A gift link as shown inline ("egift.cash/terminal"), or null for any other link. */
export function egiftLinkLabel(href) {
  const design = egiftDesign(href)
  return design ? `egift.cash/${design}` : null
}

/**
 * Swap every gift link for a short stand-in URL before text goes to a
 * translation model, and put the originals back afterwards, so the model never
 * has to copy out a key.
 *
 * @returns {{ text: string, restore: (out: string) => string }}
 */
export function shieldEgiftLinks(content) {
  const links = []
  const text = content.replace(ALL_GIFTS_RE, (match, left) => {
    links.push(match.slice(left.length))
    return `${left}https://egift.cash/${links.length}`
  })
  const restore = (out) =>
    links.length
      ? out.replace(/https:\/\/egift\.cash\/(\d+)(?!\d)/g, (m, n) => links[n - 1] ?? m)
      : out
  return { text, restore }
}
