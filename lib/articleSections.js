import { JSDOM } from 'jsdom'
import { wellFormed } from './wellFormed'

/** Roughly how much HTML goes in one section — a couple of paragraphs. */
export const SECTION_CHARS = 1500

const HAS_WORDS = /\p{L}/u

/**
 * Cut an article's HTML into sections that can be translated side by side.
 *
 * Cuts fall only BETWEEN top-level blocks (a paragraph, a list, a table), so
 * every section is well-formed on its own and joining them back with ''
 * reproduces the article. A single oversized block is left whole.
 *
 * `translate: false` marks a section with no words in it — a YouTube, X or
 * eGift embed, a picture, a blank line — which must come back exactly as it was. Embeds always get a
 * section to themselves, so a model never handles (or mangles) their markup.
 *
 * @returns {{ html: string, translate: boolean }[]}
 */
export function splitArticleSections(html, sectionChars = SECTION_CHARS) {
  if (typeof html !== 'string' || !html.trim()) return []
  const { document, Node } = new JSDOM(`<!doctype html><body>${wellFormed(html)}`).window

  const sections = []
  let current = ''
  let hasWords = false
  const flush = () => {
    if (current) sections.push({ html: current, translate: hasWords })
    current = ''
    hasWords = false
  }

  for (const node of document.body.childNodes) {
    const isElement = node.nodeType === Node.ELEMENT_NODE
    if (!isElement && node.nodeType !== Node.TEXT_NODE) continue
    const piece = serialize(node, document)
    const wordy = HAS_WORDS.test(node.textContent ?? '')

    if (isElement && !wordy && (node.matches(EMBED) || node.querySelector(EMBED))) {
      flush()
      sections.push({ html: piece, translate: false })
      continue
    }
    if (current && current.length + piece.length > sectionChars) flush()
    current += piece
    hasWords ||= wordy
  }
  flush()
  return sections
}

const EMBED = 'iframe, [data-x-id], [data-egift], [data-image]'

function serialize(node, document) {
  const holder = document.createElement('div')
  holder.append(node.cloneNode(true))
  return holder.innerHTML
}

/**
 * `Promise.all(items.map(fn))`, with at most `limit` running at once — a very
 * long article would otherwise trip the API's rate limit.
 */
export async function mapWithLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
