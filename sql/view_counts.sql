-- View counts for feed posts and articles.
--
-- A view = one reader, one item, one UTC day. The browser decides when something
-- was really looked at (lib/viewTracker.js) and reports it to /api/views, which
-- calls record_views. Counts live in their OWN table, not on feed_posts/posts, so
-- a view never rewrites a post row and the site works the same if this file
-- hasn't been run yet.
--
-- NEVER feed these numbers into ranking, rewards or contests: a view is free, so
-- it can be faked. Only things that cost XEC may move money or rank.
--
-- Apply in the Supabase SQL editor. Safe to re-run, and safe to run before or
-- after the code deploys. Service-role only: RLS on, NO policies (see CLAUDE.md).

-- When counting began. Re-running keeps the first date.
CREATE TABLE IF NOT EXISTS public.view_counting (
  only_row    boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  started_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.view_counting DEFAULT VALUES ON CONFLICT DO NOTHING;

-- item_id is feed_posts.txid for a post and posts.id for an article.
CREATE TABLE IF NOT EXISTS public.view_counts (
  kind     text   NOT NULL CHECK (kind IN ('post', 'article')),
  item_id  text   NOT NULL,
  views    bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, item_id)
);

-- Who has been counted today, as a scrambled code (lib/viewReader.js) that changes
-- daily. Only there to spot repeats: record_views deletes old days.
CREATE TABLE IF NOT EXISTS public.view_seen (
  day      date NOT NULL,
  kind     text NOT NULL,
  item_id  text NOT NULL,
  reader   text NOT NULL,
  PRIMARY KEY (day, kind, item_id, reader)
);

ALTER TABLE public.view_counting ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.view_counts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.view_seen     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.view_counting, public.view_counts, public.view_seen FROM anon, authenticated;

-- Count a batch of views. Ignores ids that don't exist, deleted posts, unpublished
-- articles, the author's own views, and anything this reader was counted for today.
CREATE OR REPLACE FUNCTION public.record_views(
  p_reader text, p_account uuid, p_posts text[], p_articles uuid[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
  WITH items AS (
    SELECT 'post'::text AS kind, f.txid AS item_id
    FROM feed_posts f
    WHERE f.txid = ANY (p_posts)
      AND f.deleted_at IS NULL
      AND f.author_account_id IS DISTINCT FROM coalesce(p_account, '00000000-0000-0000-0000-000000000000'::uuid)
    UNION ALL
    SELECT 'article', p.id::text
    FROM posts p
    WHERE p.id = ANY (p_articles)
      AND p.published
      AND NOT EXISTS (
        SELECT 1 FROM accounts a WHERE a.id = p_account AND a.author_id = p.author_id
      )
  ), fresh AS (
    INSERT INTO view_seen (day, kind, item_id, reader)
    SELECT v_today, kind, item_id, p_reader FROM items
    ON CONFLICT DO NOTHING
    RETURNING kind, item_id
  )
  INSERT INTO view_counts AS c (kind, item_id, views)
  -- Ordered so two overlapping batches can't lock the same rows in opposite order.
  SELECT kind, item_id, 1 FROM fresh ORDER BY kind, item_id
  ON CONFLICT (kind, item_id) DO UPDATE SET views = c.views + 1;

  -- Yesterday stays so nothing is lost around midnight.
  DELETE FROM view_seen s
  WHERE s.ctid IN (
    SELECT o.ctid FROM view_seen o WHERE o.day < v_today - 1
    LIMIT 5000 FOR UPDATE SKIP LOCKED
  );
END $$;

-- What everyone may see: items published since counting began, from 10 views up.
-- Anything else is left out here, so the browser never receives a hidden count.
CREATE OR REPLACE FUNCTION public.get_public_view_counts(p_posts text[], p_articles uuid[])
RETURNS TABLE (kind text, item_id text, views bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.kind, c.item_id, c.views
  FROM view_counts c
  JOIN feed_posts f ON f.txid = c.item_id
  CROSS JOIN view_counting s
  WHERE c.kind = 'post' AND c.item_id = ANY (p_posts) AND c.views >= 10
    AND f.deleted_at IS NULL AND f.created_at >= s.started_at
  UNION ALL
  SELECT c.kind, c.item_id, c.views
  FROM view_counts c
  JOIN posts p ON p.id::text = c.item_id
  CROSS JOIN view_counting s
  WHERE c.kind = 'article' AND c.item_id = ANY (p_articles::text[]) AND c.views >= 10
    AND p.id = ANY (p_articles)
    AND p.published AND coalesce(p.published_at, p.created_at) >= s.started_at
$$;

-- What an author may see: every count on their own work.
CREATE OR REPLACE FUNCTION public.get_own_view_counts(p_account uuid, p_posts text[], p_articles uuid[])
RETURNS TABLE (kind text, item_id text, views bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.kind, c.item_id, c.views
  FROM view_counts c
  JOIN feed_posts f ON f.txid = c.item_id
  WHERE c.kind = 'post' AND c.item_id = ANY (p_posts) AND f.author_account_id = p_account
  UNION ALL
  SELECT c.kind, c.item_id, c.views
  FROM view_counts c
  JOIN posts p ON p.id::text = c.item_id
  JOIN accounts a ON a.author_id = p.author_id
  WHERE c.kind = 'article' AND c.item_id = ANY (p_articles::text[])
    AND p.id = ANY (p_articles) AND a.id = p_account
$$;

REVOKE ALL ON FUNCTION public.record_views(text, uuid, text[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_view_counts(text[], uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_own_view_counts(uuid, text[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_views(text, uuid, text[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_public_view_counts(text[], uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_own_view_counts(uuid, text[], uuid[]) TO service_role;
