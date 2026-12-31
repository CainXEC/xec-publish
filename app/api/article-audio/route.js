export const runtime = 'nodejs'

import { randomUUID } from 'node:crypto'
import { revalidateTag } from 'next/cache'
import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { rateLimit } from '@/lib/rateLimit'
import { ARTICLE_AUDIO_BUCKET, audioPath, deleteAudio, editorAudio, latestAudio } from '@/lib/articleAudio'
import { ARTICLE_AUDIO_MAX_BYTES } from '@/lib/articleAudioRules'

// =============================================================================
//  /api/article-audio — the author's side of an article's recording.
//
//  GET    ?postId=            the current recording, for the editor
//  POST   { postId, filename, bytes }  start an upload: returns a one-time link
//         the browser sends the file to. It goes straight to storage because
//         Vercel caps a request at 4.5 MB. Then POST …/finish checks the file.
//  DELETE ?postId=            remove the current recording
// =============================================================================

const UPLOADS_PER_HOUR = 10

const fail = (status, error) => NextResponse.json({ ok: false, error }, { status })

/** The signed-in author's own post, or a ready-made error response. */
async function ownPost(db, postId) {
  const acct = await getAuthedAccount().catch(() => null)
  if (!acct?.authorId) return { res: fail(401, 'Log in to add audio.') }
  if (!postId) return { res: fail(400, 'Missing postId') }
  const { data: post, error } = await db
    .from('posts')
    .select('id, slug')
    .eq('id', postId)
    .eq('author_id', acct.authorId)
    .maybeSingle()
  if (error) return { res: fail(500, 'Could not load the article. Try again.') }
  if (!post) return { res: fail(404, 'Article not found.') }
  return { acct, post }
}

export async function GET(request) {
  const db = adminDb()
  const { res, post } = await ownPost(db, new URL(request.url).searchParams.get('postId')?.trim())
  if (res) return res
  try {
    return NextResponse.json({ ok: true, audio: editorAudio(await latestAudio(db, post.id)) })
  } catch (err) {
    console.error('[article-audio]', err.message)
    return fail(500, 'Could not load the recording.')
  }
}

export async function POST(request) {
  const body = await request.json().catch(() => ({}))
  const db = adminDb()
  const { res, acct, post } = await ownPost(db, String(body?.postId ?? '').trim())
  if (res) return res

  const bytes = Math.floor(Number(body?.bytes) || 0)
  if (bytes <= 0) return fail(400, 'That file is empty.')
  if (bytes > ARTICLE_AUDIO_MAX_BYTES) return fail(413, 'That recording is too big (50 MB max).')
  if (!(await rateLimit(`acct:${acct.accountId}`, UPLOADS_PER_HOUR, 3600, 'article-audio-upload'))) {
    return fail(429, 'Too many uploads for now. Try again in a while.')
  }

  const row = {
    id: randomUUID(),
    post_id: post.id,
    filename: String(body?.filename ?? '').slice(0, 200) || 'recording.mp3',
    bytes,
  }
  const { error: insErr } = await db.from('article_audio').insert(row)
  if (insErr) {
    console.error('[article-audio] insert failed:', insErr.message)
    return fail(500, 'Could not start the upload. Try again.')
  }
  const { data, error } = await db.storage
    .from(ARTICLE_AUDIO_BUCKET)
    .createSignedUploadUrl(audioPath(row))
  if (error) {
    console.error('[article-audio] upload link failed:', error.message)
    return fail(500, 'Could not start the upload. Try again.')
  }
  return NextResponse.json({ ok: true, id: row.id, uploadUrl: data.signedUrl })
}

export async function DELETE(request) {
  const db = adminDb()
  const { res, post } = await ownPost(db, new URL(request.url).searchParams.get('postId')?.trim())
  if (res) return res
  try {
    const row = await latestAudio(db, post.id)
    if (row) await deleteAudio(db, [row])
    // Removing an unpaid replacement brings back the paid recording under it.
    const audio = editorAudio(await latestAudio(db, post.id))
    try {
      revalidateTag(`reader:${post.slug}`)
    } catch {
      /* no request scope (tests) — the 60s window covers it */
    }
    return NextResponse.json({ ok: true, audio })
  } catch (err) {
    console.error('[article-audio]', err.message)
    return fail(500, 'Could not remove the recording. Try again.')
  }
}
