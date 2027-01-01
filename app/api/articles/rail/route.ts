// =============================================================================
//  app/api/articles/rail/route.ts — the front page's "front page" rail.
//
//  ONE filtered list of every published article, 25 at a time. `?range=` picks
//  the lens (default 7d):
//    24h / 7d / all  → MOST READ: ranked by verified on-chain unlock volume over
//                      that window (24h/7d/all-time). An OLD or legacy article
//                      being unlocked a lot right now ranks on that alone,
//                      whatever its age. #1 is the hero.
//    latest          → newest published first (published_at ?? created_at), no
//                      read filter — a plain chronology. Its first page also
//                      carries `top`, the story for the big spot above it.
//  `?cursor=` is the previous response's nextCursor: the page after it (see
//  lib/articleRailPaging.ts). nextCursor is null on the last page.
//
//  Reader counts come from the get_unlock_counts RPC, so "reads" always means
//  verified unlocks, never views — and it excludes house/AI unlockers
//  (authors.is_ai) so a patron's grants can't inflate this public reach ranking
//  (sql/rpc_get_unlock_counts.sql). It takes a nullable `since` (NULL =
//  all-time), so one value drives every window.
// =============================================================================

import { NextResponse } from "next/server";
import { cachedRanking, cachedStories, cachedTopStory, withoutBlocked, type RailStory } from "@/lib/articleRail";
import { parseRailCursor, railPage, type RailRange } from "@/lib/articleRailPaging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseRange(v: string | null): RailRange {
  return v === "24h" || v === "all" || v === "latest" ? v : "7d";
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const range = parseRange(params.get("range"));
  const cursor = parseRailCursor(params.get("cursor"));
  if (params.get("cursor") && !cursor) {
    return NextResponse.json({ ok: false, error: "bad cursor" }, { status: 400 });
  }

  let list: RailStory[];
  let nextCursor: string | null;
  let top: RailStory | null = null;
  try {
    const page = railPage(await cachedRanking(range), range, cursor);
    nextCursor = page.nextCursor;
    [list, top] = await Promise.all([
      cachedStories(page.entries, range),
      // Extra, so a failure here mustn't cost the reader the list.
      range === "latest" && !cursor ? cachedTopStory().catch(() => null) : null,
    ]);
  } catch (e) {
    console.error("[articles/rail]", e);
    return NextResponse.json({ ok: false, error: "Couldn't load articles" }, { status: 503 });
  }

  const [stories, shown] = await Promise.all([withoutBlocked(list), withoutBlocked(top ? [top] : [])]);
  return NextResponse.json({ ok: true, range, stories, nextCursor, top: shown[0] ?? null });
}
