// =============================================================================
//  articleRailMemory — the front page keeps your place.
//
//  The rail is rebuilt every time you move between a thread, a forum and an
//  article, and it now runs to hundreds of stories: without this, opening #80 and
//  coming back would drop you at #1 to scroll down all over again. So the lens,
//  the stories loaded so far and how far down you were live here, outside React,
//  for as long as the tab does. A full page load starts fresh.
//
//  Browser only — it's written from effects, so on the server it's always empty
//  and the first client render matches the server's.
// =============================================================================

/** Window event: an admin changed the top story or an article's topic on this page,
 *  so an open front page should load again (TopStoryButton, TopicFixer →
 *  useArticleRail). */
export const RAIL_CHANGED = 'pow:rail-changed'

const KEEP_MS = 30 * 60_000

let kept = null // the rail's data (see useArticleRail) + { scrollTop, at }

/** What the rail was showing, or null if that was too long ago to go back to. */
export function recallRail() {
  return kept && Date.now() - kept.at < KEEP_MS ? kept : null
}

/** The rail's current list. Its place carries over within a lens (the sort and the
 *  topic together); another lens starts at the top. */
export function rememberRail(data) {
  const scrollTop = kept?.lens === data.lens ? kept.scrollTop : 0
  kept = { ...data, scrollTop, at: Date.now() }
}

export function rememberRailScroll(scrollTop) {
  if (kept) kept = { ...kept, scrollTop, at: Date.now() }
}

export function forgetRail() {
  kept = null
}
