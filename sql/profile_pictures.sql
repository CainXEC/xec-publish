-- Profile pictures (handle owners only). RUN THIS BEFORE DEPLOYING the code that
-- reads accounts.avatar_hash — every byline lookup selects it.
--
-- A profile picture is an ordinary upload (app/api/feed/images?for=profile):
-- cleaned, cropped to a 400×400 WebP, safety-checked, and stored in the public
-- `feed-images` bucket as `<sha256>.webp`, with its row in feed_images. Setting it
-- costs 1,000 XEC (lib/feedPricing PROFILE_PICTURE_XEC), paid 100% to the platform
-- by a POWR PICTURE transaction whose content hash IS the picture's sha256.
--
-- accounts.avatar_hash = the picture the account shows now, or NULL. It belongs to
-- the ACCOUNT, not the handle (selling a handle transfers only the name), but it is
-- only ever SHOWN next to a live @handle: every reader picks it up alongside
-- display_handle, so an account that sells its handle stops showing the picture
-- and gets it back when it displays a handle again.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS avatar_hash text
  CHECK (avatar_hash IS NULL OR avatar_hash ~ '^[0-9a-f]{64}$');

-- Admin removal clears a taken-down picture from whoever shows it.
CREATE INDEX IF NOT EXISTS accounts_avatar_hash_idx
  ON public.accounts (avatar_hash)
  WHERE avatar_hash IS NOT NULL;

-- One row per payment. txid is the key, so a payment can only ever be used once
-- (going back to an old picture is a new payment).
CREATE TABLE IF NOT EXISTS public.profile_pictures (
  txid          text PRIMARY KEY CHECK (txid ~ '^[0-9a-f]{64}$'),
  account_id    uuid REFERENCES public.accounts(id) ON DELETE SET NULL,
  hash          text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  payer_address text NOT NULL,
  amount_sats   bigint NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS profile_pictures_hash_idx
  ON public.profile_pictures (hash);
CREATE INDEX IF NOT EXISTS profile_pictures_account_idx
  ON public.profile_pictures (account_id, created_at DESC);

-- Service-role only (see CLAUDE.md): RLS on, no policies, privileges revoked.
ALTER TABLE public.profile_pictures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.profile_pictures FROM anon, authenticated;

-- Record the payment and show the picture, both or neither. Returns false when the
-- payment was already used (nothing changes).
CREATE OR REPLACE FUNCTION public.set_profile_picture(
  p_account_id    uuid,
  p_hash          text,
  p_txid          text,
  p_payer_address text,
  p_amount_sats   bigint
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profile_pictures (txid, account_id, hash, payer_address, amount_sats)
  VALUES (p_txid, p_account_id, p_hash, p_payer_address, p_amount_sats)
  ON CONFLICT (txid) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.accounts SET avatar_hash = p_hash WHERE id = p_account_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.set_profile_picture(uuid, text, text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_profile_picture(uuid, text, text, text, bigint) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_profile_picture(uuid, text, text, text, bigint) TO service_role;
