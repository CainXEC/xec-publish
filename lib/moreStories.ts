// =============================================================================
//  lib/moreStories.ts — which articles to offer under the one just read.
//
//  Two short lists, both picked from the front page's own rankings:
//    author  the same writer's newest others
//    others  from the site's recent articles, the most unlocked one by each of the
//            other writers. Recent-and-liked, because the plain newest list is
//            already beside the article on desktop, and a weekly most-read list
//            can be empty in a quiet week.
// =============================================================================

import type { RailEntry } from "@/lib/articleRailPaging";

export const MORE_FROM_AUTHOR = 3;
export const MORE_FROM_OTHERS = 3;
/** Shown instead when the writer has nothing else (most have one article). */
export const MORE_FROM_OTHERS_ALONE = 5;
/** How far back "recent" goes, in articles rather than days: a quiet month still
 *  has something to offer. */
export const RECENT = 40;
// Extra picks, so dropping a few blocked writers doesn't leave gaps.
const SPARE = 5;

export function pickMoreStories(
  postId: string,
  newest: RailEntry[],
  /** All-time unlocks, as rankRail('all') gives them (unread articles left out). */
  unlocked: RailEntry[],
): { author: RailEntry[]; others: RailEntry[] } {
  const writer = newest.find((e) => e.id === postId)?.by ?? null;
  const author = writer
    ? newest.filter((e) => e.by === writer && e.id !== postId).slice(0, MORE_FROM_AUTHOR)
    : [];

  const unlocks = new Map(unlocked.map((e) => [e.id, e.count]));
  // A stable sort, so equally unlocked stories stay newest first.
  const recent = newest
    .slice(0, RECENT)
    .sort((a, b) => (unlocks.get(b.id) ?? 0) - (unlocks.get(a.id) ?? 0));

  const seen = new Set<string>(writer ? [writer] : []);
  const others: RailEntry[] = [];
  for (const e of recent) {
    if (others.length >= MORE_FROM_OTHERS_ALONE + SPARE) break;
    // An article with no writer on file stands for itself.
    const who = e.by ?? e.id;
    if (e.id === postId || seen.has(who)) continue;
    seen.add(who);
    others.push(e);
  }
  return { author, others };
}
