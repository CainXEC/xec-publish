export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { verifyCookieValue } from '@/lib/cookieSigner'
import { adminDb } from '@/lib/db'
import { avatarRef } from '@/lib/avatarRef'
import { getAuthedAccount } from '@/lib/authHelpers'
import { accountUnlockAddressForms } from '@/lib/accountUnlockAddresses'
import { verifyPostReaderEntitlement } from '@/lib/verifyPostReaderEntitlement'

const supabase = adminDb()

// What GET sends depends on who is asking.
const NO_STORE = { 'Cache-Control': 'private, no-store' }

/** Is this session the author of the post, or an admin? */
async function isAuthorOrAdmin(acct, postId, supabaseService) {
  if (!acct) return false
  if (acct.isAdmin) return true
  if (!acct.authorId) return false
  const { data: ownedPost } = await supabaseService
    .from('posts')
    .select('id')
    .eq('id', postId)
    .eq('author_id', acct.authorId)
    .limit(1)
    .maybeSingle()
  return Boolean(ownedPost)
}

/** May this request read the post's comments? The article body's own check, so
 *  the two can never disagree: its author, or anyone who unlocked it (admins
 *  included — nobody is exempt from the paywall). Throws if the post can't be
 *  looked up, so a database hiccup never tells a paid reader to pay again. */
async function canReadComments(request, postId) {
  const { data: post, error } = await supabase
    .from('posts')
    .select('author_id')
    .eq('id', postId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!post) return false
  return verifyPostReaderEntitlement(postId, post.author_id, request.cookies)
}

export async function GET(request, { params }) {
  const { postId } = await params
  if (!postId) {
    return NextResponse.json({ error: 'Missing postId' }, { status: 400 })
  }

  // Comments are part of what an unlock buys ("Unlock comments"), so they are
  // held back here, not just hidden by the page. Both run at once so paid readers
  // don't wait for one and then the other. How MANY there are stays public
  // (/api/comments/count).
  const [mayRead, { data, error }] = await Promise.all([
    canReadComments(request, postId).catch((e) => {
      console.error('[comments] reader check failed', e)
      return null
    }),
    supabase
      .from('comments')
      .select('id, txid, action, parent_id, parent_txid, payer_address, author_account_id, author_identity, content, created_at, deleted_at')
      .eq('post_id', postId)
      .order('created_at', { ascending: true }),
  ])

  if (mayRead === null) {
    return NextResponse.json({ error: 'Could not load comments.' }, { status: 500 })
  }
  if (!mayRead) {
    return NextResponse.json(
      { error: 'Unlock this article to read its comments.' },
      { status: 403, headers: NO_STORE },
    )
  }
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // AI-operated accounts (authors.is_ai) disclose an [AI] tag on their byline,
  // same as feed posts and the article byline. Resolve it per comment from the
  // stamped account id (comments link to accounts.id, whose author carries the
  // flag). Keyed independently of any handle, so an AI account still discloses
  // even without a display handle.
  const accountIds = [...new Set((data ?? []).map((c) => c.author_account_id).filter(Boolean))]
  const aiAccounts = new Set()
  // Live handle (accounts.display_handle), the chosen byline color
  // (accounts.handle_color), and the account's CURRENT primary address — the
  // three things a live byline needs, resolved per account.
  const handleByAccount = new Map()
  const colorByAccount = new Map()
  const avatarByAccount = new Map()
  const primaryByAccount = new Map()
  if (accountIds.length > 0) {
    const [{ data: accts }, { data: primaries }] = await Promise.all([
      supabase
        .from('accounts')
        .select('id, display_handle, handle_color, avatar_hash, avatar_shape, authors(is_ai)')
        .in('id', accountIds),
      supabase
        .from('account_addresses')
        .select('account_id, address')
        .in('account_id', accountIds)
        .eq('is_primary', true),
    ])
    for (const a of accts ?? []) {
      const author = Array.isArray(a.authors) ? a.authors[0] : a.authors
      if (author?.is_ai === true) aiAccounts.add(a.id)
      if (a.display_handle) handleByAccount.set(a.id, a.display_handle)
      if (a.handle_color) colorByAccount.set(a.id, a.handle_color)
      if (a.avatar_hash) avatarByAccount.set(a.id, avatarRef(a))
    }
    for (const r of primaries ?? []) {
      if (!primaryByAccount.has(r.account_id)) primaryByAccount.set(r.account_id, r.address)
    }
  }

  // Byline resolves LIVE from the account's CURRENT handle, exactly like feed
  // posts and article bylines (getFeed attachLiveIdentity): "@handle" if the
  // account still holds one, else its current primary address. The frozen
  // author_identity stays only as a last-resort fallback for legacy rows with
  // no linked account — so a handle since sold/renamed stops showing here.
  // Only a live handle byline carries the custom color and the profile picture
  // (address bylines don't).
  const liveByline = (accountId, frozen, payer) => {
    const handle = accountId ? handleByAccount.get(accountId) : null
    if (handle) return `@${handle}`
    return (accountId && primaryByAccount.get(accountId)) || frozen || payer || null
  }

  // Paid emoji-reaction counts per on-chain comment. Reactions live in
  // comment_events (target_txid = the comment's txid); per-emoji counts are
  // computed live from the rows (NULL emoji = a legacy ♥ like → ❤️). The SAME
  // rows also tell us which comments the SIGNED-IN viewer has reacted to (their
  // actor_account_id), which fills the ♡+ trigger — cross-device, like feed posts.
  const viewer = await getAuthedAccount()
  const viewerAccountId = viewer?.accountId ?? null
  const reactionCountsByTxid = new Map()
  const reactedByViewerTxids = new Set()
  const commentTxids = [...new Set((data ?? []).map((c) => c.txid).filter(Boolean))]
  if (commentTxids.length > 0) {
    const { data: reactRows } = await supabase
      .from('comment_events')
      .select('target_txid, emoji, actor_account_id')
      .eq('action', 5)
      .in('target_txid', commentTxids)
    for (const r of reactRows ?? []) {
      const k = r.emoji || '❤️'
      let m = reactionCountsByTxid.get(r.target_txid)
      if (!m) {
        m = {}
        reactionCountsByTxid.set(r.target_txid, m)
      }
      m[k] = (m[k] ?? 0) + 1
      if (viewerAccountId && r.actor_account_id === viewerAccountId) {
        reactedByViewerTxids.add(r.target_txid)
      }
    }
  }

  // A deleted comment is kept as a tombstone (so replies under it keep their
  // context) but its content is never sent to the client. Legacy free comments
  // (txid IS NULL) come through unchanged. The account id resolves isAi, then is
  // dropped from the payload (no need to expose account UUIDs to the client).
  const comments = (data ?? []).map((c) => {
    const { author_account_id, ...rest } = c
    const isAi = author_account_id ? aiAccounts.has(author_account_id) : false
    const hasHandle = author_account_id ? handleByAccount.has(author_account_id) : false
    const color = hasHandle ? colorByAccount.get(author_account_id) ?? null : null
    const avatar = hasHandle ? avatarByAccount.get(author_account_id) ?? null : null
    const author_identity = liveByline(author_account_id, c.author_identity, c.payer_address)
    const reactionCounts = c.txid ? reactionCountsByTxid.get(c.txid) ?? {} : {}
    const reactedByViewer = c.txid ? reactedByViewerTxids.has(c.txid) : false
    return c.deleted_at
      ? { ...rest, isAi, color: null, avatar: null, reactionCounts: {}, content: '', deleted: true }
      : { ...rest, isAi, color, avatar, author_identity, reactionCounts, reactedByViewer, deleted: false }
  })

  return NextResponse.json({ comments }, { headers: NO_STORE })
}

/**
 * Comments are now PAID (pay-to-comment, like the feed). The free write path is
 * retired — the client posts via /api/comments/prepare → pay in Cashtab →
 * /api/comments/confirm, which verifies the on-chain payment before inserting.
 */
export async function POST() {
  return NextResponse.json(
    { error: 'Comments now require payment. Use /api/comments/prepare and /api/comments/confirm.' },
    { status: 410 },
  )
}

export async function DELETE(request, { params }) {
  const { postId } = await params
  if (!postId) {
    return NextResponse.json({ error: 'Missing postId' }, { status: 400 })
  }

  const body = await request.json().catch(() => ({}))
  const commentId = body?.commentId
  if (!commentId) {
    return NextResponse.json({ error: 'Missing commentId' }, { status: 400 })
  }

  const supabaseService = adminDb()

  const { data: comment, error: commentError } = await supabaseService
    .from('comments')
    .select('id, post_id, payer_address')
    .eq('id', commentId)
    .eq('post_id', postId)
    .maybeSingle()

  if (commentError) {
    return NextResponse.json({ error: commentError.message }, { status: 500 })
  }
  if (!comment) {
    return NextResponse.json({ error: 'Comment not found' }, { status: 404 })
  }

  const commentPayer =
    typeof comment.payer_address === 'string' ? comment.payer_address.trim() : ''

  let canDelete = false

  const acct = await getAuthedAccount()

  if (acct) {
    if (await isAuthorOrAdmin(acct, postId, supabaseService)) {
      // author of this post / admin — moderate any comment
      canDelete = true
    } else {
      // logged-in reader — delete only their own comment. Match against the
      // display identity AND every address the account has proven (login wallet,
      // still-linked old wallet, or Pocket) — older comments, and cookie-path
      // comments, were stamped with the raw payer address rather than the
      // handle/identity, so a comment made from the Pocket must still be
      // deletable by the signed-in account that owns it.
      const owned = new Set(
        [
          acct.identity,
          ...(await accountUnlockAddressForms(supabaseService, acct.accountId, acct.address)),
        ].filter(Boolean),
      )
      if (commentPayer && owned.has(commentPayer)) canDelete = true
    }
  }

  // Fallback for a logged-out paid reader (same device): unlock cookie -> the
  // proven address on its unlock row must match the comment's stamped address.
  if (!canDelete) {
    const rawCookie = request.cookies.get(`unlock_${postId}`)?.value
    const { valid, txid } = verifyCookieValue(postId, rawCookie)
    if (!valid || !String(txid).trim()) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: unlockRow, error: unlockError } = await supabaseService
      .from('unlocks')
      .select('payer_address')
      .eq('post_id', postId)
      .eq('txid', String(txid).trim())
      .maybeSingle()

    if (unlockError) {
      return NextResponse.json({ error: unlockError.message }, { status: 500 })
    }
    if (!unlockRow) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const verifiedPayer =
      typeof unlockRow.payer_address === 'string' ? unlockRow.payer_address.trim() : ''
    if (!verifiedPayer || commentPayer !== verifiedPayer) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    canDelete = true
  }

  if (!canDelete) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Soft-delete (tombstone) so any replies hanging off this comment keep their
  // context. GET blanks the content and marks it deleted; the row stays for
  // thread structure and to preserve the on-chain txid/idempotency key.
  const { error: deleteError } = await supabaseService
    .from('comments')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', commentId)
    .eq('post_id', postId)

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
