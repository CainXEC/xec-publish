import DOMPurify from 'isomorphic-dompurify'
import { powInternalHref, externalUrlHref } from './contentLinks'
import { extractEgiftHref } from './egiftLinks'
import { checkOutboundUrl, outHref, siteLabel, textShowsSite, unwrapOutHref } from './outboundLinks'
import { feedImageUrl } from './feedImages'
import { ARTICLE_IMAGE_SLOT_CLASS, isPictureHash } from './articleImages'
import { wellFormed } from './wellFormed'

const ALLOWED_TAGS = [
  'p',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'br',
  'span',
  'a',
  // YouTube embed wrapper + player. The iframe's src is validated to a
  // youtube-nocookie /embed/<id> below; any other iframe is dropped entirely, so
  // `iframe` in the allowlist can't become an arbitrary-embed hole.
  'div',
  'iframe',
  // Tables (lib/tiptap/ArticleTable). No colgroup/col: the editor's column
  // widths aren't kept, so the reader lays the columns out itself.
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
]

// The embedded-X-post placeholder (lib/articleBodyLinks makeXEmbedSlot): an
// empty div carrying only the post id. Anything else in data-x-id is dropped.
const X_POST_ID_RE = /^\d{1,20}$/
// The only classes an author's HTML may carry — the embed wrappers and the
// picture placeholder.
const EMBED_CLASSES = new Set(['ytembed', 'xembed-slot', 'egift-slot', ARTICLE_IMAGE_SLOT_CLASS])

// ---- pictures (lib/articleImages) ----
// A picture placeholder `<div class="pimg-slot" data-image="<hash>">` becomes a
// real <img> of OUR bucket's file ONLY here, and only when the caller vouches
// for it: `images: 'all'` (the author's own preview) or a list of paid picture
// hashes (each pays for one copy, used up in reading order). With no `images`
// option every picture is dropped — fail closed, so a render path that forgets
// to pass the article's paid list shows no pictures rather than unpaid ones.
// `<img>` itself stays off the allowlist: an author can never place one.
let activeImageCredit = null // set for the duration of ONE (synchronous) sanitize call

function imageCreditFrom(images) {
  if (images === 'all') return { all: true }
  const counts = new Map()
  if (Array.isArray(images)) {
    for (const h of images) if (isPictureHash(h)) counts.set(h, (counts.get(h) ?? 0) + 1)
  }
  return { all: false, counts }
}

function takeImageCredit(hash) {
  const credit = activeImageCredit
  if (!credit) return false
  if (credit.all) return true
  const left = credit.counts.get(hash) ?? 0
  if (left <= 0) return false
  credit.counts.set(hash, left - 1)
  return true
}

// What the sanitize pass leaves for a vouched-for picture (attributes rewritten
// into exactly this order in afterSanitizeAttributes), and what it becomes.
const KEPT_SLOT_RE = new RegExp(
  `<div class="${ARTICLE_IMAGE_SLOT_CLASS}" data-image="([0-9a-f]{64})"></div>`,
  'g',
)
const renderSlot = (_m, hash) =>
  `<div class="${ARTICLE_IMAGE_SLOT_CLASS}" data-image="${hash}">` +
  `<img src="${feedImageUrl(hash)}" alt="" loading="lazy" decoding="async"></div>`

// A cell may span a few rows/columns — a small whole number, nothing else.
const CELL_SPAN_RE = /^(?:[1-9]|[1-4][0-9]|50)$/

// The ONLY iframe src that survives — the privacy-enhanced YouTube embed the
// publish-time transform emits (lib/articleBodyLinks makeYouTubeEmbed).
const YT_EMBED_SRC_RE =
  /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}(?:\?[^"'<>\s]*)?$/

// A link to any other site (data-pow-out): re-checked here, then pointed at the
// "you're leaving" page. A site trusted since then is linked directly.
function outboundLinkHref(raw) {
  const res = checkOutboundUrl(unwrapOutHref(raw))
  if (!res.ok) return null
  return res.trusted ? res.url : outHref(res.url)
}

let hooksInstalled = false

function installHooks() {
  if (hooksInstalled) return
  if (typeof DOMPurify.addHook !== 'function') return
  hooksInstalled = true
  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName === 'style') {
      const v = (data.attrValue || '').replace(/\s+/g, ' ').trim()
      if (!/^text-align:\s*(left|center|right)\s*(;)?$/i.test(v)) {
        data.keepAttr = false
      }
      return
    }
    // Anchors only survive as LINKS when they carry a publish-time marker AND the
    // href re-validates: `data-pow` → an on-site live path (article/feed/profile);
    // `data-pow-ext` → an allowed external host (X / e.cash); `data-pow-out` → any
    // other site, by way of /out (lib/outboundLinks). Anything else loses
    // its href and renders as inert text — a pasted evil link, or a stale
    // pre-policy anchor, can never become clickable at read time.
    if (data.attrName === 'href') {
      const normalized =
        node.getAttribute?.('data-pow') != null
          ? powInternalHref(data.attrValue)
          : node.getAttribute?.('data-pow-ext') != null
            ? externalUrlHref(data.attrValue)
            : node.getAttribute?.('data-pow-out') != null
              ? outboundLinkHref(data.attrValue)
              : null
      if (!normalized) {
        data.keepAttr = false
        return
      }
      data.attrValue = normalized
    }
    if (data.attrName === 'colspan' || data.attrName === 'rowspan') {
      if (!CELL_SPAN_RE.test((data.attrValue || '').trim())) data.keepAttr = false
      return
    }
    // An iframe src survives ONLY if it's the validated YouTube embed.
    if (data.attrName === 'src') {
      if (!YT_EMBED_SRC_RE.test((data.attrValue || '').trim())) data.keepAttr = false
      return
    }
    if (data.attrName === 'data-x-id') {
      if (!X_POST_ID_RE.test((data.attrValue || '').trim())) data.keepAttr = false
      return
    }
    // A picture placeholder carries one exact picture hash and nothing else.
    if (data.attrName === 'data-image') {
      if (!isPictureHash(data.attrValue)) data.keepAttr = false
      return
    }
    // A gift placeholder carries one exact gift link and nothing else.
    if (data.attrName === 'data-egift') {
      if (!data.attrValue || extractEgiftHref(data.attrValue) !== data.attrValue) data.keepAttr = false
      return
    }
    // The only classes we keep are the embed wrappers' — authors can't smuggle in
    // arbitrary classes (which could borrow site styles / layout).
    if (data.attrName === 'class') {
      if (!EMBED_CLASSES.has((data.attrValue || '').trim())) data.keepAttr = false
    }
  })

  // After per-attribute sanitizing, lock down anchors: a live external link ALWAYS
  // opens in a new tab with a tab-nabbing/referrer guard (never trust author target
  // /rel), and any anchor that lost its href is stripped of the outbound + marker
  // attributes so it's cleanly inert.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    // Pictures: a placeholder survives only as an empty div with exactly
    // class="pimg-slot" data-image="<hash>", and only when the caller vouched for
    // that picture (takeImageCredit). Anything else is removed outright.
    const isSlot =
      node?.nodeName === 'DIV' &&
      (node.getAttribute?.('class') || '').trim() === ARTICLE_IMAGE_SLOT_CLASS
    if (isSlot) {
      const hash = node.getAttribute('data-image') || ''
      if (!isPictureHash(hash) || !takeImageCredit(hash)) {
        node.remove?.()
        return
      }
      while (node.attributes.length > 0) node.removeAttribute(node.attributes[0].name)
      node.setAttribute('class', ARTICLE_IMAGE_SLOT_CLASS)
      node.setAttribute('data-image', hash)
      node.textContent = '' // e.g. the <img> of an already-rendered body (translate)
      return
    }
    if (node?.hasAttribute?.('data-image')) node.removeAttribute('data-image')
    // The site name beside a link (below) is ours to write, never the author's.
    if (node?.hasAttribute?.('data-site')) node.removeAttribute('data-site')

    // Drop any iframe whose src didn't survive validation (a non-YouTube embed) —
    // an empty iframe is useless and we never want an author-controlled one.
    if (node?.nodeName === 'IFRAME') {
      if (!node.getAttribute?.('src')) node.remove?.()
      return
    }
    if (!node || node.nodeName !== 'A') return
    const isExternal =
      node.getAttribute?.('data-pow') == null &&
      (node.getAttribute?.('data-pow-ext') != null || node.getAttribute?.('data-pow-out') != null)
    const hasHref = node.hasAttribute?.('href')
    if (isExternal && hasHref) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer nofollow')
      // Show where it really goes, unless the link's words already do. The CSS
      // draws it after the link: "my research (nytimes.com)".
      const host = new URL(unwrapOutHref(node.getAttribute('href'))).hostname
      if (!textShowsSite(node.textContent, host)) node.setAttribute('data-site', siteLabel(host))
      return
    }
    node.removeAttribute?.('target')
    node.removeAttribute?.('rel')
    if (!hasHref) {
      node.removeAttribute?.('data-pow')
      node.removeAttribute?.('data-pow-ext')
      node.removeAttribute?.('data-pow-out')
    }
  })
}

/**
 * Sanitize author HTML (scripts, event handlers, and unsafe styles removed).
 * Uses the same allowlist in Node (SSR) and the browser. On-site links produced
 * by the publish-time transform (lib/articleBodyLinks) pass through; every other
 * anchor keeps its text but loses its href (see installHooks).
 *
 * `images` says which picture placeholders may show (see imageCreditFrom):
 * 'all', a list of paid picture hashes (the article's paid_images), or nothing
 * (= no pictures). Pass the SAME paid list for every part of one article you
 * render, each part starting from the top of the body.
 *
 * @param {string} dirty
 * @param {{ images?: 'all' | string[] }} [opts]
 */
export function sanitizePostBodyHtml(dirty, { images } = {}) {
  if (typeof dirty !== 'string') return ''
  if (DOMPurify.isSupported === false) return ''
  installHooks()
  activeImageCredit = imageCreditFrom(images)
  let clean
  try {
    clean = sanitizeWithPolicy(wellFormed(dirty))
  } finally {
    activeImageCredit = null
  }
  return clean.includes(ARTICLE_IMAGE_SLOT_CLASS) ? clean.replace(KEPT_SLOT_RE, renderSlot) : clean
}

function sanitizeWithPolicy(dirty) {
  return DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: [
      'style',
      'href',
      'data-pow',
      'data-pow-ext',
      'data-pow-out',
      'target',
      'rel',
      // YouTube embed (validated in installHooks; class kept only if 'ytembed').
      'class',
      'src',
      'title',
      'loading',
      'allow',
      'referrerpolicy',
      'allowfullscreen',
      'frameborder',
      // Embedded X post placeholder id (validated in installHooks).
      'data-x-id',
      // Gift link placeholder (validated in installHooks).
      'data-egift',
      // Picture placeholder (validated + vouched for in installHooks).
      'data-image',
      // Table cell spans (validated in installHooks).
      'colspan',
      'rowspan',
    ],
  })
}
