-- Pictures in articles (lib/articleImages.js). RUN THIS BEFORE DEPLOYING the code
-- that reads posts.paid_images — every article page selects it.
--
-- A picture sits in the stored article body as a placeholder
-- `<div class="pimg-slot" data-image="<sha256>"></div>`, naming a file in the
-- same public `feed-images` bucket feed pictures use (see sql/feed_images.sql).
-- It costs 1,000 XEC: publishing pays the flat 1,000 XEC fee plus 1,000 per
-- picture, and a picture added by a later edit is hidden from readers until it is
-- paid for through the same publish-payment flow.
--
-- posts.paid_images = the pictures paid for so far: one entry per paid copy (the
-- same picture placed twice is two entries). Written only by
-- app/api/verify-publish-payment; read by every article render path, which shows
-- a picture only while it has a paid entry left. SERVER-ONLY: it names pictures
-- below the paywall, so it is never sent to a reader's browser.
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS paid_images text[] NOT NULL DEFAULT '{}';

-- A published article can now take MORE than one publish payment (the first
-- publish, then one per batch of added pictures), each a row in `publishes`.
-- Drop any one-row-per-article uniqueness on publishes.post_id if it exists.
-- (The txid lookup in verify-publish-payment still refuses a reused payment.)
DO $$
DECLARE
  r record;
  post_col smallint;
BEGIN
  SELECT a.attnum INTO post_col
  FROM pg_attribute a
  WHERE a.attrelid = 'public.publishes'::regclass AND a.attname = 'post_id';

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.publishes'::regclass
      AND c.contype = 'u'
      AND c.conkey = ARRAY[post_col]
  LOOP
    EXECUTE format('ALTER TABLE public.publishes DROP CONSTRAINT %I', r.conname);
  END LOOP;

  FOR r IN
    SELECT i.relname
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    WHERE x.indrelid = 'public.publishes'::regclass
      AND x.indisunique
      AND NOT x.indisprimary
      AND x.indnatts = 1
      AND x.indkey[0] = post_col
  LOOP
    EXECUTE format('DROP INDEX public.%I', r.relname);
  END LOOP;
END $$;
