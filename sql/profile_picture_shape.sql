-- Profile picture shape: circle or square, chosen by the picture's owner.
-- RUN THIS BEFORE DEPLOYING the code that reads accounts.avatar_shape — every
-- byline lookup selects it.
--
-- Safe to run while the old code is live: it only adds a column, and everyone
-- starts as a circle, which is how every picture looks today.
--
-- The choice is free and belongs to the account, not to one picture: it stays put
-- when the picture changes. (The stored file is always a full 400×400 square; the
-- circle is only how it's shown.)
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS avatar_shape text NOT NULL DEFAULT 'circle'
  CHECK (avatar_shape IN ('circle', 'square'));
