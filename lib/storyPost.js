// A feed post that links an article shows the story itself (ArticleCard's "story"
// look), title included. Most such posts also have the title as their text, so this
// takes it out and leaves what the poster added, if anything.

const EDGE = /^[\s"'“”‘’`|:;,.\-–—]+|[\s"'“”‘’`|:;,\-–—]+$/g

/** @returns {string} the poster's own words, '' when there are none */
export function withoutArticleTitle(text, title) {
  const body = String(text ?? '').trim()
  const words = String(title ?? '').trim().split(/\s+/).filter(Boolean)
  if (!body || !words.length) return body
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i')
  const m = re.exec(body)
  if (!m) return body
  // Only a title standing on its own line, or at either end. One used inside a
  // sentence ("I loved The Lamp because…") is part of what they wrote.
  const before = body.slice(0, m.index)
  const after = body.slice(m.index + m[0].length)
  const opens = !before.replace(EDGE, '') || /\n\s*["'“‘]?$/.test(before)
  const closes = !after.replace(EDGE, '').replace(/^[.!?]+$/, '') || /^["'”’.!?]*\s*\n/.test(after)
  if (!closes && !(opens && !/^\s+\p{Ll}/u.test(after))) return body
  const rest = [before, after].map((s) => s.replace(EDGE, '')).filter((s) => /[^\s.!?]/.test(s))
  return rest.join('\n\n')
}
