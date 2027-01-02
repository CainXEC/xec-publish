-- Topics on the front page: one per article, and the ones a reader wants first.
-- RUN THIS BEFORE DEPLOYING the code that reads them: the front page and the article
-- editor select posts.topic.
--
-- Safe to run while the old code is live: it only adds two empty columns. NULL topic =
-- none chosen yet; the article still shows under "All".
--
-- There's no list of allowed topics here on purpose. It lives in lib/topics.js, only
-- the server writes these columns, and it checks against that list, so adding a topic
-- later needs no SQL.
ALTER TABLE public.posts    ADD COLUMN IF NOT EXISTS topic text;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS favorite_topics text[];
