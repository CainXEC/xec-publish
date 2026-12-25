// =============================================================================
//  avatarRef.js — a profile picture as ONE string: which picture, and its shape.
//
//      <64 hex>           a circle (the default)
//      <64 hex>.square    a square
//
//  accounts keeps the two apart (avatar_hash is what was paid for and committed
//  on chain; avatar_shape is a free display choice). Everything that SHOWS a
//  picture passes this one string along as `avatar`, so the shape reaches every
//  byline without a second field to thread through (and forget).
//
//  Build it on the server with avatarRef(row); only components/Avatar.js reads it.
// =============================================================================

import { isImageHash } from './feedImages'

export const AVATAR_SHAPES = ['circle', 'square']

/** Corner rounding per shape (a square's corners are just softened). */
export const AVATAR_RADIUS = { circle: '50%', square: '10%' }

const SQUARE_SUFFIX = '.square'

/** @returns {boolean} */
export function isAvatarShape(value) {
  return AVATAR_SHAPES.includes(value)
}

/**
 * The string to show for an account's picture, or null when it has none.
 * @param {{ avatar_hash?: string|null, avatar_shape?: string|null }|null|undefined} row
 * @returns {string|null}
 */
export function avatarRef(row) {
  const hash = row?.avatar_hash
  if (!hash) return null
  return row.avatar_shape === 'square' ? `${hash}${SQUARE_SUFFIX}` : hash
}

/**
 * @param {unknown} ref
 * @returns {{ hash: string, shape: 'circle'|'square' }|null} null when it isn't a picture
 */
export function parseAvatarRef(ref) {
  if (typeof ref !== 'string') return null
  const square = ref.endsWith(SQUARE_SUFFIX)
  const hash = square ? ref.slice(0, -SQUARE_SUFFIX.length) : ref
  return isImageHash(hash) ? { hash, shape: square ? 'square' : 'circle' } : null
}
