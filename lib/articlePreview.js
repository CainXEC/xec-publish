import { truncateAtWord } from '@/lib/truncateAtWord'

/** Where savePostCore's extractTeaserFromBody cuts a stored teaser. */
const STORED_MAX = 300

/** Once its links are gone, a teaser shorter than this was really just the link
 *  ("Previous Chapter: https://…"), not an opening worth printing. */
const MIN_AFTER_LINKS = 25

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

/**
 * A stored teaser → the opening lines the front page prints under a headline,
 * or null when there's nothing worth printing.
 *
 * Teasers are the first 300 characters of an article's FREE text (never past the
 * paywall — see savePostCore), taken raw: cut mid-word, with any pasted URL left
 * in and HTML entities still encoded. That's fine as storage and ugly as a
 * newspaper column, so this tidies it at display time.
 */
export function articlePreview(teaser) {
  const raw = typeof teaser === 'string' ? teaser : ''
  const links = /https?:\/\/\S+/gi
  const hadLink = links.test(raw)

  let text = raw
    .replace(links, ' ')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENTITIES[e])
    .replace(/\s+/g, ' ')
    // The 300-character cut can land inside an emoji, leaving half of it.
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()

  if (!text || (hadLink && text.length < MIN_AFTER_LINKS)) return null

  // Cut off at the storage limit rather than at the end of a sentence: drop the
  // partial word and say there's more. (The extra character is what makes the
  // text one over budget, so truncateAtWord treats its last word as cut.)
  const wasCut = raw.length >= STORED_MAX && !/[.!?…。！？]["'”’»)]*$/.test(text)
  if (wasCut) text = truncateAtWord(`${text}x`, text.length)

  return text
}
