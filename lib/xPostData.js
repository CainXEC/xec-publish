// =============================================================================
//  xPostData.js — shape X's public post data (the syndication JSON react-tweet
//  fetches) into what an embed on POW is allowed to show. Runs on the SERVER
//  (app/api/x-post/[id]) so nothing it removes ever reaches a browser.
//
//  Three guards, each pure + unit-tested:
//    1. Markup neutralized. react-tweet renders tweet text through
//       dangerouslySetInnerHTML (to decode X's &amp;-style escapes). X already
//       escapes < and >, but this origin holds Pocket spending keys, so we don't
//       lean on that: EVERY string has any raw "<" / ">" swapped for the
//       single-code-point lookalikes ‹ ›. Length-preserving, so the entity
//       indices X sends (hashtags, mentions, urls) still line up.
//    2. Sensitive media withheld. A post (or its quoted post) X flags
//       possibly_sensitive keeps its text but loses every image/video field —
//       the card shows "media hidden, view on X" instead. This is the
//       illegal/abusive-image concern behind the site's no-images rule.
//    3. Trimmed. The reply-parent copy X bundles (`parent`) is never rendered.
// =============================================================================

const LT = '‹' // ‹
const GT = '›' // ›

function neutralize(value) {
  if (typeof value === 'string') {
    return value.indexOf('<') === -1 && value.indexOf('>') === -1
      ? value
      : value.replace(/</g, LT).replace(/>/g, GT)
  }
  if (Array.isArray(value)) return value.map(neutralize)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = neutralize(v)
    return out
  }
  return value
}

function withholdSensitiveMedia(t) {
  if (!t || !t.possibly_sensitive) return t
  const out = { ...t, pow_media_hidden: Boolean(t.mediaDetails?.length || t.photos?.length || t.video) }
  delete out.mediaDetails
  delete out.photos
  delete out.video
  delete out.card // link-preview card (its own image)
  return out
}

/**
 * The embed-safe copy of a syndication post, or null if `tweet` isn't a usable
 * post (missing / tombstone / malformed). Never mutates its input.
 */
export function prepareXPostForEmbed(tweet) {
  if (!tweet || typeof tweet !== 'object') return null
  if (typeof tweet.id_str !== 'string' || !/^\d{1,20}$/.test(tweet.id_str)) return null
  if (typeof tweet.text !== 'string' || !tweet.user || typeof tweet.user !== 'object') return null
  if (!Array.isArray(tweet.display_text_range)) return null

  const clean = neutralize(tweet) // a fresh deep copy — safe to edit below
  delete clean.parent
  const out = withholdSensitiveMedia(clean)
  if (out.quoted_tweet && typeof out.quoted_tweet === 'object') {
    out.quoted_tweet = withholdSensitiveMedia(out.quoted_tweet)
  }
  return out
}

// =============================================================================
//  Fallback: X's official oEmbed endpoint (publish.x.com/oembed).
//
//  On 2026-12-19 X started answering the syndication endpoint above with
//  403 "Forbidden." for every post when a server asks (every embed on the site
//  fell back to a bare "View this post on X" link). oEmbed is X's own keyless
//  embed API, but it carries much less: the author's name + handle, the text
//  (long posts cut at "…" + a t.co link), the date line, and pic.twitter.com
//  links where media was. No images, video, avatar or counts.
//
//  So the route tries syndication first (a rich card whenever X serves it) and
//  otherwise shapes this LITE post, which XEmbed draws as text only. X's HTML
//  is parsed HERE into plain-text segments — none of its markup reaches a
//  browser, and the card renders the segments as React text, never innerHTML.
// =============================================================================

const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/
const X_HOST_RE = /^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
}
// Far above any real oEmbed answer (~3 KB); anything bigger isn't X's.
const MAX_OEMBED_HTML = 20000

// One pass, so "&amp;lt;" becomes the text "&lt;", never "<".
function decodeEntities(s) {
  return String(s).replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (m, e) => {
    if (e[0] === '#') {
      const hex = e[1] === 'x' || e[1] === 'X'
      const cp = parseInt(e.slice(hex ? 2 : 1), hex ? 16 : 10)
      const ok = cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
      return ok ? String.fromCodePoint(cp) : m
    }
    return NAMED_ENTITIES[e] ?? m
  })
}

// HTML → plain text: <br> becomes a line break, every other tag goes. X escapes
// a literal "<" in post text as &lt;, so the only tags here are X's markup.
function htmlToText(html) {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))
}

// An http(s) URL with X's ref_src tracking param dropped, or null.
function cleanHref(raw) {
  let u
  try {
    u = new URL(decodeEntities(raw))
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  u.searchParams.delete('ref_src')
  return u.toString()
}

function handleFromAuthorUrl(raw) {
  let u
  try {
    u = new URL(String(raw ?? ''))
  } catch {
    return null
  }
  if (!X_HOST_RE.test(u.hostname)) return null
  const handle = u.pathname.replace(/^\/+|\/+$/g, '')
  return X_HANDLE_RE.test(handle) ? handle : null
}

const ANCHOR_RE = /<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi
const IS_PIC_LINK = /^pic\.(?:twitter|x)\.com\//i
const IS_TCO_LINK = /^https?:\/\/t\.co\/\w+$/i

// The <p> body → [{ text, href? }], noting (and dropping) the pic links that
// stand in for media and the "… https://t.co/…" tail X puts on a cut-off post.
function bodySegments(inner) {
  const segs = []
  let hasMedia = false
  let last = 0
  const pushText = (html) => {
    const text = htmlToText(html)
    if (text) segs.push({ text })
  }
  for (const m of inner.matchAll(ANCHOR_RE)) {
    pushText(inner.slice(last, m.index))
    last = m.index + m[0].length
    const text = htmlToText(m[2])
    if (IS_PIC_LINK.test(text)) {
      hasMedia = true
      continue
    }
    const href = cleanHref(m[1])
    segs.push(href ? { text, href } : { text })
  }
  pushText(inner.slice(last))

  const trimTail = () => {
    while (segs.length) {
      const tail = segs[segs.length - 1]
      if (tail.href) return
      const text = tail.text.trimEnd()
      if (text) {
        tail.text = text
        return
      }
      segs.pop()
    }
  }
  trimTail()
  let truncated = false
  const tail = segs[segs.length - 1]
  const before = segs[segs.length - 2]
  if (tail?.href && IS_TCO_LINK.test(tail.text) && !before?.href && before?.text.trimEnd().endsWith('…')) {
    segs.pop()
    truncated = true
    trimTail()
  }
  return { segments: segs, hasMedia, truncated }
}

/**
 * The text-only embed post built from an oEmbed answer for post `id`, or null
 * if the answer isn't a usable X post. Shape (all strings plain text):
 *   { pow_lite: true, id_str, url, lang?, user: { name, screen_name },
 *     segments: [{ text, href? }], date_text, has_media, truncated }
 * A segment's href is any http(s) link X put there; the card still applies the
 * site's external-link whitelist to it.
 */
export function xPostFromOembed(json, id) {
  const sid = String(id ?? '')
  if (!/^\d{1,20}$/.test(sid)) return null
  if (!json || typeof json !== 'object') return null
  const html = json.html
  if (typeof html !== 'string' || !html || html.length > MAX_OEMBED_HTML) return null
  const handle = handleFromAuthorUrl(json.author_url)
  if (!handle) return null
  const name = typeof json.author_name === 'string' && json.author_name.trim()
    ? json.author_name.trim().slice(0, 100)
    : handle

  const pOpen = /<p\b([^>]*)>/i.exec(html)
  const pClose = html.lastIndexOf('</p>')
  if (!pOpen || pClose < pOpen.index) return null
  const inner = html.slice(pOpen.index + pOpen[0].length, pClose)
  const lang = /\blang="([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?)"/.exec(pOpen[1])?.[1]

  const dateMatch = /<a\b[^>]*>([^<]{1,60})<\/a>\s*<\/blockquote>/i.exec(html.slice(pClose))
  const { segments, hasMedia, truncated } = bodySegments(inner)

  return neutralize({
    pow_lite: true,
    id_str: sid,
    url: `https://x.com/${handle}/status/${sid}`,
    ...(lang ? { lang } : {}),
    user: { name, screen_name: handle },
    segments,
    date_text: dateMatch ? htmlToText(dateMatch[1]).trim() : '',
    has_media: hasMedia,
    truncated,
  })
}

/** X's official oEmbed URL for post `id` (no script tag, do-not-track on). */
export function xOembedUrl(id) {
  const target = `https://x.com/i/status/${String(id ?? '')}`
  return `https://publish.x.com/oembed?url=${encodeURIComponent(target)}&omit_script=1&dnt=true&lang=en`
}
