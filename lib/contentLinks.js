// =============================================================================
//  contentLinks.js — the ONE policy for links inside user-authored content
//  (feed posts + article bodies). The rule the platform enforces:
//
//    Only these kinds of link are "live"; everything else is inert text.
//      1. on-site article       /posts/<slug>
//      2. on-site feed post      /feed/<txid>
//      3. @handle mention        -> /@handle
//      4. a URL to a WHITELISTED external domain (EXTERNAL_LINK_DOMAINS below —
//         X/Twitter, e.cash + subdomains, cashtab.com, …) -> opens in a NEW TAB
//         (outbound, no embed)
//
//  Articles alone may also link to any other site, through a "you're leaving"
//  page: see lib/outboundLinks.js.
//
//  Feed posts are plain text, so this module exposes pure detectors/tokenizers
//  the feed renderer + getFeed decorators share. Article bodies are HTML; the
//  publish-time transform (lib/articleBodyLinks.js) reuses the same detectors so
//  feed and articles can never drift on what counts as a live link.
// =============================================================================

// Hosts we treat as "us" when an absolute URL is pasted. Root-relative links are
// always on-site; an absolute link to any OTHER host is external (inert).
export const POW_HOSTS = new Set(['proofofwriting.com', 'www.proofofwriting.com'])

/**
 * A byline identity → its on-site profile path, or null if it isn't linkable.
 * "@handle" → /@handle; a raw 42-char eCash address (with or without the
 * "ecash:" prefix) → /@<address> (the profile route resolves either, via
 * resolveProfileByIdentifier). Placeholder bylines (Anonymous, a [deleted]
 * tombstone) and partial addresses return null. The single home for a rule
 * that was inline-copied in ArticleComments.js and app/api/activity/route.ts.
 */
export function profileHrefForIdentity(identity) {
  const id = String(identity ?? '').trim()
  if (!id || id === 'Anonymous' || id === '[deleted]') return null
  if (id.startsWith('@')) return `/@${encodeURIComponent(id.slice(1))}`
  const bare = id.toLowerCase().replace(/^ecash:/, '')
  return /^[a-z0-9]{42}$/.test(bare) ? `/@${bare}` : null
}

// A handle is 1–15 chars of [A-Za-z0-9_] (mirrors HANDLE_RE in lib/handleSkeleton).
// A BARE eCash address (no "ecash:" prefix) mention is exactly 42 chars of
// [a-z0-9] — the same "looks like an address" convention used elsewhere
// (components/ArticleComments.js, app/api/activity/route.ts profileHref) for
// crediting a wallet that has no handle, e.g. "@qqfmw…4uh". Tried FIRST (with a
// following-boundary check) so it wins over the 15-char handle cap: without this,
// a 42-char address mention got TRUNCATED to its first 15 chars — a garbage
// "handle" that resolves nowhere and 404s — instead of linking to the real
// address profile /@qqfmw…4uh (which DOES resolve, via the address path in
// resolveProfileByIdentifier).
const HANDLE_CHARS = 'A-Za-z0-9_'
const HANDLE_MAX = 15
const ADDRESS_LEN = 42
const MENTION_SOURCE =
  `@[a-z0-9]{${ADDRESS_LEN}}(?![${HANDLE_CHARS}])|@[${HANDLE_CHARS}]{1,${HANDLE_MAX}}`
const BOUNDARY_BEFORE = new RegExp(`[${HANDLE_CHARS}@./]`)

function mentionBoundaryOk(prevChar) {
  return !prevChar || !BOUNDARY_BEFORE.test(prevChar)
}

/**
 * Split plain text into an ordered list of tokens:
 *   { type: 'text', value }            — literal text (rendered as-is / inert)
 *   { type: 'mention', handle, value } — an @handle mention (-> /@handle)
 * A run with no mentions yields a single text token. Used by the feed renderer
 * (to build inline mention links) and the article transform (to wrap text nodes).
 */
export function tokenizeMentions(text) {
  const src = typeof text === 'string' ? text : ''
  const tokens = []
  if (!src) return tokens
  const re = new RegExp(MENTION_SOURCE, 'g')
  let last = 0
  let m
  while ((m = re.exec(src))) {
    const start = m.index
    // Glued to a word/path char → not a mention; leave it in the text run.
    if (!mentionBoundaryOk(src[start - 1])) continue
    if (start > last) tokens.push({ type: 'text', value: src.slice(last, start) })
    tokens.push({ type: 'mention', handle: m[0].slice(1), value: m[0] })
    last = start + m[0].length
  }
  if (last < src.length) tokens.push({ type: 'text', value: src.slice(last) })
  return tokens
}

/** A mention as shown on screen: "@alice" in full, a 42-char address shortened. */
export function mentionLabel(handle) {
  const h = String(handle ?? '')
  return h.length === ADDRESS_LEN ? `@${h.slice(0, 8)}…${h.slice(-4)}` : `@${h}`
}

const ADDRESS_MENTION_RE = new RegExp(`@([a-z0-9]{${ADDRESS_LEN}})(?![${HANDLE_CHARS}])`, 'g')
// A mention or URL running up to the end of the text.
const OPEN_LINK_RE = /(?:@|https?:\/\/)\S*$/

/**
 * Cut `text` to about `max` characters for a preview, counting an address mention
 * at the length it's shown (see mentionLabel), not its full 43. A mention or URL the cut
 * would land inside is dropped whole: half of one still looks like a link, but
 * leads to the wrong page.
 */
export function clampBody(text, max) {
  const src = typeof text === 'string' ? text : ''
  let end = max
  for (const m of src.matchAll(ADDRESS_MENTION_RE)) {
    if (m.index >= end) break
    end += m[0].length - mentionLabel(m[1]).length
  }
  if (src.length <= end) return src
  let head = src.slice(0, end)
  if (/\S/.test(src[end])) head = head.replace(OPEN_LINK_RE, '') || head
  return `${head.trimEnd()}…`
}

// ---- on-site feed-post links (mirrors the article-link detectors) -----------
// A feed post URL carries a 64-hex txid: /feed/<txid>, absolute (any host) or
// root-relative, with optional query/hash.
const FEED_LINK_RE = /(?:https?:\/\/[^\s/]+)?\/feed\/([0-9a-f]{64})/i
const FEED_LINK_STRIP_RE = /(?:https?:\/\/[^\s/]+)?\/feed\/[0-9a-f]{64}[^\s]*/i

/** The first on-site feed-post txid referenced in `content`, lowercased, or null. */
export function extractFeedPostTxid(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text) return null
  const m = FEED_LINK_RE.exec(text)
  return m ? m[1].toLowerCase() : null
}

/**
 * Remove the first on-site feed-post URL from `content` for display — the feed
 * renders a quoted embed that is itself the link, so the raw URL is redundant.
 * Collapses the whitespace the removed token leaves behind and trims the ends.
 */
export function stripFeedPostLink(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text) return text
  return text
    .replace(FEED_LINK_STRIP_RE, '')
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---- article-body anchor policy --------------------------------------------
// Given a raw href, return the normalized on-site PATH if it points at one of
// the three live kinds (article / feed post / profile), else null (external ⇒
// the anchor is unwrapped to plain text at publish time).
const LIVE_PATH_RE = /^\/(?:posts|feed|profile|a)\/[^\s]|^\/@[^\s/]/i
// Legacy root permalink (see app/[slug]/page.js): imported archive posts with
// legacy=true keep their ORIGINAL URL at bare "/<slug>" (e.g. /26, /1, /00) —
// one path segment, no further nesting. Without this, a link to one of those
// (which the editor happily auto-links while composing) fails re-validation
// here and silently loses its href at read time (see sanitizePostBodyHtml),
// rendering as inert text with no visible reason why.
const LEGACY_SLUG_RE = /^\/[^\s/?#]+(?:[?#][^\s]*)?$/

// The "you're leaving" page (lib/outboundLinks). It only ever gets there from a
// link WE built, so a hand-written /out address is not a live on-site link:
// otherwise the feed could reach any site through it.
const OUT_PAGE_RE = /^\/out(?:[/?#]|$)/i

export function powInternalHref(rawHref) {
  const href = String(rawHref ?? '').trim()
  if (!href) return null
  let path
  if (href.startsWith('/')) {
    path = href
  } else {
    let u
    try {
      u = new URL(href)
    } catch {
      return null
    }
    if (!POW_HOSTS.has(u.hostname.toLowerCase())) return null
    path = `${u.pathname}${u.search}${u.hash}`
  }
  if (OUT_PAGE_RE.test(path)) return null
  return LIVE_PATH_RE.test(path) || LEGACY_SLUG_RE.test(path) ? path : null
}

// ---- inline same-site URL links (plain-text surfaces: feed + comments) ------
// A pasted absolute URL to one of OUR hosts becomes a live internal link to its
// relative path; any other URL is left as inert text (the platform surfaces no
// external links). The emitted href is always root-relative, so it's XSS-safe as
// an internal <Link> target. Sentence/markup punctuation is almost never part of
// the URL itself, so it's trimmed off the tail.
const URL_TRAILING_RE = /[.,;:!?)\]}'"»]+$/

/**
 * The on-site relative path (pathname+search+hash) for an absolute URL whose host
 * is one of ours, else null (external, non-http, or unparseable). Never returns
 * anything that isn't root-relative — callers use it directly as an internal href.
 */
export function powUrlToPath(rawUrl) {
  let u
  try {
    u = new URL(String(rawUrl ?? ''))
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!POW_HOSTS.has(u.hostname.toLowerCase())) return null
  const path = `${u.pathname}${u.search}${u.hash}`
  return path.startsWith('/') && !OUT_PAGE_RE.test(path) ? path : null
}

// THE WHITELIST. A pasted URL to one of these registrable domains — the domain
// itself OR any subdomain — becomes a clickable link that OPENS IN A NEW TAB (no
// embed — the page isn't pulled in). Every OTHER external URL stays inert text,
// per the on-site-links-only policy. To allow another site, add its domain here
// (this is the ONE place); the subdomain rule means you list "e.cash", not each
// of explorer./avalanche./… Keep entries to sites the platform trusts to link out.
export const EXTERNAL_LINK_DOMAINS = [
  'x.com', // X / Twitter — a tweet opens in a new tab (covers www/mobile/m.x.com)
  'twitter.com', // legacy X host
  'e.cash', // the chain's own sites: e.cash + explorer./avalanche./… subdomains
  'cashtab.com', // the Cashtab wallet
  'egift.cash', // XEC gifts in a link; a gift link also gets a card (lib/egiftLinks)
]

/** True when `host` is an allowed external domain OR a subdomain of one
 *  (case-insensitive). The dotted-suffix test is deliberate: "evile.cash" and
 *  "e.cash.evil.com" do NOT match "e.cash". */
function isAllowedExternalHost(host) {
  const h = String(host ?? '').toLowerCase()
  return EXTERNAL_LINK_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`))
}

/**
 * The normalized absolute https URL for a pasted link to a whitelisted external
 * domain (see EXTERNAL_LINK_DOMAINS), else null (other host, non-http, or
 * unparseable). Callers use it as the `href` of an outbound (new-tab) link — it
 * is always an absolute http(s) URL, never javascript:/data:.
 */
export function externalUrlHref(rawUrl) {
  let u
  try {
    u = new URL(String(rawUrl ?? ''))
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  return isAllowedExternalHost(u.hostname) ? u.toString() : null
}

// Registrable domains we linkify even WITHOUT a scheme (a bare "proofofwriting.com"
// or "explorer.e.cash/tx/…"): the on-site host plus the external whitelist. Only
// these ever match bare — a plain "word.com" never does — and the ACTUAL host is
// re-validated by powUrlToPath / externalUrlHref, so subdomain rules still apply.
const BARE_LINK_DOMAINS = ['proofofwriting.com', ...EXTERNAL_LINK_DOMAINS]
const BARE_DOMAIN_ALT = BARE_LINK_DOMAINS.map((d) => d.replace(/\./g, '\\.')).join('|')
// A full http(s) URL, OR a bare known domain (optional subdomain + optional path).
// The negative lookahead stops "proofofwriting.community" from matching the domain.
// A subdomain label is at most 63 characters (DNS), which also keeps one endless
// "word" from being rescanned at every letter.
// A URL ends at whitespace or an emoji ("egift.cash/mecha/👌" links to /mecha/).
const URL_CHAR = '[^\\s\\p{Extended_Pictographic}]'
const URL_TOKEN_SRC = `https?:\\/\\/${URL_CHAR}+|(?:[a-z0-9-]{1,63}\\.)*(?:${BARE_DOMAIN_ALT})(?![a-z0-9-])(?:\\/${URL_CHAR}*)?`
// A bare domain glued to a preceding word char / @ / . / / / - is a fragment or an
// email, not a link (a URL that carries its own scheme is exempt from this).
const BARE_LEFT_GLUE = /[\w@./-]/

// A cheap "could this possibly contain a link" pre-check, built from the SAME
// pieces tokenizeContent itself uses (a mention char, a scheme, or one of the
// bare-linkable domains) — never drift out of sync with what the real
// tokenizer detects. A caller that wants to skip full tokenization for most
// text (e.g. the article publish-time transform, walking every text node)
// should filter with this, not a hand-rolled regex — a narrower one (e.g.
// requiring "https://") would silently miss a bare "proofofwriting.com/…" link.
const MAY_CONTAIN_LINK_RE = new RegExp(`@[A-Za-z0-9_]|https?:\\/\\/|${BARE_DOMAIN_ALT}`, 'i')

/** True if `text` might contain a mention or URL tokenizeContent would turn
 *  into a link — a cheap pre-filter for callers that want to skip full
 *  tokenization of text that plainly has neither. */
export function textMayContainLink(text) {
  return MAY_CONTAIN_LINK_RE.test(typeof text === 'string' ? text : '')
}

/**
 * Split plain text into { type:'text', value }, { type:'link', href, value } (an
 * on-site link → relative path), and { type:'extlink', href, value } (a whitelisted
 * external link → new tab) tokens. URLs may be full (https://…) OR bare (a
 * scheme-less known domain like "proofofwriting.com"); a URL to any non-known host
 * — full or bare — stays inert text. No mention handling here — compose with
 * tokenizeMentions via tokenizeContent for the full feed-body set.
 *
 * `outbound` (articles only) is asked about every other full URL: it returns the
 * address to link to, giving an { type:'outlink', href, value } token, or null.
 */
export function tokenizeUrls(text, { outbound } = {}) {
  const src = typeof text === 'string' ? text : ''
  const tokens = []
  if (!src) return tokens
  const re = new RegExp(URL_TOKEN_SRC, 'giu')
  let last = 0
  let m
  while ((m = re.exec(src))) {
    const start = m.index
    let url = m[0]
    const hasScheme = /^https?:\/\//i.test(url)
    // A bare domain glued to the preceding char (a word fragment or an email) is
    // not a link — leave it in the text run.
    if (!hasScheme && start > 0 && BARE_LEFT_GLUE.test(src[start - 1])) continue
    // Don't pull trailing punctuation into the URL / clickable link.
    const trail = URL_TRAILING_RE.exec(url)
    const trailing = trail ? trail[0] : ''
    if (trailing) url = url.slice(0, url.length - trailing.length)
    if (start > last) tokens.push({ type: 'text', value: src.slice(last, start) })
    // Resolve on the FULL url (a bare domain gets an https:// so URL parsing works);
    // the DISPLAYED value stays exactly as written.
    const normalized = hasScheme ? url : `https://${url}`
    const href = powUrlToPath(normalized)
    if (href) {
      tokens.push({ type: 'link', href, value: url })
    } else {
      // On-site link? handled above. Otherwise the live external kinds are a
      // whitelisted host (each opens in a new tab); everything else stays inert.
      const exthref = externalUrlHref(normalized)
      const outhref = exthref ? null : outbound?.(normalized)
      if (exthref) tokens.push({ type: 'extlink', href: exthref, value: url })
      else if (outhref) tokens.push({ type: 'outlink', href: outhref, value: url })
      else tokens.push({ type: 'text', value: url })
    }
    if (trailing) tokens.push({ type: 'text', value: trailing })
    last = start + m[0].length
  }
  if (last < src.length) tokens.push({ type: 'text', value: src.slice(last) })
  return tokens
}

/**
 * The full inline-link tokenizer for a feed body: on-site URL links PLUS @handle
 * mentions. Emits { type:'text' } / { type:'mention', handle, value } /
 * { type:'link', href, value }. URLs are detected first (so an @ inside a URL is
 * never read as a mention), then mentions within the remaining text runs.
 */
export function tokenizeContent(text, opts) {
  const tokens = []
  for (const tok of tokenizeUrls(text, opts)) {
    if (tok.type === 'text') {
      for (const t of tokenizeMentions(tok.value)) tokens.push(t)
    } else {
      tokens.push(tok)
    }
  }
  return tokens
}

/**
 * `text` with every 42-char address mention shortened to its on-screen label (see
 * mentionLabel), for previews that render plain text instead of FeedBody's links.
 * Handles, and an address inside a URL, are left as written.
 */
export function labelAddressMentions(text) {
  return tokenizeContent(text)
    .map((t) => (t.type === 'mention' ? mentionLabel(t.handle) : t.value))
    .join('')
}
