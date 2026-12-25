import { redirect } from 'next/navigation'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { heldHandlesForAddress } from '@/lib/heldHandles'
import { blockedAccountsForViewer } from '@/lib/feedBlocks'
import ProfileSettingsForm from '@/components/dashboard/ProfileSettingsForm'

export default async function ProfileSettingsPage() {
  const acct = await getAuthedAccount()
  if (!acct) {
    redirect('/login')
  }

  const supabase = adminDb()

  // The display-handle carousel lives on this page. Fetch the held handles + the
  // currently-bound one on the server so it renders with the rest of the page —
  // no client-fetch pop-in.
  // Fast data blocks the page render. The held-handles lookup hits Chronik and
  // can be slow on a busy wallet, so we STREAM it: the page renders immediately
  // and the handle carousel fills in via <Suspense> instead of blocking the whole
  // page on the Chronik round-trip.
  const [{ data: accountRow }, blockedAccounts, { data: primaryRow }] = await Promise.all([
    supabase
      .from('accounts')
      .select('active_handle_token_id')
      .eq('id', acct.accountId)
      .maybeSingle(),
    blockedAccountsForViewer(supabase, acct.accountId),
    // The live primary address (session cookies can lag one swap behind) — shown
    // and changed in the wallet-address card.
    supabase
      .from('account_addresses')
      .select('address')
      .eq('account_id', acct.accountId)
      .eq('is_primary', true)
      .maybeSingle(),
  ])
  const handlesPromise = heldHandlesForAddress(acct.address).then((hs) =>
    (hs ?? []).map((h) => ({ tokenId: h.tokenId, handle: h.handle, imageUrl: h.imageUrl })),
  )
  const initialActiveTokenId = accountRow?.active_handle_token_id ?? null

  // Every account is an author identity, so the bio lives on authors.bio for
  // everyone. (During the unify_reader_author migration window an account may
  // briefly still lack an author row; fall back to an empty bio rather than
  // erroring — saving self-heals once the backfill runs.)
  let initialBio = ''
  if (acct.authorId) {
    const { data: author } = await supabase
      .from('authors')
      .select('bio')
      .eq('id', acct.authorId)
      .maybeSingle()
    initialBio = author?.bio != null ? String(author.bio) : ''
  }

  return (
    <ProfileSettingsForm
      initialBio={initialBio}
      initialColor={acct.handleColor ?? ''}
      initialAvatar={acct.avatar}
      initialAvatarShape={acct.avatarShape}
      handlesPromise={handlesPromise}
      handleAddress={acct.address}
      initialActiveTokenId={initialActiveTokenId}
      initialBlocked={blockedAccounts}
      primaryAddress={primaryRow?.address ?? acct.address}
      boundHandle={acct.handle}
    />
  )
}
