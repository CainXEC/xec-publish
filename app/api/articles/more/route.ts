// =============================================================================
//  app/api/articles/more/route.ts — what to read next, under an article.
//
//  GET ?post=<posts.id> → { ok, author: [...], others: [...] }, in the front
//  page's row shape. Which stories: lib/moreStories.ts. Public facts only (title,
//  byline, length, counts) — never any of an article's text.
// =============================================================================

import { NextResponse } from "next/server";
import { cachedRanking, cachedStories, viewerAccountId, withoutBlocked } from "@/lib/articleRail";
import {
  MORE_FROM_OTHERS,
  MORE_FROM_OTHERS_ALONE,
  pickMoreStories,
} from "@/lib/moreStories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const postId = new URL(request.url).searchParams.get("post") ?? "";
  if (!UUID.test(postId)) {
    return NextResponse.json({ ok: false, error: "bad post" }, { status: 400 });
  }

  try {
    const [newest, unlocked] = await Promise.all([cachedRanking("latest"), cachedRanking("all")]);
    const pick = pickMoreStories(postId, newest, unlocked);
    const [picked, viewer] = await Promise.all([
      cachedStories([...pick.author, ...pick.others], "latest"),
      viewerAccountId(),
    ]);
    const rows = await withoutBlocked(picked, viewer);

    const row = ({ id, title, slug, legacy, readMinutes, author, count }: (typeof rows)[number]) =>
      ({ id, title, slug, legacy, readMinutes, author, count });
    const mine = new Set(pick.author.map((e) => e.id));
    const author = rows.filter((r) => mine.has(r.id)).map(row);
    const others = rows
      .filter((r) => !mine.has(r.id))
      .slice(0, author.length > 0 ? MORE_FROM_OTHERS : MORE_FROM_OTHERS_ALONE)
      .map(row);
    return NextResponse.json({ ok: true, author, others });
  } catch (e) {
    console.error("[articles/more]", e);
    return NextResponse.json({ ok: false, error: "Couldn't load articles" }, { status: 503 });
  }
}
