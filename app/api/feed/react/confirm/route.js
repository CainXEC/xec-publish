export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { FEED_MIN_XEC } from '@/lib/feedPricing'
import { FEED_ACTION } from '@/lib/feedProtocol'
import { findFeedPayment, verifyFeedTxid } from '@/lib/verifyFeedPost'
import { resolveOrCreateAccount, primaryAddressForAccount } from '@/lib/walletAuth'
import { RetiredAddressError } from '@/lib/retiredAddress'
import { formatIdentity } from '@/lib/formatIdentity'
import { recordFeedNotification } from '@/lib/feedNotifications'
import { mintPaySession } from '@/lib/paySession'
import { isReaction, payeeFor } from '@/lib/reactions'
import { feeRecipientForTarget, forumFeeContext } from '@/lib/forums'

const REACT_COST_XEC = FEED_MIN_XEC
// The runner's forum-engagement cut (the 6% leg) — used only for the runner's
// earnings notification amount.
const PLATFORM_FEE_FRACTION = 0.06

const FEED_EVENT_COLUMNS =
  'id, txid, action, target_txid, actor_account_id, actor_identity, payer_address, payout_address, amount_sats, emoji, created_at'

function normalizeReaction(action) {
  if (action === 5 || action === 'like') return FEED_ACTION.LIKE
  if (action === 4 || action === 'repost') return FEED_ACTION.REPOST
  return null
}

/**
 * Detect and record the on-chain payment for a like or repost. Idempotent on
 * txid, and deduped on (action, target, payer) so a wallet reacting twice is a
 * no-op. Returns `awaiting_payment` while the tx hasn't been seen yet.
 */
export async function POST(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 60, 60, 'feed-react-confirm'))) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const platformAddress = process.env.PLATFORM_XEC_ADDRESS?.trim()
  if (!platformAddress) {
    return NextResponse.json({ error: 'Platform payment address not configured' }, { status: 500 })
  }

  let body
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const action = normalizeReaction(body?.action)
  if (action == null) {
    return NextResponse.json({ error: 'Unsupported reaction' }, { status: 400 })
  }

  const targetTxid =
    typeof body?.targetTxid === 'string' ? body.targetTxid.trim().toLowerCase() : ''
  if (!/^[0-9a-f]{64}$/.test(targetTxid)) {
    return NextResponse.json({ error: 'Invalid target post' }, { status: 400 })
  }

  const isLike = action === FEED_ACTION.LIKE
  // A like carries an emoji (repost doesn't). Validate against the palette; the
  // emoji decides polarity, which must match the on-chain split (below).
  const emoji = isLike ? body?.emoji : null
  if (isLike && !isReaction(emoji)) {
    return NextResponse.json({ error: 'Unknown reaction' }, { status: 400 })
  }
  const platformPaid = isLike && payeeFor(emoji) === 'platform'

  const supabase = adminDb()
  const { data: target, error: targetErr } = await supabase
    .from('feed_posts')
    .select('payout_address, deleted_at, author_account_id')
    .eq('txid', targetTxid)
    .maybeSingle()
  if (targetErr) return NextResponse.json({ error: targetErr.message }, { status: 500 })
  if (!target?.payout_address || target.deleted_at) {
    return NextResponse.json({ error: 'Post not found' }, { status: 404 })
  }

  // The fee leg goes to the FORUM RUNNER for a positive reaction on a forum post,
  // else the platform (and always the platform for 👎). Verification requires the
  // payment landed on this exact recipient.
  const feeRecipient = await feeRecipientForTarget(supabase, targetTxid, {
    platformOnly: platformPaid,
    platformAddress,
  })

  const expected = {
    action,
    parentTxid: targetTxid,
    contentHash: null,
    platformAddress: feeRecipient,
    payoutAddress: target.payout_address,
    costXec: REACT_COST_XEC,
    // 👎 must have paid the platform 100% — verification requires that exact
    // split, so a downvote can't secretly pay the author (or vice versa).
    platformOnly: platformPaid,
  }

  // Don't re-match a reaction tx we already recorded for this (action, target).
  const { data: recordedRows } = await supabase
    .from('feed_events')
    .select('txid')
    .eq('action', action)
    .eq('target_txid', targetTxid)
  const excludeTxids = new Set((recordedRows ?? []).map((r) => r.txid))

  const providedTxid =
    typeof body?.txid === 'string' && /^[0-9a-f]{64}$/i.test(body.txid.trim())
      ? body.txid.trim().toLowerCase()
      : null
  const sinceUnix = Number(body?.since) || 0

  const match = providedTxid
    ? await verifyFeedTxid(providedTxid, expected)
    : await findFeedPayment(expected, { sinceUnix, excludeTxids })

  if (!match) {
    return NextResponse.json({ ok: true, status: 'awaiting_payment' })
  }

  // Record the reaction at 0-conf the moment the payment is SEEN, so the count
  // bumps instantly. Finality is no longer a gate — the row is recorded as
  // provisional (finalized_at NULL) and the reconcile sweep either stamps it
  // final or deletes it if the tx never finalizes (a double-spend that lost, so
  // the like was never really paid for). Counts are computed live, so a deletion
  // self-corrects the count on the next read.
  const finalizedAt = match.isFinal ? new Date().toISOString() : null

  // Idempotent on txid.
  const { data: already } = await supabase
    .from('feed_events')
    .select(FEED_EVENT_COLUMNS)
    .eq('txid', match.txid)
    .maybeSingle()
  if (already) {
    return NextResponse.json({ ok: true, status: 'reacted', event: already })
  }

  let resolved
  try {
    resolved = await resolveOrCreateAccount(match.payerAddress)
  } catch (e) {
    if (!(e instanceof RetiredAddressError)) throw e
    return NextResponse.json({ error: e.message }, { status: 403 })
  }
  // Byline snapshots the account's primary, never a linked pocket address.
  const displayAddress = await primaryAddressForAccount(resolved.accountId, match.payerAddress)
  const actorIdentity = formatIdentity(resolved.handle, displayAddress)

  // Reposts are still ONE per account (a wallet + its Pocket are two wallets, so
  // dedupe per account too). LIKES/emoji reactions are now multi — you can react
  // as many times as you pay — so they skip this and are deduped on txid alone.
  if (!isLike) {
    const { data: sameAccountRows } = await supabase
      .from('feed_events')
      .select(FEED_EVENT_COLUMNS)
      .eq('action', action)
      .eq('target_txid', targetTxid)
      .eq('actor_account_id', resolved.accountId)
      .limit(1)
    if (sameAccountRows?.[0]) {
      return NextResponse.json({ ok: true, status: 'reacted', event: sameAccountRows[0] })
    }
  }

  const row = {
    txid: match.txid,
    action,
    target_txid: targetTxid,
    actor_account_id: resolved.accountId,
    actor_identity: actorIdentity,
    payer_address: match.payerAddress,
    // A 👎 paid the platform, not the author — record the platform as the payee
    // so it's naturally excluded from the author-supporter ranking signal.
    payout_address: platformPaid ? platformAddress : target.payout_address,
    amount_sats: match.sats,
    emoji,
    finalized_at: finalizedAt,
  }

  const { data: inserted, error: insertError } = await supabase
    .from('feed_events')
    .insert(row)
    .select(FEED_EVENT_COLUMNS)
    .single()

  if (insertError) {
    // 23505: the txid raced in (idempotency), or — for a repost — this wallet
    // already reposted (the action=4 partial unique key). Either way it stands.
    if (insertError.code === '23505') {
      const { data: byTxid } = await supabase
        .from('feed_events')
        .select(FEED_EVENT_COLUMNS)
        .eq('txid', match.txid)
        .maybeSingle()
      if (byTxid) {
        return NextResponse.json({ ok: true, status: 'reacted', event: byTxid })
      }
      if (!isLike) {
        const { data: existing } = await supabase
          .from('feed_events')
          .select(FEED_EVENT_COLUMNS)
          .eq('action', action)
          .eq('target_txid', targetTxid)
          .eq('payer_address', match.payerAddress)
          .maybeSingle()
        if (existing) {
          return NextResponse.json({ ok: true, status: 'reacted', event: existing })
        }
      }
    }
    return NextResponse.json({ error: insertError.message }, { status: 500 })
  }

  // Notify the post's owner (best-effort). A reaction carries its emoji so the
  // bell reads "reacted 🔥"; a 👎 still notifies (the author asked to be told).
  // amountSats is what was actually paid, for the bell's "· N XEC".
  await recordFeedNotification(supabase, {
    recipientAccountId: target.author_account_id,
    actorAccountId: resolved.accountId,
    actorIdentity: actorIdentity,
    type: isLike ? 'like' : 'repost',
    postTxid: targetTxid,
    amountSats: match.sats,
    emoji,
  })

  // A POSITIVE reaction on a forum post earns the forum RUNNER the 6% fee — tell
  // them, so their earnings are visible (best-effort). Skipped for a 👎 (pays the
  // platform), for the runner's own reaction (can't earn from self), and when the
  // runner IS the post author (they already got the 'like' notification above).
  if (isLike && !platformPaid) {
    const forumCtx = await forumFeeContext(supabase, targetTxid)
    if (
      forumCtx &&
      forumCtx.runnerAccountId !== resolved.accountId &&
      forumCtx.runnerAccountId !== target.author_account_id
    ) {
      await recordFeedNotification(supabase, {
        recipientAccountId: forumCtx.runnerAccountId,
        actorAccountId: resolved.accountId,
        actorIdentity,
        type: 'forum_fee',
        postTxid: targetTxid,
        amountSats: Math.round(match.sats * PLATFORM_FEE_FRACTION),
        emoji,
      })
    }
  }

  const response = NextResponse.json({ ok: true, status: 'reacted', event: inserted })

  // Reacting proves wallet ownership → mint a 'pay'-scope session (never
  // downgrade a stronger challenge session). Best-effort.
  //
  // ONLY mint when the client proved its OWN txid. On the address-scan path
  // (`providedTxid` null) `match` can be ANOTHER wallet's reaction on the same
  // post, so minting from it would hand the caller a stranger's session — a
  // session-harvest on any popular post. Recording that reaction is fine;
  // logging someone in from it is not.
  if (providedTxid) {
    mintPaySession(request, response, resolved.accountId, match.payerAddress, 'feed-react-confirm')
  }

  return response
}
