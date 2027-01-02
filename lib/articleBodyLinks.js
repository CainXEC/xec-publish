// =============================================================================
//  articleBodyLinks.js — publish-time link policy for ARTICLE bodies (Node only).
//
//  Applied in savePost so the policy is baked into stored HTML at write time.
//  This is deliberate: it makes the behavior "new content only" — existing
//  articles keep whatever HTML they already have and are never re-linkified — and
//  it lets the render-time sanitizer (lib/sanitizePostBodyHtml) trust a single
//  marker (`data-pow`) instead of re-classifying every href on every read.
//
//  Two passes over the body:
//    1. Every <a> is classified via powInternalHref(). Live on-site links become
//       a clean, marked anchor `<a data-pow href="/normalized/path">`; trusted
//       sites get `data-pow-ext`, any other web address `data-pow-out` (shown
//       through the "you're leaving" page, lib/outboundLinks); every other
//       anchor (javascript:, mailto:, a fake Cashtab, …) is UNWRAPPED to its text
//       so the link is inert but the words remain.
//    2. @handle mentions in the remaining text (never inside an existing anchor)
//       are wrapped in `<a data-pow href="/@handle">`.
//
//  Idempotent: re-saving already-transformed HTML keeps the marked anchors and
//  skips mentions already inside an <a>.
// =============================================================================

import { JSDOM } from 'jsdom'
import { powInternalHref, externalUrlHref, tokenizeContent, textMayContainLink } from './contentLinks'
import { checkOutboundUrl, unwrapOutHref } from './outboundLinks'
import { extractYouTubeId, stripYouTubeLink } from './youtubeLinks'
import { extractXPostId, stripXPostLink, xPostUrl } from './xLinks'
import { extractEgiftHref, stripEgiftLink } from './egiftLinks'
import { ARTICLE_IMAGE_SLOT_CLASS, isPictureHash } from './articleImages'
import { wellFormed } from './wellFormed'

// Pictures (lib/articleImages): every element that claims to be a picture —
// a data-image attribute or the placeholder class — is rewritten into the ONE
// canonical placeholder `<div class="pimg-slot" data-image="<hash>"></div>`, or
// removed if it doesn't carry a valid picture hash. Stored bodies are therefore
// canonical, which is what lets the fee and the paid-picture count read them
// with a plain pattern (articleImageHashes) and never miss one. Stray <img>
// tags are dropped too: the only pictures an article can have are placeholders.
function canonicalizePictures(doc, root) {
  const claims = root.querySelectorAll(`[data-image], .${ARTICLE_IMAGE_SLOT_CLASS}`)
  for (const el of [...claims]) {
    if (!el.isConnected) continue // inside a claim already replaced
    // Only a <div> can be a picture. Anywhere else the attribute/class is just
    // dropped, and the element (and its words) stays.
    if (el.tagName !== 'DIV') {
      el.removeAttribute('data-image')
      el.classList.remove(ARTICLE_IMAGE_SLOT_CLASS)
      if (!el.getAttribute('class')) el.removeAttribute('class')
      continue
    }
    const hash = (el.getAttribute('data-image') || '').trim()
    if (!isPictureHash(hash)) {
      el.remove()
      continue
    }
    const slot = doc.createElement('div')
    slot.setAttribute('class', ARTICLE_IMAGE_SLOT_CLASS)
    slot.setAttribute('data-image', hash)
    el.replaceWith(slot)
  }
  for (const img of [...root.querySelectorAll('img, picture')]) img.remove()
}

// The privacy-enhanced YouTube embed markup (mirrors components/feed/YouTubeEmbed).
// Stored in the body; the read-time sanitizer only lets a youtube-nocookie /embed/
// <id> iframe survive, so this is the one media exception, tightly scoped.
function makeYouTubeEmbed(doc, id) {
  const wrap = doc.createElement('div')
  wrap.setAttribute('class', 'ytembed')
  const iframe = doc.createElement('iframe')
  iframe.setAttribute('src', `https://www.youtube-nocookie.com/embed/${id}`)
  iframe.setAttribute('title', 'YouTube video player')
  iframe.setAttribute('loading', 'lazy')
  iframe.setAttribute(
    'allow',
    'accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
  )
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
  iframe.setAttribute('allowfullscreen', '')
  wrap.appendChild(iframe)
  return wrap
}

// Pass 0: a YouTube URL anywhere in a paragraph becomes an embedded player (the
// feed's behavior). The URL is stripped from its paragraph and the player inserted
// right after it; if the paragraph held ONLY the URL (a video on its own line) the
// now-empty paragraph is removed. TipTap autolinks pasted URLs, so the URL may be
// bare text OR an <a>.
function embedYouTube(doc, root) {
  const { NodeFilter } = doc.defaultView
  for (const p of [...root.querySelectorAll('p')]) {
    // A 16:9 player can't live in a table cell; the URL stays as text there.
    if (p.closest('td, th')) continue
    const id = extractYouTubeId(p.textContent || '')
    if (!id) continue
    // Drop any anchor that IS the YouTube link.
    for (const a of [...p.querySelectorAll('a')]) {
      const href = a.getAttribute('href') || ''
      if (extractYouTubeId(href) || extractYouTubeId(a.textContent || '')) a.remove()
    }
    // Strip a bare-text YouTube URL from the remaining text nodes.
    const walker = doc.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    const texts = []
    while (walker.nextNode()) texts.push(walker.currentNode)
    for (const t of texts) {
      if (extractYouTubeId(t.nodeValue || '')) t.nodeValue = stripYouTubeLink(t.nodeValue)
    }
    p.after(makeYouTubeEmbed(doc, id))
    // Remove the paragraph if the URL was all it held.
    if (!(p.textContent || '').trim() && p.children.length === 0) p.remove()
  }
}

// An embedded X post is stored as an EMPTY placeholder — just the post id. The
// card itself (author, text, images, video) is drawn in the browser by
// components/ArticleProse → XEmbed from our /api/x-post data, so no X markup or
// media URL is ever baked into the body (and none of it lands in search, the
// teaser, or the paywall split). The read-time sanitizer keeps only this exact
// shape: class "xembed-slot" + an all-digit data-x-id.
function makeXEmbedSlot(doc, id) {
  const slot = doc.createElement('div')
  slot.setAttribute('class', 'xembed-slot')
  slot.setAttribute('data-x-id', id)
  return slot
}

// A gift link (lib/egiftLinks) is stored the same way: an empty placeholder
// carrying the exact link, drawn by ArticleProse → EgiftEmbed.
function makeEgiftSlot(doc, href) {
  const slot = doc.createElement('div')
  slot.setAttribute('class', 'egift-slot')
  slot.setAttribute('data-egift', href)
  return slot
}

const X_CARD = { extract: extractXPostId, strip: stripXPostLink, makeSlot: makeXEmbedSlot }
const EGIFT_CARD = { extract: extractEgiftHref, strip: stripEgiftLink, makeSlot: makeEgiftSlot }

// Pass 0b: the FIRST X post link / gift link in a paragraph becomes a card (the
// feed's behavior), inserted right after the paragraph. The link may be an <a>
// (TipTap autolinks a paste) or bare text. An anchor whose text IS the URL goes
// away; one with its own words ("this post") keeps the words, loses the link.
// Further ones in the same paragraph stay ordinary outbound links.
function embedCards(doc, root, { extract, strip, makeSlot }) {
  const { NodeFilter } = doc.defaultView
  for (const p of [...root.querySelectorAll('p')]) {
    // A card can't live in a table cell; the URL stays a link there.
    if (p.closest('td, th')) continue
    let target = null
    for (const a of p.querySelectorAll('a')) {
      target = extract(a.getAttribute('href') || '') || extract(a.textContent || '')
      if (!target) continue
      if (extract(a.textContent || '')) a.remove()
      else a.replaceWith(doc.createTextNode(a.textContent || ''))
      break
    }
    if (!target) {
      const walker = doc.createTreeWalker(p, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const t = walker.currentNode
        target = extract(t.nodeValue || '')
        if (!target) continue
        t.nodeValue = strip(t.nodeValue, { tidy: false })
        break
      }
    }
    if (!target) continue
    p.after(makeSlot(doc, target))
    // Remove the paragraph if the URL was all it held.
    if (!(p.textContent || '').trim() && p.children.length === 0) p.remove()
  }
}

// A live external anchor (X/Twitter or e.cash) is marked distinctly and always
// opens in a new tab with a tab-nabbing/leak guard. The read-time sanitizer
// (lib/sanitizePostBodyHtml) re-validates the marker + href and re-forces these.
function setExternalAnchor(a, href) {
  a.setAttribute('href', href)
  a.setAttribute('data-pow-ext', '')
  a.setAttribute('target', '_blank')
  a.setAttribute('rel', 'noopener noreferrer nofollow')
}

// A link to any other site. The body keeps the real address; the sanitizer turns
// it into an /out link when the article is shown.
function setOutboundAnchor(a, href) {
  a.setAttribute('href', href)
  a.setAttribute('data-pow-out', '')
}

function outboundHref(raw) {
  const res = checkOutboundUrl(unwrapOutHref(raw))
  return res.ok && !res.trusted ? res.url : null
}

// The reverse of embedYouTube, for RE-OPENING a published article in the editor.
// The stored body holds the embed as `<div class="ytembed"><iframe .../></div>`,
// which TipTap's schema has no node for — so loading it into the editor silently
// dropped the whole embed, and because publish strips the original URL, the video
// was just gone and had to be pasted back. Turn each embed back into a plain
// YouTube watch-URL paragraph: TipTap keeps that (as an autolink), and the
// publish-time embedYouTube pass re-embeds it on save, so it round-trips.
export function restoreArticleBodyForEditing(html) {
  const src = typeof html === 'string' ? html : ''
  if (!src.trim() || !/ytembed|xembed-slot|egift-slot/.test(src)) return src

  const dom = new JSDOM(`<body>${wellFormed(src)}</body>`)
  const { document: doc } = dom.window
  const root = doc.body

  for (const wrap of [...root.querySelectorAll('div.ytembed')]) {
    const iframe = wrap.querySelector('iframe')
    // Pull the 11-char id straight from the youtube-nocookie /embed/<id> src
    // (extractYouTubeId doesn't recognize the nocookie host).
    const m = (iframe?.getAttribute('src') || '').match(/\/embed\/([A-Za-z0-9_-]{11})/)
    if (!m) continue
    const p = doc.createElement('p')
    p.textContent = `https://www.youtube.com/watch?v=${m[1]}`
    wrap.replaceWith(p)
  }

  // Same round-trip for an embedded X post: placeholder → its x.com URL, which
  // publish re-embeds.
  for (const slot of [...root.querySelectorAll('div.xembed-slot')]) {
    const id = slot.getAttribute('data-x-id') || ''
    if (!/^\d{1,20}$/.test(id)) continue
    const p = doc.createElement('p')
    p.textContent = xPostUrl(id)
    slot.replaceWith(p)
  }
  for (const slot of [...root.querySelectorAll('div.egift-slot')]) {
    const href = extractEgiftHref(slot.getAttribute('data-egift'))
    if (!href) continue
    const p = doc.createElement('p')
    p.textContent = href
    slot.replaceWith(p)
  }

  return root.innerHTML
}

export function transformArticleBodyLinks(html) {
  const src = typeof html === 'string' ? html : ''
  if (!src.trim()) return src

  const dom = new JSDOM(`<body>${wellFormed(src)}</body>`)
  const { document: doc } = dom.window
  const root = doc.body

  // Pictures first: one canonical placeholder each, nothing else picture-like.
  canonicalizePictures(doc, root)

  // Pass 0: YouTube URLs → embedded players, X post + gift URLs → cards, BEFORE
  // the link passes (so the URL is gone and never treated as a plain link).
  embedYouTube(doc, root)
  embedCards(doc, root, X_CARD)
  embedCards(doc, root, EGIFT_CARD)

  // Pass 1: anchor policy — on-site (data-pow), allowed external (data-pow-ext,
  // new tab), any other web address (data-pow-out), else unwrap to inert text.
  for (const a of [...root.querySelectorAll('a')]) {
    const raw = a.getAttribute('href')
    const internal = powInternalHref(raw)
    if (internal) {
      for (const attr of [...a.attributes]) a.removeAttribute(attr.name)
      a.setAttribute('href', internal)
      a.setAttribute('data-pow', '')
      continue
    }
    const external = externalUrlHref(raw)
    if (external) {
      for (const attr of [...a.attributes]) a.removeAttribute(attr.name)
      setExternalAnchor(a, external)
      continue
    }
    const outbound = outboundHref(raw)
    if (outbound) {
      for (const attr of [...a.attributes]) a.removeAttribute(attr.name)
      setOutboundAnchor(a, outbound)
      continue
    }
    a.replaceWith(doc.createTextNode(a.textContent || ''))
  }

  // Pass 2: linkify the SAME set the feed does in bare text nodes — @handle
  // mentions, on-site URLs, and whitelisted external URLs (EXTERNAL_LINK_DOMAINS),
  // plus (articles only) full URLs to any other site.
  linkifyText(doc, root)

  return root.innerHTML
}

function linkifyText(doc, root) {
  const { NodeFilter } = doc.defaultView
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const targets = []
  while (walker.nextNode()) {
    const node = walker.currentNode
    // Skip text already inside an anchor (a marked link, or one we just made).
    if (node.parentElement?.closest('a')) continue
    // Cheap pre-filter: only tokenize nodes that could carry a mention or URL —
    // shared with tokenizeContent's own detectors (see textMayContainLink), so
    // this can't silently miss what the real tokenizer would catch. A narrower,
    // hand-rolled version of this check used to require "https://", missing a
    // bare "proofofwriting.com/…" link entirely.
    if (textMayContainLink(node.nodeValue)) targets.push(node)
  }
  for (const node of targets) {
    const tokens = tokenizeContent(node.nodeValue, { outbound: outboundHref })
    if (tokens.every((t) => t.type === 'text')) continue
    const frag = doc.createDocumentFragment()
    for (const t of tokens) {
      if (t.type === 'mention' || t.type === 'link') {
        const a = doc.createElement('a')
        a.setAttribute('href', t.type === 'mention' ? `/@${t.handle}` : t.href)
        a.setAttribute('data-pow', '')
        a.textContent = t.value
        frag.appendChild(a)
      } else if (t.type === 'extlink' || t.type === 'outlink') {
        const a = doc.createElement('a')
        if (t.type === 'extlink') setExternalAnchor(a, t.href)
        else setOutboundAnchor(a, t.href)
        a.textContent = t.value
        frag.appendChild(a)
      } else {
        frag.appendChild(doc.createTextNode(t.value))
      }
    }
    node.replaceWith(frag)
  }
}
