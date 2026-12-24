export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { buildPublishFeeBip21 } from '@/lib/paymentSplit'
import { encodeFeedOpReturnRaw, FEED_ACTION } from '@/lib/feedProtocol'
import { PROFILE_PICTURE_XEC } from '@/lib/feedPricing'
import { isImageHash } from '@/lib/feedImages'
import { readProfilePicture } from '@/lib/profilePicture'

/**
 * Build the payment for setting a profile picture: a flat fee, 100% to the
 * platform, whose OP_RETURN commits the picture's sha256. Handle owners only. The
 * picture must already be uploaded and safety-checked (/api/feed/images?for=profile).
 * Pure — /api/profile/picture/confirm sets it once the payment is seen.
 */
export async function POST(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 10, 60, 'profile-picture-prepare'))) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const platformAddress = process.env.PLATFORM_XEC_ADDRESS?.trim()
  if (!platformAddress) {
    return NextResponse.json({ error: 'Platform payment address not configured' }, { status: 500 })
  }

  const acct = await getAuthedAccount()
  if (!acct) return NextResponse.json({ error: 'Log in to set a profile picture.' }, { status: 401 })
  if (!acct.handle) {
    return NextResponse.json({ error: 'Profile pictures are for handle owners.' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const hash = body?.hash
  if (!isImageHash(hash)) return NextResponse.json({ error: 'Bad picture.' }, { status: 400 })

  if (acct.avatar === hash) {
    return NextResponse.json({ error: 'That’s already your profile picture.' }, { status: 409 })
  }
  const picture = await readProfilePicture(adminDb(), hash)
  if (!picture.ok) return NextResponse.json({ error: picture.error }, { status: picture.status })

  const bip21Url = buildPublishFeeBip21(
    platformAddress,
    PROFILE_PICTURE_XEC,
    encodeFeedOpReturnRaw({ action: FEED_ACTION.PICTURE, contentHash: hash }),
  )

  return NextResponse.json({
    ok: true,
    hash,
    amountXec: PROFILE_PICTURE_XEC,
    bip21Url,
    payAddress: platformAddress,
    cashtabUrl: `https://cashtab.com/#/send?bip21=${bip21Url}`,
    preparedAt: Math.floor(Date.now() / 1000),
  })
}
