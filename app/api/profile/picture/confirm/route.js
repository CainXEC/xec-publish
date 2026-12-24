export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { FEED_ACTION } from '@/lib/feedProtocol'
import { PROFILE_PICTURE_XEC } from '@/lib/feedPricing'
import { isImageHash } from '@/lib/feedImages'
import { readProfilePicture } from '@/lib/profilePicture'
import { findFeedPayment, verifyFeedTxid } from '@/lib/verifyFeedPost'

/**
 * Detect the profile-picture payment and show the picture. The payment commits the
 * picture's sha256, so it can only ever set that exact picture, and each payment
 * works once (profile_pictures.txid). Idempotent: a re-poll after it's set just
 * says so.
 *
 * Handle ownership is NOT re-checked here: /prepare already required it, and a
 * handle sold in the seconds between shouldn't swallow the payment. It gains
 * nothing either way — a picture only shows next to a live handle.
 */
export async function POST(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 60, 60, 'profile-picture-confirm'))) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const platformAddress = process.env.PLATFORM_XEC_ADDRESS?.trim()
  if (!platformAddress) {
    return NextResponse.json({ error: 'Platform payment address not configured' }, { status: 500 })
  }

  const acct = await getAuthedAccount()
  if (!acct) return NextResponse.json({ error: 'Log in to set a profile picture.' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const hash = body?.hash
  if (!isImageHash(hash)) return NextResponse.json({ error: 'Bad picture.' }, { status: 400 })

  const done = () => NextResponse.json({ ok: true, status: 'set', hash })
  if (acct.avatar === hash) return done()

  const supabase = adminDb()
  const picture = await readProfilePicture(supabase, hash)
  if (!picture.ok) return NextResponse.json({ error: picture.error }, { status: picture.status })

  const expected = {
    action: FEED_ACTION.PICTURE,
    parentTxid: null,
    contentHash: hash,
    platformAddress,
    payoutAddress: null,
    costXec: PROFILE_PICTURE_XEC,
  }
  const providedTxid =
    typeof body?.txid === 'string' && /^[0-9a-f]{64}$/i.test(body.txid.trim())
      ? body.txid.trim().toLowerCase()
      : null

  let match
  if (providedTxid) {
    match = await verifyFeedTxid(providedTxid, expected)
  } else {
    // Skip payments already spent on this picture, so going BACK to an old picture
    // finds the new payment, not the one from last time.
    const { data: used, error } = await supabase
      .from('profile_pictures')
      .select('txid')
      .eq('hash', hash)
    if (error) return NextResponse.json({ error: 'Could not check the payment.' }, { status: 500 })
    match = await findFeedPayment(expected, {
      sinceUnix: Number(body?.since) || 0,
      excludeTxids: new Set((used ?? []).map((r) => r.txid)),
    })
  }
  if (!match) return NextResponse.json({ ok: true, status: 'awaiting_payment' })

  const { data: applied, error } = await supabase.rpc('set_profile_picture', {
    p_account_id: acct.accountId,
    p_hash: hash,
    p_txid: match.txid,
    p_payer_address: match.payerAddress,
    p_amount_sats: match.sats,
  })
  if (error) {
    console.error('[profile-picture] could not set:', error.message)
    return NextResponse.json({ error: 'Payment seen, but saving failed. Retrying…' }, { status: 500 })
  }
  if (applied === true) return done()

  // The payment was already recorded: either a parallel poll just won the race (the
  // picture is showing now), or it paid for an earlier change and can't be reused.
  const { data: row } = await supabase
    .from('accounts')
    .select('avatar_hash')
    .eq('id', acct.accountId)
    .maybeSingle()
  if (row?.avatar_hash === hash) return done()
  return NextResponse.json({ error: 'That payment was already used.' }, { status: 409 })
}
