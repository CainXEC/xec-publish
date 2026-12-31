export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A request sends at most a 2 MB piece; this only matters to a player that asks
// for the whole file at once.
export const maxDuration = 60

import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import {
  ARTICLE_AUDIO_BUCKET,
  audioPath,
  clampRange,
  latestAudio,
  paidAudio,
  samplePath,
} from '@/lib/articleAudio'
import { hasLockedBodyContent, splitPostBodyAtPaywall } from '@/lib/splitPostBodyAtPaywall'
import { verifyPostReaderEntitlement } from '@/lib/verifyPostReaderEntitlement'

// =============================================================================
//  GET /api/posts/audio/<postId> — the src of the article's audio player.
//  Sends the sound itself, a piece at a time, straight from the private bucket.
//  The file's real address never leaves the server, and the listener is checked
//  on EVERY piece: this route's own address is useless to anyone who hasn't
//  unlocked the article, and nothing ever expires for someone who has.
//
//    (nothing)  the sample. Anyone, on a published article.
//    ?full=1    the whole recording, for whoever can read the whole article:
//               someone who unlocked it, its author, or anyone when nothing in
//               it is behind the paywall. Everyone else gets a 403.
//    ?draft=1   the author's latest recording, paid for or not (the editor).
// =============================================================================

// Only a player gets the sound: opening the address as a page, or embedding it,
// is refused even for someone entitled. (Older browsers don't send this header.)
const NOT_A_PLAYER = new Set(['document', 'iframe', 'frame', 'embed', 'object'])

// The server's own link to the file, used once, right away.
const INTERNAL_LINK_SECONDS = 60

const fail = (status, error) =>
  NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })

export async function GET(request, { params }) {
  if (NOT_A_PLAYER.has(request.headers.get('sec-fetch-dest'))) return fail(404, 'Not found')

  const { postId } = await params
  const query = new URL(request.url).searchParams
  const db = adminDb()

  const { data: post, error } = await db
    .from('posts')
    .select('id, author_id, published, body')
    .eq('id', postId)
    .maybeSingle()
  if (error) return fail(500, 'Could not load the recording.')
  if (!post) return fail(404, 'Not found')

  const draft = query.get('draft') === '1'
  const full = draft || query.get('full') === '1'
  if (draft) {
    const acct = await getAuthedAccount().catch(() => null)
    if (!acct?.authorId || acct.authorId !== post.author_id) return fail(404, 'Not found')
  } else if (post.published !== true) {
    return fail(404, 'Not found')
  } else if (full) {
    const { bodyLocked } = splitPostBodyAtPaywall(post.body)
    const allowed =
      !hasLockedBodyContent(bodyLocked) ||
      (await verifyPostReaderEntitlement(post.id, post.author_id, await cookies()))
    if (!allowed) return fail(403, 'Unlock the article to hear the whole recording.')
  }

  try {
    const row = draft ? await latestAudio(db, post.id) : await paidAudio(db, post.id)
    if (!row) return fail(404, 'Not found')
    const { data, error: linkErr } = await db.storage
      .from(ARTICLE_AUDIO_BUCKET)
      .createSignedUrl(full ? audioPath(row) : samplePath(row), INTERNAL_LINK_SECONDS)
    if (linkErr) throw linkErr

    const range = clampRange(request.headers.get('range'))
    const file = await fetch(data.signedUrl, {
      headers: range ? { Range: range } : {},
      cache: 'no-store',
      signal: request.signal,
    })
    if (!file.ok && file.status !== 416) throw new Error(`storage answered ${file.status}`)

    const headers = {
      'Content-Type': 'audio/mpeg',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
    }
    for (const name of ['content-range', 'content-length']) {
      const value = file.headers.get(name)
      if (value) headers[name] = value
    }
    return new Response(file.body, { status: file.status, headers })
  } catch (err) {
    console.error('[article-audio]', err.message)
    return fail(500, 'Could not load the recording.')
  }
}
