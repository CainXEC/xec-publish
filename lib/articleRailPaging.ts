// =============================================================================
//  lib/articleRailPaging.ts — order the front page, and cut it into pages.
//
//  The route (app/api/articles/rail/route.ts) ranks a slim index of EVERY
//  published article — id, date, unlock count — and only looks up the full rows
//  for the page being asked for.
//
//  Pages are cut by position in the ORDER, not by row number: a cursor is the
//  last story's own sort key, and the next page is whatever sorts after it. An
//  article published or deleted between two pages can't repeat a story or skip
//  one, and the cursor still works if the story it names is gone.
//
//  "For you" moves a reader's favorite topics to the front of that order, but only
//  the first FEATURED of them, and only on page one. That keeps new stories on
//  other topics a short scroll away, and every later page an ordinary one.
// =============================================================================

export const RAIL_PAGE_SIZE = 25;

export type RailRange = "24h" | "7d" | "all" | "latest";

/** One article in the index. `at` is publication time in ms; `count` is unlocks
 *  over the lens's window ('latest' doesn't rank by it and leaves it 0); `by` is
 *  its author_id; `topic` a lib/topics id. */
export type RailEntry = {
  id: string; at: number; count: number; by?: string | null; topic?: string | null;
};

/** Newest first; the most-read lenses put unlocks ahead of that. The id settles
 *  exact ties so the order is total — a cursor needs that to be unambiguous. */
function compare(range: RailRange) {
  return (a: RailEntry, b: RailEntry): number =>
    (range === "latest" ? 0 : b.count - a.count) ||
    b.at - a.at ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The whole lens in reading order. A most-read lens drops what nobody has
 *  unlocked in its window: there's nothing for it to be "most read" about. */
export function rankRail(entries: RailEntry[], range: RailRange): RailEntry[] {
  const kept = range === "latest" ? [...entries] : entries.filter((e) => e.count > 0);
  return kept.sort(compare(range));
}

const encodeCursor = (e: RailEntry) => `${e.count}_${e.at}_${e.id}`;

/** A cursor off the query string → its sort key, or null if it isn't one. */
export function parseRailCursor(raw: string | null): RailEntry | null {
  const m = /^(\d{1,9})_(\d{1,15})_([0-9a-f-]{36})$/.exec(raw ?? "");
  return m ? { count: Number(m[1]), at: Number(m[2]), id: m[3] } : null;
}

/** The page after `cursor` (null = the first), and the cursor for the one after
 *  that (null = this was the last). */
export function railPage(
  ranked: RailEntry[],
  range: RailRange,
  cursor: RailEntry | null,
  size: number = RAIL_PAGE_SIZE,
): { entries: RailEntry[]; nextCursor: string | null } {
  const after = compare(range);
  const found = cursor ? ranked.findIndex((e) => after(cursor, e) < 0) : 0;
  const start = found === -1 ? ranked.length : found;
  const entries = ranked.slice(start, start + size);
  const last = entries.at(-1);
  const hasMore = start + size < ranked.length;
  return { entries, nextCursor: hasMore && last ? encodeCursor(last) : null };
}

/** How many stories from a reader's own topics lead "For you". Less than a page, so
 *  page one always reaches the rest. */
export const FEATURED = 10;

/** "For you": railPage, with the first few stories on `topics` moved to the top.
 *  `featured` says which; everything else follows in its usual order. With no topics
 *  it's simply the usual page. */
export function forYouPage(
  ranked: RailEntry[],
  range: RailRange,
  cursor: RailEntry | null,
  topics: string[],
): { entries: RailEntry[]; nextCursor: string | null; featured: Set<string> } {
  const first = ranked.filter((e) => e.topic && topics.includes(e.topic)).slice(0, FEATURED);
  const featured = new Set(first.map((e) => e.id));
  const rest = ranked.filter((e) => !featured.has(e.id));
  if (cursor) return { ...railPage(rest, range, cursor), featured };
  const page = railPage(rest, range, null, RAIL_PAGE_SIZE - first.length);
  return { entries: [...first, ...page.entries], nextCursor: page.nextCursor, featured };
}
