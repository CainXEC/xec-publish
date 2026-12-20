-- Pictures on feed posts (replies + quotes too). Up to 4 per post.
--
-- How a picture rides on a post: the upload route (app/api/feed/images) cleans the
-- file (re-encoded to WebP, metadata such as GPS stripped), runs the safety check
-- (lib/moderateImage.js), and stores the bytes in the PUBLIC storage bucket
-- `feed-images` at `<hash>.webp`, where <hash> = sha256 of those exact bytes. The
-- post's text then carries a marker `[image:<hash>]` per picture
-- (lib/feedImages.js), so the post's on-chain content hash — the proof of writing —
-- commits to every picture's exact bytes as well as the words.
--
-- This table is the record of every upload: who sent it, whether it passed the
-- safety check, and whether an admin removed it later (/admin/images). Rendering
-- never reads it — a removed picture's file is deleted from the bucket, so it
-- simply stops loading. A BLOCKED upload is recorded here but its file is never
-- stored anywhere.
--
-- Apply in the Supabase SQL editor (schema is managed in the dashboard; this file
-- is the source of record). Service-role only: RLS on, NO policies, and table
-- privileges revoked from anon/authenticated (see CLAUDE.md).

CREATE TABLE IF NOT EXISTS public.feed_images (
  hash        text PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'), -- sha256 of the stored WebP
  account_id  uuid REFERENCES public.accounts(id) ON DELETE SET NULL, -- uploader
  status      text NOT NULL DEFAULT 'ok'
              CHECK (status IN ('ok', 'blocked', 'removed')),
  category    text,          -- safety-check category when blocked (e.g. 'sexual')
  reason      text,          -- the checker's one-line reason (blocked) / admin note
  width       integer,
  height      integer,
  bytes       integer,
  created_at  timestamptz NOT NULL DEFAULT now(),
  removed_at  timestamptz,
  removed_by  uuid REFERENCES public.accounts(id) ON DELETE SET NULL
);

-- Admin review list, newest first.
CREATE INDEX IF NOT EXISTS feed_images_created_idx
  ON public.feed_images (created_at DESC);

-- Per-account upload history (abuse review).
CREATE INDEX IF NOT EXISTS feed_images_account_idx
  ON public.feed_images (account_id, created_at DESC);

ALTER TABLE public.feed_images ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feed_images FROM anon, authenticated;

-- The public bucket the pictures are served from. Only WebP (the upload route
-- re-encodes everything), at most 4 MB. Public = readable by URL; only the
-- service role can write or delete.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('feed-images', 'feed-images', true, 4194304, ARRAY['image/webp'])
ON CONFLICT (id) DO NOTHING;
