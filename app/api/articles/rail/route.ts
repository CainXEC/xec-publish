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
//                      read filter — a plain chronology.
//  `?cursor=` is the previous response's nextCursor: the page after it (see
//  lib/articleRailPaging.ts). nextCursor is null on the last page.
//
//  Reader counts come from the get_unlock_counts RPC, so "reads" always means
//  verified unlocks, never views — and it excludes house/AI unlockers
//  (authors.is_ai) so a patron's grants can't inflate this public reach ranking
//  (sql/rpc_get_unlock_counts.sql). It takes a nullable `since` (NULL =
//  all-time), so one value drives every window.
//
//  posts.published_at is null on paid-flow posts — created_at is the real
//  publication moment there, so both are selected and coalesced.
// =============================================================================

import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { adminDb } from "@/lib/db";
import { fetchAllUnlockCountRows } from "@/lib/supabaseUnlockCounts";
import { getAuthedAccount } from "@/lib/authHelpers";
import { blockedAccountIds } from "@/lib/feedBlocks";
import {
  parseRailCursor,
  railPage,
  rankRail,
  type RailEntry,
  type RailRange,
} from "@/lib/articleRailPaging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Deleting or publishing an article calls revalidateTag(ARTICLES_RAIL_CACHE_TAG)
// so the rail drops/picks it up immediately instead of waiting out the window
// below — see app/dashboard/deletePost.js. Before this tag existed the rail was
// only ever cached via a raw Cache-Control header, which a hard delete has no
// way to reach: revalidateTag/revalidatePath purge Next's OWN Data Cache, not a
// CDN entry created from a manually-set header on a force-dynamic route. Moving
// the caching into unstable_cache (same mechanism getFeed.js's FEED_CACHE_TAG
// uses) is what makes on-demand invalidation possible at all.
export const ARTICLES_RAIL_CACHE_TAG = "articles-rail";

const supabase = adminDb();

// A minute of shared caching: publishes and deletes are rare, and both clear the
// tag above.
const CACHE = { tags: [ARTICLES_RAIL_CACHE_TAG], revalidate: 60 };
// Supabase returns at most this many rows per select, whatever you ask for.
const SELECT_MAX = 1000;

function parseRange(v: string | null): RailRange {
  return v === "24h" || v === "all" || v === "latest" ? v : "7d";
}
// The unlock-count window for a range: 24h / 7d back, or null (all-time) for
// 'all' and 'latest'.
function sinceFor(range: RailRange): string | null {
  if (range === "24h") return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  if (range === "7d") return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  return null;
}

type RailStory = {
  id: string;
  title: string;
  slug: string;
  // Imported legacy posts keep their root permalink /{slug} (app/[slug]/page.js);
  // current posts live at /posts/{slug}. The client routes on this flag so a
  // resurfaced legacy article links to the page that can actually serve it.
  legacy: boolean;
  teaser: string | null;
  priceXec: number | null;
  readMinutes: number | null;
  at: string;
  author: string;
  // The author's ACCOUNT id (accounts.id), resolved from posts.author_id via the
  // accounts join already done for bylines. Used server-side to drop stories by
  // authors the viewer has blocked; also carried in the response like the feed
  // exposes author_account_id per post.
  authorAccountId: string | null;
  // Unlock count over the selected window (all-time for 'all'/'latest'). The
  // ranking basis for the most-read ranges; shown beside the byline.
  count: number;
  comments: number;
};

const bare = (address: string) => address.replace(/^ecash:/, "").toLowerCase();
const shortAddr = (address: string) => {
  const b = bare(address);
  return `${b.slice(0, 8)}…${b.slice(-4)}`;
};

const publishedAt = (p: { published_at: string | null; created_at: string | null }) =>
  p.published_at ?? p.created_at ?? new Date(0).toISOString();

// Every published article in this lens's order: ids, dates and counts only, so
// it stays small (~90 KB at 700 articles) however far a reader scrolls. Throws on
// a failed read rather than returning a short list, because this is cached: a
// blip would otherwise print an empty front page for everyone for a minute.
async function loadRanking(range: RailRange): Promise<RailEntry[]> {
  type IndexRow = { id: string; published_at: string | null; created_at: string | null };
  const rows: IndexRow[] = [];
  for (let from = 0; ; from += SELECT_MAX) {
    const { data, error } = await supabase
      .from("posts").select("id, published_at, created_at").eq("published", true)
      .not("slug", "is", null).neq("slug", "")
      .not("title", "is", null).neq("title", "")
      .order("id").range(from, from + SELECT_MAX - 1);
    if (error) throw new Error(`articles index: ${error.message}`);
    rows.push(...((data ?? []) as IndexRow[]));
    if ((data ?? []).length < SELECT_MAX) break;
  }

  const count = new Map<string, number>();
  if (range !== "latest" && rows.length > 0) {
    const res = await fetchAllUnlockCountRows(supabase, rows.map((r) => r.id), sinceFor(range));
    if (!res.rows) throw new Error(`article unlock counts: ${res.error?.message}`);
    for (const r of res.rows) count.set(r.post_id, Number(r.count) || 0);
  }

  return rankRail(
    rows.map((r) => ({ id: r.id, at: Date.parse(publishedAt(r)) || 0, count: count.get(r.id) ?? 0 })),
    range,
  );
}

// The full rows for one page, in the order given.
async function loadStories(entries: RailEntry[], range: RailRange): Promise<RailStory[]> {
  type PostRow = {
    id: string; title: string; slug: string; teaser: string | null;
    price_xec: number | null; reading_time_minutes: number | null;
    published_at: string | null; created_at: string | null; author_id: string | null;
    legacy: boolean | null;
  };
  const ids = entries.map((e) => e.id);
  if (ids.length === 0) return [];

  const [postRes, unlockRes, commentRes] = await Promise.all([
    supabase
      .from("posts")
      .select("id, title, slug, teaser, price_xec, reading_time_minutes, published_at, created_at, author_id, legacy")
      .eq("published", true).in("id", ids),
    // 'latest' isn't ranked by unlocks but still shows them (all-time); the other
    // lenses already have the count they were ranked on.
    range === "latest" ? fetchAllUnlockCountRows(supabase, ids, null) : null,
    supabase.rpc("get_comment_counts", { post_ids: ids }),
  ]);
  if (postRes.error) throw new Error(`articles page: ${postRes.error.message}`);
  const posts = (postRes.data ?? []) as PostRow[];

  const count = new Map(entries.map((e) => [e.id, e.count]));
  for (const r of unlockRes?.rows ?? []) count.set(r.post_id, Number(r.count) || 0);
  const comments = new Map<string, number>();
  for (const r of (commentRes.data ?? []) as Array<{ post_id: string; count: number }>) {
    comments.set(r.post_id, Number(r.count) || 0);
  }

  // ---- author bylines: account display handle, else the author's address ----
  const authorIds = [...new Set(posts.map((p) => p.author_id).filter(Boolean))] as string[];
  const byline = new Map<string, string>();
  // author_id → account id (accounts.id), for the block filter in GET. Populated
  // from the SAME accounts lookup the bylines use — no extra query.
  const accountByAuthor = new Map<string, string>();
  if (authorIds.length > 0) {
    const [{ data: accounts }, { data: authors }] = await Promise.all([
      supabase.from("accounts").select("id, author_id, display_handle").in("author_id", authorIds),
      supabase.from("authors").select("id, xec_address").in("id", authorIds),
    ]);
    for (const a of (authors ?? []) as Array<{ id: string; xec_address: string | null }>) {
      if (a.xec_address) byline.set(a.id, shortAddr(a.xec_address));
    }
    for (const a of (accounts ?? []) as Array<{ id: string; author_id: string; display_handle: string | null }>) {
      if (a.display_handle) byline.set(a.author_id, `@${a.display_handle}`);
      accountByAuthor.set(a.author_id, a.id);
    }
  }

  const byId = new Map(posts.map((p) => [p.id, p]));
  return ids.flatMap((id) => {
    const p = byId.get(id);
    if (!p) return []; // unpublished since the ranking was cached
    return {
      id: p.id,
      title: p.title,
      slug: p.slug,
      legacy: p.legacy === true,
      teaser: p.teaser,
      priceXec: p.price_xec,
      readMinutes: p.reading_time_minutes,
      at: publishedAt(p),
      author: (p.author_id ? byline.get(p.author_id) : null) ?? "an author",
      authorAccountId: (p.author_id ? accountByAuthor.get(p.author_id) : null) ?? null,
      count: count.get(p.id) ?? 0,
      comments: comments.get(p.id) ?? 0,
    };
  });
}

const cachedRanking = unstable_cache(loadRanking, ["articles-rail-ranking"], CACHE);
const cachedStories = unstable_cache(loadStories, ["articles-rail-stories"], CACHE);

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const range = parseRange(params.get("range"));
  const cursor = parseRailCursor(params.get("cursor"));
  if (params.get("cursor") && !cursor) {
    return NextResponse.json({ ok: false, error: "bad cursor" }, { status: 400 });
  }

  let list: RailStory[];
  let nextCursor: string | null;
  try {
    const page = railPage(await cachedRanking(range), range, cursor);
    nextCursor = page.nextCursor;
    list = await cachedStories(page.entries, range);
  } catch (e) {
    console.error("[articles/rail]", e);
    return NextResponse.json({ ok: false, error: "Couldn't load articles" }, { status: 503 });
  }

  // Per-viewer block filter ON TOP of the shared cache — the same shape the feed
  // uses (getCachedForYouPage): the heavy list is computed once for everyone;
  // only this cheap filter is per-request. Drop stories by an author the viewer
  // has blocked (either direction), so blocked writers don't reach the browser —
  // no client-side flash. Logged-out visitors have no blocks and skip it; any
  // read failure falls back to the public list (never worse than today).
  let stories = list;
  try {
    const acct = await getAuthedAccount();
    if (acct?.accountId) {
      const blocked = await blockedAccountIds(supabase, acct.accountId);
      if (blocked.size > 0) {
        stories = list.filter((s) => !(s.authorAccountId && blocked.has(s.authorAccountId)));
      }
    }
  } catch {
    /* no session / read failure → serve the unfiltered public list */
  }

  return NextResponse.json({ ok: true, range, stories, nextCursor });
}
