// =============================================================================
//  feedImages.js — pictures on feed posts (and replies / quotes).
//
//  A picture rides on a post as a marker in the post's TEXT, one per picture:
//
//      [image:<64 hex>]
//
//  where the hex is the sha256 of the picture's exact stored bytes (the cleaned
//  WebP the upload route made — app/api/feed/images). Because the marker is part
//  of the stored text, the post's on-chain content hash (the proof of writing)
//  commits to every picture's bytes too — no protocol change.
//
//  The marker can only ever name a file in OUR bucket (`feed-images/<hash>.webp`),
//  so it can't be used to pull in pictures from anywhere else. A marker whose
//  picture was never uploaded, or was removed by an admin, just shows a
//  "Picture unavailable" box (the file isn't there).
//
//  Single source of truth for the marker format, shared by the composer, the
//  price (lib/feedPricing — the client build and the server confirm MUST agree),
//  every render surface, and the text-only surfaces (previews, notifications,
//  share cards, translation) that show "[picture]" instead of the raw marker.
// =============================================================================

import { tidyStripped } from './tidyStripped'

/** At most this many pictures per post. */
export const FEED_IMAGE_MAX = 4

/** The public storage bucket pictures are served from. */
export const FEED_IMAGE_BUCKET = 'feed-images'

/** Profile pictures are stored as exactly this many pixels square. */
export const PROFILE_PICTURE_SIDE = 400

/** What a text-only surface shows in place of a picture. */
export const IMAGE_LABEL = '[picture]'

const HASH_RE = /^[0-9a-f]{64}$/
// Global regexes are stateful (lastIndex), so each use builds its own.
const markerSource = '\\[image:([0-9a-f]{64})\\]'
const markerRe = () => new RegExp(markerSource, 'g')

/** Is this a picture's id (the sha256 of its stored bytes, lowercase hex)? */
export function isImageHash(hash) {
  return typeof hash === 'string' && HASH_RE.test(hash)
}

/** The text marker for one picture. */
export function imageMarker(hash) {
  if (!HASH_RE.test(String(hash ?? ''))) throw new Error('bad picture hash')
  return `[image:${hash}]`
}

/**
 * The picture hashes a post's text carries, in order, max 4. The same picture
 * may appear more than once — each one shows, and each one is paid for.
 */
export function extractImageHashes(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text || !text.includes('[image:')) return []
  const out = []
  for (const m of text.matchAll(markerRe())) {
    out.push(m[1])
    if (out.length === FEED_IMAGE_MAX) break
  }
  return out
}

/** How many picture markers the text carries (extras past 4 included). */
export function countImageMarkers(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text || !text.includes('[image:')) return 0
  return [...text.matchAll(markerRe())].length
}

/**
 * The pictures a feed post / reply / comment row should show, or [] — none for a
 * deleted post. The ONE render decision for every feed surface.
 */
export function imageHashesForPost(post) {
  if (!post || post.deleted) return []
  return extractImageHashes(post.content)
}

/** The text with every picture marker removed (the pictures render below it). */
export function stripImageMarkers(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text || !text.includes('[image:')) return text
  return tidyStripped(text.replace(markerRe(), ''))
}

/**
 * For text-only surfaces (a parent preview, a notification, a share card, the
 * activity ticker): each picture marker reads as "[picture]".
 */
export function labelImageMarkers(content) {
  const text = typeof content === 'string' ? content : ''
  if (!text || !text.includes('[image:')) return text
  return text.replace(markerRe(), IMAGE_LABEL)
}

/**
 * What the composer sends: the written text, then one marker per picture on its
 * own line, after a blank line. A picture-only post is just the markers.
 */
export function withImageMarkers(body, hashes) {
  const text = typeof body === 'string' ? body : ''
  const list = Array.isArray(hashes) ? hashes.filter((h) => HASH_RE.test(String(h ?? ''))) : []
  if (list.length === 0) return text
  const markers = list.map((h) => imageMarker(h)).join('\n')
  return text ? `${text}\n\n${markers}` : markers
}

/** The public address of a stored picture. */
export function feedImageUrl(hash) {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '')
  return `${base}/storage/v1/object/public/${FEED_IMAGE_BUCKET}/${hash}.webp`
}
