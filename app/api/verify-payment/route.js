export const runtime = 'nodejs'

import { NextResponse, after } from 'next/server'
import { ChronikClient } from 'chronik-client'
import { signCookieValue } from '@/lib/cookieSigner'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { verifyAndRecordUnlock } from '@/lib/verifyPaymentUnlock'
import { recordArticleNotification } from '@/lib/feedNotifications'
import { isPocketAddress, resolveOrCreateAccount } from '@/lib/walletAuth'
import { splitPostBodyAtPaywall } from '@/lib/splitPostBodyAtPaywall'
import { sanitizePostBodyHtml } from '@/lib/sanitizePostBodyHtml'
import {
  verifySession,
  signSession,
  SESSION_COOKIE,
  SESSION_MAX_AGE_DAYS,
} from '@/lib/session'
import { CHRONIK_URLS } from '@/lib/ecash/chronikEndpoints'

const chronik = new ChronikClient(CHRONIK_URLS)
const supabase = adminDb()

/** Build the now-entitled full body inline so the client paints in the same tick
 *  it flips to "unlocked" — no second round-trip to /api/posts/reader/[slug].
 *  Best-effort: null on any failure and the client falls back to that refetch. */
async function buildInlineBody(postId) {
  try {
    const { data: bodyRow } = await supabase
      .from('posts')
      .select('body, paid_images')
      .eq('id', postId)
      .maybeSingle()
    if (bodyRow?.body) {
      const { bodyPublic, bodyLocked } = splitPostBodyAtPaywall(bodyRow.body, { postId })
      const fullBody = bodyLocked != null ? `${bodyPublic}${bodyLocked}` : bodyPublic
      return sanitizePostBodyHtml(fullBody, { images: bodyRow.paid_images ?? [] })
    }
  } catch (bodyErr) {
    console.error('[verify-payment] inline body build failed (client will refetch)', bodyErr)
  }
  return null
}

/** Pay doubles as login: mint a 'pay'-scope session cookie for the payer. Weaker
 *  than the nonce-proven 'challenge' flow (the unlock txid is public), so payout /
 *  author-mutation routes MUST require getChallengeSession(). Returns a cookie
 *  descriptor, or null when there's nothing to set — no payer, a payer that may
 *  spend but never sign in (a Pocket, or a retired stolen wallet), an existing
 *  stronger 'challenge' session for the same account, or a mint failure (never
 *  fails the unlock). */
async function mintPaySessionCookie(request, payerAddress) {
  if (!payerAddress) return null
  try {
    if (await isPocketAddress(payerAddress)) return null
    const resolved = await resolveOrCreateAccount(payerAddress)
    const existing = verifySession(request.cookies.get(SESSION_COOKIE)?.value)
    const keepStronger =
      existing && existing.via === 'challenge' && existing.accountId === resolved.accountId
    if (keepStronger) return null
    const sessionValue = signSession({
      accountId: resolved.accountId,
      address: payerAddress,
      iat: Date.now(),
      via: 'pay',
    })
    return {
      name: SESSION_COOKIE,
      value: sessionValue,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_DAYS * 24 * 60 * 60,
    }
  } catch (mintErr) {
    console.error('[verify-payment] session mint failed (unlock still ok)', mintErr)
    return null
  }
}

export async function POST(request) {
  const ip = getClientIp(request)
  // 60/60s matches the sibling pay-flow endpoints (latest-tx, check-unlock): the
  // client polls this every 1.2s while a payment finalizes, so the old 10/60s
  // cap was exhausted after ~12s and stalled the reader on a 429 for the rest of
  // the minute — the "finalization is way too slow" symptom. Nothing here mutates
  // until the tx is Avalanche-final, so the looser cap doesn't widen abuse.
  if (!(await rateLimit(ip, 60, 60, 'verify-payment'))) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      { status: 429 },
    )
  }

  try {
    const { txid, postId } = await request.json()
    console.log('[verify-payment] request received', { txid, postId })

    if (!txid || !postId) {
      return NextResponse.json(
        { error: 'Missing txid or postId' },
        { status: 400 },
      )
    }

    const { data: post, error: postError } = await supabase
      .from('posts')
      .select('id, price_xec, author_id, authors!inner(xec_address)')
      .eq('id', postId)
      .maybeSingle()
    console.log('[verify-payment] post lookup result', {
      post,
      postError: postError?.message ?? null,
    })

    if (postError || !post) {
      return NextResponse.json(
        { error: postError?.message || 'Post not found' },
        { status: 404 },
      )
    }

    const author =
      Array.isArray(post.authors) ? post.authors[0] : post.authors
    console.log('[verify-payment] author data', author)

    if (!author?.xec_address) {
      return NextResponse.json(
        { error: 'Author payment address not found' },
        { status: 400 },
      )
    }

    // Also accept payment to any OTHER address proven to belong to this author's
    // account: a paywall opened just before the author changed wallets builds
    // its outputs against the old payout address, and that payment must still
    // unlock (it paid a wallet the author proved they control).
    let authorLinkedAddresses = []
    const { data: authorAccounts } = await supabase
      .from('accounts')
      .select('id')
      .eq('author_id', post.author_id)
    const accountIds = (authorAccounts ?? []).map((a) => a.id).filter(Boolean)
    if (accountIds.length > 0) {
      const { data: addrRows } = await supabase
        .from('account_addresses')
        .select('address')
        .in('account_id', accountIds)
      authorLinkedAddresses = (addrRows ?? [])
        .map((r) => String(r.address ?? ''))
        .filter(Boolean)
    }

    const result = await verifyAndRecordUnlock({
      chronik,
      txid,
      postId,
      authorXecAddress: author.xec_address,
      authorLinkedAddresses,
      priceXec: post.price_xec,
      options: { logPrefix: '[verify-payment]', verbose: true },
    })

    // Payment is real but not yet Avalanche-final — tell the client to keep
    // polling (202) instead of surfacing an error. No cookie, no unlock record
    // is created until the tx finalizes, which is what blocks the double-spend.
    if (!result.ok && result.reason === 'finalizing') {
      return NextResponse.json({ finalizing: true }, { status: 202 })
    }

    if (!result.ok) {
      const e = result.error || ''
      const clientError =
        e.includes('Invalid post price') ||
        e.includes('already used') ||
        e.includes('below required') ||
        e.includes('not found') ||
        e.includes('Invalid author') ||
        e.includes('Invalid platform') ||
        e.includes('platform fee') ||
        e.includes('Platform payment address') ||
        e.includes('Failed to fetch transaction')
      return NextResponse.json(
        { error: result.error },
        { status: clientError ? 400 : 500 },
      )
    }

    let cookieValue
    try {
      cookieValue = signCookieValue(postId, result.txid)
    } catch (signErr) {
      console.error('[verify-payment] unlock cookie signing failed', signErr)
      return NextResponse.json(
        { error: 'Server configuration error: could not set unlock cookie' },
        { status: 500 },
      )
    }

    // The two remaining pieces are independent, so run them CONCURRENTLY — the
    // reader's reveal waits on whichever is slower, not their sum:
    //   1. the inline full body (so the client paints in the same tick it flips
    //      to "unlocked", no second round-trip to /api/posts/reader/[slug]);
    //   2. the 'pay'-scope session cookie (pay doubles as login).
    const [bodyHtml, sessionCookie] = await Promise.all([
      buildInlineBody(postId),
      mintPaySessionCookie(request, result.payerAddress),
    ])

    const response = NextResponse.json({ unlocked: true, bodyHtml })
    response.cookies.set({
      name: `unlock_${postId}`,
      value: cookieValue,
      maxAge: 60 * 60 * 24 * 30,
      path: '/',
      sameSite: 'lax',
      httpOnly: true,
    })
    if (sessionCookie) response.cookies.set(sessionCookie)

    // Notify the author AFTER the response is flushed — best-effort, off the
    // reveal path (recordArticleNotification skips silently when the payer has no
    // account or is the author themselves).
    if (result.payerAddress) {
      after(() =>
        recordArticleNotification(supabase, {
          postId,
          type: 'unlock',
          actorAddress: result.payerAddress,
          // Gross paid = the article price (in XEC → sats); the bell shows the
          // net after the 6% platform fee.
          amountSats:
            post?.price_xec != null ? Math.round(Number(post.price_xec) * 100) : null,
        }),
      )
    }

    return response
  } catch (err) {
    console.log('[verify-payment] caught error', {
      message: err?.message || 'Payment verification failed',
      stack: err?.stack || null,
    })
    return NextResponse.json(
      {
        error: `Verification failed: ${err?.message || 'Payment verification failed'}`,
      },
      { status: 500 },
    )
  }
}
