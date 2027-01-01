-- The front page's top story: the article an admin picked at /admin/top-story.
-- One row at most; no row = no top story. Unpublishing the article hides it, and
-- deleting the article clears the pick.
--
-- Apply in the Supabase SQL editor. Safe to re-run, and safe to run before or after
-- the code deploys. Service-role only: RLS on, NO policies (see CLAUDE.md).

CREATE TABLE IF NOT EXISTS public.top_story (
  only_row   boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  post_id    uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  chosen_by  uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  chosen_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.top_story ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.top_story FROM anon, authenticated;
