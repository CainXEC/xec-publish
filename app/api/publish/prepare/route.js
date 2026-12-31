export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { encodeFeedOpReturnRaw, contentHashHex, FEED_ACTION } from '@/lib/feedProtocol'
import { articlePublishFeeXec, unpaidArticleImages } from '@/lib/articleImages'
import { unpaidAudio, unpaidAudioFee } from '@/lib/articleAudio'

// GET /api/publish/prepare?postId=<uuid>
//
// Returns the POWR publish envelope (OP_6) the paywall should hand to Cashtab,
// and what to pay: `feeXec` = the flat 1,000 XEC publish fee (first publish only)
// plus 1,000 XEC per picture (lib/articleImages) and the size-based fee for a
// recording (lib/articleAudio) not yet paid for. Both the
// contentHash and the fee are computed here from the CANONICAL stored body so
// they always match what verify-publish-payment recomputes — the client never
// hashes or prices, so there's no client/server drift. Authed to the owning
// author only.
export async function GET(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 30, 60, 'publish-prepare'))) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      { status: 429 },
    )
  }

  const postId = request.nextUrl.searchParams.get('postId')?.trim()
  if (!postId) {
    return NextResponse.json({ error: 'Missing postId' }, { status: 400 })
  }

  const acct = await getAuthedAccount()
  if (!acct?.authorId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = adminDb()

  const { data: post, error } = await admin
    .from('posts')
    .select('id, author_id, body, publish_paid, paid_images')
    .eq('id', postId)
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!post) {
    return NextResponse.json({ error: 'Post not found' }, { status: 404 })
  }
  if (post.author_id !== acct.authorId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const contentHash = contentHashHex(post.body ?? '')
  const opReturnRaw = encodeFeedOpReturnRaw({
    action: FEED_ACTION.PUBLISH,
    contentHash,
  })

  const publishPaid = post.publish_paid === true
  const unpaidPictures = unpaidArticleImages(post.body, post.paid_images).length
  let audioFeeXec
  try {
    audioFeeXec = unpaidAudioFee(await unpaidAudio(admin, post.id))
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
  const feeXec = articlePublishFeeXec({ publishPaid, unpaidCount: unpaidPictures, audioFeeXec })

  return NextResponse.json(
    { ok: true, opReturnRaw, feeXec, publishPaid, unpaidPictures, audioFeeXec },
    { status: 200 },
  )
}
