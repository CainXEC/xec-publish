// =============================================================================
//  articleImages.js — pictures inside an article body.
//
//  A picture sits in the stored article HTML as an empty placeholder block:
//
//      <div class="pimg-slot" data-image="<64 hex>"></div>
//
//  where the hex is the sha256 of the picture's stored bytes — the same uploads
//  (app/api/feed/images: cleaned, safety-checked, stored in the public
//  `feed-images` bucket) that feed posts and comments use. Because the
//  placeholder is part of the stored body, the publish payment's on-chain hash
//  (the proof of writing) commits to every picture too. The placeholder can only
//  ever name a file in OUR bucket; the reader-side sanitizer
//  (lib/sanitizePostBodyHtml) is the only thing that turns it into an <img>.
//
//  PRICE: 1,000 XEC per picture, the same as a feed picture (every upload gets a
//  paid safety check). Publishing costs the flat 1,000 XEC fee PLUS 1,000 per
//  picture. A picture added by a later edit is hidden from readers until it is
//  paid for (1,000 XEC each, same publish-payment flow). Which pictures are paid
//  for is kept on the article as `posts.paid_images` — a list of picture hashes
//  in which a hash appears once per paid copy (the same picture placed twice
//  pays twice, like the feed).
//
//  `paid_images` must NEVER reach a reader's browser: it holds the hashes — the
//  file addresses — of pictures below the paywall too.
// =============================================================================

import { FEED_IMAGE_SURCHARGE_XEC } from './feedPricing'

/** At most this many pictures in one article. */
export const ARTICLE_IMAGE_MAX = 20

/** Price of one picture in an article — the same as a feed picture. */
export const ARTICLE_IMAGE_FEE_XEC = FEED_IMAGE_SURCHARGE_XEC

/** The flat publish fee every article pays, pictures or not. */
export const ARTICLE_PUBLISH_FEE_XEC = 1000

/** The CSS class of a picture placeholder in stored article HTML. */
export const ARTICLE_IMAGE_SLOT_CLASS = 'pimg-slot'

const HASH_RE = /^[0-9a-f]{64}$/
// Every data-image="<hash>" in stored HTML. Stored bodies are canonical (the
// save path rewrites every placeholder — lib/articleBodyLinks), so this sees
// each picture exactly once. Global regexes are stateful, so build one per use.
const slotHashRe = () => /data-image="([0-9a-f]{64})"/g

export function isPictureHash(hash) {
  return HASH_RE.test(String(hash ?? ''))
}

/** The canonical stored placeholder for one picture. */
export function articleImageSlotHtml(hash) {
  if (!isPictureHash(hash)) throw new Error('bad picture hash')
  return `<div class="${ARTICLE_IMAGE_SLOT_CLASS}" data-image="${hash}"></div>`
}

/** The picture hashes in article HTML, in reading order (repeats kept). */
export function articleImageHashes(html) {
  const src = typeof html === 'string' ? html : ''
  if (!src.includes('data-image=')) return []
  return [...src.matchAll(slotHashRe())].map((m) => m[1])
}

/** True when the HTML holds at least one picture placeholder. */
export function hasArticleImages(html) {
  return articleImageHashes(html).length > 0
}

/**
 * The pictures in `html` that aren't paid for yet, in reading order. `paid` is
 * the article's paid_images list: each entry pays for ONE copy of that picture.
 */
export function unpaidArticleImages(html, paid) {
  const credit = new Map()
  for (const h of Array.isArray(paid) ? paid : []) {
    if (isPictureHash(h)) credit.set(h, (credit.get(h) ?? 0) + 1)
  }
  const unpaid = []
  for (const h of articleImageHashes(html)) {
    const left = credit.get(h) ?? 0
    if (left > 0) credit.set(h, left - 1)
    else unpaid.push(h)
  }
  return unpaid
}

/**
 * What the next publish payment for this article costs, in whole XEC:
 *   - first publish (publishPaid false): 1,000 + 1,000 per unpaid picture;
 *   - already published: 1,000 per picture added since (0 = nothing to pay);
 *   - either way, plus `audioFeeXec` for a recording not yet paid for
 *     (lib/articleAudio unpaidAudioFee; 0 = none).
 * The client's Pay button, the payment request and the server check all use
 * this, over the SAME stored body, so they can't disagree.
 */
export function articlePublishFeeXec({ publishPaid, unpaidCount, audioFeeXec = 0 }) {
  const pictures = Math.max(0, Math.floor(Number(unpaidCount) || 0)) * ARTICLE_IMAGE_FEE_XEC
  const extras = pictures + audioFeeXec
  return publishPaid ? extras : ARTICLE_PUBLISH_FEE_XEC + extras
}

/** paid_images after a payment that covered `unpaid`. */
export function withPaidImages(paid, unpaid) {
  const before = (Array.isArray(paid) ? paid : []).filter(isPictureHash)
  return [...before, ...(Array.isArray(unpaid) ? unpaid : []).filter(isPictureHash)]
}

/**
 * One plain sentence saying what the next publish payment covers, for the
 * publish dialog and the draft preview. `unpaidCount` = unpaidArticleImages().length.
 */
export function describeArticleFee({ publishPaid, unpaidCount, audioFeeXec = 0 }) {
  const n = Math.max(0, Math.floor(Number(unpaidCount) || 0))
  const total = articlePublishFeeXec({ publishPaid, unpaidCount: n, audioFeeXec }).toLocaleString('en-US')
  const each = ARTICLE_IMAGE_FEE_XEC.toLocaleString('en-US')
  const flat = ARTICLE_PUBLISH_FEE_XEC.toLocaleString('en-US')
  const pictures = n === 1 ? '1 picture' : `${n} pictures`
  if (audioFeeXec > 0) {
    const audio = audioFeeXec.toLocaleString('en-US')
    if (publishPaid) {
      return n === 0
        ? `The recording you added costs ${audio} XEC. Readers hear it once it’s paid for.`
        : `The ${n === 1 ? 'picture' : pictures} and the recording you added cost ${total} XEC. Readers get them once they’re paid for.`
    }
    return n === 0
      ? `Publishing costs ${flat} XEC, plus ${audio} XEC for the recording: ${total} XEC.`
      : `Publishing costs ${flat} XEC, plus ${each} XEC for each picture and ${audio} XEC for the recording: ${total} XEC for this article.`
  }
  if (publishPaid) {
    if (n === 0) return 'Nothing to pay.'
    if (n === 1) return `The picture you added costs ${each} XEC. Readers see it once it’s paid for.`
    return `The ${pictures} you added cost ${each} XEC each: ${total} XEC. Readers see them once they’re paid for.`
  }
  if (n === 0) return `Publishing costs a one-time ${flat} XEC fee.`
  return `Publishing costs ${flat} XEC, plus ${each} XEC for each picture: ${total} XEC for this article’s ${pictures}.`
}
