'use server'

// =============================================================================
//  app/admin/images/actions.js — take a feed picture down.
//
//  Deletes the file from the public `feed-images` bucket (so it stops loading
//  everywhere — posts show "Picture unavailable") and marks the feed_images row
//  'removed', which also stops the same picture being uploaded again. If it was
//  someone's profile picture, that is cleared too. The post
//  itself is untouched: its text and on-chain record stay as they were.
//  Re-checks isAdmin server-side — a server action is a public endpoint, the
//  page's notFound() gate is not enough.
// =============================================================================

import { revalidatePath } from 'next/cache'
import { getAuthedAccount } from '@/lib/authHelpers'
import { adminDb } from '@/lib/db'
import { FEED_IMAGE_BUCKET } from '@/lib/feedImages'

const HASH_RE = /^[0-9a-f]{64}$/

export async function removeFeedImage(hash) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  if (typeof hash !== 'string' || !HASH_RE.test(hash)) return { error: 'Bad picture id.' }

  const db = adminDb()
  const { error: rmErr } = await db.storage.from(FEED_IMAGE_BUCKET).remove([`${hash}.webp`])
  if (rmErr) return { error: `Could not delete the file: ${rmErr.message}` }

  const { error } = await db
    .from('feed_images')
    .update({ status: 'removed', removed_at: new Date().toISOString(), removed_by: acct.accountId })
    .eq('hash', hash)
  if (error) return { error: error.message }

  // Anyone wearing it as a profile picture goes back to none.
  const { error: avatarErr } = await db
    .from('accounts')
    .update({ avatar_hash: null })
    .eq('avatar_hash', hash)
  if (avatarErr) return { error: `Deleted, but still set as a profile picture: ${avatarErr.message}` }

  revalidatePath('/admin/images')
  return { ok: true }
}
