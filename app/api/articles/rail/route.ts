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
//  `?topic=` narrows that to one topic (lib/topics.js), in the same order. `top` then
//  only comes along if it's on that topic. `?topic=you&likes=a,b` is "For you": the
//  first few stories on the reader's own topics, marked `featured`, then everything
//  else as usual. The browser sends the topics it knows; a signed-in reader's first
//  page also returns the ones saved to their account (`favorites`), so a new device
//  catches up.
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
import {
  cachedRanking, cachedStories, cachedTopStory, savedTopics, viewerAccountId, withoutBlocked, type RailStory,
} from "@/lib/articleRail";
import { forYouPage, parseRailCursor, type RailRange } from "@/lib/articleRailPaging";
import { cleanTopics, FOR_YOU, isTopic } from "@/lib/topics";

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

  const topic = params.get("topic");
  const likes = topic === FOR_YOU ? cleanTopics((params.get("likes") ?? "").split(",")) : [];

  let list: RailStory[];
  let nextCursor: string | null;
  let featured: Set<string>;
  let top: RailStory | null = null;
  // Who's reading doesn't change the shared lists, so look both up at once.
  const reader = viewerAccountId();
  const saved = cursor ? null : reader.then(savedTopics).catch(() => null);
  try {
    let ranked = await cachedRanking(range);
    if (isTopic(topic)) ranked = ranked.filter((e) => e.topic === topic);
    const page = forYouPage(ranked, range, cursor, likes);
    ({ nextCursor, featured } = page);
    [list, top] = await Promise.all([
      cachedStories(page.entries, range),
      // Extra, so a failure here mustn't cost the reader the list.
      range === "latest" && !cursor ? cachedTopStory().catch(() => null) : null,
    ]);
  } catch (e) {
    console.error("[articles/rail]", e);
    return NextResponse.json({ ok: false, error: "Couldn't load articles" }, { status: 503 });
  }
  if (isTopic(topic) && top?.topic !== topic) top = null;

  const shown = new Set(
    (await withoutBlocked(top ? [top, ...list] : list, await reader)).map((s) => s.id),
  );
  return NextResponse.json({
    ok: true,
    range,
    stories: list
      .filter((s) => shown.has(s.id))
      .map((s) => (featured.has(s.id) ? { ...s, featured: true } : s)),
    nextCursor,
    top: top && shown.has(top.id) ? top : null,
    favorites: await saved,
  });
}
