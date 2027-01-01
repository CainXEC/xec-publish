-- Sites an admin has blocked from article links (/admin/links). Blocking one
-- stops every link to it, in old articles too, because each such link passes
-- through /out, which checks this list. "evil.com" also covers its subdomains.
-- Trusted sites (EXTERNAL_LINK_DOMAINS, lib/contentLinks.js) skip /out: to stop
-- one of those, take it off that list.
--
-- Apply in the Supabase SQL editor. Safe to re-run, and safe to run before or
-- after the code deploys. Service-role only: RLS on, NO policies (see CLAUDE.md).

CREATE TABLE IF NOT EXISTS public.blocked_link_sites (
  site        text PRIMARY KEY CHECK (site = lower(site)),
  blocked_by  uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.blocked_link_sites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.blocked_link_sites FROM anon, authenticated;
