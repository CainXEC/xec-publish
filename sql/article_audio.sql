-- A recording an author adds to an article: one MP3, played from the top of the
-- page (lib/articleAudio.js). Safe to run before OR after the code deploys: until
-- this table exists, articles simply have no audio.
--
-- It costs 500 XEC per MB (at least 1,000), in the same publish payment. Readers
-- only ever get a PAID recording: the whole thing if they can read the whole
-- article, otherwise a separate sample file cut by the server (up to 30 seconds).
--
-- Usually one row per article. While an author swaps in a new recording there are
-- two: the paid one keeps playing for readers until the new one is paid for, then
-- it is deleted. 'uploading' rows are uploads that haven't been checked yet.
--
-- Apply in the Supabase SQL editor. Service-role only: RLS on, NO policies, and
-- table privileges revoked from anon/authenticated (see CLAUDE.md).

CREATE TABLE IF NOT EXISTS public.article_audio (
  id          uuid PRIMARY KEY,
  post_id     uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  paid        boolean NOT NULL DEFAULT false,
  filename    text,
  bytes       integer,
  duration_s  integer,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS article_audio_post_idx
  ON public.article_audio (post_id, created_at DESC);

ALTER TABLE public.article_audio ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.article_audio FROM anon, authenticated;

-- PRIVATE bucket (unlike feed-images): readers get the sound only through our own
-- server, which checks them on every request. No link to a file is ever handed out.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('article-audio', 'article-audio', false, 52428800, ARRAY['audio/mpeg'])
ON CONFLICT (id) DO NOTHING;
