// =============================================================================
//  lib/articleRail.ts — every published article, ranked, and the rows to show.
//
//  Shared by the front page (app/api/articles/rail) and the "keep reading" list
//  under an article (app/api/articles/more). Both work the same way: rank a slim
//  index of everything, pick from it, then look up the full rows for just those.
//  Both halves are cached for a minute and cleared by ARTICLES_RAIL_CACHE_TAG.
//
//  Unlock counts come from get_unlock_counts, so they are always verified
//  on-chain unlocks with house/AI unlockers left out.
//
//  posts.published_at is null on paid-flow posts — created_at is the real
//  publication moment there, so both are selected and coalesced.
// =============================================================================

import { unstable_cache } from "next/cache";
import { adminDb } from "@/lib/db";
import { fetchAllUnlockCountRows } from "@/lib/supabaseUnlockCounts";
import { articleViews, publicViewCounts } from "@/lib/viewCounts";
import { getAuthedAccount } from "@/lib/authHelpers";
import { blockedAccountIds } from "@/lib/feedBlocks";
import { cleanTopics } from "@/lib/topics";
import { rankRail, type RailEntry, type RailRange } from "@/lib/articleRailPaging";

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

// The unlock-count window for a range: 24h / 7d back, or null (all-time) for
// 'all' and 'latest'.
function sinceFor(range: RailRange): string | null {
  if (range === "24h") return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  if (range === "7d") return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  return null;
}

export type RailStory = {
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
  // True when there are no free opening lines because the paywall comes first.
  locked: boolean;
  // lib/topics id; null = none chosen yet.
  topic: string | null;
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
  // All-time views, null if they couldn't be read. Shown, never ranked by.
  views: number | null;
};

const bare = (address: string) => address.replace(/^ecash:/, "").toLowerCase();
const shortAddr = (address: string) => {
  const b = bare(address);
  return `${b.slice(0, 8)}…${b.slice(-4)}`;
};

const publishedAt = (p: { published_at: string | null; created_at: string | null }) =>
  p.published_at ?? p.created_at ?? new Date(0).toISOString();

// Every published article in this lens's order: ids, dates and counts only, so
// it stays small (~130 KB at 700 articles) however far a reader scrolls. Throws on
// a failed read rather than returning a short list, because this is cached: a
// blip would otherwise print an empty front page for everyone for a minute.
async function loadRanking(range: RailRange): Promise<RailEntry[]> {
  type IndexRow = {
    id: string; author_id: string | null; published_at: string | null; created_at: string | null;
    topic: string | null;
  };
  const rows: IndexRow[] = [];
  for (let from = 0; ; from += SELECT_MAX) {
    const { data, error } = await supabase
      .from("posts").select("id, author_id, published_at, created_at, topic").eq("published", true)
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
    rows.map((r) => ({
      id: r.id,
      at: Date.parse(publishedAt(r)) || 0,
      count: count.get(r.id) ?? 0,
      by: r.author_id,
      topic: r.topic,
    })),
    range,
  );
}

// The full rows for one page, in the order given.
async function loadStories(entries: RailEntry[], range: RailRange): Promise<RailStory[]> {
  type PostRow = {
    id: string; title: string; slug: string; teaser: string | null;
    price_xec: number | null; reading_time_minutes: number | null;
    published_at: string | null; created_at: string | null; author_id: string | null;
    legacy: boolean | null; topic: string | null;
  };
  const ids = entries.map((e) => e.id);
  if (ids.length === 0) return [];

  const [postRes, unlockRes, commentRes, views] = await Promise.all([
    supabase
      .from("posts")
      .select("id, title, slug, teaser, price_xec, reading_time_minutes, published_at, created_at, author_id, legacy, topic")
      .eq("published", true).in("id", ids),
    // 'latest' isn't ranked by unlocks but still shows them (all-time); the other
    // lenses already have the count they were ranked on.
    range === "latest" ? fetchAllUnlockCountRows(supabase, ids, null) : null,
    supabase.rpc("get_comment_counts", { post_ids: ids }),
    publicViewCounts(supabase, { articles: ids }),
  ]);
  if (postRes.error) throw new Error(`articles page: ${postRes.error.message}`);
  const posts = (postRes.data ?? []) as PostRow[];

  // Only asked for stories with nothing to preview: the front page says "100 XEC to
  // unlock" there, which must not be said of a free article that is all pictures.
  const blank = posts.filter((p) => !p.teaser?.trim()).map((p) => p.id);
  const lockedRes = blank.length
    ? await supabase.from("posts").select("id").in("id", blank).ilike("body", "%data-paywall-break%")
    : null;
  const locked = new Set(((lockedRes?.data ?? []) as Array<{ id: string }>).map((r) => r.id));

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
      locked: locked.has(p.id),
      topic: p.topic,
      at: publishedAt(p),
      author: (p.author_id ? byline.get(p.author_id) : null) ?? "an author",
      authorAccountId: (p.author_id ? accountByAuthor.get(p.author_id) : null) ?? null,
      count: count.get(p.id) ?? 0,
      comments: comments.get(p.id) ?? 0,
      views: articleViews(views, p.id),
    };
  });
}

export const cachedRanking = unstable_cache(loadRanking, ["articles-rail-ranking-by-topic"], CACHE);
export const cachedStories = unstable_cache(loadStories, ["articles-rail-stories-by-topic"], CACHE);

// The article an admin picked for the big spot above "Latest" (/admin/top-story), or
// null. The page is complete without one, so a failed read (or sql/top_story.sql not
// run yet) only means there isn't one this minute.
async function loadTopStory(): Promise<RailStory | null> {
  const { data, error } = await supabase.from("top_story").select("post_id").maybeSingle();
  if (error && error.code !== "PGRST205") console.error("[top-story]", error.message);
  if (!data) return null;
  const [story] = await loadStories([{ id: data.post_id, at: 0, count: 0, by: null }], "latest");
  return story ?? null;
}

export const cachedTopStory = unstable_cache(loadTopStory, ["articles-top-story-by-topic"], CACHE);

/** The signed-in reader's account id, or null. Never throws: nothing on the front
 *  page needs to know who's reading. */
export async function viewerAccountId(): Promise<string | null> {
  try {
    return (await getAuthedAccount())?.accountId ?? null;
  } catch {
    return null;
  }
}

/** Drop stories by anyone the viewer has blocked (either direction).
 *
 *  Runs ON TOP of the shared cache — the same shape the feed uses
 *  (getCachedForYouPage): the heavy list is computed once for everyone and only
 *  this cheap filter is per-request, so blocked writers never reach the browser.
 *  Logged-out visitors have no blocks and skip it; any read failure falls back to
 *  the public list. */
export async function withoutBlocked(stories: RailStory[], accountId: string | null): Promise<RailStory[]> {
  if (!accountId || stories.length === 0) return stories;
  try {
    const blocked = await blockedAccountIds(supabase, accountId);
    if (blocked.size === 0) return stories;
    return stories.filter((s) => !(s.authorAccountId && blocked.has(s.authorAccountId)));
  } catch {
    return stories;
  }
}

/** The topics this reader picked (accounts.favorite_topics), or null if they never
 *  have, aren't signed in, or it couldn't be read. */
export async function savedTopics(accountId: string | null): Promise<string[] | null> {
  if (!accountId) return null;
  const { data, error } = await supabase
    .from("accounts").select("favorite_topics").eq("id", accountId).maybeSingle();
  if (error) console.error("[favorite-topics]", error.message);
  return data?.favorite_topics ? cleanTopics(data.favorite_topics) : null;
}
